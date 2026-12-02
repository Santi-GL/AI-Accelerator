"""The protected furniture endpoints: who may start, read and decide a run."""

from __future__ import annotations

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from src.api import Principal, create_app

RID = "11111111-2222-3333-4444-555555555555"
DESIGNER = "aaaaaaaa-0000-0000-0000-000000000001"
OTHER = "aaaaaaaa-0000-0000-0000-000000000002"
RUN = "99999999-0000-0000-0000-000000000009"


class Handle:
    def __init__(self, signals):
        self.signals = signals

    async def signal(self, name, arg=None):
        self.signals.append(arg)


class Temporal:
    def __init__(self, fail_start=False):
        self.started, self.signals, self.fail_start = [], [], fail_start

    async def start_workflow(self, workflow, arg, *, id, task_queue, **kw):
        if self.fail_start:
            raise RuntimeError("temporal unavailable")
        self.started.append(arg)
        return Handle(self.signals)

    def get_workflow_handle(self, workflow_id):
        return Handle(self.signals)


class Store:
    def __init__(self, assigned_to=DESIGNER, runs=None):
        self.created: list[dict] = []
        self.quote = {"id": RID, "assigned_to": assigned_to, "status": "in_design"}
        self.runs = runs or []
        self.run_rows = {RUN: {"id": RUN, "agent": "furniture_designer", "quote_request_id": RID}}

    def create_run(self, run_id, agent, question, workflow_id, quote_request_id=None, instructions=None):
        self.created.append(
            {"agent": agent, "question": question, "quote_request_id": quote_request_id, "instructions": instructions}
        )

    def fail_run(self, run_id, error):
        self.failed = getattr(self, "failed", []) + [(run_id, error)]

    def get_run(self, run_id):
        return self.run_rows.get(run_id)

    def get_quote_request(self, quote_request_id):
        return self.quote if quote_request_id == RID else None

    def runs_for_request(self, quote_request_id):
        return self.runs


def authenticator(role="designer", user_id=DESIGNER):
    def authenticate(authorization):
        if not authorization:
            raise HTTPException(status_code=401, detail="Sign in first.")
        return Principal(user_id=user_id, role=role)

    return authenticate


def build(store=None, role="designer", user_id=DESIGNER):
    temporal, store = Temporal(), store or Store()
    app = create_app(
        temporal_client=lambda: temporal,
        store=store,
        authenticator=authenticator(role, user_id),
        protected_agents={"furniture_designer"},
    )
    return TestClient(app), temporal, store


AUTH = {"Authorization": "Bearer token"}


def test_starting_without_a_session_is_a_401() -> None:
    client, temporal, _ = build()
    response = client.post("/furniture/runs", json={"quote_request_id": RID})
    assert response.status_code == 401 and temporal.started == []


def test_the_assigned_designer_starts_a_run_linked_to_the_request() -> None:
    client, temporal, store = build()
    response = client.post(
        "/furniture/runs", json={"quote_request_id": RID, "instructions": "Más ancho"}, headers=AUTH
    )
    assert response.status_code == 202
    assert store.created[0]["agent"] == "furniture_designer"
    assert store.created[0]["quote_request_id"] == RID
    assert RID in store.created[0]["question"] and "Más ancho" in store.created[0]["question"]
    assert store.created[0]["instructions"] == "Más ancho"  # también como dato estructurado
    assert len(temporal.started) == 1


def test_a_designer_cannot_start_a_run_on_someone_elses_request() -> None:
    client, temporal, _ = build(Store(assigned_to=OTHER))
    response = client.post("/furniture/runs", json={"quote_request_id": RID}, headers=AUTH)
    assert response.status_code == 403 and temporal.started == []


def test_an_admin_may_start_a_run_on_any_request() -> None:
    client, temporal, _ = build(Store(assigned_to=OTHER), role="admin")
    assert client.post("/furniture/runs", json={"quote_request_id": RID}, headers=AUTH).status_code == 202
    assert len(temporal.started) == 1


def test_an_unknown_request_is_a_404() -> None:
    client, _, _ = build()
    other = "00000000-0000-0000-0000-000000000000"
    assert client.post("/furniture/runs", json={"quote_request_id": other}, headers=AUTH).status_code == 404


def test_a_malformed_request_id_is_refused() -> None:
    client, _, _ = build()
    assert client.post("/furniture/runs", json={"quote_request_id": "1; drop"}, headers=AUTH).status_code == 422


def test_only_one_run_may_be_active_per_request() -> None:
    client, temporal, _ = build(Store(runs=[{"id": "r", "status": "awaiting_approval"}]))
    response = client.post("/furniture/runs", json={"quote_request_id": RID}, headers=AUTH)
    assert response.status_code == 409 and temporal.started == []


def test_the_run_limit_per_request_is_enforced() -> None:
    client, _, _ = build(Store(runs=[{"id": str(i), "status": "completed"} for i in range(10)]))
    assert client.post("/furniture/runs", json={"quote_request_id": RID}, headers=AUTH).status_code == 429


def test_a_protected_agent_cannot_be_started_from_the_generic_endpoint() -> None:
    client, temporal, _ = build()
    response = client.post("/agent/runs", json={"agent": "furniture_designer", "question": "x"})
    assert response.status_code == 403 and temporal.started == []


def test_a_decision_on_a_protected_run_needs_a_session() -> None:
    client, temporal, _ = build()
    response = client.post(f"/agent/runs/{RUN}/decisions", json={"tool_call_id": "t", "approved": True})
    assert response.status_code == 401 and temporal.signals == []


def test_a_decision_by_someone_not_assigned_is_refused() -> None:
    client, temporal, _ = build(Store(assigned_to=OTHER))
    response = client.post(
        f"/agent/runs/{RUN}/decisions", json={"tool_call_id": "t", "approved": True}, headers=AUTH
    )
    assert response.status_code == 403 and temporal.signals == []


def test_the_decider_is_the_session_user_and_the_comment_is_relayed() -> None:
    client, temporal, _ = build()
    response = client.post(
        f"/agent/runs/{RUN}/decisions",
        json={"tool_call_id": "t", "approved": False, "decided_by": "spoofed", "comment": " Más fondo "},
        headers=AUTH,
    )
    assert response.status_code == 204
    decision = temporal.signals[0]
    assert decision.decided_by == DESIGNER  # not "spoofed"
    assert decision.comment == "Más fondo" and decision.approved is False


def test_reading_a_protected_run_needs_a_session() -> None:
    client, _, _ = build()
    assert client.get(f"/agent/runs/{RUN}").status_code == 401
    assert client.get(f"/agent/runs/{RUN}", headers=AUTH).status_code == 200


def test_protected_agents_are_not_listed_as_generic_agents() -> None:
    client, _, _ = build()
    assert "furniture_designer" not in client.get("/agent/agents").json()["agents"]
