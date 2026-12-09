<#
.SYNOPSIS
    Inicia el Backend (Supabase) y el Frontend (Next.js) de Asociación Bello Horizonte.
.DESCRIPTION
    Por defecto usa Supabase Cloud (según web/.env.local) e inicia Next.js en http://localhost:3000.
    Si se pasa -BackendMode local, levanta Supabase local (Docker + CLI) y las Edge Functions.
.EXAMPLE
    .\scripts\start-dev.ps1
.EXAMPLE
    .\scripts\start-dev.ps1 -BackendMode local -OpenBrowser
.EXAMPLE
    .\scripts\start-dev.ps1 -WithFunctions
#>
param(
    [ValidateSet("cloud", "local")]
    [string]$BackendMode = "cloud",
    [switch]$WithFunctions,
    [switch]$OpenBrowser
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$WebDir = Join-Path $RootDir "web"
$RootEnv = Join-Path $RootDir ".env.local"
$WebEnv = Join-Path $WebDir ".env.local"

Write-Host "====================================================" -ForegroundColor Cyan
Write-Host "  Asociación Bello Horizonte - Inicio Dev Fullstack " -ForegroundColor Cyan
Write-Host "====================================================" -ForegroundColor Cyan
Write-Host "Raíz del proyecto : $RootDir"
Write-Host "Modo Backend      : $BackendMode"
Write-Host ""

# 1. Verificar archivos .env.local
if (-not (Test-Path $WebEnv)) {
    if (Test-Path $RootEnv) {
        Write-Host "[ENV] Creando web\.env.local a partir de .env.local..." -ForegroundColor Yellow
        $allowedKeys = @(
            "NEXT_PUBLIC_SUPABASE_URL",
            "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
            "API_KEY_APIS_NET_PE"
        )
        $lines = Get-Content $RootEnv | Where-Object {
            $line = $_
            $allowedKeys | Where-Object { $line -match "^$_=" }
        }
        $lines | Set-Content -Path $WebEnv -Encoding UTF8
    } else {
        Write-Warning "No se encontró web\.env.local ni .env.local en la raíz."
    }
}

# 2. Backend
if ($BackendMode -eq "local") {
    Write-Host "[BACKEND] Verificando Supabase CLI / Docker local..." -ForegroundColor Green
    $supabaseCmd = Get-Command supabase -ErrorAction SilentlyContinue
    if ($supabaseCmd) {
        Push-Location $RootDir
        try {
            supabase start
        } finally {
            Pop-Location
        }
    } else {
        Write-Host "[BACKEND] Usando npx supabase start..." -ForegroundColor Yellow
        Push-Location $RootDir
        try {
            npx supabase start
        } finally {
            Pop-Location
        }
    }

    Write-Host "[BACKEND] Iniciando Edge Functions en nueva ventana..." -ForegroundColor Green
    $fnCmd = "Set-Location '$RootDir'; if (Test-Path '.env.local') { supabase functions serve --env-file .env.local } else { supabase functions serve }"
    Start-Process powershell -ArgumentList "-NoExit", "-Command", $fnCmd
} elseif ($WithFunctions) {
    Write-Host "[BACKEND] Iniciando Edge Functions locales conectadas a .env.local..." -ForegroundColor Green
    $fnCmd = "Set-Location '$RootDir'; supabase functions serve --env-file .env.local"
    Start-Process powershell -ArgumentList "-NoExit", "-Command", $fnCmd
} else {
    Write-Host "[BACKEND] Usando Supabase Cloud configurado en web\.env.local." -ForegroundColor Green
}

# 3. Frontend (Next.js)
if (-not (Test-Path (Join-Path $WebDir "node_modules"))) {
    Write-Host "[FRONTEND] Instalando dependencias en web/..." -ForegroundColor Yellow
    Push-Location $WebDir
    try {
        npm install
    } finally {
        Pop-Location
    }
}

if ($OpenBrowser) {
    Start-Job -ScriptBlock {
        Start-Sleep -Seconds 3
        Start-Process "http://localhost:3000"
    } | Out-Null
}

Write-Host "[FRONTEND] Iniciando Portal Web (Next.js) en http://localhost:3000 ..." -ForegroundColor Green
Write-Host "Presiona Ctrl+C para detener el servidor." -ForegroundColor DarkGray
Write-Host ""

Set-Location $WebDir
npm run dev
