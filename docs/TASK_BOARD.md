# Task Board — Asociación Bello Horizonte

> **Regla del Harness**: Ninguna tarea de desarrollo comienza sin un responsable único y criterios de aceptación claros. Mantener actualizado por `project-manager` y el Orquestador.

## Fase Harness — Entorno Multiagente y Diseño Unificado

| ID | Tarea | Responsable | Estado | Dependencias |
| :--- | :--- | :--- | :--- | :--- |
| BH-001 | Crear `AGENTS.md`, reglas (`.agents/rules/`), 9 agentes, skills, hooks y workflow | Orquestador | `DONE` | - |
| BH-002 | Unificar `plan_viabilidad.md` (v3.1) con Portal Web, Supabase y Harness en `docs/` y `.agents/` | `solution-architect` | `DONE` | BH-001 |
| BH-003 | Inicializar Git + `.gitignore` (protegiendo `.env`, `google-services.json`, `*.jks`, `.agents/logs/`) | `devops-engineer` | `DONE` | Aprobación usuario |

---

## Fase 0 — Prototipo Técnico Crítico (Alarma por Altavoz Android)

| ID | Tarea | Responsable | Estado | Dependencias |
| :--- | :--- | :--- | :--- | :--- |
| BH-010 | Crear proyecto base React Native + TypeScript (`android-app/`) con Firebase Messaging y Notifee | `android-developer` | `DONE` | BH-003 + datos Firebase |
| BH-011 | Implementar motor de alarma (`STREAM_ALARM` al máximo, `ForegroundService`, `FullScreenIntent`, `WakeLock`, restauración volumen) | `android-developer` | `DONE` | BH-010 |
| BH-012 | Probar entrega FCM `data-only` `high` en 2 teléfonos Android reales (volumen=0, silencio, pantalla bloqueada, app cerrada) | `qa-engineer` | `TODO` | BH-011 |

---

## Fase 1 — MVP (Supabase + App Android + Portal Web)

| ID | Tarea | Responsable | Estado | Dependencias |
| :--- | :--- | :--- | :--- | :--- |
| BH-020 | Crear migraciones SQL Supabase (`profiles`, `groups`, `memberships`, `alerts`, `alert_acks`, `association_info`, `announcements`) + políticas RLS + trigger cooldown 2 min | `database-engineer` | `DONE` | BH-012 + proyecto Supabase |
| BH-021 | Implementar Edge Functions (`dispatch-panic-alert` y `stop-panic-alert`) + Database Webhooks + limpieza tokens inválidos | `backend-developer` | `DONE` | BH-020 |
| BH-022 | Implementar 8 pantallas MVP en App Android (Unirse por código + Ley 29733, Pendiente, Principal 2s + semáforo permisos, Confirmación 5s, Alarma roja + 105 + "Estoy enterado" 10s, Historial, Admin 2 admins, Permisos guiados) | `android-developer` | `DONE` | BH-020, BH-021 |
| BH-023 | Implementar Portal Web en Vercel/Next.js (Info Asociación Bello Horizonte, comunicados, política de privacidad pública Ley 29733 y consola admin) | `frontend-developer` | `DONE` | BH-020 |
| BH-024 | Añadir botón gratuito "Compartir alerta por WhatsApp" (`wa.me`) y prueba local de alarma en App Android | `android-developer` | `DONE` | BH-022 |
| BH-025 | Ajustes UX/Roles Android: restringir "Probar alarma local" y "Simular alerta" solo a `admin`; menú superior unificado (Login / Permisos / Salir) | `android-developer` | `DONE` | BH-024 |
| BH-026 | Login dual (Correo + Google OAuth) en App Android y Portal Web vía Supabase Auth (`pe.bellohorizonte.alarma://auth-callback`) | `android-developer` + `frontend-developer` | `DONE` | Credenciales Google OAuth en Supabase |
| BH-027 | Crear RPC transaccional para eliminar una ficha del padrón solo si no tiene deudas/pagos ni historial que se borraría en cascada | `database-engineer` | `DONE` | BH-020, BH-050 |
| BH-028 | Unificar la lista de vecinos y padrón; ubicar altas/importación arriba y agregar edición/eliminación segura por fila | `frontend-developer` | `DONE` | BH-027 |
| BH-029 | Reemplazar diálogos nativos de vecinos/padrón por formularios del portal y explicar errores de RPC no disponible | `frontend-developer` | `DONE` | BH-028 |
| BH-080 | Aplicar en orden las 8 migraciones pendientes de Supabase y verificar historial/RLS | `database-engineer` | `DONE` | BH-020 + autorización del usuario |
| BH-081 | Separar Junta Directiva por Períodos en una opción/página propia del menú | `frontend-developer` | `DONE` | BH-080 |
| BH-082 | Crear mantenimiento separado de usuarios de la app para revocar/reactivar acceso, enviar enlace de recuperación y cambiar directamente la contraseña sin enviar correo, con autorización de administrador validada por Edge Function | `frontend-developer` + `backend-developer` | `IN_PROGRESS` | BH-080 |
| BH-083 | Retirar acceso de la membresía de app duplicada aparente y conservar su ficha del padrón, tras verificar la membresía exacta con una sesión administrativa | `frontend-developer` | `TODO` | Verificar identidad de la membresía |
| BH-084 | Dar más espacio a la lista de asistencia y quitar el contenedor tipo tabla con scroll interno | `frontend-developer` | `DONE` | - |
| BH-085 | Permitir vincular una cuenta activa con su ficha del padrón mediante el RPC existente, validando coincidencia de DNI y conservando asistencias/cargos | `frontend-developer` | `IN_PROGRESS` | BH-080 |
| BH-086 | Mostrar en el Directorio a todos los vecinos activos del padrón, con la Junta Directiva primero y el resto en orden alfabético, exponiendo solo los datos autorizados | `frontend-developer` + `database-engineer` | `IN_PROGRESS` | BH-080 |
| BH-087 | Permitir que miembros activos del grupo vean la asistencia del padrón por reunión (asistió, falta justificada o injustificada) y reflejarla en la impresión autenticada del acta; solo Tesorería/Presidencia/Admin la registra | `frontend-developer` + `database-engineer` | `IN_PROGRESS` | BH-080 |

---

## Fase 2 — Robustez, QA en 4 Marcas y Piloto

| ID | Tarea | Responsable | Estado | Dependencias |
| :--- | :--- | :--- | :--- | :--- |
| BH-030 | Ejecutar matriz QA en ≥ 4 marcas (Samsung, Xiaomi, Motorola, Honor/Huawei; Android 11–15): ≥ 90 % entrega < 10 s y 0 falsas alarmas accidentales | `qa-engineer` | `TODO` | BH-022, BH-023 |
| BH-031 | Auditoría independiente de seguridad (RLS, credenciales, Ley 29733, permisos Android) | `code-reviewer` | `TODO` | BH-030 |

---

## Fases 3 a 7 — Expansión y Publicación (Post-MVP)

| ID | Tarea | Responsable | Estado | Dependencias |
| :--- | :--- | :--- | :--- | :--- |
| BH-040 | Fase 3: WhatsApp Cloud API (Meta Business + plantilla Utility) y OTP opcional | `backend-developer` | `TODO` | BH-031 |
| BH-041 | Fase 4: Prueba cerrada Google Play (12 testers × 14 días), ficha y publicación | `devops-engineer` | `TODO` | BH-031 + Aprobación usuario |
| BH-050 | Fase 5: Módulo de Reuniones (convocatoria, recordatorios `pg_cron` en canal normal, asistencia) | `backend-developer` + `android-developer` | `DONE` | BH-041 |
| BH-060 | Fase 6: Actas manuales + PDF imprimible libro legalizado + SHA-256 + conformidades simples | `frontend-developer` + `android-developer` | `DONE` | BH-050 |
| BH-070 | Fase 7: Grabación con consentimiento/notificación visible + transcripción + borrador IA (Faster-Whisper VPS + DeepSeek-V3) | `android-developer` + `backend-developer` | `DONE` | BH-060 |
