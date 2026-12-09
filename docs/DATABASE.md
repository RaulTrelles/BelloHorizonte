# Diseño de Base de Datos (Supabase PostgreSQL + RLS) — Asociación Bello Horizonte

Modelo unificado que cubre el **MVP** (Alarma Vecinal + Portal de la Asociación Bello Horizonte) y deja listas las tablas de **Reuniones y Actas** (Fases 5–7) sin requerir rediseño.

---

## 1. Diagrama Entidad-Relación (Núcleo MVP + Portal Asociación)

```mermaid
erDiagram
    PROFILES ||--o{ MEMBERSHIPS : "pertenece"
    GROUPS ||--o{ MEMBERSHIPS : "agrupa"
    GROUPS ||--o{ ALERTS : "recibe"
    PROFILES ||--o{ ALERTS : "dispara"
    ALERTS ||--o{ ALERT_ACKS : "confirma"
    PROFILES ||--o{ ALERT_ACKS : "acusa"
    GROUPS ||--o| ASSOCIATION_INFO : "describe"
    GROUPS ||--o{ ANNOUNCEMENTS : "publica"
    PROFILES ||--o{ ANNOUNCEMENTS : "redacta"

    PROFILES {
        uuid id PK "FK a auth.users.id"
        text nombre
        text telefono "Formato +51XXXXXXXXX"
        text direccion_lote "Casa / lote opcional"
        text fcm_token "Token Android activo"
        text device_brand "Samsung, Xiaomi, etc."
        boolean consentimiento_datos "Ley 29733"
        timestamptz consentimiento_at
        timestamptz created_at
    }

    GROUPS {
        uuid id PK
        text nombre "Ej. Asociación Bello Horizonte"
        text codigo UK "Ej. CUADRA-4821"
        double precision lat
        double precision lng
        timestamptz created_at
    }

    MEMBERSHIPS {
        uuid id PK
        uuid group_id FK
        uuid user_id FK
        text rol "admin | presidente | secretario | miembro"
        text estado "pendiente | activo | suspendido"
        uuid aprobado_por FK
        timestamptz created_at
    }

    ALERTS {
        uuid id PK
        uuid group_id FK
        uuid user_id FK "Autor (siempre visible)"
        text tipo "robo_cuadra (extensible)"
        text mensaje
        double precision lat
        double precision lng
        text estado "activa | resuelta | falsa_alarma"
        timestamptz created_at
        timestamptz closed_at
        uuid closed_by FK
    }

    ALERT_ACKS {
        uuid id PK
        uuid alert_id FK
        uuid user_id FK
        text tipo_ack "recibido | enterado | silenciado_1m"
        timestamptz recibido_at
    }

    ASSOCIATION_INFO {
        uuid id PK
        uuid group_id FK
        text titulo
        text descripcion
        text direccion
        jsonb telefonos_emergencia "Serenazgo, PNP 105, Directiva"
        jsonb directiva
        text politica_privacidad_url
        timestamptz updated_at
    }

    ANNOUNCEMENTS {
        uuid id PK
        uuid group_id FK
        uuid author_id FK
        text titulo
        text contenido
        text prioridad "normal | importante | urgente"
        boolean publicado
        timestamptz published_at
    }
```

---

## 2. Esquema de Reuniones, Grabaciones y Actas (Fases 5 a 7)

Las tablas del módulo se implementan con migraciones aditivas:

- **`meetings`** `(id, group_id, titulo, fecha, lugar, agenda, estado, created_by, created_at)`
- **`meeting_attendance`** `(id, meeting_id, user_id?, roster_id?, respuesta ['asistire'|'no_asistire'|'pendiente'], asistio, estado_asistencia ['pendiente'|'asistio'|'falta_justificada'|'falta_injustificada'], updated_at)`
- **`recordings`** `(id, meeting_id, storage_path, consentimientos jsonb, estado ['grabando'|'procesando'|'eliminado'], created_at)` *(el archivo de audio se elimina de Supabase Storage tras generar el acta — retención mínima Ley 29733)*
- **`transcripts`** `(id, recording_id, texto, proveedor, created_at)`
- **`minutes`** `(id, meeting_id, contenido, estado ['borrador'|'revision'|'aprobada'|'asentada_en_libro'], pdf_path, hash_sha256, plazo_observaciones_hasta, aprobada_por, created_at)`
- **`minute_signatures`** `(id, minute_id, user_id, tipo ['acuse_recibo'|'conformidad_simple'], firmado_at, firma_img_path, dispositivo_meta)` *(respaldo digital para el libro de actas legalizado; no firma certificada Ley 27269)*

El RPC `get_group_directory(p_group_id)` muestra a miembros activos autenticados del grupo únicamente el nombre y cargo de la Directiva y de las fichas activas del padrón. El RPC `get_meeting_attendance_roster(p_meeting_id)` comparte nombre, cargo y estado de asistencia de las fichas activas con miembros autenticados del mismo grupo; no expone DNI, dirección, correo ni teléfono. La edición continúa restringida a Tesorería, Presidencia y Administración mediante `mark_meeting_attendance_and_fine`. La impresión autenticada del acta incluye la relación del padrón; el PDF oficial en el bucket público no añade esta lista.

---

## 3. Políticas de Row Level Security (RLS) Obligatorias en Supabase

1. **`groups`**:
   - Lectura permitida a usuarios autenticados solo para su grupo (o verificación de existencia por `codigo` mediante función RPC `join_group_by_code` con `SECURITY DEFINER` para no exponer la lista completa de grupos).
2. **`memberships`**:
   - Un usuario puede leer su propia membresía y los miembros activos de su mismo grupo.
   - Solo usuarios con `rol = 'admin'` y `estado = 'activo'` en ese `group_id` pueden actualizar `estado` (`pendiente` → `activo` / `suspendido`) o regenerar el `codigo` del grupo.
3. **`alerts`**:
   - `INSERT`: Solo permitido si el usuario tiene `memberships(group_id, user_id, estado='activo')` y no ha creado otra alerta en los últimos **2 minutos** (validado por trigger/constraint SQL en Postgres además del cliente).
   - `SELECT`: Miembros activos del mismo `group_id`.
   - `UPDATE` (cierre `resuelta` / `falsa_alarma`): Solo el autor (`user_id = auth.uid()`) o un `admin` activo del grupo.
4. **`alert_acks`**:
   - `INSERT` / `SELECT`: Miembros activos del grupo dueño de la alerta.
5. **`announcements` y `association_info`**:
   - `SELECT`: Público (si `publicado = true` para el portal web) o miembros activos.
   - `INSERT` / `UPDATE` / `DELETE`: Solo `admin`, `presidente` o `secretario`.

---

## 4. Índices Críticos y Retención de Datos (Ley 29733)

- `idx_memberships_group_active` sobre `memberships(group_id, estado)` — Lookup instantáneo de miembros activos al disparar una alerta.
- `idx_alerts_group_created` sobre `alerts(group_id, created_at DESC)` — Historial y validación de cooldown `(user_id, created_at DESC)`.
- `idx_alert_acks_alert` sobre `alert_acks(alert_id, user_id)` (`UNIQUE` por `(alert_id, user_id, tipo_ack)`).
- **Retención**: Política de limpieza programada (`pg_cron`) para alertas antiguas (> 90 días, configurable) y función de **eliminación de cuenta** a solicitud del usuario (Ley 29733 y requisito de Google Play).

## 5. Eliminación Segura del Padrón Oficial

- Las fichas de `association_roster` solo se eliminan mediante la RPC transaccional `delete_association_roster_entry(p_roster_id)`, ejecutable por un Administrador o Presidenta activos del grupo.
- La RPC bloquea el borrado si la ficha (o su cuenta vinculada) tiene cargos, pagos, multas o asistencias que se eliminarían en cascada. La comprobación y el borrado se realizan en la misma transacción.
- Solo `authenticated` puede ejecutar la RPC; `PUBLIC` y `anon` no tienen permiso.
- Se revoca el `DELETE` directo de la tabla a `PUBLIC`, `anon` y `authenticated`; los demás cambios del padrón mantienen sus políticas RLS existentes.
- Si se elimina una ficha vinculada, no se elimina la cuenta ni su membresía; estas permanecen visibles en la lista de vecinos.
