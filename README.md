# Asociación Bello Horizonte — Portal Web + App Android (Alarma Vecinal)

Solución integral para la **Asociación Bello Horizonte** (Perú, `+51`):

1. **App Android (React Native + TypeScript + Notifee + FCM HTTP v1)**: Información de la asociación y **Botón de Pánico Comunitario ("Robo en la cuadra")** con sirena fuerte por altavoz (`STREAM_ALARM`) incluso con volumen bajo, silencio o pantalla bloqueada.
2. **Backend y Base de Datos (100% Supabase)**: PostgreSQL con Row Level Security (RLS), Auth, Realtime, Storage, Database Webhooks y Edge Functions.
3. **Portal Web (Next.js / Vercel)**: Información institucional, comunicados, política de privacidad pública (Ley 29733 / Google Play) y panel administrativo.

## Estructura del Repositorio

- [AGENTS.md](./AGENTS.md) — Orquestador y reglas del Agent Harness (Antigravity).
- `.agents/` — Perfiles de agentes especializados, reglas, skills, hooks de seguridad y workflows.
- `docs/` — Arquitectura ([ARCHITECTURE.md](./docs/ARCHITECTURE.md)), Base de Datos ([DATABASE.md](./docs/DATABASE.md)), Desarrollo ([DEVELOPMENT.md](./docs/DEVELOPMENT.md)), Operación del Harness ([HARNESS_OPERATIONS.md](./docs/HARNESS_OPERATIONS.md)) y Tablero de Tareas ([TASK_BOARD.md](./docs/TASK_BOARD.md)).
- [plan_viabilidad.md](./plan_viabilidad.md) — Plan de viabilidad v3.1 y hoja de ruta (Fases 0 a 7).

## Seguridad

## Acceso

revisor.play@bellohorizonte.pe
BelloHorizonte2026!

Las credenciales reales nunca se versionan. Copia los archivos `.env.example` a sus respectivos archivos `.env.local` (ignorados por Git) y completa las variables solo en tu equipo.

## Ejecución local: backend y frontend

Requisitos: Node.js/npm y Docker Desktop instalado y en ejecución. Ejecuta cada bloque en una terminal independiente desde PowerShell.

### 1. Iniciar Supabase local (base de datos y servicios backend)

```powershell
cd "C:\Desarrollo\fullstack\Bello Horizonte"
npx supabase start
npx supabase status
```

`supabase status` muestra la URL local y la clave pública que necesitarás para configurar el frontend. Supabase Studio estará disponible en `http://127.0.0.1:54323`.

### 2. Servir las Edge Functions

En una segunda terminal:

```powershell
cd "C:\Desarrollo\fullstack\Bello Horizonte"
npx supabase functions serve
```

### 3. Iniciar el frontend web

En una tercera terminal:

```powershell
cd "C:\Desarrollo\fullstack\Bello Horizonte\web"
npm install
Copy-Item .env.example .env.local
notepad .env.local
npm run dev
```

En `.env.local`, configura `NEXT_PUBLIC_SUPABASE_URL` como `http://127.0.0.1:54321` y `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` con la clave pública mostrada por `npx supabase status`. El portal estará disponible en `http://localhost:3000`.

Para detener Supabase local, ejecuta desde la raíz del repositorio:

```powershell
npx supabase stop
```
