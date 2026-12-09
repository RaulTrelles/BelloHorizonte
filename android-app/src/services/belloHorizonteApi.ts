import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session, User } from '@supabase/supabase-js';
import * as WebBrowser from 'expo-web-browser';
import { Linking, Platform } from 'react-native';
import type {
  AlertAckRecord,
  AlertAckType,
  AlertRecord,
  AlertStatus,
  AlertWithDetails,
  AnnouncementRecord,
  AssociationInfoRecord,
  AttendanceResponse,
  BoardMemberItem,
  EmergencyPhoneItem,
  GroupInfo,
  JoinGroupResult,
  MeetingAttendanceRecord,
  MeetingDetailsBundle,
  MeetingRecord,
  MeetingRosterAttendanceEntry,
  MeetingStatus,
  MemberNameRow,
  MembershipRecord,
  MembershipRole,
  MembershipStatus,
  MembershipWithGroup,
  MembershipWithProfile,
  MinuteRecord,
  MinuteSignatureRecord,
  MinuteSignatureType,
  MinuteStatus,
  OfficialMinutePdfResult,
  ProfileRecord,
  ProjectProgressRecord,
  RecordingRecord,
  TranscriptRecord,
  AccountStatementRecord,
  DirectoryEntry,
  RosterRecord,
  ConceptCollectionSummaryRecord,
  ConceptDelinquentRecord,
  FeeConceptRecord,
  FeeConceptType,
  MemberChargeRecord,
  FineRateScheduleRecord,
  MeetingOverviewCountRecord,
} from '../types/database';
import { getSupabaseClient } from './supabaseClient';

export const OAUTH_REDIRECT_URI = 'pe.bellohorizonte.alarma://auth-callback';
export const MEETING_RECORDINGS_BUCKET = 'meeting-recordings';
export const MEETING_MINUTES_PDF_BUCKET = 'meeting-minutes-pdf';
export const SYNTHETIC_PHONE_EMAIL_DOMAIN = '@bellohorizonte.vercel.app';
export const SYNTHETIC_PHONE_EMAIL_PREFIX = 'cel.';

/**
 * Normaliza un número de celular de Perú (o internacional) a solo dígitos:
 * - Limpia espacios, guiones y '+'
 * - Si tiene 9 dígitos iniciando en 9 (ej. 987654321), antepone '51' -> '51987654321'
 * - Valida que el resultado tenga entre 9 y 15 dígitos (Perú: 11 dígitos 519XXXXXXXX)
 */
export function normalizePeruPhoneDigits(input: string): string {
  const digits = input.replace(/\D/g, '');
  const normalized = /^9\d{8}$/.test(digits) ? `51${digits}` : digits;

  if (!/^\d{9,15}$/.test(normalized)) {
    throw new Error(
      'Número de celular inválido. Ingresa 9 dígitos (ej. 987654321) o con código +51.'
    );
  }
  return normalized;
}

/**
 * Resuelve el identificador de autenticación (correo real o celular -> correo sintético interno
 * sobre dominio real con DNS activo para compatibilidad con validación de Supabase Auth).
 */
export function resolveAuthEmail(emailOrPhone: string): string {
  const trimmed = emailOrPhone.trim();
  if (!trimmed) {
    throw new Error('Ingresa tu correo electrónico o número de celular.');
  }
  if (trimmed.includes('@')) {
    return trimmed.toLowerCase();
  }
  const phoneDigits = normalizePeruPhoneDigits(trimmed);
  return `${SYNTHETIC_PHONE_EMAIL_PREFIX}${phoneDigits}${SYNTHETIC_PHONE_EMAIL_DOMAIN}`;
}

/**
 * Detecta si un correo corresponde a un identificador sintético generado desde celular.
 */
export function isSyntheticPhoneEmail(email?: string | null): boolean {
  if (!email) {
    return false;
  }
  const normalized = email.trim().toLowerCase();
  return (
    (normalized.startsWith(SYNTHETIC_PHONE_EMAIL_PREFIX) &&
      normalized.endsWith(SYNTHETIC_PHONE_EMAIL_DOMAIN)) ||
    normalized.endsWith('@vecino.bellohorizonte.pe')
  );
}

const MINUTES_SELECT_COLUMNS =
  'id, meeting_id, contenido, estado, pdf_path, hash_sha256, plazo_observaciones_hasta, aprobada_por, aprobada_presidente_por, aprobada_presidente_at, aprobada_secretario_por, aprobada_secretario_at, created_at';

/**
 * Visibilidad estricta de controles de prueba/simulación de alarma (BH-025):
 * SOLO administradores (`rol === 'admin'`) pueden verlos y ejecutarlos.
 */
export function canUseAdminTestControls(role: MembershipRole | null | undefined): boolean {
  return role === 'admin';
}

export function canApproveNewMembers(role: MembershipRole | null | undefined): boolean {
  return role === 'admin' || role === 'presidente' || role === 'tesorero';
}

/**
 * Permiso para convocar, grabar reuniones y gestionar actas (BH-050 / BH-060 / BH-070):
 * Directiva autorizada (`admin`, `presidente`, `secretario`).
 */
export function canManageMeetings(role: MembershipRole | null | undefined): boolean {
  return role === 'admin' || role === 'presidente' || role === 'secretario';
}

// Columnas explícitas para respetar los privilegios de columna (RLS / Ley 29733):
// - En groups: NUNCA seleccionar `codigo`
// - En profiles: NUNCA seleccionar `fcm_token`
export const GROUPS_SAFE_COLUMNS = 'id, nombre, lat, lng, created_at';
export const PROFILES_SAFE_COLUMNS =
  'id, nombre, telefono, direccion_lote, device_brand, consentimiento_datos, consentimiento_at, created_at, updated_at';
export const ADMIN_PROFILES_SAFE_COLUMNS =
  'id, nombre, telefono, direccion_lote, device_brand';

export class CooldownActiveError extends Error {
  readonly code = 'COOLDOWN_ACTIVE';

  constructor(message = 'Espera 2 minutos antes de enviar otra alerta.') {
    super(message);
    this.name = 'CooldownActiveError';
  }
}

export function isCooldownError(error: unknown): boolean {
  if (error instanceof CooldownActiveError) {
    return true;
  }
  if (error && typeof error === 'object' && 'message' in error) {
    const msg = String((error as { message?: unknown }).message ?? '');
    return msg.includes('COOLDOWN_ACTIVE');
  }
  return false;
}

export function getDeviceBrandLabel(): string {
  const constants = Platform.constants as
    | { Brand?: string; Manufacturer?: string; Model?: string }
    | undefined;
  const brand = constants?.Brand || constants?.Manufacturer || '';
  const model = constants?.Model || '';
  const combined = [brand, model].filter(Boolean).join(' ').trim();
  return combined || Platform.OS;
}

// ============================================================================
// Autenticación
// ============================================================================

export async function getCurrentSession(): Promise<Session | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.auth.getSession();
  if (error) {
    throw error;
  }
  return data.session;
}

export async function signInWithEmail(emailOrPhone: string, password: string): Promise<Session> {
  const supabase = getSupabaseClient();
  const resolvedEmail = resolveAuthEmail(emailOrPhone);
  const { data, error } = await supabase.auth.signInWithPassword({
    email: resolvedEmail,
    password,
  });
  if (error) {
    throw error;
  }
  if (!data.session) {
    throw new Error('No se pudo iniciar sesión. Verifica tus credenciales.');
  }
  return data.session;
}

export const signInWithEmailOrPhone = signInWithEmail;

export async function signUpWithEmail(
  emailOrPhone: string,
  password: string,
  nombre: string
): Promise<{ session: Session | null; user: User | null }> {
  const supabase = getSupabaseClient();
  const resolvedEmail = resolveAuthEmail(emailOrPhone);
  const { data, error } = await supabase.auth.signUp({
    email: resolvedEmail,
    password,
    options: {
      data: {
        nombre: nombre.trim(),
      },
    },
  });
  if (error) {
    throw error;
  }
  return { session: data.session, user: data.user };
}

export async function signOutUser(): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.auth.signOut();
  if (error) {
    throw error;
  }
}

export interface OAuthCallbackParams {
  code?: string;
  accessToken?: string;
  refreshToken?: string;
  errorDescription?: string;
}

/**
 * Extrae parámetros PKCE (`?code=...`) o tokens implícitos (`#access_token=...&refresh_token=...`)
 * desde la URL de retorno de OAuth.
 */
export function extractOAuthCallbackParams(callbackUrl: string): OAuthCallbackParams {
  const queryStart = callbackUrl.indexOf('?');
  const hashStart = callbackUrl.indexOf('#');

  const queryString =
    queryStart !== -1
      ? callbackUrl.slice(queryStart + 1, hashStart !== -1 && hashStart > queryStart ? hashStart : undefined)
      : '';
  const hashString = hashStart !== -1 ? callbackUrl.slice(hashStart + 1) : '';

  const queryParams = new URLSearchParams(queryString);
  const hashParams = new URLSearchParams(hashString);

  const code = queryParams.get('code') || hashParams.get('code') || undefined;
  const accessToken =
    hashParams.get('access_token') || queryParams.get('access_token') || undefined;
  const refreshToken =
    hashParams.get('refresh_token') || queryParams.get('refresh_token') || undefined;
  const errorDescription =
    queryParams.get('error_description') ||
    hashParams.get('error_description') ||
    queryParams.get('error') ||
    hashParams.get('error') ||
    undefined;

  return {
    code,
    accessToken,
    refreshToken,
    errorDescription,
  };
}

const LAST_GOOGLE_EMAIL_KEY = 'bh_last_google_email';

export async function getLastGoogleEmail(): Promise<string | null> {
  try {
    if (AsyncStorage && typeof AsyncStorage.getItem === 'function') {
      const saved = await AsyncStorage.getItem(LAST_GOOGLE_EMAIL_KEY);
      return saved?.trim() || null;
    }
  } catch {
    // Ignorar error de almacenamiento
  }
  return null;
}

async function saveLastGoogleEmail(email?: string | null): Promise<void> {
  if (!email || isSyntheticPhoneEmail(email)) {
    return;
  }
  try {
    if (AsyncStorage && typeof AsyncStorage.setItem === 'function') {
      await AsyncStorage.setItem(LAST_GOOGLE_EMAIL_KEY, email.trim().toLowerCase());
    }
  } catch {
    // Ignorar error de almacenamiento
  }
}

/**
 * Inicia sesión con Google OAuth (PKCE) mediante expo-web-browser.
 * Recuerda la última cuenta de Google (`login_hint`) para no mostrar el selector
 * salvo que se pase `forceSelectAccount: true`.
 */
export async function signInWithGoogle(options?: {
  forceSelectAccount?: boolean;
}): Promise<{
  cancelled: boolean;
  session: Session | null;
}> {
  const supabase = getSupabaseClient();
  const forceSelect = Boolean(options?.forceSelectAccount);
  const lastGoogleEmail = forceSelect ? null : await getLastGoogleEmail();

  const queryParams: Record<string, string> = {};
  if (forceSelect) {
    queryParams.prompt = 'select_account';
  } else if (lastGoogleEmail) {
    queryParams.login_hint = lastGoogleEmail;
  }

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: OAUTH_REDIRECT_URI,
      skipBrowserRedirect: true,
      ...(Object.keys(queryParams).length > 0 ? { queryParams } : {}),
    },
  });

  if (error) {
    throw error;
  }
  if (!data?.url) {
    throw new Error('No se pudo obtener la URL de autenticación de Google.');
  }

  const authResult = await WebBrowser.openAuthSessionAsync(data.url, OAUTH_REDIRECT_URI);

  if (authResult.type !== 'success' || !authResult.url) {
    return { cancelled: true, session: null };
  }

  const parsed = extractOAuthCallbackParams(authResult.url);
  if (parsed.errorDescription) {
    throw new Error(parsed.errorDescription);
  }

  if (parsed.code) {
    const { data: exchangeData, error: exchangeError } =
      await supabase.auth.exchangeCodeForSession(parsed.code);
    if (exchangeError) {
      throw exchangeError;
    }
    await saveLastGoogleEmail(exchangeData.session?.user?.email);
    return { cancelled: false, session: exchangeData.session };
  }

  if (parsed.accessToken && parsed.refreshToken) {
    const { data: sessionData, error: sessionError } = await supabase.auth.setSession({
      access_token: parsed.accessToken,
      refresh_token: parsed.refreshToken,
    });
    if (sessionError) {
      throw sessionError;
    }
    await saveLastGoogleEmail(sessionData.session?.user?.email);
    return { cancelled: false, session: sessionData.session };
  }

  throw new Error('La respuesta de Google OAuth no incluyó código ni sesión válida.');
}

// ============================================================================
// Perfil, Membresía y Token FCM
// ============================================================================

export interface DniPrecheckResult {
  ok: boolean;
  code: string;
  message: string;
}

export async function validateDniRegistrationPrecheck(params: {
  dni: string;
  nombre: string;
  telefono: string;
  email?: string;
}): Promise<DniPrecheckResult> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('validate_dni_registration_precheck', {
    p_dni: params.dni.replace(/\D/g, '').slice(0, 8),
    p_nombre: params.nombre.trim(),
    p_telefono: params.telefono.trim(),
    p_email: params.email?.trim() || null,
  });
  if (error) {
    throw error;
  }
  return (data ?? {
    ok: false,
    code: 'PRECHECK_ERROR',
    message: 'No se pudo validar tus datos en el Padrón Oficial.',
  }) as DniPrecheckResult;
}

export async function requestPasswordResetByEmail(email: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase());
  if (error) {
    throw error;
  }
}

export async function requestGroupAccessByDni(params: {
  dni: string;
  nombre: string;
  telefono: string;
  consentimiento: boolean;
  direccionLote: string;
}): Promise<JoinGroupResult> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('request_group_access_by_dni', {
    p_dni: params.dni.replace(/\D/g, '').slice(0, 8),
    p_nombre: params.nombre.trim(),
    p_telefono: params.telefono.trim(),
    p_consentimiento: params.consentimiento,
    p_direccion_lote: params.direccionLote.trim(),
  });

  if (error) {
    throw error;
  }
  return data as JoinGroupResult;
}

export async function joinGroupByCode(params: {
  codigo: string;
  nombre: string;
  telefono: string;
  consentimiento: boolean;
  direccionLote?: string;
}): Promise<JoinGroupResult> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('join_group_by_code', {
    p_codigo: params.codigo.trim().toUpperCase(),
    p_nombre: params.nombre.trim(),
    p_telefono: params.telefono.trim(),
    p_consentimiento: params.consentimiento,
    p_direccion_lote: params.direccionLote?.trim() || null,
  });

  if (error) {
    throw error;
  }
  return data as JoinGroupResult;
}

export async function getMyProfile(userId: string): Promise<ProfileRecord | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('profiles')
    .select(PROFILES_SAFE_COLUMNS)
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    throw error;
  }
  return (data as ProfileRecord | null) ?? null;
}

export async function getMyMembershipWithGroup(
  userId: string
): Promise<MembershipWithGroup | null> {
  const supabase = getSupabaseClient();

  const { data: memberships, error: memError } = await supabase
    .from('memberships')
    .select('id, group_id, user_id, rol, estado, aprobado_por, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(5);

  if (memError) {
    throw memError;
  }

  const rows = (memberships as MembershipRecord[] | null) ?? [];
  if (rows.length === 0) {
    return null;
  }

  // Priorizar membresía activa si existiera más de una
  const chosen = rows.find((m) => m.estado === 'activo') ?? rows[0];

  const { data: groupData, error: groupError } = await supabase
    .from('groups')
    .select(GROUPS_SAFE_COLUMNS)
    .eq('id', chosen.group_id)
    .maybeSingle();

  if (groupError) {
    throw groupError;
  }

  const group: GroupInfo = (groupData as GroupInfo | null) ?? {
    id: chosen.group_id,
    nombre: 'Asociación Bello Horizonte',
    lat: null,
    lng: null,
    created_at: chosen.created_at,
  };

  return {
    ...chosen,
    group,
  };
}

export async function updateMyFcmToken(
  fcmToken: string,
  deviceBrand?: string
): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('update_my_fcm_token', {
    p_fcm_token: fcmToken,
    p_device_brand: deviceBrand ?? getDeviceBrandLabel(),
  });
  if (error) {
    throw error;
  }
}

export async function getGroupMemberNamesMap(
  groupId: string
): Promise<Map<string, string>> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_group_member_names', {
    p_group_id: groupId,
  });

  if (error) {
    throw error;
  }

  const rows = (data as MemberNameRow[] | null) ?? [];
  const map = new Map<string, string>();
  for (const row of rows) {
    map.set(row.user_id, row.nombre || 'Vecino');
  }
  return map;
}

// ============================================================================
// Alertas de Pánico, ACKs e Historial + Realtime
// ============================================================================

export async function createPanicAlert(params: {
  groupId: string;
  userId: string;
  mensaje?: string;
  lat?: number | null;
  lng?: number | null;
}): Promise<AlertRecord> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('alerts')
    .insert({
      group_id: params.groupId,
      user_id: params.userId,
      tipo: 'robo_cuadra',
      mensaje: params.mensaje?.trim() || '¡ALERTA! Robo en la cuadra',
      lat: typeof params.lat === 'number' && Number.isFinite(params.lat) ? params.lat : null,
      lng: typeof params.lng === 'number' && Number.isFinite(params.lng) ? params.lng : null,
    })
    .select('id, group_id, user_id, tipo, mensaje, lat, lng, estado, created_at, closed_at, closed_by')
    .single();

  if (error) {
    if (error.message?.includes('COOLDOWN_ACTIVE')) {
      throw new CooldownActiveError(
        'Ya enviaste una alerta hace menos de 2 minutos. Espera un momento antes de enviar otra.'
      );
    }
    throw error;
  }

  return data as AlertRecord;
}

export async function acknowledgeAlert(
  alertId: string,
  userId: string,
  tipoAck: AlertAckType
): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.from('alert_acks').insert({
    alert_id: alertId,
    user_id: userId,
    tipo_ack: tipoAck,
  });

  if (error) {
    // 23505 = unique_violation (ya confirmó este tipo_ack para esta alerta)
    if (error.code === '23505') {
      return;
    }
    throw error;
  }
}

export async function closePanicAlert(
  alertId: string,
  estado: Extract<AlertStatus, 'resuelta' | 'falsa_alarma'>
): Promise<AlertRecord> {
  const supabase = getSupabaseClient();
  // Solo enviar `estado` para respetar trg_alerts_immutable_fields
  const { data, error } = await supabase
    .from('alerts')
    .update({ estado })
    .eq('id', alertId)
    .select('id, group_id, user_id, tipo, mensaje, lat, lng, estado, created_at, closed_at, closed_by')
    .single();

  if (error) {
    throw error;
  }

  return data as AlertRecord;
}

export async function getGroupAlertsHistory(
  groupId: string,
  limit: number = 30
): Promise<AlertWithDetails[]> {
  const supabase = getSupabaseClient();

  const [alertsRes, namesMap] = await Promise.all([
    supabase
      .from('alerts')
      .select('id, group_id, user_id, tipo, mensaje, lat, lng, estado, created_at, closed_at, closed_by')
      .eq('group_id', groupId)
      .order('created_at', { ascending: false })
      .limit(limit),
    getGroupMemberNamesMap(groupId).catch(() => new Map<string, string>()),
  ]);

  if (alertsRes.error) {
    throw alertsRes.error;
  }

  const alerts = (alertsRes.data as AlertRecord[] | null) ?? [];
  if (alerts.length === 0) {
    return [];
  }

  const alertIds = alerts.map((a) => a.id);
  const { data: acksData, error: acksError } = await supabase
    .from('alert_acks')
    .select('id, alert_id, user_id, tipo_ack, recibido_at')
    .in('alert_id', alertIds)
    .order('recibido_at', { ascending: true });

  if (acksError) {
    throw acksError;
  }

  const acksByAlert = new Map<string, Array<AlertAckRecord & { userName: string }>>();
  for (const ack of (acksData as AlertAckRecord[] | null) ?? []) {
    const list = acksByAlert.get(ack.alert_id) ?? [];
    list.push({
      ...ack,
      userName: namesMap.get(ack.user_id) ?? 'Vecino',
    });
    acksByAlert.set(ack.alert_id, list);
  }

  return alerts.map((alert) => ({
    ...alert,
    authorName: namesMap.get(alert.user_id) ?? 'Vecino',
    acks: acksByAlert.get(alert.id) ?? [],
  }));
}

export function subscribeToGroupAlertsRealtime(
  groupId: string,
  onChange: () => void
): () => void {
  const supabase = getSupabaseClient();
  const channel = supabase
    .channel(`bh-group-alerts-${groupId}-${Date.now()}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'alerts',
        filter: `group_id=eq.${groupId}`,
      },
      () => {
        onChange();
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'alert_acks',
      },
      () => {
        onChange();
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel).catch(() => { });
  };
}

// ============================================================================
// Portal de Asociación Bello Horizonte (Info + Comunicados)
// ============================================================================

export async function getAssociationInfo(
  groupId: string
): Promise<AssociationInfoRecord | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('association_info')
    .select(
      'id, group_id, titulo, descripcion, direccion, telefonos_emergencia, directiva, politica_privacidad_url, updated_at'
    )
    .eq('group_id', groupId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (!data) {
    return null;
  }

  const row = data as Record<string, unknown>;
  return {
    id: String(row.id),
    group_id: String(row.group_id),
    titulo: String(row.titulo ?? 'Asociación Bello Horizonte'),
    descripcion: typeof row.descripcion === 'string' ? row.descripcion : null,
    direccion: typeof row.direccion === 'string' ? row.direccion : null,
    telefonos_emergencia: Array.isArray(row.telefonos_emergencia)
      ? (row.telefonos_emergencia as EmergencyPhoneItem[])
      : [],
    directiva: Array.isArray(row.directiva) ? (row.directiva as BoardMemberItem[]) : [],
    politica_privacidad_url:
      typeof row.politica_privacidad_url === 'string' ? row.politica_privacidad_url : null,
    updated_at: String(row.updated_at ?? ''),
  };
}

export async function getAnnouncements(
  groupId: string,
  limit: number = 10
): Promise<AnnouncementRecord[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('announcements')
    .select('id, group_id, author_id, titulo, contenido, prioridad, publicado, published_at, created_at')
    .eq('group_id', groupId)
    .eq('publicado', true)
    .order('published_at', { ascending: false })
    .limit(limit);

  if (error) {
    throw error;
  }

  return (data as AnnouncementRecord[] | null) ?? [];
}

// ============================================================================
// Administración (solo rol === 'admin')
// ============================================================================

export async function getGroupMembersForAdmin(
  groupId: string
): Promise<MembershipWithProfile[]> {
  const supabase = getSupabaseClient();
  const { data: membershipsData, error: memError } = await supabase
    .from('memberships')
    .select('id, group_id, user_id, rol, estado, aprobado_por, created_at')
    .eq('group_id', groupId)
    .order('created_at', { ascending: false });

  if (memError) {
    throw memError;
  }

  const memberships = (membershipsData as MembershipRecord[] | null) ?? [];
  if (memberships.length === 0) {
    return [];
  }

  const userIds = memberships.map((m) => m.user_id);
  const { data: profilesData, error: profError } = await supabase
    .from('profiles')
    .select(ADMIN_PROFILES_SAFE_COLUMNS)
    .in('id', userIds);

  if (profError) {
    throw profError;
  }

  const profileMap = new Map<
    string,
    Pick<ProfileRecord, 'id' | 'nombre' | 'telefono' | 'direccion_lote' | 'device_brand'>
  >();
  for (const p of (profilesData as Array<
    Pick<ProfileRecord, 'id' | 'nombre' | 'telefono' | 'direccion_lote' | 'device_brand'>
  > | null) ?? []) {
    profileMap.set(p.id, p);
  }

  return memberships.map((m) => ({
    ...m,
    profile: profileMap.get(m.user_id) ?? null,
  }));
}

export async function updateMembershipStatus(
  membershipId: string,
  estado: Extract<MembershipStatus, 'activo' | 'suspendido'>,
  adminUserId: string
): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('memberships')
    .update({
      estado,
      aprobado_por: adminUserId,
    })
    .eq('id', membershipId);

  if (error) {
    throw error;
  }
}

export async function getGroupInviteCode(groupId: string): Promise<string> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_group_invite_code', {
    p_group_id: groupId,
  });
  if (error) {
    throw error;
  }
  return String(data ?? '');
}

export async function regenerateGroupInviteCode(groupId: string): Promise<string> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('regenerate_group_code', {
    p_group_id: groupId,
  });
  if (error) {
    throw error;
  }
  return String(data ?? '');
}

// ============================================================================
// Privacidad (Ley 29733 — Derecho de cancelación)
// ============================================================================

export async function deleteMyAccount(): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('delete_my_account');
  if (error) {
    throw error;
  }
  await supabase.auth.signOut().catch(() => { });
}

// ============================================================================
// Compartir gratis por WhatsApp (wa.me)
// ============================================================================

export function buildWhatsAppShareUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export function buildPanicAlertWhatsAppText(params: {
  groupName: string;
  senderName: string;
  timeLabel: string;
  lat?: string | number | null;
  lng?: string | number | null;
}): string {
  const lines = [
    `🚨 ¡ALERTA! Robo en la cuadra – ${params.senderName} avisó a las ${params.timeLabel}`,
    `Grupo: ${params.groupName}`,
  ];
  const latStr =
    params.lat !== undefined && params.lat !== null ? String(params.lat).trim() : '';
  const lngStr =
    params.lng !== undefined && params.lng !== null ? String(params.lng).trim() : '';
  if (latStr.length > 0 && lngStr.length > 0) {
    lines.push(
      `Ubicación: https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        `${latStr},${lngStr}`
      )}`
    );
  }
  lines.push('Emergencia PNP / Serenazgo Perú: 105');
  return lines.join('\n');
}

export function buildInviteWhatsAppText(params: {
  groupName: string;
  inviteCode: string;
}): string {
  return [
    `👋 Únete a la Alarma Vecinal de *${params.groupName}*`,
    `Código de invitación: *${params.inviteCode}*`,
    'Descarga la app, regístrate con este código y un administrador aprobará tu ingreso.',
  ].join('\n');
}

export async function openWhatsAppShare(message: string): Promise<void> {
  const url = buildWhatsAppShareUrl(message);
  await Linking.openURL(url);
}

// ============================================================================
// Fases 5–7: Reuniones, Grabación por Bloques y Actas (Ley 29733)
// ============================================================================

export function buildMeetingChunkStoragePath(
  groupId: string,
  meetingId: string,
  chunkIndex: number
): string {
  const padded = String(Math.max(1, Math.floor(chunkIndex))).padStart(3, '0');
  return `${groupId}/${meetingId}/chunk_${padded}.m4a`;
}

export async function getGroupMeetings(
  groupId: string,
  limit: number = 30
): Promise<MeetingRecord[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('meetings')
    .select('id, group_id, titulo, fecha, lugar, agenda, estado, created_by, created_at')
    .eq('group_id', groupId)
    .order('fecha', { ascending: false })
    .limit(limit);

  if (error) {
    throw error;
  }
  return (data as MeetingRecord[] | null) ?? [];
}

export async function createMeeting(params: {
  groupId: string;
  userId: string;
  titulo: string;
  fecha?: string;
  lugar?: string;
  agenda?: string;
  estado?: MeetingStatus;
}): Promise<MeetingRecord> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('meetings')
    .insert({
      group_id: params.groupId,
      created_by: params.userId,
      titulo: params.titulo.trim(),
      fecha: params.fecha ?? new Date().toISOString(),
      lugar: params.lugar?.trim() || null,
      agenda: params.agenda?.trim() || null,
      estado: params.estado ?? 'programada',
    })
    .select('id, group_id, titulo, fecha, lugar, agenda, estado, created_by, created_at')
    .single();

  if (error) {
    throw error;
  }
  return data as MeetingRecord;
}

export async function updateMeetingStatus(
  meetingId: string,
  estado: MeetingStatus
): Promise<MeetingRecord> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('meetings')
    .update({ estado })
    .eq('id', meetingId)
    .select('id, group_id, titulo, fecha, lugar, agenda, estado, created_by, created_at')
    .single();

  if (error) {
    throw error;
  }
  return data as MeetingRecord;
}

export async function setMyMeetingAttendance(
  meetingId: string,
  userId: string,
  respuesta: AttendanceResponse
): Promise<MeetingAttendanceRecord> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('meeting_attendance')
    .upsert(
      {
        meeting_id: meetingId,
        user_id: userId,
        respuesta,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'meeting_id,user_id' }
    )
    .select('id, meeting_id, user_id, respuesta, asistio, updated_at')
    .single();

  if (error) {
    throw error;
  }
  return data as MeetingAttendanceRecord;
}

export async function getMeetingDetails(
  meetingId: string,
  groupId: string
): Promise<MeetingDetailsBundle> {
  const supabase = getSupabaseClient();

  const [meetingRes, attendanceRes, recordingsRes, minuteRes, namesMap] = await Promise.all([
    supabase
      .from('meetings')
      .select('id, group_id, titulo, fecha, lugar, agenda, estado, created_by, created_at')
      .eq('id', meetingId)
      .single(),
    supabase
      .from('meeting_attendance')
      .select('id, meeting_id, user_id, respuesta, asistio, updated_at')
      .eq('meeting_id', meetingId)
      .order('updated_at', { ascending: false }),
    supabase
      .from('recordings')
      .select(
        'id, meeting_id, storage_path, consentimientos, estado, chunk_index, duration_seconds, created_by, created_at'
      )
      .eq('meeting_id', meetingId)
      .order('created_at', { ascending: true }),
    supabase
      .from('minutes')
      .select(MINUTES_SELECT_COLUMNS)
      .eq('meeting_id', meetingId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    getGroupMemberNamesMap(groupId).catch(() => new Map<string, string>()),
  ]);

  if (meetingRes.error) {
    throw meetingRes.error;
  }
  if (attendanceRes.error) {
    throw attendanceRes.error;
  }
  if (recordingsRes.error) {
    throw recordingsRes.error;
  }
  if (minuteRes.error) {
    throw minuteRes.error;
  }

  const recordings = (recordingsRes.data as RecordingRecord[] | null) ?? [];
  const recordingIds = recordings.map((r) => r.id);

  let transcripts: TranscriptRecord[] = [];
  if (recordingIds.length > 0) {
    const { data: trData, error: trError } = await supabase
      .from('transcripts')
      .select('id, recording_id, texto, proveedor, created_at')
      .in('recording_id', recordingIds)
      .order('created_at', { ascending: true });
    if (trError) {
      throw trError;
    }
    transcripts = (trData as TranscriptRecord[] | null) ?? [];
  }

  const minute = (minuteRes.data as MinuteRecord | null) ?? null;
  let signatures: Array<MinuteSignatureRecord & { userName: string }> = [];
  if (minute) {
    const { data: sigData, error: sigError } = await supabase
      .from('minute_signatures')
      .select('id, minute_id, user_id, tipo, firmado_at, firma_texto, dispositivo_meta')
      .eq('minute_id', minute.id)
      .order('firmado_at', { ascending: true });
    if (sigError) {
      throw sigError;
    }
    signatures = ((sigData as MinuteSignatureRecord[] | null) ?? []).map((sig) => ({
      ...sig,
      userName: namesMap.get(sig.user_id) ?? 'Vecino',
    }));
  }

  const attendance = ((attendanceRes.data as MeetingAttendanceRecord[] | null) ?? []).map((att) => ({
    ...att,
    userName: namesMap.get(att.user_id) ?? 'Vecino',
  }));

  return {
    meeting: meetingRes.data as MeetingRecord,
    attendance,
    recordings,
    transcripts,
    minute,
    presidentApproverName: minute?.aprobada_presidente_por
      ? namesMap.get(minute.aprobada_presidente_por) ?? 'Presidente'
      : null,
    secretaryApproverName: minute?.aprobada_secretario_por
      ? namesMap.get(minute.aprobada_secretario_por) ?? 'Secretaría'
      : null,
    signatures,
  };
}

/**
 * Sube un bloque de audio m4a al bucket privado `meeting-recordings`, registra el consentimiento
 * Ley 29733 en `recordings` e invoca la Edge Function `transcribe-meeting-chunk`.
 */
export async function uploadMeetingAudioChunk(params: {
  groupId: string;
  meetingId: string;
  chunkIndex: number;
  fileUri: string;
  durationSeconds?: number;
  consentimientos: {
    ley29733_avisado: boolean;
    confirmado_por_user_id: string;
    confirmado_at: string;
    nota?: string;
  };
}): Promise<{ recording: RecordingRecord; transcribed: boolean; transcriptionError?: string }> {
  const supabase = getSupabaseClient();
  const storagePath = buildMeetingChunkStoragePath(
    params.groupId,
    params.meetingId,
    params.chunkIndex
  );

  const response = await fetch(params.fileUri);
  const arrayBuffer = await response.arrayBuffer();

  const { error: uploadError } = await supabase.storage
    .from(MEETING_RECORDINGS_BUCKET)
    .upload(storagePath, arrayBuffer, {
      contentType: 'audio/mp4',
      upsert: true,
    });

  if (uploadError) {
    throw uploadError;
  }

  const { data: recData, error: recError } = await supabase
    .from('recordings')
    .insert({
      meeting_id: params.meetingId,
      storage_path: storagePath,
      consentimientos: params.consentimientos,
      estado: 'subido',
      chunk_index: params.chunkIndex,
      duration_seconds: params.durationSeconds ?? null,
      created_by: params.consentimientos.confirmado_por_user_id,
    })
    .select(
      'id, meeting_id, storage_path, consentimientos, estado, chunk_index, duration_seconds, created_by, created_at'
    )
    .single();

  if (recError) {
    throw recError;
  }

  const recording = recData as RecordingRecord;

  // Invocar Edge Function de transcripción con contrato canónico camelCase { recordingId }
  const { error: fnError } = await supabase.functions.invoke('transcribe-meeting-chunk', {
    body: {
      recordingId: recording.id,
    },
  });

  if (fnError) {
    return {
      recording,
      transcribed: false,
      transcriptionError: fnError.message,
    };
  }

  return { recording, transcribed: true };
}

export async function retryMeetingRecordingTranscription(
  recordingId: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.functions.invoke('transcribe-meeting-chunk', {
    body: { recordingId },
  });
  if (error) {
    return { ok: false, error: error.message };
  }
  if (data && typeof data === 'object' && 'ok' in data && data.ok === false) {
    return {
      ok: false,
      error:
        typeof (data as { error?: unknown }).error === 'string'
          ? (data as { error: string }).error
          : 'Error al transcribir bloque.',
    };
  }
  return { ok: true };
}

export async function generateMeetingMinute(
  meetingId: string
): Promise<{ minute?: MinuteRecord; raw?: unknown }> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.functions.invoke('generate-meeting-minute', {
    body: {
      meetingId,
      action: 'generate',
    },
  });

  if (error) {
    throw error;
  }

  const payload = data as { minute?: MinuteRecord } | null;
  return { minute: payload?.minute, raw: data };
}

export async function updateMinuteContentAndStatus(
  minuteId: string,
  updates: {
    contenido?: string;
    estado?: MinuteStatus;
    aprobadaPor?: string | null;
  }
): Promise<MinuteRecord> {
  const supabase = getSupabaseClient();
  const patch: Record<string, unknown> = {};
  if (typeof updates.contenido === 'string') {
    patch.contenido = updates.contenido;
  }
  if (updates.estado) {
    patch.estado = updates.estado;
  }
  if (updates.aprobadaPor !== undefined) {
    patch.aprobada_por = updates.aprobadaPor;
  }

  const { data, error } = await supabase
    .from('minutes')
    .update(patch)
    .eq('id', minuteId)
    .select(MINUTES_SELECT_COLUMNS)
    .single();

  if (error) {
    throw error;
  }
  return data as MinuteRecord;
}

/**
 * Retorna true únicamente cuando el acta cuenta con doble confirmación directiva
 * (Presidente + Secretario/a).
 */
export function isMinuteFullyApproved(
  minute: Pick<MinuteRecord, 'aprobada_presidente_at' | 'aprobada_secretario_at'> | null | undefined
): boolean {
  return Boolean(minute?.aprobada_presidente_at && minute?.aprobada_secretario_at);
}

/**
 * Construye la URL pública del PDF oficial del acta en Supabase Storage.
 */
export function getPublicMinutePdfUrl(pdfPath: string, supabaseUrl?: string): string {
  const base = (supabaseUrl ?? process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const cleanPath = pdfPath.trim().replace(/^\/+/, '');
  if (!base || !cleanPath) {
    return '';
  }
  return `${base}/storage/v1/object/public/${MEETING_MINUTES_PDF_BUCKET}/${cleanPath}`;
}

/**
 * Registra la confirmación directiva del Presidente o de Secretaría mediante RPC.
 */
export async function confirmMinuteByRole(
  minuteId: string,
  asRole?: 'presidente' | 'secretario'
): Promise<MinuteRecord | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('confirm_minute_by_role', {
    p_minute_id: minuteId,
    p_as_role: asRole ?? null,
  });

  if (error) {
    throw error;
  }
  return (data as MinuteRecord | null) ?? null;
}

/**
 * Genera el PDF oficial del acta (requiere doble confirmación Presidente + Secretaría)
 * y retorna los enlaces listos para abrir el PDF y difundirlo por WhatsApp.
 */
export async function generateOfficialMinutePdf(
  meetingId: string
): Promise<OfficialMinutePdfResult> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.functions.invoke('generate-meeting-minute', {
    body: {
      meetingId,
      action: 'generate_pdf',
    },
  });

  if (error) {
    throw error;
  }

  const raw = (data ?? {}) as Partial<OfficialMinutePdfResult>;
  const pdfPath = String(raw.pdfPath ?? '');
  const pdfUrl = String(raw.pdfUrl ?? (pdfPath ? getPublicMinutePdfUrl(pdfPath) : ''));
  const whatsappText = String(
    raw.whatsappText ??
    (pdfUrl
      ? `📄 Acta Oficial — Asociación Bello Horizonte\nDescarga el PDF aquí: ${pdfUrl}`
      : '📄 Acta Oficial — Asociación Bello Horizonte')
  );
  const whatsappShareUrl = String(
    raw.whatsappShareUrl ?? buildWhatsAppShareUrl(whatsappText)
  );

  return {
    pdfPath,
    pdfUrl,
    whatsappText,
    whatsappShareUrl,
  };
}

export async function purgeMeetingAudio(meetingId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.functions.invoke('generate-meeting-minute', {
    body: {
      meetingId,
      action: 'purge_audio',
    },
  });
  if (error) {
    throw error;
  }
}

export async function signMinute(params: {
  minuteId: string;
  userId: string;
  tipo: MinuteSignatureType;
}): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.from('minute_signatures').insert({
    minute_id: params.minuteId,
    user_id: params.userId,
    tipo: params.tipo,
    dispositivo_meta: {
      platform: Platform.OS,
      device_brand: getDeviceBrandLabel(),
    },
  });

  if (error) {
    if (error.code === '23505') {
      return;
    }
    throw error;
  }
}


// ============================================================================
// Expansión v2: Roles de Gobernanza, Directorio, Proyectos y Mi Estado de Cuenta
// ============================================================================

export function canRemoveMembers(role?: MembershipRole | null): boolean {
  return role === 'admin' || role === 'presidente';
}

export function canCollectPayments(role?: MembershipRole | null): boolean {
  return role === 'tesorero' || role === 'admin';
}

export function canApproveFines(role?: MembershipRole | null): boolean {
  return role === 'presidente' || role === 'admin';
}

export function canViewGroupTreasury(role?: MembershipRole | null): boolean {
  return role === 'tesorero' || role === 'presidente' || role === 'admin';
}

export async function getGroupDirectory(groupId: string): Promise<DirectoryEntry[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_group_directory', {
    p_group_id: groupId,
  });
  if (error) {
    throw error;
  }
  return (data ?? []) as DirectoryEntry[];
}

export async function removeGroupMember(
  membershipId: string,
  motivo?: string | null
): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('remove_group_member', {
    p_membership_id: membershipId,
    p_motivo: motivo?.trim() || null,
  });
  if (error) {
    throw error;
  }
}

export async function linkMyAccountWithRoster(
  groupId: string,
  dni: string
): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('link_my_account_with_roster', {
    p_group_id: groupId,
    p_dni: dni.trim(),
  });
  if (error) {
    throw error;
  }
}

export async function getGroupProjectsProgress(
  groupId: string
): Promise<ProjectProgressRecord[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_group_projects_progress', {
    p_group_id: groupId,
  });
  if (error) {
    throw error;
  }
  return (data ?? []) as ProjectProgressRecord[];
}

export async function getMyAccountStatement(
  groupId: string
): Promise<AccountStatementRecord[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_my_account_statement', {
    p_group_id: groupId,
  });
  if (error) {
    throw error;
  }
  return (data ?? []) as AccountStatementRecord[];
}

export function canManageRoster(role?: MembershipRole | null): boolean {
  return role === 'admin' || role === 'presidente' || role === 'tesorero';
}

export function canEditRoster(role?: MembershipRole | null): boolean {
  return role === 'admin' || role === 'presidente';
}

export async function getAssociationRoster(groupId: string): Promise<RosterRecord[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('association_roster')
    .select(
      'id, group_id, apellidos_nombres, manzana, lote, dni, telefono, correo, rol_asignado, linked_user_id, estado, fecha_desde, fecha_hasta, created_at'
    )
    .eq('group_id', groupId)
    .order('apellidos_nombres', { ascending: true });
  if (error) {
    throw error;
  }
  return (data ?? []) as RosterRecord[];
}

export async function addRosterMember(params: {
  groupId: string;
  apellidosNombres: string;
  dni?: string | null;
  manzana?: string | null;
  lote?: string | null;
  telefono?: string | null;
  fechaDesde: string;
  createdBy: string;
}): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.from('association_roster').insert({
    group_id: params.groupId,
    apellidos_nombres: params.apellidosNombres.trim(),
    dni: params.dni?.trim() || null,
    manzana: params.manzana?.trim().toUpperCase() || null,
    lote: params.lote?.trim() || null,
    telefono: params.telefono?.trim() || null,
    fecha_desde: params.fechaDesde,
    fecha_hasta: null,
    created_by: params.createdBy,
  });
  if (error) {
    throw error;
  }
}

export async function updateRosterMember(params: {
  rosterId: string;
  groupId: string;
  apellidosNombres: string;
  dni?: string | null;
  manzana?: string | null;
  lote?: string | null;
  telefono?: string | null;
  rolAsignado: MembershipRole;
  fechaDesde: string;
  fechaHasta?: string | null;
}): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('association_roster')
    .update({
      apellidos_nombres: params.apellidosNombres.trim(),
      dni: params.dni?.trim() || null,
      manzana: params.manzana?.trim().toUpperCase() || null,
      lote: params.lote?.trim() || null,
      telefono: params.telefono?.trim() || null,
      rol_asignado: params.rolAsignado,
      fecha_desde: params.fechaDesde,
      fecha_hasta: params.fechaHasta?.trim() || null,
    })
    .eq('id', params.rosterId)
    .eq('group_id', params.groupId);
  if (error) {
    throw error;
  }
}

export async function getGroupMeetingsOverview(
  groupId: string
): Promise<MeetingOverviewCountRecord[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_group_meetings_overview', {
    p_group_id: groupId,
  });
  if (error) {
    throw error;
  }
  return (data ?? []) as MeetingOverviewCountRecord[];
}

export async function getMeetingRosterAttendance(
  meetingId: string
): Promise<MeetingRosterAttendanceEntry[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_meeting_attendance_roster', {
    p_meeting_id: meetingId,
  });
  if (error) {
    throw error;
  }
  return (data ?? []) as MeetingRosterAttendanceEntry[];
}

export async function getConceptCollectionSummary(
  groupId: string,
  year: number | null,
  month: number | null
): Promise<ConceptCollectionSummaryRecord[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_concept_collection_summary', {
    p_group_id: groupId,
    p_year: year,
    p_month: month,
  });
  if (error) {
    throw error;
  }
  return (data ?? []) as ConceptCollectionSummaryRecord[];
}

export async function getConceptDelinquentsDetail(
  groupId: string,
  conceptKey: string | null,
  year: number | null,
  month: number | null
): Promise<ConceptDelinquentRecord[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_concept_delinquents_detail', {
    p_group_id: groupId,
    p_concept_key: conceptKey,
    p_year: year,
    p_month: month,
  });
  if (error) {
    throw error;
  }
  return (data ?? []) as ConceptDelinquentRecord[];
}

export async function createProjectConcept(params: {
  groupId: string;
  titulo: string;
  categoria: string;
  descripcion?: string | null;
  metaDinamica: boolean;
  metaRecaudacion: number;
  costoServicio: number;
  createdBy: string;
}): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.from('projects').insert({
    group_id: params.groupId,
    titulo: params.titulo.trim(),
    categoria: params.categoria,
    descripcion: params.descripcion?.trim() || null,
    estado: 'aprobado',
    meta_dinamica: params.metaDinamica,
    meta_recaudacion: params.metaDinamica ? 0 : Math.max(0, params.metaRecaudacion),
    costo_servicio: Math.max(0, params.costoServicio),
    created_by: params.createdBy,
  });
  if (error) {
    throw error;
  }
}

export async function getGroupFeeConcepts(groupId: string): Promise<FeeConceptRecord[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('fee_concepts')
    .select('id, group_id, project_id, titulo, tipo, monto, periodo, fecha_vencimiento, created_at')
    .eq('group_id', groupId)
    .order('created_at', { ascending: false });
  if (error) {
    throw error;
  }
  return (data ?? []) as FeeConceptRecord[];
}

export async function createFeeConceptAndAssign(params: {
  groupId: string;
  projectId?: string | null;
  titulo: string;
  tipo: FeeConceptType;
  monto: number;
  periodo: string;
  fechaVencimiento?: string | null;
  createdBy: string;
}): Promise<number> {
  const supabase = getSupabaseClient();
  const { data: created, error } = await supabase
    .from('fee_concepts')
    .insert({
      group_id: params.groupId,
      project_id: params.projectId || null,
      titulo: params.titulo.trim(),
      tipo: params.tipo,
      monto: params.monto,
      periodo: params.periodo,
      fecha_vencimiento: params.fechaVencimiento || null,
      created_by: params.createdBy,
    })
    .select('id')
    .single();
  if (error) {
    throw error;
  }
  const { data: assignedCount, error: genErr } = await supabase.rpc(
    'generate_charges_for_concept',
    { p_fee_concept_id: created.id }
  );
  if (genErr) {
    throw genErr;
  }
  return Number(assignedCount ?? 0);
}

export async function getGroupChargesForTreasury(
  groupId: string
): Promise<MemberChargeRecord[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('member_charges')
    .select(
      'id, group_id, user_id, roster_id, tipo_origen, fee_concept_id, fine_id, descripcion, monto_total, monto_pagado, estado, fecha_vencimiento, created_at'
    )
    .eq('group_id', groupId)
    .neq('estado', 'anulado')
    .order('created_at', { ascending: false })
    .limit(400);
  if (error) {
    throw error;
  }
  return (data ?? []) as MemberChargeRecord[];
}

export async function registerChargePayment(params: {
  chargeId: string;
  monto: number;
  metodo?: string;
  notas?: string | null;
}): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('register_charge_payment', {
    p_charge_id: params.chargeId,
    p_monto: params.monto,
    p_metodo: params.metodo ?? 'efectivo',
    p_notas: params.notas ?? null,
  });
  if (error) {
    throw error;
  }
}

export async function getFineRateSchedules(
  groupId: string
): Promise<FineRateScheduleRecord[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('fine_rate_schedules')
    .select('*')
    .eq('group_id', groupId)
    .order('vigente_desde', { ascending: false });
  if (error) {
    throw error;
  }
  return (data ?? []) as FineRateScheduleRecord[];
}

export async function addFineRateSchedule(params: {
  groupId: string;
  vigenteDesde: string;
  vigenteHasta?: string | null;
  montoDirigente: number;
  montoVecino: number;
  acuerdoReferencia?: string | null;
  createdBy: string;
}): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.from('fine_rate_schedules').insert({
    group_id: params.groupId,
    vigente_desde: params.vigenteDesde,
    vigente_hasta: params.vigenteHasta?.trim() || null,
    monto_dirigente: params.montoDirigente,
    monto_vecino: params.montoVecino,
    acuerdo_referencia: params.acuerdoReferencia?.trim() || null,
    activo: true,
    created_by: params.createdBy,
  });
  if (error) {
    throw error;
  }
}

export async function deleteFineRateSchedule(
  scheduleId: string,
  groupId: string
): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('fine_rate_schedules')
    .delete()
    .eq('id', scheduleId)
    .eq('group_id', groupId);
  if (error) {
    throw error;
  }
}

export interface ReniecLookupResult {
  found: boolean;
  dni?: string;
  apellidosNombres?: string;
  nombreCompleto?: string;
  error?: string;
}

export async function lookupReniecDni(dni: string): Promise<ReniecLookupResult> {
  const clean = dni.replace(/\D/g, '');
  if (!/^\d{8}$/.test(clean)) {
    return { found: false, error: 'Ingresa un DNI válido de 8 dígitos.' };
  }
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.functions.invoke('reniec-dni', {
    body: { numero: clean },
  });
  if (error) {
    throw new Error(error.message || 'No se pudo consultar RENIEC.');
  }
  return (data ?? { found: false }) as ReniecLookupResult;
}
