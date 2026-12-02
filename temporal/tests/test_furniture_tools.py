"""The furniture agent's tools, with the REST client and the network injected."""

import json

import pytest

from src.agent import furniture_tools as ft
from src.agent.registry import registry

RID = "11111111-2222-3333-4444-555555555555"
SVG = '<svg xmlns="http://www.w3.org/2000/svg"><text x="1" y="1">100 cm</text></svg>'
DESIGN = {
    "overall": {"width_cm": 100, "height_cm": 75, "depth_cm": 50},
    "parts": [{"name": "Tablero", "group": "top", "size_cm": [100, 2, 50], "position_cm": [0, 74, 0]}],
}
BUDGET = {
    "items": [{"concept": "Roble", "quantity": 1, "unit": "m2", "unit_price": 100, "source_url": "https://shop.example/r", "estimated": False}, {"concept": "Tornillería", "quantity": 1, "unit": "lote", "unit_price": 0, "source_url": None}],
    "contingency_pct": 10,
}


RUN = {"id": "run-1", "instructions": None}
APPROVAL = {"decided_by": "11111111-2222-3333-4444-555555555555", "decided_at": "2026-12-02T10:00:00+00:00", "comment": None}


class Recorder:
    """Stands in for the Supabase REST client and records every call."""

    def __init__(self, request_row=None, latest=None, run=RUN, approval=APPROVAL, saved=None, fail_budget=False):
        # run/approval=False means "none exists"; saved = the sketch row a first attempt left behind
        self.run, self.approval, self.saved, self.fail_budget = run, approval, saved, fail_budget
        self.calls: list[tuple[str, str, object]] = []
        self.request_row = request_row if request_row is not None else {"id": RID, "assigned_to": "designer-1"}
        self.latest = latest or []

    def __call__(self, path, data=None, method="POST", prefer=""):
        self.calls.append((method, path, data))
        if path.startswith("quote_requests?id=eq.") and method == "GET":
            return [self.request_row] if self.request_row else []
        if path.startswith("agent_runs?") and method == "GET":
            return [self.run] if self.run else []
        if path.startswith("agent_approvals?") and method == "GET":
            # the tool must ask for APPROVED decisions only; a rejected one must never count
            return [self.approval] if self.approval and "status=eq.approved" in path else []
        if path.startswith("sketches?id=eq.") and method == "GET":
            return [self.saved] if self.saved else []
        if path.startswith("budgets") and self.fail_budget:
            raise RuntimeError("numeric field overflow")
        if path.startswith("sketches?quote_request_id"):
            return self.latest
        return None

    def writes(self):
        return [(m, p) for m, p, _ in self.calls if m != "GET"]


@pytest.fixture
def db(monkeypatch):
    recorder = Recorder()
    monkeypatch.setattr(ft, "request", recorder)
    return recorder


def test_the_five_tools_are_registered_and_only_one_writes() -> None:
    names = {"get_quote_request", "get_reference_catalog", "compute_quantities", "search_material_prices", "propose_design"}
    assert names <= set(registry.names())
    assert {n for n in names if registry.writes(n)} == {"propose_design"}


def test_the_customer_contact_details_never_reach_the_model(monkeypatch) -> None:
    row = {"id": RID, "furniture_type": "kitchen", "description": "x", "material": "Roble", "status": "in_design",
           "materials": None, "finishes": None, "name": "Ana", "email": "ana@example.com", "address": "Calle 1"}
    monkeypatch.setattr(ft, "request", Recorder(request_row=row))
    result = registry.dispatch("get_quote_request", {"request_id": RID})
    assert "email" not in result and "address" not in result and "name" not in result
    assert result["furniture_type"] == "kitchen"


def test_a_non_uuid_request_id_is_refused_without_touching_the_database(db) -> None:
    assert "error" in registry.dispatch("get_quote_request", {"request_id": "1; drop table x"})
    assert db.calls == []


def test_an_unknown_request_is_reported(monkeypatch) -> None:
    monkeypatch.setattr(ft, "request", Recorder(request_row=False))
    assert "error" in registry.dispatch("get_quote_request", {"request_id": RID})


def test_a_proposal_saves_a_sketch_a_budget_and_moves_the_request_on(db) -> None:
    result = registry.dispatch("propose_design", {"request_id": RID, "svg": SVG, "design": DESIGN, "budget": BUDGET})

    assert result["saved"] is True and result["version"] == 1 and result["total_eur"] == 110.0
    assert db.writes() == [
        ("POST", "sketches?on_conflict=id"),
        ("POST", "budgets?on_conflict=sketch_id"),
        ("PATCH", f"quote_requests?id=eq.{RID}"),
    ]
    sketch = next(d for m, p, d in db.calls if p.startswith("sketches?on_conflict"))
    assert sketch["review_status"] == "approved" and sketch["created_by"] == "designer-1"
    status = next(d for m, p, d in db.calls if m == "PATCH")
    assert status == {"status": "sketch_ready"}


def test_the_version_follows_the_latest_saved_sketch(monkeypatch) -> None:
    monkeypatch.setattr(ft, "request", Recorder(latest=[{"version": 3}]))
    result = registry.dispatch("propose_design", {"request_id": RID, "svg": SVG, "design": DESIGN, "budget": BUDGET})
    assert result["version"] == 4


def test_the_budget_total_is_recomputed_by_the_tool(db) -> None:
    registry.dispatch("propose_design", {"request_id": RID, "svg": SVG, "design": DESIGN, "budget": {**BUDGET, "total": 1}})
    saved = next(d for m, p, d in db.calls if p.startswith("budgets?"))
    assert saved["total"] == 110.0 and saved["subtotal"] == 100.0


@pytest.mark.parametrize(
    "override",
    [{"svg": "<svg onload='x()'></svg>"}, {"design": {"parts": []}}, {"budget": {"items": []}}],
)
def test_an_invalid_proposal_writes_nothing_and_tells_the_model_why(db, override) -> None:
    args = {"request_id": RID, "svg": SVG, "design": DESIGN, "budget": BUDGET, **override}
    result = registry.dispatch("propose_design", args)
    assert "error" in result
    assert db.calls == []


def test_a_proposal_for_an_unknown_request_writes_nothing(monkeypatch) -> None:
    recorder = Recorder(request_row=False)
    monkeypatch.setattr(ft, "request", recorder)
    result = registry.dispatch("propose_design", {"request_id": RID, "svg": SVG, "design": DESIGN, "budget": BUDGET})
    assert "error" in result and recorder.writes() == []


def test_price_search_degrades_gracefully_when_unconfigured(monkeypatch) -> None:
    monkeypatch.delenv("LITELLM_BASE_URL", raising=False)
    monkeypatch.delenv("LITELLM_API_KEY", raising=False)
    result = registry.dispatch("search_material_prices", {"query": "roble"})
    assert "not configured" in result["error"]


class _Response:
    def __init__(self, payload):
        self.payload = payload

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read(self):
        return json.dumps(self.payload).encode()


def test_price_search_returns_the_prices_and_deduplicated_sources(monkeypatch) -> None:
    monkeypatch.setenv("LITELLM_BASE_URL", "https://proxy.example")
    monkeypatch.setenv("LITELLM_API_KEY", "k")
    payload = {
        "content": [
            {"type": "web_search_tool_result", "content": [
                {"url": "https://a.example/p", "title": "A"}, {"url": "https://a.example/p", "title": "A again"},
                {"url": "ftp://bad", "title": "bad"}]},
            {"type": "text", "text": "Roble | 85 | m2 | https://a.example/p | ok"},
        ]
    }
    seen = {}
    monkeypatch.setattr(ft, "urlopen", lambda req, timeout: seen.update(url=req.full_url) or _Response(payload))

    result = registry.dispatch("search_material_prices", {"query": "roble"})

    assert seen["url"] == "https://proxy.example/v1/messages"
    assert result["prices"].startswith("Roble | 85")
    assert result["sources"] == [{"url": "https://a.example/p", "title": "A"}]


def test_the_saved_sketch_records_the_instructions_the_run_and_the_approval(monkeypatch) -> None:
    approver = "11111111-2222-3333-4444-555555555555"
    rec = Recorder(
        run={"id": "run-1", "instructions": "Más ancho, estilo nórdico"},
        approval={"decided_by": approver, "decided_at": "2026-12-02T10:00:00+00:00", "comment": "Perfecto así"},
    )
    monkeypatch.setattr(ft, "request", rec)
    registry.dispatch("propose_design", {"request_id": RID, "svg": SVG, "design": DESIGN, "budget": BUDGET})
    sketch = next(d for m, p, d in rec.calls if p.startswith("sketches?on_conflict"))
    assert sketch["instructions"] == "Más ancho, estilo nórdico"
    assert sketch["agent_run_id"] == "run-1"
    assert sketch["review_comment"] == "Perfecto así"
    assert sketch["approved_by"] == approver and sketch["approved_at"] == "2026-12-02T10:00:00+00:00"


def test_a_non_uuid_decider_is_not_stored_as_the_approver(monkeypatch) -> None:
    rec = Recorder(run={"id": "run-1", "instructions": None}, approval={"decided_by": "browser", "decided_at": None, "comment": None})
    monkeypatch.setattr(ft, "request", rec)
    registry.dispatch("propose_design", {"request_id": RID, "svg": SVG, "design": DESIGN, "budget": BUDGET})
    sketch = next(d for m, p, d in rec.calls if p.startswith("sketches?on_conflict"))
    assert sketch["approved_by"] is None
