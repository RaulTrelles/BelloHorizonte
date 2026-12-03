# Plan de Expansión v2 — Gestión Integral de Asociación Bello Horizonte

> **Garantía de Cero Impacto a Producción (`1.0.1` en revisión en Google Play)**
> Todos los cambios están diseñados bajo el patrón **estrictamente aditivo (Expand-Only)**:
> - **NO** se eliminan ni renombran tablas, columnas, RPCs ni Edge Functions existentes (`profiles`, `memberships`, `alerts`, `alert_acks`, `meetings`, `minutes`, `dispatch-panic-alert`).
> - Todo el desarrollo se trabajará en una **rama Git aislada** (`feature/gestion-asociacion-v2`).
> - **NO** se aplicará ninguna migración a Supabase producción, **NO** se desplegará en Vercel y **NO** se publicará nueva versión en Google Play hasta aprobación explícita (una vez aprobada la `1.0.1` actual).

---

## 1. Decisiones Confirmadas (Reglas de Negocio)

1. **Directorio de Vecinos (Ley N.° 29733)**:
   - Visible para **todos los socios activos** de la cuadra/asociación.
   - Campos visibles en el listado general: **únicamente `Nombre completo` + `Cargo`** (si tiene cargo directivo: *Presidenta*, *Tesorera*, *Secretaria*, *Suplente*, *Administrador*; de lo contrario se muestra **`Vecino`**).
   - **Privacidad**: NO se expone dirección/lote, celular, correo ni `fcm_token` a otros vecinos en el directorio.
   - **Registro y Retiro**: cada vecino se registra por sí mismo con código y es aceptado por el Administrador (`admin`) / Presidenta (`presidente`). **Únicamente la Presidenta y el Superadministrador (`admin`) pueden retirar vecinos** (baja lógica auditada con motivo).
2. **Estado de Cuenta y Recaudación por Proyecto**:
   - Cada vecino ve **únicamente su propio Estado de Cuenta** (cuotas pagadas, pendientes, multas aprobadas y saldo total en `S/`).
   - Todos los vecinos pueden ver el **avance físico y avance de recaudación por cada proyecto** (agua, luz, pistas, trámites), alimentado y registrado **exclusivamente por la Tesorera** (y `admin`), sin exponer deudas individuales de otros vecinos.
   - La **Presidenta** tiene acceso de **solo lectura** en tesorería (ve balance, recaudación y deudores, pero **no puede cobrar ni registrar pagos** — bloqueado por RLS en PostgreSQL).
3. **Aprobación de Actas (Configurable por Superadmin)**:
   - Las actas admiten aprobación de **Presidenta, Secretaria y Tesorera** (`aprobada_presidente_*`, `aprobada_secretario_*`, `aprobada_tesorero_*`).
   - **Administración inicial**: por ahora, el **Superadministrador (`admin`)** administra qué roles de aprobación son requeridos para el grupo y puede gestionar/completar la aprobación oficial mientras la directiva adopta el flujo.
   - Una vez aprobada, el acta se almacena en PDF oficial y se distribuye a los socios.

---

## 2. Matriz de Roles y Permisos (6 Roles)

Se amplía `public.memberships.rol` de forma retrocompatible agregando `'tesorero'` y `'suplente'` sin alterar los 4 roles existentes:
`('admin', 'presidente', 'tesorero', 'secretario', 'suplente', 'miembro')`.

| Capacidad / Módulo | Superadmin (`admin`) | Presidenta (`presidente`) | Tesorera (`tesorero`) | Secretaria (`secretario`) | Suplente (`suplente`) | Vecino (`miembro`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Registrarse con código** | — | — | — | — | — | Autoregistro |
| **Aprobar nuevos vecinos** | ✅ Sí | ✅ Sí | ❌ No | ❌ No | ❌ No | ❌ No |
| **Retirar vecinos (baja lógica)** | ✅ Sí | ✅ Sí | ❌ No | ❌ No | ❌ No | ❌ No |
| **Asignar roles y configurar actas** | ✅ Sí | ❌ No | ❌ No | ❌ No | ❌ No | ❌ No |
| **Ver Directorio (`Nombre + Cargo/Vecino`)** | ✅ Todos | ✅ Todos | ✅ Todos | ✅ Todos | ✅ Todos | ✅ Activos |
| **Convocar reuniones** | ✅ Sí | ✅ Sí | ❌ No | ❌ No | ❌ No | ❌ No |
| **Asistencia / Grabación / Borrador acta** | ✅ Sí | ✅ Sí | 👁️ Ver | ✅ Sí | 👁️ Ver | 👁️ Ver |
| **Aprobar actas oficiales (PDF)** | ✅ Administra | ✅ Sí | ✅ Sí | ✅ Sí | 👁️ Ver | 👁️ Ver |
| **Gestionar Proyectos y Trámites** | ✅ Sí | ✅ Sí | ✅ Recaudación | ✅ Actas | 👁️ Ver | 👁️ Ver avance |
| **Crear cuotas y registrar pagos** | ✅ Sí | ❌ **Solo ver** | ✅ **Sí (exclusivo)** | ❌ No | ❌ No | ❌ No |
| **Registrar avance de recaudación x proyecto** | ✅ Sí | ❌ **Solo ver** | ✅ **Sí (exclusivo)** | ❌ No | ❌ No | 👁️ Ver avance |
| **Ver morosidad y balance general** | ✅ Sí | ✅ **Solo ver** | ✅ Sí | ❌ No | ❌ No | ❌ Solo su cuenta |
| **Proponer multas por inasistencia** | ✅ Sí | ❌ No | ✅ **Sí** | ❌ No | ❌ No | ❌ No |
| **Aprobar / Exonerar multas** | ✅ Sí | ✅ **Sí** | ❌ No | ❌ No | ❌ No | ❌ No |
| **Ver su propio Estado de Cuenta** | ✅ Sí | ✅ Sí | ✅ Sí | ✅ Sí | ✅ Sí | ✅ Sí |

---

## 3. Arquitectura de Cambios en Base de Datos (Migración Aditiva)

Migración única: `supabase/migrations/20261128000100_association_governance_treasury_projects.sql` (**100 % Expand-Only**, sin romper ninguna tabla/columna/RPC existente).

### A. Ampliación retrocompatible de `memberships` y `groups`
- `memberships.rol`: ampliar `CHECK` a `('admin', 'presidente', 'tesorero', 'secretario', 'suplente', 'miembro')`.
- `memberships.estado`: ampliar `CHECK` a `('pendiente', 'activo', 'suspendido', 'retirado')`.
- Columnas opcionales en `memberships`: `retirado_at timestamptz`, `retirado_por uuid`, `motivo_retiro text`.
- Columna de configuración en `groups`: `actas_roles_aprobacion text[] NOT NULL DEFAULT ARRAY['presidente','secretario','tesorero']` (editable solo por `admin`).
- **RPCs**:
  - `get_group_directory(p_group_id)` *(todos los socios activos)* → devuelve únicamente `(membership_id, user_id, nombre, rol, etiqueta_rol)` donde `etiqueta_rol` es el cargo directivo o `'Vecino'`.
  - `remove_group_member(p_membership_id, p_motivo)` *(exclusivo `admin` y `presidente`)* → baja lógica auditada (`estado = 'retirado'`), impidiendo retirar al último `admin`.
  - `update_member_role(p_membership_id, p_new_role)` *(exclusivo `admin`)*.

### B. Proyectos y Avance de la Asociación (Agua, Luz, Pistas, Trámites)
1. **`public.projects`**:
   - `id`, `group_id`, `titulo`, `categoria` (`agua`, `luz`, `pistas`, `seguridad`, `legal`, `infraestructura`, `otro`), `descripcion`, `estado` (`propuesta`, `aprobado`, `en_tramite`, `en_ejecucion`, `concluido`, `cancelado`), `avance_porcentaje` (`0..100`), `meta_recaudacion` (`numeric(12,2)`), `monto_recaudado_manual` (`numeric(12,2)` — **actualizable solo por `tesorero`/`admin`**), `meeting_id`, `minute_id`, `responsable_id`, `created_by`, `created_at`, `updated_at`.
2. **`public.project_milestones`** *(Hitos, acuerdos y trámites)*:
   - `id`, `project_id`, `titulo`, `entidad` *(Sedapal, Luz del Sur, Municipalidad, SUNARP, etc.)*, `numero_expediente`, `estado` (`pendiente`, `en_tramite`, `observado`, `completado`), `fecha_objetivo`, `fecha_completado`, `observaciones`, `documento_url`, `created_by`, `updated_at`.
- **Vista / RPC pública para socios**: `get_group_projects_progress(p_group_id)` → devuelve avance físico (`%`), hitos/trámites y **avance de recaudación por proyecto** (`recaudado_cuotas + monto_recaudado_manual` vs `meta_recaudacion`) sin exponer deudas individuales.

### C. Tesorería, Cuotas y Estado de Cuenta Individual
3. **`public.fee_concepts`**:
   - `id`, `group_id`, `project_id` *(opcional)*, `titulo`, `tipo` (`cuota_ordinaria`, `cuota_extraordinaria`, `cuota_proyecto`), `monto` (`numeric(10,2)`), `moneda` (`'PEN'`), `periodo`, `fecha_vencimiento`, `created_by`, `created_at`.
4. **`public.member_charges`**:
   - `id`, `group_id`, `user_id`, `tipo_origen` (`cuota`, `multa`), `fee_concept_id`, `fine_id`, `descripcion`, `monto_total`, `monto_pagado`, `estado` (`pendiente`, `parcial`, `pagado`, `exonerado`, `anulado`), `fecha_vencimiento`, `created_at`.
   - **RLS estricta**: cada vecino (`miembro`, `secretario`, `suplente`) solo hace `SELECT` donde `user_id = auth.uid()`. `tesorero`, `presidente` y `admin` pueden consultar todos los cargos del grupo; **solo `tesorero` y `admin` pueden escribir**.
5. **`public.payments`** *(Cobros — **INSERT/UPDATE/DELETE exclusivo `tesorero` y `admin`**; `presidente` solo `SELECT`)*:
   - `id`, `group_id`, `charge_id`, `user_id`, `monto`, `metodo` (`efectivo`, `yape`, `plin`, `transferencia`, `deposito`), `nro_operacion`, `recibo_numero`, `observacion`, `registrado_por`, `paid_at`.
   - **Trigger automático**: recalcula `member_charges.monto_pagado` y actualiza `estado` (`parcial` / `pagado`).
   - **RPCs**:
     - `generate_charges_for_concept(p_fee_concept_id)` *(Tesorera / Admin)*
     - `register_member_payment(...)` *(Tesorera / Admin — rechazado para Presidenta)*
     - `get_my_account_statement(p_group_id)` *(cualquier socio activo — solo su propia cuenta)*
     - `get_group_treasury_overview(p_group_id)` *(Tesorera, Presidenta y Admin)*

### D. Multas por Inasistencia y Triple Aprobación de Actas
6. **`public.attendance_fines`**:
   - `id`, `group_id`, `meeting_id`, `user_id`, `monto`, `motivo`, `estado` (`propuesta`, `aprobada`, `exonerada`, `rechazada`), `propuesta_por` *(tesorera)*, `aprobada_por` *(presidenta)*, `aprobada_at`, `charge_id`, `created_at`.
   - **RPCs**:
     - `propose_attendance_fines(p_meeting_id, p_monto, p_motivo)` *(Tesorera / Admin)* → genera multas en estado `propuesta` para inasistentes (`meeting_attendance.asistio = false`).
     - `review_attendance_fine(p_fine_id, p_decision, p_motivo)` *(Presidenta / Admin)* → si aprueba, crea automáticamente el cargo en `member_charges` y aparece en el Estado de Cuenta del vecino; si exonera, queda en `S/ 0.00`.
7. **Ajustes aditivos en `meetings` y `minutes`**:
   - `INSERT` en `meetings`: restringido a `presidente` y `admin`.
   - `minutes`: agregar columnas `aprobada_tesorero_por uuid`, `aprobada_tesorero_at timestamptz`.
   - Actualizar `confirm_minute_by_role(p_minute_id, p_as_role)` para soportar `presidente`, `secretario`, `tesorero` y gestión completa por `admin` según `groups.actas_roles_aprobacion`.

---

## 4. Pantallas y Módulos a Desarrollar

### Portal Web (`web/`)
1. **Directorio y Mantenimiento de Vecinos**: listado público para socios (`Nombre + Cargo/Vecino`), aprobación de solicitudes, asignación de los 6 roles (`admin`) y botón **«Retirar vecino»** con motivo (`admin` y `presidente`).
2. **Proyectos y Avance de la Asociación**: CRUD de proyectos (Agua, Luz, Pistas, Trámites), hitos/expedientes, barra de progreso y registro de avance de recaudación por proyecto (Tesorera).
3. **Tesorería y Estado de Cuenta**:
   - Vista **Socio**: **Mi Estado de Cuenta** (cuotas, multas aprobadas, historial de pagos, saldo pendiente).
   - Vista **Tesorera**: crear cuotas, asignar masivamente, registrar pagos (`Yape`/`Plin`/`Efectivo`/`Transferencia`), proponer multas por inasistencia y actualizar recaudación de proyectos.
   - Vista **Presidenta**: panel **Solo Lectura** de caja/morosidad + bandeja para **Aprobar / Exonerar multas** + **Convocar reuniones** + **Aprobar actas**.
4. **Configuración de Actas (Superadmin)**: selección de roles aprobadores (`presidente`, `secretario`, `tesorero`) y flujo de triple confirmación + PDF oficial.

### App Android (`android-app/` — para futura `v1.1.0`, sin afectar `1.0.1`)
1. **Directorio de Vecinos** (`Nombre + Cargo/Vecino`; acciones de aprobar/retirar solo para Presidenta/Admin).
2. **Proyectos y Avance** (obras, trámites y avance de recaudación por proyecto).
3. **Mi Estado de Cuenta** (cada vecino ve únicamente su estado de cuenta).
4. **Accesos directivos según rol** (Tesorera: cobros y multas propuestas; Presidenta: aprobar multas, retirar vecinos, solo lectura tesorería).

---

## 5. Fases de Ejecución (Agent Harness — Rama Aislada, Sin Publicar)

| Fase | Entregable | Agentes | Impacto en Producción |
| :---: | :--- | :--- | :---: |
| **Fase A** | Crear rama `feature/gestion-asociacion-v2` + Migración SQL aditiva completa (`roles`, `projects`, `project_milestones`, `fee_concepts`, `member_charges`, `payments`, `attendance_fines`, RLS y RPCs) + tests SQL/RLS | `database-engineer`, `qa-engineer` | **Ninguno** (solo local) |
| **Fase B** | Portal Web (`web/`): Directorio/Retiro de vecinos, Proyectos/Trámites, Tesorería (Tesorera cobra / Presidenta solo ve), Multas y Actas | `frontend-developer`, `backend-developer` | **Ninguno** (local, sin deploy) |
| **Fase C** | App Android (`android-app/`): Directorio, Proyectos, Mi Estado de Cuenta y controles por rol + tests Jest | `android-developer`, `qa-engineer` | **Ninguno** (sin subir a Play Store) |
| **Fase D** | Auditoría independiente de seguridad, RLS (verificar bloqueo de cobro a Presidenta) y Ley 29733 | `code-reviewer` | **Ninguno** |
| **Fase E** | *(Solo tras aprobación explícita y cuando `1.0.1` esté publicada)* Aplicar migración en Supabase, desplegar Web en Vercel y compilar `v1.1.0` | `devops-engineer` + Aprobación humana | Controlado |
