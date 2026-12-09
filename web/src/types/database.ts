export type MemberRole =
  | "admin"
  | "presidente"
  | "tesorero"
  | "secretario"
  | "fiscal"
  | "vocal"
  | "suplente"
  | "miembro";
export type MemberStatus = "pendiente" | "activo" | "suspendido" | "retirado";
export type AlertStatus = "activa" | "resuelta" | "falsa_alarma";
export type AlertAckType = "recibido" | "enterado" | "silenciado_1m";
export type AnnouncementPriority = "normal" | "importante" | "urgente";

export interface EmergencyPhone {
  nombre: string;
  numero: string;
  tipo?: string;
  detalle?: string;
}

export interface BoardMember {
  cargo: string;
  nombre: string;
}

/**
 * Columnas seguras de public.groups (excluye `codigo`, revocado a nivel de columna).
 * El código de invitación solo se obtiene vía RPC `get_group_invite_code(p_group_id)`.
 */
export interface GroupRow {
  id: string;
  nombre: string;
  lat: number | null;
  lng: number | null;
  created_at: string;
}

/**
 * Columnas seguras de public.profiles (excluye `fcm_token`, revocado a nivel de columna).
 */
export interface ProfileRow {
  id: string;
  nombre: string;
  dni?: string | null;
  telefono: string | null;
  direccion_lote: string | null;
  device_brand: string | null;
  consentimiento_datos: boolean;
  consentimiento_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MembershipRow {
  id: string;
  group_id: string;
  user_id: string;
  rol: MemberRole;
  estado: MemberStatus;
  aprobado_por: string | null;
  retirado_at?: string | null;
  retirado_por?: string | null;
  motivo_retiro?: string | null;
  created_at: string;
}

export interface AlertRow {
  id: string;
  group_id: string;
  user_id: string;
  tipo: string;
  mensaje: string | null;
  lat: number | null;
  lng: number | null;
  estado: AlertStatus;
  created_at: string;
  closed_at: string | null;
  closed_by: string | null;
}

export interface AlertAckRow {
  id: string;
  alert_id: string;
  user_id: string;
  tipo_ack: AlertAckType;
  recibido_at: string;
}

export interface AssociationInfoRow {
  id: string;
  group_id: string;
  titulo: string;
  descripcion: string | null;
  direccion: string | null;
  telefonos_emergencia: EmergencyPhone[];
  directiva: BoardMember[];
  politica_privacidad_url: string | null;
  updated_at: string;
}

export interface AnnouncementRow {
  id: string;
  group_id: string;
  author_id: string | null;
  titulo: string;
  contenido: string;
  prioridad: AnnouncementPriority;
  publicado: boolean;
  published_at: string;
  adjunto_url?: string | null;
  adjunto_tipo?: "imagen" | "pdf" | null;
  adjunto_nombre?: string | null;
  created_at: string;
}

export interface GroupMemberName {
  user_id: string;
  nombre: string;
}

// ============================================================================
// Entrega B: Reuniones, Grabaciones, Transcripciones y Actas (Fases 5-7)
// ============================================================================

export type MeetingStatus =
  | "programada"
  | "en_curso"
  | "finalizada"
  | "cancelada";

export type AttendanceResponse = "asistire" | "no_asistire" | "pendiente";
export type AttendanceRealStatus =
  | "pendiente"
  | "asistio"
  | "falta_justificada"
  | "falta_injustificada";

export type RecordingStatus =
  | "grabando"
  | "subido"
  | "transcribiendo"
  | "transcrito"
  | "error"
  | "eliminado";

export type MinuteStatus =
  | "borrador"
  | "revision"
  | "aprobada"
  | "asentada_en_libro";

export type MinuteSignatureType = "acuse_recibo" | "conformidad_simple";

export interface MeetingAgreement {
  acuerdo: string;
  responsable?: string;
  plazo?: string;
}

export interface MeetingRow {
  id: string;
  group_id: string;
  titulo: string;
  fecha: string;
  lugar: string | null;
  agenda: string | null;
  estado: MeetingStatus;
  monto_multa_inasistencia?: number;
  monto_multa_dirigente?: number;
  monto_multa_vecino?: number;
  created_by: string | null;
  created_at: string;
}

export interface MeetingAttendanceRow {
  id: string;
  meeting_id: string;
  user_id: string | null;
  roster_id?: string | null;
  respuesta: AttendanceResponse;
  asistio: boolean;
  estado_asistencia?: AttendanceRealStatus;
  updated_at: string;
}

export interface MeetingRosterAttendanceEntry {
  roster_id: string;
  nombre: string;
  cargo: string;
  es_directiva: boolean;
  respuesta: AttendanceResponse;
  estado_asistencia: AttendanceRealStatus;
  updated_at: string | null;
}

export interface RecordingRow {
  id: string;
  meeting_id: string;
  storage_path: string | null;
  consentimientos: Record<string, unknown> | unknown[] | null;
  estado: RecordingStatus;
  created_at: string;
}

export interface TranscriptRow {
  id: string;
  recording_id: string;
  texto: string;
  proveedor: string | null;
  created_at: string;
}

export interface MinuteRow {
  id: string;
  meeting_id: string;
  contenido: string;
  estado: MinuteStatus;
  pdf_path: string | null;
  hash_sha256: string | null;
  plazo_observaciones_hasta: string | null;
  aprobada_por: string | null;
  aprobada_presidente_por: string | null;
  aprobada_presidente_at: string | null;
  aprobada_secretario_por: string | null;
  aprobada_secretario_at: string | null;
  aprobada_tesorero_por?: string | null;
  aprobada_tesorero_at?: string | null;
  created_at: string;
}

export interface MinuteSignatureRow {
  id: string;
  minute_id: string;
  user_id: string;
  tipo: MinuteSignatureType;
  firmado_at: string;
  firma_texto: string | null;
  dispositivo_meta: Record<string, unknown> | null;
}

// ============================================================================
// Expansión v2: Directorio, Padrón DNI, Proyectos, Tesorería y Multas
// ============================================================================

export interface DirectoryEntry {
  membership_id: string;
  user_id: string | null;
  nombre: string;
  rol: MemberRole;
  etiqueta_rol: string;
  es_directiva: boolean;
  direccion?: string | null;
  telefono?: string | null;
  fecha_desde?: string | null;
  fecha_hasta?: string | null;
}

export interface RosterRow {
  id: string;
  group_id: string;
  apellidos_nombres: string;
  manzana: string | null;
  lote: string | null;
  dni: string | null;
  telefono: string | null;
  correo: string | null;
  rol_asignado: MemberRole;
  linked_user_id: string | null;
  linked_at: string | null;
  estado: "activo" | "retirado";
  fecha_desde?: string | null;
  fecha_hasta?: string | null;
  created_at: string;
}

export interface BoardTermRow {
  id: string;
  group_id: string;
  user_id: string | null;
  roster_id: string | null;
  cargo: string;
  fecha_inicio: string;
  fecha_fin: string;
  activo: boolean;
  notas: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface FineRateScheduleRow {
  id: string;
  group_id: string;
  vigente_desde: string;
  vigente_hasta: string | null;
  monto_dirigente: number;
  monto_vecino: number;
  acuerdo_referencia: string | null;
  activo: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type ProjectCategory = string;

export interface ProjectCategoryRow {
  id: string;
  group_id: string;
  slug: string;
  nombre: string;
  activo: boolean;
  created_at: string;
}

export type ProjectStatus =
  | "propuesta"
  | "aprobado"
  | "en_tramite"
  | "en_ejecucion"
  | "concluido"
  | "cancelado";

export interface ProjectProgressRow {
  project_id: string;
  titulo: string;
  categoria: ProjectCategory;
  descripcion: string | null;
  estado: ProjectStatus;
  avance_porcentaje: number;
  meta_recaudacion: number;
  meta_dinamica?: boolean;
  costo_servicio: number;
  recaudado_cuotas: number;
  monto_recaudado_manual: number;
  total_recaudado: number;
  porcentaje_recaudacion: number;
  hitos_totales: number;
  hitos_completados: number;
  updated_at: string;
}

export interface ProjectMilestoneRow {
  id: string;
  project_id: string;
  titulo: string;
  entidad: string | null;
  numero_expediente: string | null;
  estado: "pendiente" | "en_tramite" | "observado" | "completado";
  fecha_objetivo: string | null;
  fecha_completado: string | null;
  observaciones: string | null;
}

export type FeeConceptType =
  | "cuota_ordinaria"
  | "cuota_extraordinaria"
  | "cuota_proyecto";

export interface FeeConceptRow {
  id: string;
  group_id: string;
  project_id: string | null;
  titulo: string;
  tipo: FeeConceptType;
  monto: number;
  moneda: string;
  periodo: string | null;
  fecha_vencimiento: string | null;
  created_at: string;
}

export interface MemberChargeRow {
  id: string;
  group_id: string;
  user_id: string | null;
  roster_id: string | null;
  tipo_origen: "cuota" | "multa";
  fee_concept_id: string | null;
  fine_id: string | null;
  descripcion: string;
  monto_total: number;
  monto_pagado: number;
  estado: "pendiente" | "parcial" | "pagado" | "exonerado" | "anulado";
  fecha_vencimiento: string | null;
  created_at: string;
}

export interface AccountStatementRow {
  charge_id: string;
  tipo_origen: "cuota" | "multa";
  descripcion: string;
  monto_total: number;
  monto_pagado: number;
  saldo_pendiente: number;
  estado: string;
  fecha_vencimiento: string | null;
  created_at: string;
  fecha_referencia?: string | null;
}

export interface AttendanceFineRow {
  id: string;
  group_id: string;
  meeting_id: string;
  user_id: string | null;
  roster_id: string | null;
  monto: number;
  motivo: string;
  estado: "propuesta" | "aprobada" | "exonerada" | "rechazada";
  propuesta_por: string | null;
  aprobada_por: string | null;
  aprobada_at: string | null;
  observacion_revision: string | null;
  created_at: string;
}
