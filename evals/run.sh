#!/usr/bin/env bash
# Ejecuta la suite DeepEval en Docker contra el stack local (Supabase + agente).
# Uso: ./evals/run.sh [argumentos de pytest]   (EVAL_REUSE=1 reutiliza la última ejecución)
# Requisitos: stack levantado (start-local.ps1) con AGENT_PROVIDER=litellm y .env con LITELLM_*.
set -euo pipefail
cd "$(dirname "$0")/.."
ANON=$(supabase status -o env 2>/dev/null | grep '^ANON_KEY=' | cut -d= -f2- | tr -d '"')
[ -n "$ANON" ] || { echo "No se pudo leer la clave anon: ¿está Supabase arrancado?" >&2; exit 1; }
docker build -q -t muebles-evals evals >/dev/null
mkdir -p evals/results
docker run --rm \
  --env-file .env \
  -e SUPABASE_URL=http://host.docker.internal:54321 -e SUPABASE_ANON_KEY="$ANON" \
  -e AGENT_API_URL=http://host.docker.internal:8000 \
  -e EVAL_REUSE="${EVAL_REUSE:-0}" -e EVAL_WORKERS="${EVAL_WORKERS:-3}" \
  -v "$(pwd -W 2>/dev/null || pwd)/evals/results:/evals/results" \
  muebles-evals "$@"
