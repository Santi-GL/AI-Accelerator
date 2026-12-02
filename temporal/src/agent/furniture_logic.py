"""Pure logic for the furniture designer agent: no network, no database.

The model proposes; this module validates. Model output is untrusted input, so
the SVG is checked for active content, the 3D design for sane geometry, and the
budget totals are always recomputed here, never taken from the model.
"""

from __future__ import annotations

import math
import re
from typing import Any

MAX_SVG_BYTES = 200_000
MAX_PARTS = 60
MAX_ITEMS = 40
PART_GROUPS = ("carcass", "front", "top", "legs", "hardware")

# Active content or references to the outside world. "orient" is a legitimate
# marker attribute, so event handlers are detected by attribute name below.
_FORBIDDEN_SVG = [
    r"<script",
    r"<foreignObject",
    r"<iframe",
    r"<image",
    r"<use[\s>]",
    r"<style",
    r"javascript:",
    r"data:",
    r"<!ENTITY",
    r"(xlink:)?href\s*=",
]


class ProposalError(ValueError):
    """The proposal cannot be saved. The message is written for the model to act on."""


# ── SVG ───────────────────────────────────────────────────────────────────


def sanitize_svg(raw: str) -> str:
    match = re.search(r"<svg[\s\S]*</svg>", raw or "", re.IGNORECASE)
    if not match:
        raise ProposalError("The svg argument must be a complete <svg>…</svg> document.")
    svg = match.group(0)
    if len(svg.encode("utf-8")) > MAX_SVG_BYTES:
        raise ProposalError("The SVG is too large (limit 200 KB). Simplify the drawing.")
    for pattern in _FORBIDDEN_SVG:
        if re.search(pattern, svg, re.IGNORECASE):
            raise ProposalError(
                "The SVG contains forbidden content (scripts, styles, images, links or "
                "data URIs). Use plain shapes, lines and text only."
            )
    for name in re.findall(r"\s([a-zA-Z_:][\w:.-]*)\s*=", svg):
        lowered = name.lower()
        if lowered.startswith("on") and lowered != "orient":
            raise ProposalError("The SVG contains event-handler attributes, which are forbidden.")
    return svg


# ── 3D design ─────────────────────────────────────────────────────────────


def _number(value: Any, low: float, high: float) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
        and low <= value <= high
    )


def _triple(value: Any, low: float, high: float) -> bool:
    return isinstance(value, list) and len(value) == 3 and all(_number(v, low, high) for v in value)


def sanitize_design(design: Any) -> dict[str, Any]:
    if not isinstance(design, dict):
        raise ProposalError("The design argument must be an object with overall and parts.")
    parts_in = design.get("parts")
    if not isinstance(parts_in, list) or not 0 < len(parts_in) <= MAX_PARTS:
        raise ProposalError(f"The design needs between 1 and {MAX_PARTS} parts.")

    parts = []
    for part in parts_in:
        if not isinstance(part, dict):
            raise ProposalError("Every part must be an object.")
        if not _triple(part.get("size_cm"), 0.2, 600) or not _triple(part.get("position_cm"), -600, 600):
            raise ProposalError(
                f'Part "{part.get("name", "?")}" has invalid geometry: size_cm must be three '
                "numbers between 0.2 and 600, position_cm three numbers between -600 and 600."
            )
        group = str(part.get("group"))
        parts.append(
            {
                "name": str(part.get("name") or "Pieza")[:60],
                "group": group if group in PART_GROUPS else "carcass",
                "size_cm": [float(v) for v in part["size_cm"]],
                "position_cm": [float(v) for v in part["position_cm"]],
            }
        )

    overall_in = design.get("overall") if isinstance(design.get("overall"), dict) else {}

    def dim(key: str, default: float) -> float:
        value = overall_in.get(key)
        return float(value) if _number(value, 1, 1000) else default

    return {
        "overall": {
            "width_cm": dim("width_cm", 100.0),
            "height_cm": dim("height_cm", 100.0),
            "depth_cm": dim("depth_cm", 50.0),
        },
        "parts": parts,
    }


def _count(parts: list[dict[str, Any]], pattern: str) -> int:
    return sum(1 for p in parts if re.search(pattern, str(p.get("name", "")), re.IGNORECASE))


def hardware_checklist(parts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Hardware a complete assembly needs, derived from the parts, so none is forgotten.

    It is a floor, not a ceiling: the model adds whatever else the piece calls for.
    """
    structural = [p for p in parts if p.get("group") != "hardware"]
    doors = [p for p in parts if re.search(r"puerta|door", str(p.get("name", "")), re.IGNORECASE)
             and not re.search(r"tirador|handle|pomo|bisagra", str(p.get("name", "")), re.IGNORECASE)]
    drawer_fronts = _count(parts, r"frente.*caj|caj.*frente|drawer front")
    drawers = drawer_fronts or (1 if _count(parts, r"caj[oó]n|drawer") else 0)
    shelves = _count(parts, r"balda|estante|shelf")
    legs = [p for p in parts if p.get("group") == "legs"]
    overall_h = max((p["position_cm"][1] + p["size_cm"][1] / 2 for p in parts), default=0)

    checklist: list[dict[str, Any]] = []
    hinges = 0
    for door in doors:
        h = door["size_cm"][1]
        hinges += 2 if h <= 100 else 3 if h <= 160 else 4 if h <= 220 else 5
    if hinges:
        checklist.append({"item": "Bisagras (cazoleta con cierre suave)", "quantity": hinges, "unit": "ud",
                          "note": f"{len(doors)} puerta(s)"})
    if drawers:
        checklist.append({"item": "Guías de cajón (juego de 2) extracción total", "quantity": drawers, "unit": "juego",
                          "note": f"{drawers} cajón(es)"})
    pulls = (_count(parts, r"tirador|handle|pomo") or len(doors) + drawers)
    if pulls:
        checklist.append({"item": "Tiradores o pomos", "quantity": pulls, "unit": "ud", "note": "uno por puerta y cajón"})
    if shelves:
        checklist.append({"item": "Soportes de balda (clavijas)", "quantity": shelves * 4, "unit": "ud", "note": "4 por balda"})
    if legs:
        checklist.append({"item": "Nivelador o taco de apoyo para patas", "quantity": len(legs), "unit": "ud", "note": "uno por pata"})
    if overall_h > 150:
        checklist.append({"item": "Escuadra anti-vuelco para fijar a la pared", "quantity": 2, "unit": "ud",
                          "note": "mueble alto (más de 150 cm)"})
    joints = max(len(structural) - 1, 1)
    checklist.append({"item": "Tornillería de montaje (tornillos, tacos, espigas, tirafondos)", "quantity": joints * 6, "unit": "ud",
                      "note": f"unos 6 por unión, {joints} uniones"})
    checklist.append({"item": "Cola de carpintero o adhesivo", "quantity": 1, "unit": "lote", "note": "uniones encoladas"})
    return checklist


def compute_quantities(design: dict[str, Any], density_kg_m3: float | None = None) -> dict[str, Any]:
    """Board area, finish area and weight from the parts, in metres.

    Each part is treated as a panel: its thinnest side is the thickness, so board
    area is volume / thickness. Finish area is the full surface of every box.
    """
    parts = sanitize_design(design)["parts"]
    board_m2 = volume_m3 = surface_m2 = 0.0
    for part in parts:
        w, h, d = part["size_cm"]
        thickness = min(w, h, d)
        volume_m3 += (w * h * d) / 1e6
        board_m2 += (w * h * d) / thickness / 1e4
        surface_m2 += 2 * (w * h + w * d + h * d) / 1e4
    return {
        "hardware_checklist": hardware_checklist(parts),
        "board_area_m2": round(board_m2, 2),
        "finish_area_m2": round(surface_m2, 2),
        "volume_m3": round(volume_m3, 3),
        "weight_kg": round(volume_m3 * density_kg_m3, 2) if density_kg_m3 else None,
        "parts": len(parts),
    }


# ── Budget ────────────────────────────────────────────────────────────────


MAX_LINE_EUR = 1_000_000  # the budgets table holds numeric(12,2); no real line is near this


def _http_url(value: Any) -> str | None:
    return value[:500] if isinstance(value, str) and re.match(r"^https?://", value, re.IGNORECASE) else None


def sanitize_budget(budget: Any) -> dict[str, Any]:
    """Validate the model's budget and compute subtotal and total from the items."""
    if not isinstance(budget, dict):
        raise ProposalError("The budget argument must be an object with items.")
    items_in = budget.get("items")
    if not isinstance(items_in, list) or not 0 < len(items_in) <= MAX_ITEMS:
        raise ProposalError(f"The budget needs between 1 and {MAX_ITEMS} items.")

    items = []
    for item in items_in:
        if not isinstance(item, dict):
            raise ProposalError("Every budget item must be an object.")
        quantity, unit_price = item.get("quantity"), item.get("unit_price")
        if not _number(quantity, 0, 1e7) or not _number(unit_price, 0, 1e7):
            raise ProposalError(
                f'Budget item "{item.get("concept", "?")}" needs numeric quantity and unit_price.'
            )
        source_url = _http_url(item.get("source_url"))
        items.append(
            {
                "concept": str(item.get("concept") or "Concepto")[:120],
                "quantity": float(quantity),
                "unit": str(item.get("unit") or "ud")[:20],
                "unit_price": float(unit_price),
                # A line without a source is an estimate, whatever the model says.
                "source_url": source_url,
                "estimated": True if source_url is None else bool(item.get("estimated", False)),
                "note": str(item.get("note") or "")[:300],
            }
        )

    if not any(re.search(r"tornill|taco|espiga|tirafond|perno|bul[oó]n|fijaci|screw|bolt", i["concept"], re.IGNORECASE) for i in items):
        raise ProposalError(
            "The budget has no fasteners line (screws, dowels, bolts). A complete assembly needs it: "
            "add every item from the hardware_checklist returned by compute_quantities."
        )

    if any(i["quantity"] * i["unit_price"] > MAX_LINE_EUR for i in items):
        raise ProposalError(f"A budget line exceeds {MAX_LINE_EUR:,.0f} EUR: check quantity and unit_price.")

    subtotal = round(sum(i["quantity"] * i["unit_price"] for i in items), 2)
    contingency = budget.get("contingency_pct")
    contingency_pct = float(contingency) if _number(contingency, 0, 25) else 10.0
    total = round(subtotal * (1 + contingency_pct / 100), 2)

    assumptions_in = budget.get("assumptions")
    assumptions = [str(a)[:300] for a in assumptions_in[:12]] if isinstance(assumptions_in, list) else []
    confidence = budget.get("confidence") if budget.get("confidence") in ("low", "medium", "high") else "low"

    sources = []
    for src in (budget.get("sources") if isinstance(budget.get("sources"), list) else [])[:20]:
        url = _http_url(src.get("url") if isinstance(src, dict) else None)
        if url and not any(s["url"] == url for s in sources):
            sources.append({"url": url, "title": str(src.get("title") or url)[:200]})

    return {
        "currency": "EUR",
        "items": items,
        "subtotal": subtotal,
        "contingency_pct": contingency_pct,
        "total": total,
        "assumptions": assumptions,
        "confidence": confidence,
        "sources": sources,
    }
