"""Hallazgos de la revisión independiente de las pruebas, convertidos en pruebas permanentes.

Cubre: la garantía «nada se guarda sin aprobación» en la propia herramienta, reintentos y
escrituras parciales, el autenticador real de Supabase, runs huérfanos y casos límite de
autorización de la API.
"""

from __future__ import annotations

import importlib
import json

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from src.agent import furniture_tools as ft
from src.agent.registry import registry
from src.api import create_app

from test_api_furniture import AUTH, DESIGNER, OTHER, RID, RUN, Store, Temporal, authenticator, build
from test_furniture_tools import BUDGET, DESIGN, SVG, Recorder


def _propose(**over):
    return registry.dispatch(
        "propose_design", {"request_id": RID, "svg": SVG, "design": DESIGN, "budget": BUDGET, **over}
    )


# ── La herramienta no guarda sin aprobación ───────────────────────────────


@pytest.mark.parametrize("missing", [{"run": False}, {"approval": False}])
def test_nothing_is_saved_without_a_designer_approval(monkeypatch, missing) -> None:
    rec = Recorder(**missing)
    monkeypatch.setattr(ft, "request", rec)
    result = _propose()
    assert "error" in result and "approval" in result["error"]
    assert rec.writes() == []


def test_only_approved_decisions_are_asked_for(monkeypatch) -> None:
    rec = Recorder()
    monkeypatch.setattr(ft, "request", rec)
    _propose()
    asked = [p for m, p, _ in rec.calls if p.startswith("agent_approvals?")]
    assert asked and all("status=eq.approved" in p and "tool_name=eq.propose_design" in p for p in asked)


def test_a_retry_reports_the_version_that_was_really_saved(monkeypatch) -> None:
    # El primer intento guardó la v1; en el reintento «latest» ya la cuenta.
    rec = Recorder(latest=[{"version": 1}], saved={"version": 1})
    monkeypatch.setattr(ft, "request", rec)
    assert _propose()["version"] == 1


def test_a_failing_budget_write_removes_the_sketch_and_tells_the_model(monkeypatch) -> None:
    rec = Recorder(fail_budget=True)
    monkeypatch.setattr(ft, "request", rec)
    result = _propose()
    assert "error" in result
    sketch_id = next(d["id"] for m, p, d in rec.calls if p.startswith("sketches?on_conflict"))
    assert ("DELETE", f"sketches?id=eq.{sketch_id}") in rec.writes()
    assert not any(m == "PATCH" for m, _ in rec.writes())  # la petición no pasa a «propuesta lista»


def test_an_absurd_budget_line_is_refused_before_touching_the_database(monkeypatch) -> None:
    rec = Recorder()
    monkeypatch.setattr(ft, "request", rec)
    huge = {**BUDGET, "items": [{"concept": "Tornillería", "quantity": 1e7, "unit": "ud", "unit_price": 1e7}]}
    result = _propose(budget=huge)
    assert "error" in result and rec.writes() == []


# ── API: fallos de infraestructura y autorización ─────────────────────────


def test_a_decision_for_an_unknown_run_is_a_404_and_never_signals() -> None:
    client, temporal, store = build()
    store.run_rows = {}
    response = client.post(f"/agent/runs/{RUN}/decisions", json={"tool_call_id": "t", "approved": True}, headers=AUTH)
    assert response.status_code == 404 and temporal.signals == []


def test_if_temporal_is_down_the_run_is_closed_as_failed_and_does_not_block_the_request() -> None:
    temporal, store = Temporal(fail_start=True), Store()
    app = create_app(
        temporal_client=lambda: temporal, store=store, authenticator=authenticator(),
        protected_agents={"furniture_designer"},
    )
    response = TestClient(app).post("/furniture/runs", json={"quote_request_id": RID}, headers=AUTH)
    assert response.status_code == 503
    assert len(store.failed) == 1 and "temporal unavailable" in store.failed[0][1]


def test_reading_someone_elses_protected_run_is_a_403() -> None:
    client, _, _ = build(Store(assigned_to=OTHER))
    assert client.get(f"/agent/runs/{RUN}", headers=AUTH).status_code == 403


def test_an_admin_may_decide_on_a_run_that_is_not_theirs() -> None:
    client, temporal, _ = build(Store(assigned_to=OTHER), role="admin")
    response = client.post(f"/agent/runs/{RUN}/decisions", json={"tool_call_id": "t", "approved": True}, headers=AUTH)
    assert response.status_code == 204 and len(temporal.signals) == 1


def test_a_protected_run_without_a_request_is_refused_to_a_non_admin() -> None:
    client, temporal, store = build()
    store.run_rows[RUN] = {"id": RUN, "agent": "furniture_designer", "quote_request_id": None}
    response = client.post(f"/agent/runs/{RUN}/decisions", json={"tool_call_id": "t", "approved": True}, headers=AUTH)
    assert response.status_code == 403 and temporal.signals == []


def test_the_furniture_agent_stays_protected_even_with_an_empty_environment_list(monkeypatch) -> None:
    import src.api as api_module

    monkeypatch.setenv("AGENT_API_PROTECTED_AGENTS", "")
    try:
        assert "furniture_designer" in importlib.reload(api_module).PROTECTED_AGENTS
    finally:
        monkeypatch.delenv("AGENT_API_PROTECTED_AGENTS", raising=False)
        importlib.reload(api_module)


# ── El autenticador real (Supabase) ───────────────────────────────────────


class _Resp:
    def __init__(self, body: bytes):
        self.body = body

    def read(self):
        return self.body

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


def _auth(monkeypatch, *, user=None, role=None, http_error=False):
    from urllib.error import HTTPError

    import src.api as api_module

    def fake_urlopen(req, timeout=0):
        if http_error:
            raise HTTPError("http://x", 401, "no", {}, None)
        return _Resp(json.dumps({"id": user}).encode())

    monkeypatch.setattr(api_module, "urlopen", fake_urlopen)
    monkeypatch.setattr(api_module, "request", lambda *a, **k: [{"role": role}] if role else [])
    return api_module.supabase_authenticator


@pytest.mark.parametrize("header", [None, "", "Basic abc", "Bearer"])
def test_the_real_authenticator_needs_a_bearer_token(monkeypatch, header) -> None:
    with pytest.raises(HTTPException) as exc:
        _auth(monkeypatch)(header)
    assert exc.value.status_code == 401


def test_the_real_authenticator_rejects_an_invalid_session(monkeypatch) -> None:
    with pytest.raises(HTTPException) as exc:
        _auth(monkeypatch, http_error=True)("Bearer x")
    assert exc.value.status_code == 401


@pytest.mark.parametrize("user", [None, "no-es-uuid", "1; drop table"])
def test_the_real_authenticator_rejects_a_malformed_user_id(monkeypatch, user) -> None:
    with pytest.raises(HTTPException) as exc:
        _auth(monkeypatch, user=user, role="designer")("Bearer x")
    assert exc.value.status_code == 401


@pytest.mark.parametrize("role", ["customer", "staff", None])
def test_only_designers_and_admins_pass_the_real_authenticator(monkeypatch, role) -> None:
    with pytest.raises(HTTPException) as exc:
        _auth(monkeypatch, user=DESIGNER, role=role)("Bearer x")
    assert exc.value.status_code == 403


@pytest.mark.parametrize("role", ["designer", "admin"])
def test_designers_and_admins_are_accepted(monkeypatch, role) -> None:
    principal = _auth(monkeypatch, user=DESIGNER, role=role)("Bearer x")
    assert principal.user_id == DESIGNER and principal.role == role
