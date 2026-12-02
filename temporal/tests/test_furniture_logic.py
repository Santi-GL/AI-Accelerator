"""The furniture agent's validation logic: pure functions, no network."""

import pytest

from src.agent.furniture_logic import (
    ProposalError,
    compute_quantities,
    sanitize_budget,
    sanitize_design,
    sanitize_svg,
)

GOOD_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600"><rect width="800" height="600" fill="#fff"/><text x="10" y="20">120 cm</text></svg>'


def board(size=(100, 2, 50), position=(0, 1, 0), name="Tablero", group="top"):
    return {"name": name, "group": group, "size_cm": list(size), "position_cm": list(position)}


def design(*parts):
    return {"overall": {"width_cm": 100, "height_cm": 75, "depth_cm": 50}, "parts": list(parts) or [board()]}


# ── SVG ───────────────────────────────────────────────────────────────────


def test_a_plain_svg_passes_and_surrounding_prose_is_dropped() -> None:
    assert sanitize_svg("Aquí tienes:\n" + GOOD_SVG + "\nFin") == GOOD_SVG


@pytest.mark.parametrize(
    "dirty",
    [
        '<svg><script>alert(1)</script></svg>',
        '<svg onload="alert(1)"></svg>',
        '<svg><a href="https://evil.example"><text>x</text></a></svg>',
        '<svg><image href="x.png"/></svg>',
        '<svg><foreignObject><div/></foreignObject></svg>',
        '<svg><rect style="fill:url(javascript:x)"/></svg>',
        '<svg><use xlink:href="#a"/></svg>',
    ],
)
def test_active_content_is_rejected(dirty: str) -> None:
    with pytest.raises(ProposalError):
        sanitize_svg(dirty)


def test_the_orient_attribute_is_not_mistaken_for_an_event_handler() -> None:
    sanitize_svg('<svg><path d="M0 0" orient="auto"/></svg>')


def test_text_without_an_svg_is_rejected() -> None:
    with pytest.raises(ProposalError):
        sanitize_svg("no drawing here")


# ── 3D design ─────────────────────────────────────────────────────────────


def test_a_valid_design_is_normalised() -> None:
    clean = sanitize_design(design(board(name="x" * 100, group="weird")))
    assert clean["parts"][0]["group"] == "carcass"
    assert len(clean["parts"][0]["name"]) == 60


@pytest.mark.parametrize(
    "bad",
    [
        {"parts": []},
        {"parts": [board(size=(0.01, 2, 2))]},
        {"parts": [board(position=(0, 9999, 0))]},
        {"parts": [{"name": "x", "group": "top", "size_cm": [1, 2], "position_cm": [0, 0, 0]}]},
        {"parts": [board()] * 61},
        "not an object",
    ],
)
def test_a_malformed_design_is_rejected(bad) -> None:
    with pytest.raises(ProposalError):
        sanitize_design(bad)


def test_missing_overall_dimensions_get_defaults() -> None:
    clean = sanitize_design({"parts": [board()]})
    assert clean["overall"] == {"width_cm": 100.0, "height_cm": 100.0, "depth_cm": 50.0}


def test_quantities_for_a_single_board() -> None:
    q = compute_quantities(design(board(size=(100, 2, 50))), density_kg_m3=700)
    assert q["board_area_m2"] == 0.5  # 100 x 50 cm face
    assert q["finish_area_m2"] == 1.06  # all six faces
    assert q["volume_m3"] == 0.01
    assert q["weight_kg"] == 7.0


def test_weight_is_omitted_without_a_density() -> None:
    assert compute_quantities(design())["weight_kg"] is None


# ── Budget ────────────────────────────────────────────────────────────────


def budget(**over):
    base = {
        "items": [
            {"concept": "Roble", "quantity": 10, "unit": "m2", "unit_price": 85, "source_url": "https://shop.example/roble", "estimated": False},
            {"concept": "Barniz", "quantity": 2, "unit": "l", "unit_price": 20, "source_url": None, "estimated": False},
        ],
        "contingency_pct": 10,
        "assumptions": ["Merma del 15 %"],
        "confidence": "medium",
        "sources": [{"url": "https://shop.example/roble", "title": "Tienda"}],
        "total": 1,  # a model's own total must be ignored
    }
    base.update(over)
    return base


def test_totals_are_computed_from_the_items_not_taken_from_the_model() -> None:
    clean = sanitize_budget(budget())
    assert clean["subtotal"] == 890.0
    assert clean["total"] == 979.0


def test_a_line_without_a_source_is_always_an_estimate() -> None:
    items = sanitize_budget(budget())["items"]
    assert items[0]["estimated"] is False
    assert items[1]["estimated"] is True and items[1]["source_url"] is None


def test_a_non_http_source_is_dropped() -> None:
    clean = sanitize_budget(budget(items=[{"concept": "x", "quantity": 1, "unit": "ud", "unit_price": 5, "source_url": "javascript:alert(1)"}]))
    assert clean["items"][0]["source_url"] is None


def test_an_out_of_range_contingency_falls_back_to_ten_percent() -> None:
    assert sanitize_budget(budget(contingency_pct=90))["contingency_pct"] == 10.0


@pytest.mark.parametrize(
    "bad",
    [
        {"items": []},
        {"items": [{"concept": "x", "quantity": "many", "unit_price": 1}]},
        {"items": [{"concept": "x", "quantity": -1, "unit_price": 1}]},
        "nope",
    ],
)
def test_a_malformed_budget_is_rejected(bad) -> None:
    with pytest.raises(ProposalError):
        sanitize_budget(bad)


def test_unknown_confidence_becomes_low() -> None:
    assert sanitize_budget(budget(confidence="certain"))["confidence"] == "low"
