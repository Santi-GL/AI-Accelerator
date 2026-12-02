# Architecture overview

Stack (see `.github/factory.yml`): Vite + React frontend, Python Temporal worker, Supabase Postgres.

```mermaid
flowchart LR
  B[Browser :3000] --> F[frontend]
  B -->|/agent/runs| A[agent-api :8000]
  A --> T[Temporal :7234]
  T --> W[temporal-worker]
  W -->|PostgREST| S[Supabase :54321]
  W --> L[LiteLLM / fake provider]
  F --> S
```

- Agent loop: `temporal/src/` workflow; tools in `temporal/src/agent/tools.py`; agent configs in `temporal/agents/*.yaml`.
- Schema: `supabase/migrations/`, described in `DATABASE.md` and `Generalisable_schema.md`.
- Decisions go in `docs/adrs/`, feature specs in `docs/specs/`.
