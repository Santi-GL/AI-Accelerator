"""The HTTP surface for agent runs.

Small on purpose. It does three things: start a run, relay a human decision to a
running workflow, and read a run back. Everything else the browser needs it reads
straight from Supabase, which it can already do.

ONE RULE WORTH STATING: THIS SERVICE DOES NOT RECORD DECISIONS. It signals the
workflow, and the workflow records the outcome after the signal is durably in
history. Writing it here as well would mean two writers for one fact, and a
crash between them would leave the database claiming something the run never saw.

PROTECTED AGENTS. The template has no authentication, which is fine for a demo
agent and not for one that writes customer data. Agents named in
`AGENT_API_PROTECTED_AGENTS` (default: furniture_designer) can only be started
through their own endpoint and only be read or decided by a signed-in designer or
admin; the rest of the API behaves exactly as before. See ADR-0001.

Runs on the worker image as a separate compose service:

    uvicorn src.api:app --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import json
import os
import re
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Protocol
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator
from temporalio.client import Client

from .activities.client import request
from .agent import tools as _agent_tools  # noqa: F401 — importing registers the tools
from .agent.config import DEFAULT_AGENTS_DIR, ConfigError, load_agent_config
from .agent.contracts import AgentRunRequest, ToolDecision
from .config import settings
from .workflows.agent.agent_workflow import AgentWorkflow

# Local development serves the frontend from Vite on 3000. A deployment narrows
# this to its own origin; a wildcard here would be a standing invitation.
ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.environ.get(
        "AGENT_API_ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"
    ).split(",")
    if origin.strip()
]

FURNITURE_AGENT = "furniture_designer"
# The furniture agent writes customer-facing data: it is protected even if the environment
# variable is empty or forgets it. The variable can only ADD agents to the list.
PROTECTED_AGENTS = {
    name.strip()
    for name in os.environ.get("AGENT_API_PROTECTED_AGENTS", FURNITURE_AGENT).split(",")
    if name.strip()
} | {FURNITURE_AGENT}
TEAM_ROLES = {"designer", "admin"}
MAX_RUNS_PER_REQUEST = 10
_UUID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")


@dataclass
class Principal:
    user_id: str
    role: str


class StartRunBody(BaseModel):
    agent: str = Field(min_length=1)
    question: str = Field(min_length=1)

    @field_validator("agent", "question")
    @classmethod
    def not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("must not be blank")
        return value.strip()


class DecisionBody(BaseModel):
    tool_call_id: str = Field(min_length=1)
    approved: bool
    decided_by: str = "unknown"
    comment: str | None = Field(default=None, max_length=2000)


class FurnitureRunBody(BaseModel):
    quote_request_id: str
    instructions: str | None = Field(default=None, max_length=2000)

    @field_validator("quote_request_id")
    @classmethod
    def is_uuid(cls, value: str) -> str:
        if not _UUID.match(value):
            raise ValueError("must be a UUID")
        return value


class RunStore(Protocol):
    def create_run(
        self, run_id: str, agent: str, question: str, workflow_id: str,
        quote_request_id: str | None = None, instructions: str | None = None,
    ) -> None: ...
    def get_run(self, run_id: str) -> dict[str, Any] | None: ...
    def fail_run(self, run_id: str, error: str) -> None: ...
    def get_quote_request(self, quote_request_id: str) -> dict[str, Any] | None: ...
    def runs_for_request(self, quote_request_id: str) -> list[dict[str, Any]]: ...


class SupabaseRunStore:
    """The run row, written with the service-role key before the workflow starts."""

    def create_run(
        self, run_id: str, agent: str, question: str, workflow_id: str,
        quote_request_id: str | None = None, instructions: str | None = None,
    ) -> None:
        row: dict[str, Any] = {
            "id": run_id,
            "agent": agent,
            "question": question,
            "workflow_id": workflow_id,
            "status": "running",
        }
        if quote_request_id:
            row["quote_request_id"] = quote_request_id
        if instructions and instructions.strip():
            row["instructions"] = instructions.strip()
        request("agent_runs", row, prefer="return=minimal")

    def get_run(self, run_id: str) -> dict[str, Any] | None:
        rows = request(f"agent_runs?id=eq.{run_id}&select=*", method="GET") or []
        return rows[0] if rows else None

    def fail_run(self, run_id: str, error: str) -> None:
        request(
            f"agent_runs?id=eq.{run_id}", {"status": "failed", "error": error[:500]},
            method="PATCH", prefer="return=minimal",
        )

    def get_quote_request(self, quote_request_id: str) -> dict[str, Any] | None:
        rows = request(
            f"quote_requests?id=eq.{quote_request_id}&select=id,assigned_to,status", method="GET"
        ) or []
        return rows[0] if rows else None

    def runs_for_request(self, quote_request_id: str) -> list[dict[str, Any]]:
        return request(
            f"agent_runs?quote_request_id=eq.{quote_request_id}&select=id,status", method="GET"
        ) or []


def supabase_authenticator(authorization: str | None) -> Principal:
    """Resolve a Supabase access token to a designer or admin, or raise 401/403."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Sign in first.")
    token = authorization.split(" ", 1)[1].strip()
    req = Request(
        settings.supabase_url.rstrip("/") + "/auth/v1/user",
        headers={"apikey": settings.supabase_service_role_key, "Authorization": f"Bearer {token}"},
    )
    try:
        with urlopen(req, timeout=10) as response:
            user_id = json.loads(response.read()).get("id")
    except (HTTPError, URLError, TimeoutError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired session.") from exc
    if not user_id or not _UUID.match(str(user_id)):
        raise HTTPException(status_code=401, detail="Invalid or expired session.")
    rows = request(f"profiles?id=eq.{user_id}&select=role", method="GET") or []
    role = rows[0].get("role") if rows else None
    if role not in TEAM_ROLES:
        raise HTTPException(status_code=403, detail="A designer or admin role is required.")
    return Principal(user_id=str(user_id), role=str(role))


def furniture_question(quote_request_id: str, instructions: str | None) -> str:
    question = f"Prepare a design proposal for quote request {quote_request_id}."
    if instructions and instructions.strip():
        question += f"\n\n<designer_instructions>\n{instructions.strip()}\n</designer_instructions>"
    return question


def create_app(
    *,
    temporal_client: Callable[[], Any] | None = None,
    store: RunStore | None = None,
    agents_dir: Path | str | None = None,
    authenticator: Callable[[str | None], Principal] | None = None,
    protected_agents: set[str] | None = None,
) -> FastAPI:
    """Build the app with its dependencies injected, so tests need no server."""
    app = FastAPI(title="Agent API", version="1.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=ALLOWED_ORIGINS,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["*"],
    )

    run_store = store if store is not None else SupabaseRunStore()
    directory = Path(agents_dir) if agents_dir else DEFAULT_AGENTS_DIR
    authenticate = authenticator if authenticator is not None else supabase_authenticator
    protected = PROTECTED_AGENTS if protected_agents is None else protected_agents

    async def get_client() -> Any:
        if temporal_client is not None:
            return temporal_client()
        return await Client.connect(
            settings.temporal_address, namespace=settings.temporal_namespace
        )

    def check_owner(principal: Principal, run: dict[str, Any]) -> None:
        """A non-admin may act only on runs for requests assigned to them."""
        if principal.role == "admin":
            return
        qr_id = run.get("quote_request_id")
        qr = run_store.get_quote_request(qr_id) if qr_id else None
        if qr is None or qr.get("assigned_to") != principal.user_id:
            raise HTTPException(status_code=403, detail="This request is not assigned to you.")

    async def launch(
        agent: str, question: str, quote_request_id: str | None = None, instructions: str | None = None
    ) -> dict[str, str]:
        run_id = str(uuid.uuid4())
        workflow_id = f"agent-{run_id}"

        # The row first: the workflow's first act is to write a transcript entry
        # against it, and a message with no run would be an orphan.
        try:
            if quote_request_id:
                run_store.create_run(
                    run_id, agent, question, workflow_id,
                    quote_request_id=quote_request_id, instructions=instructions,
                )
            else:
                run_store.create_run(run_id, agent, question, workflow_id)
        except Exception as exc:  # noqa: BLE001
            # The unique index allows one active run per request: a second click that raced the
            # check above lands here as a database conflict.
            if quote_request_id and "409" in str(exc):
                raise HTTPException(
                    status_code=409, detail="The agent is already working on this request."
                ) from exc
            raise

        try:
            client = await get_client()
            await client.start_workflow(
                AgentWorkflow.run,
                AgentRunRequest(run_id=run_id, agent=agent, question=question),
                id=workflow_id,
                task_queue=settings.temporal_task_queue,
            )
        except Exception as exc:  # noqa: BLE001
            # Without this the row would stay 'running' and block the request forever.
            try:
                run_store.fail_run(run_id, f"No se pudo iniciar el flujo de trabajo: {exc}")
            except Exception:  # noqa: BLE001
                pass
            raise HTTPException(status_code=503, detail="The agent could not be started. Try again.") from exc
        return {"run_id": run_id, "workflow_id": workflow_id}

    @app.get("/agent/agents")
    def list_agents() -> dict[str, list[str]]:
        """Which agents this deployment has, so the UI need not hardcode them."""
        if not directory.is_dir():
            return {"agents": []}
        return {"agents": sorted(p.stem for p in directory.glob("*.yaml") if p.stem not in protected)}

    @app.post("/agent/runs", status_code=202)
    async def start_run(body: StartRunBody) -> dict[str, str]:
        if body.agent in protected:
            raise HTTPException(
                status_code=403, detail=f'Agent "{body.agent}" is started from its own endpoint.'
            )
        # Validated here so a typo is a 404 the user can read, rather than a
        # workflow that starts and immediately fails.
        try:
            load_agent_config(body.agent, agents_dir=directory)
        except ConfigError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return await launch(body.agent, body.question)

    @app.post("/furniture/runs", status_code=202)
    async def start_furniture_run(
        body: FurnitureRunBody, authorization: str | None = Header(default=None)
    ) -> dict[str, str]:
        principal = authenticate(authorization)
        qr = run_store.get_quote_request(body.quote_request_id)
        if qr is None:
            raise HTTPException(status_code=404, detail="Quote request not found.")
        if principal.role != "admin" and qr.get("assigned_to") != principal.user_id:
            raise HTTPException(status_code=403, detail="This request is not assigned to you.")

        runs = run_store.runs_for_request(body.quote_request_id)
        if any(r.get("status") in ("running", "awaiting_approval") for r in runs):
            raise HTTPException(status_code=409, detail="The agent is already working on this request.")
        if len(runs) >= MAX_RUNS_PER_REQUEST:
            raise HTTPException(status_code=429, detail="Run limit reached for this request.")

        try:
            load_agent_config(FURNITURE_AGENT, agents_dir=directory)
        except ConfigError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return await launch(
            FURNITURE_AGENT,
            furniture_question(body.quote_request_id, body.instructions),
            quote_request_id=body.quote_request_id,
            instructions=body.instructions,
        )

    @app.post("/agent/runs/{run_id}/decisions", status_code=204)
    async def decide(
        run_id: str, body: DecisionBody, authorization: str | None = Header(default=None)
    ) -> None:
        decided_by = body.decided_by
        run = run_store.get_run(run_id)
        if run is None:
            # Never signal a workflow for a run we cannot classify: it could be a protected one.
            raise HTTPException(status_code=404, detail=f"No agent run {run_id}")
        if run.get("agent") in protected:
            principal = authenticate(authorization)
            check_owner(principal, run)
            # Who decided is taken from the session, never from the request body.
            decided_by = principal.user_id

        client = await get_client()
        handle = client.get_workflow_handle(f"agent-{run_id}")
        try:
            await handle.signal(
                AgentWorkflow.submit_tool_decision,
                ToolDecision(
                    tool_call_id=body.tool_call_id,
                    approved=body.approved,
                    decided_by=decided_by,
                    comment=(body.comment or "").strip() or None,
                ),
            )
        except Exception as exc:  # noqa: BLE001 — a finished or unknown run is a 404
            raise HTTPException(
                status_code=404,
                detail=f"No running agent workflow for run {run_id}: {exc}",
            ) from exc

    @app.get("/agent/runs/{run_id}")
    def read_run(run_id: str, authorization: str | None = Header(default=None)) -> dict[str, Any]:
        run = run_store.get_run(run_id)
        if run is None:
            raise HTTPException(status_code=404, detail=f"No agent run {run_id}")
        if run.get("agent") in protected:
            check_owner(authenticate(authorization), run)
        return run

    return app


app = create_app()
