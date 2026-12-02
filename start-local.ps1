# Arranca el stack local en Windows (equivalente a `make up`).
$ErrorActionPreference = 'Continue'  # los avisos de docker/supabase por stderr no deben parar el script
Set-Location -LiteralPath $PSScriptRoot

foreach ($cmd in 'docker','supabase') {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    Write-Host "Falta '$cmd'. Instala Docker Desktop y la CLI de Supabase (scoop install supabase)." -ForegroundColor Red
    exit 1
  }
}
cmd /c "docker info >nul 2>&1"
if ($LASTEXITCODE -ne 0) { Write-Host "Docker Desktop no esta arrancado. Abrelo y vuelve a ejecutar." -ForegroundColor Red; exit 1 }

Write-Host "1/3 Arrancando Supabase (migraciones + seed)..." -ForegroundColor Cyan
supabase start
if ($LASTEXITCODE -ne 0) { exit 1 }

Write-Host "2/3 Leyendo claves locales de Supabase..." -ForegroundColor Cyan
$st   = supabase status -o env
$anon = ($st | Select-String '^ANON_KEY="(.*)"').Matches[0].Groups[1].Value
$svc  = ($st | Select-String '^SERVICE_ROLE_KEY="(.*)"').Matches[0].Groups[1].Value
if (-not $anon -or -not $svc) { Write-Host "No se pudieron leer las claves de 'supabase status'." -ForegroundColor Red; exit 1 }
$env:SUPABASE_ANON_KEY = $anon
$env:SUPABASE_SERVICE_ROLE_KEY = $svc
$env:VITE_SUPABASE_ANON_KEY = $anon
# Agente sin credenciales de modelo si .env no define proveedor
if (-not (Select-String -Path .env -Pattern '^AGENT_PROVIDER=\S' -Quiet)) { $env:AGENT_PROVIDER = 'fake' }

Write-Host "3/3 Levantando Temporal, worker, agente y frontend..." -ForegroundColor Cyan
docker compose up -d --build --wait
if ($LASTEXITCODE -ne 0) { exit 1 }

Write-Host ""
Write-Host "Listo:" -ForegroundColor Green
Write-Host "  Frontend         http://localhost:3000"
Write-Host "  Agente           http://localhost:3000/agent"
Write-Host "  Supabase Studio  http://localhost:54323"
Write-Host "  Temporal UI      http://localhost:8080"
