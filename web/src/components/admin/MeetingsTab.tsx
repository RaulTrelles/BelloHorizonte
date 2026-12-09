"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  Plus,
  MapPin,
  Users,
  Mic,
  Sparkles,
  Trash2,
  FileText,
  Printer,
  Save,
  ShieldCheck,
  CheckCircle2,
  Clock,
  Loader2,
  AlertCircle,
  RefreshCw,
  Hash,
  FileCheck2,
  ListChecks,
  Copy,
  Check,
  ExternalLink,
  MessageCircle,
  UserCheck,
  X,
} from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import type {
  AttendanceRealStatus,
  AttendanceResponse,
  BoardTermRow,
  FineRateScheduleRow,
  GroupMemberName,
  MeetingAgreement,
  MeetingAttendanceRow,
  MeetingRosterAttendanceEntry,
  MeetingRow,
  MeetingStatus,
  MemberRole,
  MinuteRow,
  MinuteSignatureRow,
  MinuteSignatureType,
  MinuteStatus,
  RecordingRow,
  RecordingStatus,
  RosterRow,
  TranscriptRow,
} from "@/types/database";
import { formatDateTimePE } from "@/lib/format";

interface MeetingsTabProps {
  groupId: string;
  groupName: string;
  currentUserId: string;
  currentRole: MemberRole;
}

const MEETING_STATUS_META: Record<
  MeetingStatus,
  { label: string; badgeClass: string }
> = {
  programada: {
    label: "Programada",
    badgeClass: "bg-brand-100 text-brand-800 ring-1 ring-inset ring-brand-200",
  },
  en_curso: {
    label: "En curso",
    badgeClass: "bg-amber-100 text-amber-800 ring-1 ring-inset ring-amber-200",
  },
  finalizada: {
    label: "Finalizada",
    badgeClass:
      "bg-emerald-100 text-emerald-800 ring-1 ring-inset ring-emerald-200",
  },
  cancelada: {
    label: "Cancelada",
    badgeClass: "bg-slate-200 text-slate-700 ring-1 ring-inset ring-slate-300",
  },
};

const ATTENDANCE_LABELS: Record<
  AttendanceResponse,
  { label: string; badgeClass: string }
> = {
  asistire: {
    label: "Asistiré",
    badgeClass: "bg-emerald-100 text-emerald-800",
  },
  no_asistire: {
    label: "No asistiré",
    badgeClass: "bg-red-100 text-red-800",
  },
  pendiente: {
    label: "Pendiente",
    badgeClass: "bg-slate-100 text-slate-700",
  },
};

const ATTENDANCE_REAL_STATUS_LABELS: Record<AttendanceRealStatus, string> = {
  asistio: "Asistió",
  falta_justificada: "Falta justificada",
  falta_injustificada: "Falta injustificada",
  pendiente: "Sin registrar",
};

const ATTENDANCE_REAL_STATUS_CLASSES: Record<AttendanceRealStatus, string> = {
  asistio: "border-emerald-200 bg-emerald-50 text-emerald-800",
  falta_justificada: "border-amber-200 bg-amber-50 text-amber-800",
  falta_injustificada: "border-red-200 bg-red-50 text-red-800",
  pendiente: "border-slate-200 bg-slate-50 text-slate-700",
};

const DIRECTIVA_ROLES: ReadonlySet<MemberRole> = new Set([
  "presidente",
  "tesorero",
  "secretario",
  "fiscal",
  "vocal",
  "suplente",
]);

const RECORDING_STATUS_META: Record<
  RecordingStatus,
  { label: string; badgeClass: string }
> = {
  grabando: {
    label: "Grabando",
    badgeClass: "bg-red-100 text-red-800",
  },
  subido: {
    label: "Subido",
    badgeClass: "bg-brand-100 text-brand-800",
  },
  transcribiendo: {
    label: "Transcribiendo",
    badgeClass: "bg-amber-100 text-amber-800",
  },
  transcrito: {
    label: "Transcrito",
    badgeClass: "bg-emerald-100 text-emerald-800",
  },
  error: {
    label: "Error",
    badgeClass: "bg-red-100 text-red-800",
  },
  eliminado: {
    label: "Audio eliminado (Ley 29733)",
    badgeClass: "bg-slate-200 text-slate-700",
  },
};

const MINUTE_STATUS_META: Record<
  MinuteStatus,
  { label: string; badgeClass: string }
> = {
  borrador: {
    label: "Borrador",
    badgeClass: "bg-slate-200 text-slate-800",
  },
  revision: {
    label: "En revisión",
    badgeClass: "bg-amber-100 text-amber-800",
  },
  aprobada: {
    label: "Aprobada",
    badgeClass: "bg-emerald-100 text-emerald-800",
  },
  asentada_en_libro: {
    label: "Asentada en libro",
    badgeClass: "bg-brand-100 text-brand-800",
  },
};

const SIGNATURE_TYPE_LABELS: Record<MinuteSignatureType, string> = {
  acuse_recibo: "Acuse de recibido",
  conformidad_simple: "Conformidad digital",
};

/**
 * Extrae temas tratados y acuerdos (con responsable y plazo) desde el contenido del acta
 * en formato Markdown o texto estructurado generado por IA o redactado manualmente.
 */
function parseStructuredMinute(contenido: string): {
  temasTratados: string[];
  acuerdos: MeetingAgreement[];
} {
  const temasTratados: string[] = [];
  const acuerdos: MeetingAgreement[] = [];

  if (!contenido.trim()) {
    return { temasTratados, acuerdos };
  }

  const lines = contenido.split(/\r?\n/);
  let section: "none" | "temas" | "acuerdos" = "none";

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const lower = line.toLowerCase();
    if (/^#{1,4}\s*/.test(line) || /^[A-ZÁÉÍÓÚÑ\s]{4,}:$/.test(line)) {
      if (
        lower.includes("tema") ||
        lower.includes("orden del día") ||
        lower.includes("orden del dia") ||
        lower.includes("desarrollo")
      ) {
        section = "temas";
        continue;
      }
      if (lower.includes("acuerdo") || lower.includes("compromiso")) {
        section = "acuerdos";
        continue;
      }
      if (/^#{1,4}\s*/.test(line)) {
        section = "none";
        continue;
      }
    }

    // Parseo de tabla Markdown en sección de acuerdos: | Acuerdo | Responsable | Plazo |
    if (section === "acuerdos" && line.startsWith("|") && line.endsWith("|")) {
      const cells = line
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      if (
        cells.length >= 1 &&
        !cells[0].toLowerCase().includes("acuerdo") &&
        !/^[-:\s]+$/.test(cells[0])
      ) {
        acuerdos.push({
          acuerdo: cells[0],
          responsable: cells[1] || "Directiva",
          plazo: cells[2] || "Por definir",
        });
      }
      continue;
    }

    const bulletMatch = line.match(/^(?:[-*•]|\d+[.)])\s+(.+)$/);
    if (!bulletMatch) continue;
    const itemText = bulletMatch[1].trim();

    if (section === "temas") {
      temasTratados.push(itemText);
    } else if (section === "acuerdos") {
      const respMatch = itemText.match(
        /responsable\s*:\s*([^|;—–-]+?)(?=\s*(?:\||;|—|–|plazo\s*:|$))/i
      );
      const plazoMatch = itemText.match(
        /plazo\s*:\s*([^|;—–]+?)(?=\s*(?:\||;|—|–|$))/i
      );
      const cleanAcuerdo = itemText
        .replace(/\(?\s*responsable\s*:[^|;)]+\)?/gi, "")
        .replace(/\(?\s*plazo\s*:[^|;)]+\)?/gi, "")
        .replace(/[\s|;—–-]+$/, "")
        .trim();

      acuerdos.push({
        acuerdo: cleanAcuerdo || itemText,
        responsable: respMatch?.[1]?.trim() || "Directiva",
        plazo: plazoMatch?.[1]?.trim() || "Por definir",
      });
    }
  }

  return { temasTratados, acuerdos };
}

async function computeSha256Hex(text: string): Promise<string | null> {
  if (typeof window === "undefined" || !window.crypto?.subtle) {
    return null;
  }
  const encoder = new TextEncoder();
  const data = encoder.encode(text);
  const hashBuffer = await window.crypto.subtle.digest("SHA-256", data);
  const bytes = Array.from(new Uint8Array(hashBuffer));
  return bytes.map((b) => b.toString(16).padStart(2, "0")).join("");
}

function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

const MONTH_OPTIONS = [
  { value: "1", label: "Enero" },
  { value: "2", label: "Febrero" },
  { value: "3", label: "Marzo" },
  { value: "4", label: "Abril" },
  { value: "5", label: "Mayo" },
  { value: "6", label: "Junio" },
  { value: "7", label: "Julio" },
  { value: "8", label: "Agosto" },
  { value: "9", label: "Septiembre" },
  { value: "10", label: "Octubre" },
  { value: "11", label: "Noviembre" },
  { value: "12", label: "Diciembre" },
] as const;

function getMeetingDateIsoPeru(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Lima",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

function getMeetingYearMonth(
  iso: string
): { year: string; month: string } | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Lima",
      year: "numeric",
      month: "numeric",
    }).formatToParts(d);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    if (year && month) return { year, month };
  } catch {
    // Fallback a fecha local
  }
  return { year: String(d.getFullYear()), month: String(d.getMonth() + 1) };
}

export function MeetingsTab({
  groupId,
  groupName,
  currentUserId,
  currentRole,
}: MeetingsTabProps) {
  const [meetings, setMeetings] = useState<MeetingRow[]>([]);
  const [meetingOverviews, setMeetingOverviews] = useState<
    Record<
      string,
      {
        asistio_count: number;
        justificada_count: number;
        injustificada_count: number;
        minute_estado: MinuteStatus | null;
        minute_pdf_path: string | null;
      }
    >
  >({});
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(
    null
  );
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [filterYear, setFilterYear] = useState<string>("all");
  const [filterMonth, setFilterMonth] = useState<string>("all");
  const filterInitializedRef = useRef(false);
  const [memberNames, setMemberNames] = useState<Record<string, string>>({});

  // Detalle de la reunión seleccionada
  const [attendance, setAttendance] = useState<MeetingAttendanceRow[]>([]);
  const [rosterAttendance, setRosterAttendance] = useState<
    MeetingRosterAttendanceEntry[]
  >([]);
  const [rosterAttendanceError, setRosterAttendanceError] = useState<
    string | null
  >(null);
  const [rosterList, setRosterList] = useState<RosterRow[]>([]);
  const [boardTerms, setBoardTerms] = useState<BoardTermRow[]>([]);
  const [fineSchedules, setFineSchedules] = useState<FineRateScheduleRow[]>([]);
  const [activeScheduleRef, setActiveScheduleRef] = useState<string | null>(null);
  const [fineDirigenteInput, setFineDirigenteInput] = useState<string>("50");
  const [fineVecinoInput, setFineVecinoInput] = useState<string>("30");
  const [attendanceDrafts, setAttendanceDrafts] = useState<
    Record<
      string,
      {
        userId: string | null;
        rosterId: string | null;
        estado: AttendanceRealStatus;
      }
    >
  >({});
  const [savingAttendanceBatch, setSavingAttendanceBatch] = useState(false);
  const [attendanceFeedback, setAttendanceFeedback] = useState<string | null>(
    null
  );
  const [meetingFinesTotal, setMeetingFinesTotal] = useState<number>(0);
  const [recordings, setRecordings] = useState<RecordingRow[]>([]);
  const [showRecordingBlocks, setShowRecordingBlocks] = useState(false);
  const [transcriptsByRec, setTranscriptsByRec] = useState<
    Record<string, TranscriptRow[]>
  >({});
  const [minute, setMinute] = useState<MinuteRow | null>(null);
  const [signatures, setSignatures] = useState<MinuteSignatureRow[]>([]);

  // Estados de carga y mensajes
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Formulario nueva reunión
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newTitulo, setNewTitulo] = useState("");
  const [newFecha, setNewFecha] = useState("");
  const [newLugar, setNewLugar] = useState("");
  const [newAgenda, setNewAgenda] = useState("");
  const [creatingMeeting, setCreatingMeeting] = useState(false);

  // Editor de acta
  const [minuteContent, setMinuteContent] = useState("");
  const [minuteEstado, setMinuteEstado] = useState<MinuteStatus>("borrador");
  const [minutePlazoObs, setMinutePlazoObs] = useState("");
  const [savingMinute, setSavingMinute] = useState(false);
  const [generatingAI, setGeneratingAI] = useState(false);
  const [retryingAudio, setRetryingAudio] = useState(false);
  const [purgingAudio, setPurgingAudio] = useState(false);
  const [updatingMeetingStatus, setUpdatingMeetingStatus] = useState(false);
  const [togglingAttendanceId, setTogglingAttendanceId] = useState<
    string | null
  >(null);

  // Doble confirmación directiva + PDF oficial + WhatsApp
  const [confirmingRole, setConfirmingRole] = useState<
    "presidente" | "secretario" | null
  >(null);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [serverWhatsappText, setServerWhatsappText] = useState<string | null>(
    null
  );
  const [copiedWa, setCopiedWa] = useState(false);
  const copiedWaTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copiedWaTimeoutRef.current !== null) {
        clearTimeout(copiedWaTimeoutRef.current);
      }
    };
  }, []);

  const loadMeetingsList = useCallback(async () => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setLoadingList(true);
    setErrorMsg(null);
    try {
      const [meetingsRes, namesRes, overviewRes] = await Promise.all([
        supabase
          .from("meetings")
          .select(
            "id, group_id, titulo, fecha, lugar, agenda, estado, created_by, created_at"
          )
          .eq("group_id", groupId)
          .order("fecha", { ascending: false }),
        supabase.rpc("get_group_member_names", { p_group_id: groupId }),
        supabase.rpc("get_group_meetings_overview", { p_group_id: groupId }),
      ]);

      if (meetingsRes.error) throw meetingsRes.error;

      const list = (meetingsRes.data ?? []) as MeetingRow[];
      setMeetings(list);

      if (!overviewRes.error && Array.isArray(overviewRes.data)) {
        const ovMap: Record<
          string,
          {
            asistio_count: number;
            justificada_count: number;
            injustificada_count: number;
            minute_estado: MinuteStatus | null;
            minute_pdf_path: string | null;
          }
        > = {};
        for (const ov of overviewRes.data as Array<{
          meeting_id: string;
          asistio_count: number;
          justificada_count: number;
          injustificada_count: number;
          minute_estado: MinuteStatus | null;
          minute_pdf_path: string | null;
        }>) {
          ovMap[ov.meeting_id] = ov;
        }
        setMeetingOverviews(ovMap);
      }

      if (!filterInitializedRef.current && list.length > 0) {
        const latest = getMeetingYearMonth(list[0].fecha);
        if (latest) {
          setFilterYear(latest.year);
          setFilterMonth(latest.month);
        }
        filterInitializedRef.current = true;
      }

      const namesMap: Record<string, string> = {};
      if (!namesRes.error && Array.isArray(namesRes.data)) {
        for (const item of namesRes.data as GroupMemberName[]) {
          namesMap[item.user_id] = item.nombre || "Vecino";
        }
      }
      setMemberNames(namesMap);

      setSelectedMeetingId((prev) => {
        if (prev && list.some((m) => m.id === prev)) return prev;
        return list.length > 0 ? list[0].id : null;
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudieron cargar las reuniones del grupo."
      );
    } finally {
      setLoadingList(false);
    }
  }, [groupId]);

  const loadMeetingDetail = useCallback(async (meetingId: string) => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setLoadingDetail(true);
    setErrorMsg(null);
    setRosterAttendance([]);
    setRosterAttendanceError(null);
    try {
      const [attRes, recRes, minRes, rosterAttendanceRes] = await Promise.all([
        supabase
          .from("meeting_attendance")
          .select(
            "id, meeting_id, user_id, roster_id, respuesta, asistio, estado_asistencia, updated_at"
          )
          .eq("meeting_id", meetingId)
          .order("updated_at", { ascending: false }),
        supabase
          .from("recordings")
          .select(
            "id, meeting_id, storage_path, consentimientos, estado, created_at"
          )
          .eq("meeting_id", meetingId)
          .order("created_at", { ascending: true }),
        supabase
          .from("minutes")
          .select(
            "id, meeting_id, contenido, estado, pdf_path, hash_sha256, plazo_observaciones_hasta, aprobada_por, aprobada_presidente_por, aprobada_presidente_at, aprobada_secretario_por, aprobada_secretario_at, created_at"
          )
          .eq("meeting_id", meetingId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase.rpc("get_meeting_attendance_roster", {
          p_meeting_id: meetingId,
        }),
      ]);

      if (attRes.error) throw attRes.error;
      if (recRes.error) throw recRes.error;
      if (minRes.error) throw minRes.error;

      setAttendance((attRes.data ?? []) as MeetingAttendanceRow[]);
      setAttendanceDrafts({});
      if (rosterAttendanceRes.error) {
        setRosterAttendance([]);
        setRosterAttendanceError(
          `No se pudo cargar la asistencia del padrón: ${rosterAttendanceRes.error.message}`
        );
      } else {
        setRosterAttendance(
          (rosterAttendanceRes.data ??
            []) as MeetingRosterAttendanceEntry[]
        );
        setRosterAttendanceError(null);
      }

      // Cargar padrón activo, períodos directivos, tarifario histórico y total real de multas
      const [rosterRes, finesRes, termsRes, schedRes] = await Promise.all([
        supabase
          .from("association_roster")
          .select("*")
          .eq("group_id", groupId)
          .eq("estado", "activo")
          .order("apellidos_nombres", { ascending: true }),
        supabase
          .from("attendance_fines")
          .select("monto, estado")
          .eq("meeting_id", meetingId)
          .in("estado", ["propuesta", "aprobada"]),
        supabase
          .from("board_terms")
          .select("*")
          .eq("group_id", groupId)
          .eq("activo", true),
        supabase
          .from("fine_rate_schedules")
          .select("*")
          .eq("group_id", groupId)
          .eq("activo", true)
          .order("vigente_desde", { ascending: false }),
      ]);
      if (Array.isArray(rosterRes.data)) {
        setRosterList(rosterRes.data as RosterRow[]);
      }
      if (Array.isArray(termsRes.data)) {
        setBoardTerms(termsRes.data as BoardTermRow[]);
      }
      if (Array.isArray(schedRes.data)) {
        setFineSchedules(schedRes.data as FineRateScheduleRow[]);
      }
      if (Array.isArray(finesRes.data)) {
        const sumFines = (finesRes.data as { monto: number }[]).reduce(
          (acc, f) => acc + Number(f.monto || 0),
          0
        );
        setMeetingFinesTotal(sumFines);
      } else {
        setMeetingFinesTotal(0);
      }

      const recRows = (recRes.data ?? []) as RecordingRow[];
      setRecordings(recRows);

      if (recRows.length > 0) {
        const recIds = recRows.map((r) => r.id);
        const { data: transData, error: transErr } = await supabase
          .from("transcripts")
          .select("id, recording_id, texto, proveedor, created_at")
          .in("recording_id", recIds)
          .order("created_at", { ascending: true });

        if (transErr) throw transErr;

        const grouped: Record<string, TranscriptRow[]> = {};
        for (const t of (transData ?? []) as TranscriptRow[]) {
          if (!grouped[t.recording_id]) grouped[t.recording_id] = [];
          grouped[t.recording_id].push(t);
        }
        setTranscriptsByRec(grouped);
      } else {
        setTranscriptsByRec({});
      }

      const foundMinute = (minRes.data as MinuteRow | null) ?? null;
      setMinute(foundMinute);
      setMinuteContent(foundMinute?.contenido ?? "");
      setMinuteEstado(foundMinute?.estado ?? "borrador");
      setMinutePlazoObs(
        toDatetimeLocalValue(foundMinute?.plazo_observaciones_hasta ?? null)
      );
      setServerWhatsappText(null);

      if (foundMinute?.pdf_path) {
        const { data } = supabase.storage
          .from("meeting-minutes-pdf")
          .getPublicUrl(foundMinute.pdf_path);
        setPdfUrl(
          data.publicUrl && /^https?:\/\//i.test(data.publicUrl)
            ? data.publicUrl
            : null
        );
      } else {
        setPdfUrl(null);
      }

      if (foundMinute) {
        const { data: sigData, error: sigErr } = await supabase
          .from("minute_signatures")
          .select(
            "id, minute_id, user_id, tipo, firmado_at, firma_texto, dispositivo_meta"
          )
          .eq("minute_id", foundMinute.id)
          .order("firmado_at", { ascending: true });

        if (sigErr) throw sigErr;
        setSignatures((sigData ?? []) as MinuteSignatureRow[]);
      } else {
        setSignatures([]);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo cargar el detalle de la reunión."
      );
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    loadMeetingsList();
  }, [loadMeetingsList]);

  useEffect(() => {
    if (selectedMeetingId) {
      loadMeetingDetail(selectedMeetingId);
    } else {
      setAttendance([]);
      setRecordings([]);
      setTranscriptsByRec({});
      setMinute(null);
      setSignatures([]);
      setMinuteContent("");
      setMinuteEstado("borrador");
      setMinutePlazoObs("");
    }
  }, [selectedMeetingId, loadMeetingDetail]);

  const availableYears = useMemo(() => {
    const years = new Set<string>();
    for (const m of meetings) {
      const ym = getMeetingYearMonth(m.fecha);
      if (ym) years.add(ym.year);
    }
    return Array.from(years).sort((a, b) => Number(b) - Number(a));
  }, [meetings]);

  const latestYearMonth = useMemo(() => {
    if (meetings.length === 0) return null;
    return getMeetingYearMonth(meetings[0].fecha);
  }, [meetings]);

  const filteredMeetings = useMemo(() => {
    return meetings.filter((m) => {
      const ym = getMeetingYearMonth(m.fecha);
      if (!ym) return true;
      if (filterYear !== "all" && ym.year !== filterYear) return false;
      if (filterMonth !== "all" && ym.month !== filterMonth) return false;
      return true;
    });
  }, [meetings, filterYear, filterMonth]);

  useEffect(() => {
    if (filteredMeetings.length === 0) {
      if (selectedMeetingId !== null) setSelectedMeetingId(null);
      return;
    }
    if (
      !selectedMeetingId ||
      !filteredMeetings.some((m) => m.id === selectedMeetingId)
    ) {
      setSelectedMeetingId(filteredMeetings[0].id);
    }
  }, [filteredMeetings, selectedMeetingId]);

  const selectedMeeting = useMemo(
    () => meetings.find((m) => m.id === selectedMeetingId) ?? null,
    [meetings, selectedMeetingId]
  );

  // Precargar tarifa histórica vigente para la fecha de la reunión seleccionada
  useEffect(() => {
    if (!selectedMeeting) return;
    const meetingDateIso = getMeetingDateIsoPeru(selectedMeeting.fecha);
    const matched = fineSchedules.find(
      (s) =>
        s.activo &&
        s.vigente_desde <= meetingDateIso &&
        (!s.vigente_hasta || s.vigente_hasta >= meetingDateIso)
    );
    if (matched) {
      setFineDirigenteInput(String(matched.monto_dirigente));
      setFineVecinoInput(String(matched.monto_vecino));
      setActiveScheduleRef(
        matched.acuerdo_referencia ||
          `Tramo vigente desde ${matched.vigente_desde}`
      );
    } else {
      setFineDirigenteInput("50");
      setFineVecinoInput("30");
      setActiveScheduleRef(null);
    }
  }, [selectedMeeting, fineSchedules]);

  const structured = useMemo(
    () => parseStructuredMinute(minuteContent),
    [minuteContent]
  );

  async function handleCreateMeeting(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!newTitulo.trim() || !newFecha) {
      setErrorMsg("Completa el título y la fecha/hora de la reunión.");
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setCreatingMeeting(true);
    try {
      const isoDate = new Date(newFecha).toISOString();
      const { data, error } = await supabase
        .from("meetings")
        .insert({
          group_id: groupId,
          titulo: newTitulo.trim(),
          fecha: isoDate,
          lugar: newLugar.trim() || null,
          agenda: newAgenda.trim() || null,
          estado: "programada",
          created_by: currentUserId,
        })
        .select(
          "id, group_id, titulo, fecha, lugar, agenda, estado, created_by, created_at"
        )
        .single();

      if (error) throw error;

      setNewTitulo("");
      setNewFecha("");
      setNewLugar("");
      setNewAgenda("");
      setShowCreateForm(false);
      setSuccessMsg("Reunión convocada correctamente.");
      await loadMeetingsList();
      const createdYm = getMeetingYearMonth(isoDate);
      if (createdYm) {
        setFilterYear(createdYm.year);
        setFilterMonth(createdYm.month);
      }
      if (data?.id) {
        setSelectedMeetingId(data.id as string);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "No se pudo crear la reunión."
      );
    } finally {
      setCreatingMeeting(false);
    }
  }

  async function handleUpdateMeetingStatus(nextStatus: MeetingStatus) {
    if (!selectedMeeting) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setUpdatingMeetingStatus(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const { error } = await supabase
        .from("meetings")
        .update({ estado: nextStatus })
        .eq("id", selectedMeeting.id)
        .eq("group_id", groupId);

      if (error) throw error;
      setMeetings((prev) =>
        prev.map((m) =>
          m.id === selectedMeeting.id ? { ...m, estado: nextStatus } : m
        )
      );
      setSuccessMsg(
        `Estado de reunión actualizado a "${MEETING_STATUS_META[nextStatus].label}".`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo actualizar el estado de la reunión."
      );
    } finally {
      setUpdatingMeetingStatus(false);
    }
  }

  function handleSelectAttendanceDraft(
    subjectKey: string,
    userId: string | null,
    rosterId: string | null,
    nextStatus: AttendanceRealStatus
  ) {
    setAttendanceFeedback(null);
    setErrorMsg(null);
    setAttendanceDrafts((prev) => ({
      ...prev,
      [subjectKey]: { userId, rosterId, estado: nextStatus },
    }));
  }

  async function handleSaveAttendanceBatch() {
    if (!selectedMeetingId) return;
    const entries = Object.entries(attendanceDrafts);
    if (entries.length === 0) return;

    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setSavingAttendanceBatch(true);
    setErrorMsg(null);
    setAttendanceFeedback(null);
    try {
      const parsedDirigente = Math.max(0, Number(fineDirigenteInput) || 50);
      const parsedVecino = Math.max(0, Number(fineVecinoInput) || 30);
      let chargedCount = 0;
      let proposedCount = 0;
      let totalAppliedFines = 0;

      const results = await Promise.all(
        entries.map(async ([, draft]) => {
          const { data, error } = await supabase.rpc(
            "mark_meeting_attendance_and_fine",
            {
              p_meeting_id: selectedMeetingId,
              p_user_id: draft.userId,
              p_roster_id: draft.rosterId,
              p_estado_asistencia: draft.estado,
              p_monto_multa:
                draft.estado === "falta_injustificada" ? parsedVecino : null,
              p_monto_dirigente:
                draft.estado === "falta_injustificada" ? parsedDirigente : null,
              p_monto_vecino:
                draft.estado === "falta_injustificada" ? parsedVecino : null,
            }
          );
          if (error) throw error;
          return { draft, data };
        })
      );

      for (const item of results) {
        const res = item.data as {
          charged_directly?: boolean;
          fine_status?: string | null;
          monto_aplicado?: number | null;
        } | null;
        if (item.draft.estado === "falta_injustificada") {
          totalAppliedFines += Number(res?.monto_aplicado || 0);
          if (res?.charged_directly) chargedCount++;
          else if (res?.fine_status === "propuesta") proposedCount++;
        }
      }

      setAttendanceDrafts({});
      await loadMeetingDetail(selectedMeetingId);

      const fineSummary =
        chargedCount > 0
          ? ` (${chargedCount} multa(s) por un total de S/ ${totalAppliedFines.toFixed(2)} cargadas al Estado de Cuenta).`
          : proposedCount > 0
          ? ` (${proposedCount} multa(s) por S/ ${totalAppliedFines.toFixed(2)} propuestas para aprobación).`
          : ".";
      setAttendanceFeedback(
        `Se guardaron ${entries.length} registros de asistencia${fineSummary}`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo guardar la lista de asistencia."
      );
    } finally {
      setSavingAttendanceBatch(false);
    }
  }

  async function handleMarkAttendanceStatus(
    subjectKey: string,
    userId: string | null,
    rosterId: string | null,
    nextStatus: AttendanceRealStatus
  ) {
    handleSelectAttendanceDraft(subjectKey, userId, rosterId, nextStatus);
  }

  async function handleToggleAsistio(row: MeetingAttendanceRow) {
    await handleMarkAttendanceStatus(
      row.id,
      row.user_id,
      row.roster_id ?? null,
      row.asistio ? "pendiente" : "asistio"
    );
  }

  async function handleRetryFailedTranscriptions() {
    if (!selectedMeeting) return;
    const pending = recordings.filter(
      (r) =>
        r.estado === "error" ||
        r.estado === "transcribiendo" ||
        r.estado === "subido"
    );
    if (pending.length === 0) return;

    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setRetryingAudio(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    let okCount = 0;
    let failCount = 0;
    try {
      for (const rec of pending) {
        const { data, error } = await supabase.functions.invoke(
          "transcribe-meeting-chunk",
          {
            body: { recordingId: rec.id },
          }
        );
        if (error || (data && data.ok === false)) {
          failCount += 1;
        } else {
          okCount += 1;
        }
      }
      await loadMeetingDetail(selectedMeeting.id);
      if (okCount > 0) {
        setSuccessMsg(
          `Reintento finalizado: ${okCount} bloque(s) transcritos${
            failCount > 0 ? `, ${failCount} con error` : ""
          }. Ya puedes generar el borrador de acta con IA.`
        );
      } else {
        setErrorMsg(
          `No se pudo transcribir ningún bloque (${failCount} errores). Verifica que el servicio STT esté disponible.`
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo reintentar la transcripción."
      );
    } finally {
      setRetryingAudio(false);
    }
  }

  async function handleGenerateMinuteAI() {
    if (!selectedMeeting) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setGeneratingAI(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const { data, error } = await supabase.functions.invoke(
        "generate-meeting-minute",
        {
          body: {
            meetingId: selectedMeeting.id,
            action: "generate",
          },
        }
      );

      if (error) throw error;

      const fnError =
        data && typeof data === "object" && "error" in data
          ? String((data as { error: unknown }).error)
          : null;
      if (fnError) {
        throw new Error(fnError);
      }

      setSuccessMsg(
        "Borrador de acta generado con IA. Revisa el contenido y guarda los ajustes."
      );
      await loadMeetingDetail(selectedMeeting.id);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo generar el borrador de acta con IA."
      );
    } finally {
      setGeneratingAI(false);
    }
  }

  async function handlePurgeAudio() {
    if (!selectedMeeting) return;
    const confirmed = window.confirm(
      "¿Eliminar permanentemente todos los archivos de audio de esta reunión en Supabase Storage (cumplimiento Ley 29733)? Las transcripciones y el acta se conservarán."
    );
    if (!confirmed) return;

    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setPurgingAudio(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const { data, error } = await supabase.functions.invoke(
        "generate-meeting-minute",
        {
          body: {
            meetingId: selectedMeeting.id,
            action: "purge_audio",
          },
        }
      );

      if (error) throw error;

      const fnError =
        data && typeof data === "object" && "error" in data
          ? String((data as { error: unknown }).error)
          : null;
      if (fnError) {
        throw new Error(fnError);
      }

      setSuccessMsg(
        "Audios eliminados de Storage conforme a la Ley N.° 29733."
      );
      await loadMeetingDetail(selectedMeeting.id);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudieron eliminar los audios de Storage."
      );
    } finally {
      setPurgingAudio(false);
    }
  }

  async function handleSaveMinute(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedMeeting) return;

    if (!minuteContent.trim()) {
      setErrorMsg("El contenido del acta no puede estar vacío.");
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setSavingMinute(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const cleanContent = minuteContent.trim();
      const computedHash = await computeSha256Hex(cleanContent);
      const plazoIso = minutePlazoObs
        ? new Date(minutePlazoObs).toISOString()
        : null;
      const aprobadaPor =
        minuteEstado === "aprobada" || minuteEstado === "asentada_en_libro"
          ? minute?.aprobada_por ?? currentUserId
          : null;

      if (minute) {
        const { error } = await supabase
          .from("minutes")
          .update({
            contenido: cleanContent,
            estado: minuteEstado,
            hash_sha256: computedHash ?? minute.hash_sha256,
            plazo_observaciones_hasta: plazoIso,
            aprobada_por: aprobadaPor,
          })
          .eq("id", minute.id);

        if (error) throw error;
      } else {
        const { error } = await supabase.from("minutes").insert({
          meeting_id: selectedMeeting.id,
          contenido: cleanContent,
          estado: minuteEstado,
          hash_sha256: computedHash,
          plazo_observaciones_hasta: plazoIso,
          aprobada_por: aprobadaPor,
        });

        if (error) throw error;
      }

      setSuccessMsg("Acta guardada y hash SHA-256 actualizado correctamente.");
      await loadMeetingDetail(selectedMeeting.id);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "No se pudo guardar el acta."
      );
    } finally {
      setSavingMinute(false);
    }
  }

  function handlePrintMinute() {
    window.print();
  }

  async function handleConfirmByRole(role: "presidente" | "secretario") {
    if (!minute || !selectedMeeting) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setConfirmingRole(role);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const { error } = await supabase.rpc("confirm_minute_by_role", {
        p_minute_id: minute.id,
        p_as_role: role,
      });

      if (error) throw error;

      setSuccessMsg(
        role === "presidente"
          ? "Acta confirmada como Presidente correctamente."
          : "Acta confirmada como Secretario/a correctamente."
      );
      await loadMeetingDetail(selectedMeeting.id);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo registrar la confirmación directiva."
      );
    } finally {
      setConfirmingRole(null);
    }
  }

  async function handleGeneratePdf() {
    if (!selectedMeeting || !minute) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setGeneratingPdf(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const { data, error } = await supabase.functions.invoke(
        "generate-meeting-minute",
        {
          body: {
            meetingId: selectedMeeting.id,
            action: "generate_pdf",
          },
        }
      );

      if (error) throw error;

      const payload = (data ?? {}) as {
        error?: unknown;
        pdfUrl?: unknown;
        pdf_url?: unknown;
        whatsappText?: unknown;
        whatsappMessage?: unknown;
      };

      if (payload.error) {
        throw new Error(String(payload.error));
      }

      const returnedUrl =
        typeof payload.pdfUrl === "string"
          ? payload.pdfUrl
          : typeof payload.pdf_url === "string"
            ? payload.pdf_url
            : null;
      const returnedWaText =
        typeof payload.whatsappText === "string"
          ? payload.whatsappText
          : typeof payload.whatsappMessage === "string"
            ? payload.whatsappMessage
            : null;

      await loadMeetingDetail(selectedMeeting.id);
      if (returnedUrl && /^https?:\/\//i.test(returnedUrl)) {
        setPdfUrl(returnedUrl);
      }
      if (returnedWaText) setServerWhatsappText(returnedWaText);

      setSuccessMsg(
        "PDF oficial generado correctamente. Ya puedes descargarlo o difundirlo al grupo de WhatsApp."
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo generar el PDF oficial del acta."
      );
    } finally {
      setGeneratingPdf(false);
    }
  }

  const isDoubleConfirmed = Boolean(
    minute?.aprobada_presidente_at && minute?.aprobada_secretario_at
  );

  const canConfirmPresidente =
    currentRole === "presidente" || currentRole === "admin";
  const canConfirmSecretario =
    currentRole === "secretario" || currentRole === "admin";

  const canEditAttendance =
    currentRole === "admin" ||
    currentRole === "presidente" ||
    currentRole === "tesorero";
  const canManageMeetings =
    canEditAttendance || currentRole === "secretario";

  const whatsappMessage = useMemo(() => {
    if (serverWhatsappText) return serverWhatsappText;
    if (!selectedMeeting) return "";

    const lines: string[] = [
      `*ACTA OFICIAL — ${groupName || "Asociación Bello Horizonte"}*`,
      `📋 *Reunión:* ${selectedMeeting.titulo}`,
      `📅 *Fecha:* ${formatDateTimePE(selectedMeeting.fecha)}`,
      "✅ Aprobada por Presidente y Secretario/a.",
    ];

    if (structured.acuerdos.length > 0) {
      lines.push("", "*Resumen de acuerdos:*");
      structured.acuerdos.slice(0, 5).forEach((item, idx) => {
        const resp = item.responsable ? ` (${item.responsable})` : "";
        const plazo = item.plazo ? ` — Plazo: ${item.plazo}` : "";
        lines.push(`${idx + 1}. ${item.acuerdo}${resp}${plazo}`);
      });
    }

    if (pdfUrl) {
      lines.push("", `📄 *PDF Oficial del Acta:*\n${pdfUrl}`);
    }

    if (minute?.hash_sha256) {
      lines.push(
        "",
        `🔒 *Integridad SHA-256:* ${minute.hash_sha256.slice(0, 16)}...`
      );
    }

    return lines.join("\n");
  }, [
    serverWhatsappText,
    selectedMeeting,
    groupName,
    structured.acuerdos,
    pdfUrl,
    minute?.hash_sha256,
  ]);

  const whatsappShareUrl = useMemo(() => {
    if (!whatsappMessage) return "#";
    return `https://wa.me/?text=${encodeURIComponent(whatsappMessage)}`;
  }, [whatsappMessage]);

  async function handleCopyWhatsAppMessage() {
    if (!whatsappMessage) return;
    try {
      await navigator.clipboard.writeText(whatsappMessage);
      setCopiedWa(true);
      if (copiedWaTimeoutRef.current !== null) {
        clearTimeout(copiedWaTimeoutRef.current);
      }
      copiedWaTimeoutRef.current = setTimeout(() => {
        setCopiedWa(false);
        copiedWaTimeoutRef.current = null;
      }, 2000);
    } catch {
      // Fallback silencioso si el navegador bloquea el portapapeles
    }
  }

  const attendanceCounts = useMemo(() => {
    const getStatus = (a: MeetingAttendanceRow): AttendanceRealStatus =>
      a.estado_asistencia ?? (a.asistio ? "asistio" : "pendiente");
    const asistio = attendance.filter((a) => getStatus(a) === "asistio").length;
    const justificadas = attendance.filter(
      (a) => getStatus(a) === "falta_justificada"
    ).length;
    const injustificadas = attendance.filter(
      (a) => getStatus(a) === "falta_injustificada"
    ).length;
    const totalPadron = Math.max(attendance.length, rosterList.length);
    const pendientes = Math.max(
      0,
      totalPadron - asistio - justificadas - injustificadas
    );
    return {
      asistire: attendance.filter((a) => a.respuesta === "asistire").length,
      no_asistire: attendance.filter((a) => a.respuesta === "no_asistire")
        .length,
      pendiente: pendientes,
      asistio,
      justificadas,
      injustificadas,
      totalPadron,
    };
  }, [attendance, rosterList.length]);

  const rosterAttendanceCounts = useMemo(() => {
    const count = (status: AttendanceRealStatus) =>
      rosterAttendance.filter((entry) => entry.estado_asistencia === status)
        .length;
    return {
      asistio: count("asistio"),
      justificadas: count("falta_justificada"),
      injustificadas: count("falta_injustificada"),
      pendientes: count("pendiente"),
      total: rosterAttendance.length,
    };
  }, [rosterAttendance]);

  const activeAudioCount = useMemo(
    () => recordings.filter((r) => r.estado !== "eliminado").length,
    [recordings]
  );

  return (
    <>
      {/* ===================================================================== */}
      {/* INTERFAZ INTERACTIVA (oculta al imprimir)                              */}
      {/* ===================================================================== */}
      <div className="no-print space-y-6">
        {/* Cabecera y botón nueva reunión */}
        <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <CalendarDays
                className="h-5 w-5 text-brand-700"
                aria-hidden="true"
              />
              <h2 className="text-base font-bold text-slate-900">
                Reuniones, Grabaciones y Libro de Actas
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Convoca reuniones, revisa asistencia y transcripciones, genera
              borradores de acta con IA y exporta el PDF oficial con hash
              SHA-256 para el libro legalizado (rol activo:{" "}
              <strong className="capitalize">{currentRole}</strong>).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadMeetingsList}
              disabled={loadingList}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingList ? "animate-spin" : ""}`}
              />
              Actualizar
            </button>

            {canManageMeetings && (
              <button
                type="button"
                onClick={() => setShowCreateForm((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-800 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-900"
              >
                <Plus className="h-4 w-4" />
                {showCreateForm ? "Cerrar formulario" : "Nueva reunión"}
              </button>
            )}
          </div>
        </div>

        {/* Mensajes globales */}
        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successMsg && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Formulario crear reunión */}
        {canManageMeetings && showCreateForm && (
          <form
            onSubmit={handleCreateMeeting}
            className="rounded-2xl border border-brand-200 bg-white p-5 shadow-sm sm:p-6"
          >
            <h3 className="text-sm font-bold text-slate-900">
              Convocar nueva reunión vecinal
            </h3>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label
                  htmlFor="meeting-titulo"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                >
                  Título de la reunión
                </label>
                <input
                  id="meeting-titulo"
                  type="text"
                  required
                  value={newTitulo}
                  onChange={(e) => setNewTitulo(e.target.value)}
                  placeholder="Ej. Asamblea Ordinaria de Seguridad Vecinal — Noviembre 2026"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
                />
              </div>

              <div>
                <label
                  htmlFor="meeting-fecha"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                >
                  Fecha y hora
                </label>
                <input
                  id="meeting-fecha"
                  type="datetime-local"
                  required
                  value={newFecha}
                  onChange={(e) => setNewFecha(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
                />
              </div>

              <div>
                <label
                  htmlFor="meeting-lugar"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                >
                  Lugar
                </label>
                <input
                  id="meeting-lugar"
                  type="text"
                  value={newLugar}
                  onChange={(e) => setNewLugar(e.target.value)}
                  placeholder="Ej. Parque Central / Local Comunal Bello Horizonte"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="meeting-agenda"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                >
                  Agenda / Orden del día
                </label>
                <textarea
                  id="meeting-agenda"
                  rows={3}
                  value={newAgenda}
                  onChange={(e) => setNewAgenda(e.target.value)}
                  placeholder="1. Revisión de alertas del mes&#10;2. Coordinación con Serenazgo&#10;3. Acuerdos y próximos pasos"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
                />
              </div>
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={creatingMeeting}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-800 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-900 disabled:opacity-50"
              >
                {creatingMeeting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Guardando...
                  </>
                ) : (
                  <>
                    <Plus className="h-3.5 w-3.5" />
                    Convocar reunión
                  </>
                )}
              </button>
            </div>
          </form>
        )}

        {/* Barra de filtros por año y mes (por defecto carga el último mes) */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600">
              <CalendarDays className="h-3.5 w-3.5 text-brand-700" />
              Periodo:
            </span>
            <select
              aria-label="Filtrar reuniones por año"
              value={filterYear}
              onChange={(e) => setFilterYear(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
            >
              <option value="all">Todos los años</option>
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <select
              aria-label="Filtrar reuniones por mes"
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
            >
              <option value="all">Todos los meses</option>
              {MONTH_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
            {latestYearMonth &&
              (filterYear !== latestYearMonth.year ||
                filterMonth !== latestYearMonth.month) && (
                <button
                  type="button"
                  onClick={() => {
                    setFilterYear(latestYearMonth.year);
                    setFilterMonth(latestYearMonth.month);
                  }}
                  className="rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1.5 text-xs font-semibold text-brand-800 transition hover:bg-brand-100"
                >
                  Último mes
                </button>
              )}
            {(filterYear !== "all" || filterMonth !== "all") && (
              <button
                type="button"
                onClick={() => {
                  setFilterYear("all");
                  setFilterMonth("all");
                }}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
              >
                Ver todas
              </button>
            )}
          </div>
          <span className="text-xs font-medium text-slate-500">
            Mostrando{" "}
            <strong className="text-slate-800">{filteredMeetings.length}</strong>{" "}
            de <strong className="text-slate-800">{meetings.length}</strong>{" "}
            reuniones
          </span>
        </div>

        {/* Listado de reuniones a ancho completo; doble clic abre el detalle */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Reuniones ({filteredMeetings.length})
            </h3>
            <span className="text-[11px] text-slate-500">
              Haz <strong>doble clic</strong> sobre una reunión para ver su
              detalle, acta en PDF, acuerdos y asistencia.
            </span>
          </div>

          {loadingList ? (
            <div className="flex items-center justify-center gap-2 p-8 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-brand-700" />
              Cargando reuniones...
            </div>
          ) : meetings.length === 0 ? (
            <div className="p-8 text-center">
              <CalendarDays className="mx-auto h-8 w-8 text-slate-400" />
              <p className="mt-2 text-sm font-medium text-slate-700">
                No hay reuniones registradas
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Crea la primera reunión usando el botón &ldquo;Nueva
                reunión&rdquo;.
              </p>
            </div>
          ) : filteredMeetings.length === 0 ? (
            <div className="p-8 text-center">
              <CalendarDays className="mx-auto h-8 w-8 text-slate-400" />
              <p className="mt-2 text-sm font-medium text-slate-700">
                No hay reuniones en este periodo
              </p>
              <button
                type="button"
                onClick={() => {
                  setFilterYear("all");
                  setFilterMonth("all");
                }}
                className="mt-3 rounded-lg border border-brand-200 bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-800 transition hover:bg-brand-100"
              >
                Ver todas las reuniones
              </button>
            </div>
          ) : (
            <div className="max-h-[70vh] overflow-y-auto divide-y divide-slate-200">
              {filteredMeetings.map((m) => {
                const active = m.id === selectedMeetingId;
                const meta = MEETING_STATUS_META[m.estado];
                const ov = meetingOverviews[m.id];
                const minMeta = ov?.minute_estado
                  ? MINUTE_STATUS_META[ov.minute_estado]
                  : null;
                return (
                  <div
                    key={m.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedMeetingId(m.id)}
                    onDoubleClick={() => {
                      setSelectedMeetingId(m.id);
                      setDetailModalOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        setSelectedMeetingId(m.id);
                        setDetailModalOpen(true);
                      }
                    }}
                    className={`flex cursor-pointer select-none flex-col gap-3 p-4 transition sm:flex-row sm:items-center sm:justify-between ${
                      active
                        ? "bg-brand-50/70 ring-1 ring-inset ring-brand-200"
                        : "hover:bg-slate-50"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                        >
                          {meta.label}
                        </span>
                        <span className="text-xs text-slate-500">
                          {formatDateTimePE(m.fecha)}
                        </span>
                      </div>
                      <p className="mt-1.5 font-semibold text-slate-900">
                        {m.titulo}
                      </p>
                      {m.lugar && (
                        <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-slate-500">
                          <MapPin className="h-3 w-3 shrink-0" />
                          <span className="truncate">{m.lugar}</span>
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                      {ov && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                          <span className="rounded-md bg-emerald-50 px-2 py-1 text-emerald-800 ring-1 ring-inset ring-emerald-200">
                            Asistieron: {ov.asistio_count}
                          </span>
                          <span className="rounded-md bg-amber-50 px-2 py-1 text-amber-800 ring-1 ring-inset ring-amber-200">
                            Justif.: {ov.justificada_count}
                          </span>
                          <span className="rounded-md bg-red-50 px-2 py-1 text-red-800 ring-1 ring-inset ring-red-200">
                            Faltaron: {ov.injustificada_count}
                          </span>
                          {minMeta ? (
                            <span
                              className={`rounded-md px-2 py-1 ${minMeta.badgeClass}`}
                            >
                              Acta: {minMeta.label}
                              {ov.minute_pdf_path ? " · PDF" : ""}
                            </span>
                          ) : (
                            <span className="rounded-md bg-slate-100 px-2 py-1 text-slate-600">
                              Sin acta
                            </span>
                          )}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedMeetingId(m.id);
                          setDetailModalOpen(true);
                        }}
                        className="rounded-lg border border-brand-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-brand-800 transition hover:bg-brand-50"
                      >
                        Ver detalle
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Modal de detalle completo (se abre al dar doble clic en una reunión) */}
        {detailModalOpen && selectedMeeting && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
            onClick={() => setDetailModalOpen(false)}
          >
            <div
              className="max-h-[90vh] w-full max-w-5xl space-y-6 overflow-y-auto rounded-2xl border border-slate-200 bg-slate-50 p-5 shadow-2xl sm:p-6"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Detalle de Reunión y Acta
                </span>
                <button
                  type="button"
                  onClick={() => setDetailModalOpen(false)}
                  aria-label="Cerrar detalle de reunión"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <X className="h-3.5 w-3.5" />
                  Cerrar
                </button>
              </div>
              {loadingDetail ? (
              <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-12 text-sm text-slate-500">
                <Loader2 className="h-5 w-5 animate-spin text-brand-700" />
                Cargando detalle de la reunión...
              </div>
            ) : (
              <>
                {/* Tarjeta resumen de la reunión */}
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            MEETING_STATUS_META[selectedMeeting.estado].badgeClass
                          }`}
                        >
                          {MEETING_STATUS_META[selectedMeeting.estado].label}
                        </span>
                        {minute ? (
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                              MINUTE_STATUS_META[minute.estado].badgeClass
                            }`}
                          >
                            Acta: {MINUTE_STATUS_META[minute.estado].label}
                          </span>
                        ) : (
                          <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                            Sin acta generada
                          </span>
                        )}
                      </div>
                      <h3 className="mt-2 text-lg font-bold text-slate-900">
                        {selectedMeeting.titulo}
                      </h3>
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 text-slate-400" />
                          {formatDateTimePE(selectedMeeting.fecha)}
                        </span>
                        {selectedMeeting.lugar && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5 text-slate-400" />
                            {selectedMeeting.lugar}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {pdfUrl ? (
                        <a
                          href={pdfUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-xl bg-brand-800 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-brand-900"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Ver Acta en PDF
                        </a>
                      ) : minute ? (
                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-brand-200 bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-800 hover:bg-brand-100"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          Imprimir / PDF
                        </button>
                      ) : null}

                      {canManageMeetings && (
                        <div className="flex items-center gap-2">
                          <label
                            htmlFor="meeting-status-select"
                            className="sr-only"
                          >
                            Estado de la reunión
                          </label>
                          <select
                            id="meeting-status-select"
                            value={selectedMeeting.estado}
                            disabled={updatingMeetingStatus}
                            onChange={(e) =>
                              handleUpdateMeetingStatus(
                                e.target.value as MeetingStatus
                              )
                            }
                            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 focus:border-brand-600 focus:outline-none"
                          >
                            <option value="programada">Programada</option>
                            <option value="en_curso">En curso</option>
                            <option value="finalizada">Finalizada</option>
                            <option value="cancelada">Cancelada</option>
                          </select>
                        </div>
                      )}
                    </div>
                  </div>

                  {selectedMeeting.agenda && (
                    <div className="mt-4 rounded-xl bg-slate-50 p-3.5">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Agenda / Orden del día
                      </p>
                      <p className="mt-1 whitespace-pre-line text-sm text-slate-700">
                        {selectedMeeting.agenda}
                      </p>
                    </div>
                  )}

                  {/* Resumen ejecutivo de acuerdos del acta */}
                  <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-600">
                        <ListChecks className="h-3.5 w-3.5 text-brand-700" />
                        Resumen de Acuerdos ({structured.acuerdos.length})
                      </p>
                      {minute && (
                        <span className="text-[11px] font-medium text-slate-500">
                          Estado: {MINUTE_STATUS_META[minute.estado].label}
                        </span>
                      )}
                    </div>
                    {structured.acuerdos.length === 0 ? (
                      <p className="mt-1.5 text-xs text-slate-500">
                        {minute
                          ? "No se registraron acuerdos estructurados en el acta."
                          : "Aún no hay acta registrada para mostrar acuerdos."}
                      </p>
                    ) : (
                      <ul className="mt-2 space-y-1.5 text-xs">
                        {structured.acuerdos.map((a, idx) => (
                          <li
                            key={idx}
                            className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg bg-white px-3 py-2 ring-1 ring-inset ring-slate-200"
                          >
                            <span className="font-medium text-slate-900">
                              {idx + 1}. {a.acuerdo}
                            </span>
                            <span className="text-[11px] text-slate-500">
                              {a.responsable} · {a.plazo}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                {/* La asistencia es editable solo por directiva autorizada; otros socios la ven en modo lectura. */}
                {!canEditAttendance ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                    <div className="flex items-center gap-2">
                      <UserCheck className="h-5 w-5 text-brand-700" />
                      <h4 className="text-sm font-bold text-slate-900">
                        Mi Asistencia a esta Reunión
                      </h4>
                    </div>
                    {(() => {
                      const myRow = attendance.find(
                        (a) => a.user_id === currentUserId
                      ) ?? attendance[0];
                      const status: AttendanceRealStatus = myRow
                        ? myRow.estado_asistencia ??
                          (myRow.asistio ? "asistio" : "pendiente")
                        : "pendiente";
                      const badgeMeta =
                        status === "asistio"
                          ? {
                              label: "Asistió",
                              cls: "border-emerald-200 bg-emerald-50 text-emerald-800",
                            }
                          : status === "falta_justificada"
                          ? {
                              label: "Falta justificada",
                              cls: "border-amber-200 bg-amber-50 text-amber-800",
                            }
                          : status === "falta_injustificada"
                          ? {
                              label: "Falta injustificada",
                              cls: "border-red-200 bg-red-50 text-red-800",
                            }
                          : {
                              label: "Pendiente de registro",
                              cls: "border-slate-200 bg-slate-50 text-slate-700",
                            };
                      return (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                          <div>
                            <p className="text-xs font-medium text-slate-500">
                              Tu estado registrado:
                            </p>
                            <span
                              className={`mt-1.5 inline-flex items-center rounded-full border px-3 py-1 text-xs font-bold ${badgeMeta.cls}`}
                            >
                              {badgeMeta.label}
                            </span>
                          </div>
                          {myRow?.updated_at && (
                            <p className="text-[11px] text-slate-500">
                              Actualizado: {formatDateTimePE(myRow.updated_at)}
                            </p>
                          )}
                        </div>
                      );
                    })()}
                    <p className="mt-2.5 text-[11px] text-slate-500">
                      Solo la Tesorera, la Presidenta o el Administrador pueden
                      registrar y editar la asistencia general de las reuniones.
                    </p>
                    <div className="mt-4 rounded-xl border border-slate-200 p-4">
                      <h5 className="text-xs font-bold text-slate-900">
                        Asistencia general del padrón
                      </h5>
                      {rosterAttendanceError ? (
                        <p
                          role="alert"
                          className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800"
                        >
                          {rosterAttendanceError}
                        </p>
                      ) : rosterAttendance.length === 0 ? (
                        <p className="mt-3 text-xs text-slate-500">
                          No hay vecinos activos en el padrón para esta reunión.
                        </p>
                      ) : (
                        <div className="mt-3 grid gap-3 sm:grid-cols-2">
                          {(
                            [
                              "asistio",
                              "falta_justificada",
                              "falta_injustificada",
                              "pendiente",
                            ] as AttendanceRealStatus[]
                          ).map((status) => {
                            const rows = rosterAttendance.filter(
                              (entry) => entry.estado_asistencia === status
                            );
                            return (
                              <section
                                key={status}
                                className={`rounded-lg border p-3 ${ATTENDANCE_REAL_STATUS_CLASSES[status]}`}
                              >
                                <h6 className="text-xs font-bold">
                                  {ATTENDANCE_REAL_STATUS_LABELS[status]} (
                                  {rows.length})
                                </h6>
                                {rows.length === 0 ? (
                                  <p className="mt-2 text-xs opacity-80">—</p>
                                ) : (
                                  <ul className="mt-2 space-y-1.5 text-xs">
                                    {rows.map((entry) => (
                                      <li
                                        key={entry.roster_id}
                                        className="flex flex-wrap justify-between gap-x-3"
                                      >
                                        <span>{entry.nombre}</span>
                                        <span className="font-medium opacity-80">
                                          {entry.cargo}
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </section>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Users className="h-5 w-5 text-brand-700" />
                      <h4 className="text-sm font-bold text-slate-900">
                        Lista de Asistencia ({attendanceCounts.totalPadron})
                      </h4>
                    </div>
                  </div>

                  {/* Resumen de asistencia y total de multas de la reunión */}
                  <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2">
                      <p className="text-[11px] font-semibold text-emerald-800">
                        Asistieron
                      </p>
                      <p className="text-lg font-extrabold text-emerald-700">
                        {attendanceCounts.asistio}
                      </p>
                    </div>
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2">
                      <p className="text-[11px] font-semibold text-amber-800">
                        Faltas justificadas
                      </p>
                      <p className="text-lg font-extrabold text-amber-700">
                        {attendanceCounts.justificadas}
                      </p>
                    </div>
                    <div className="rounded-xl border border-red-200 bg-red-50/70 px-3 py-2">
                      <p className="text-[11px] font-semibold text-red-800">
                        Faltas injustificadas
                      </p>
                      <p className="text-lg font-extrabold text-red-700">
                        {attendanceCounts.injustificadas}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                      <p className="text-[11px] font-semibold text-slate-600">
                        Sin marcar
                      </p>
                      <p className="text-lg font-extrabold text-slate-700">
                        {attendanceCounts.pendiente}
                      </p>
                    </div>
                    <div className="col-span-2 rounded-xl border border-brand-200 bg-brand-50/70 px-3 py-2 sm:col-span-1">
                      <p className="text-[11px] font-semibold text-brand-800">
                        Total multas
                      </p>
                      <p className="text-lg font-extrabold text-brand-900">
                        S/ {meetingFinesTotal.toFixed(2)}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-950">
                    <span className="max-w-xl">
                      Al marcar <strong>Falta injustificada</strong>, se aplica
                      automáticamente multa de <strong>Dirigente</strong> (si
                      tiene mandato vigente en la fecha de esta reunión) o de{" "}
                      <strong>Vecino</strong>{" "}
                      {currentRole === "tesorero" || currentRole === "admin"
                        ? "y se carga directamente al Estado de Cuenta."
                        : "(queda propuesta para Tesorería/Presidenta)."}
                      {activeScheduleRef && (
                        <span className="mt-1 block text-[11px] font-medium text-amber-800">
                          Tarifario aplicado: {activeScheduleRef}
                        </span>
                      )}
                    </span>
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 font-semibold">
                        Dirigente S/:
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={fineDirigenteInput}
                          onChange={(e) => setFineDirigenteInput(e.target.value)}
                          className="w-16 rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs font-bold text-slate-900"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1.5 font-semibold">
                        Vecino S/:
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={fineVecinoInput}
                          onChange={(e) => setFineVecinoInput(e.target.value)}
                          className="w-16 rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs font-bold text-slate-900"
                        />
                      </label>
                    </div>
                  </div>

                  {attendanceFeedback && (
                    <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800">
                      {attendanceFeedback}
                    </div>
                  )}

                  {(() => {
                    // Combinar respuestas de app + vecinos del Padrón Oficial sin duplicar
                    const combinedRows: Array<{
                      key: string;
                      nombre: string;
                      userId: string | null;
                      rosterId: string | null;
                      respuesta: AttendanceResponse;
                      estadoReal: AttendanceRealStatus;
                      isPadron: boolean;
                    }> = [];

                    const seenUsers = new Set<string>();
                    const seenRoster = new Set<string>();

                    for (const row of attendance) {
                      if (row.user_id) seenUsers.add(row.user_id);
                      const rosterMatch = row.roster_id
                        ? rosterList.find((r) => r.id === row.roster_id)
                        : row.user_id
                          ? rosterList.find(
                              (r) => r.linked_user_id === row.user_id
                            )
                          : undefined;
                      const rosterId = row.roster_id ?? rosterMatch?.id ?? null;
                      if (rosterId) seenRoster.add(rosterId);
                      const nombre =
                        rosterMatch?.apellidos_nombres ||
                        (row.user_id && memberNames[row.user_id]) ||
                        "Vecino registrado";
                      const estadoReal: AttendanceRealStatus =
                        row.estado_asistencia ??
                        (row.asistio ? "asistio" : "pendiente");
                      combinedRows.push({
                        key: row.id,
                        nombre,
                        userId: row.user_id,
                        rosterId,
                        respuesta: row.respuesta,
                        estadoReal,
                        isPadron: Boolean(rosterId),
                      });
                    }

                    for (const r of rosterList) {
                      if (seenRoster.has(r.id)) continue;
                      if (r.linked_user_id && seenUsers.has(r.linked_user_id)) {
                        continue;
                      }
                      combinedRows.push({
                        key: `roster-${r.id}`,
                        nombre: r.apellidos_nombres,
                        userId: r.linked_user_id ?? null,
                        rosterId: r.id,
                        respuesta: "pendiente",
                        estadoReal: "pendiente",
                        isPadron: !r.linked_user_id,
                      });
                    }

                    const meetingDateIso = getMeetingDateIsoPeru(
                      selectedMeeting.fecha
                    );
                    const isBoardMember = (item: (typeof combinedRows)[number]) => {
                      const rosterMatch = item.rosterId
                        ? rosterList.find((r) => r.id === item.rosterId)
                        : undefined;
                      const hasActiveTerm = boardTerms.some(
                        (term) =>
                          term.activo &&
                          meetingDateIso >= term.fecha_inicio &&
                          meetingDateIso <= term.fecha_fin &&
                          ((item.userId && term.user_id === item.userId) ||
                            (item.rosterId && term.roster_id === item.rosterId))
                      );
                      return (
                        hasActiveTerm ||
                        Boolean(
                          rosterMatch &&
                            DIRECTIVA_ROLES.has(rosterMatch.rol_asignado)
                        )
                      );
                    };
                    combinedRows.sort((a, b) => {
                      const aIsBoard = isBoardMember(a);
                      const bIsBoard = isBoardMember(b);
                      if (aIsBoard !== bIsBoard) return aIsBoard ? -1 : 1;
                      return a.nombre.localeCompare(b.nombre, "es", {
                        sensitivity: "base",
                      });
                    });

                    if (combinedRows.length === 0) {
                      return (
                        <p className="mt-3 text-xs text-slate-500">
                          Aún no hay vecinos registrados para pasar lista.
                        </p>
                      );
                    }

                    const pendingDraftCount =
                      Object.keys(attendanceDrafts).length;

                    return (
                      <>
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={savingAttendanceBatch}
                              onClick={() => {
                                const allDrafts: Record<
                                  string,
                                  {
                                    userId: string | null;
                                    rosterId: string | null;
                                    estado: AttendanceRealStatus;
                                  }
                                > = {};
                                for (const item of combinedRows) {
                                  allDrafts[item.key] = {
                                    userId: item.userId,
                                    rosterId: item.rosterId,
                                    estado: "asistio",
                                  };
                                }
                                setAttendanceDrafts(allDrafts);
                              }}
                              className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                            >
                              Marcar todos Asistió
                            </button>
                            {pendingDraftCount > 0 && (
                              <button
                                type="button"
                                disabled={savingAttendanceBatch}
                                onClick={() => setAttendanceDrafts({})}
                                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                              >
                                Descartar ({pendingDraftCount})
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={
                              savingAttendanceBatch || pendingDraftCount === 0
                            }
                            onClick={handleSaveAttendanceBatch}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-brand-800 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-brand-900 disabled:opacity-50"
                          >
                            {savingAttendanceBatch ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                Guardando asistencia…
                              </>
                            ) : (
                              <>
                                <Save className="h-3.5 w-3.5" />
                                Guardar asistencia
                                {pendingDraftCount > 0
                                  ? ` (${pendingDraftCount} cambios)`
                                  : ""}
                              </>
                            )}
                          </button>
                        </div>

                        <div className="mt-4">
                          {combinedRows.map((item) => {
                            const respMeta = ATTENDANCE_LABELS[item.respuesta];
                            const draft = attendanceDrafts[item.key];
                            const displayedStatus =
                              draft?.estado ?? item.estadoReal;
                            const isModified = Boolean(draft);
                            const meetingDateIso = getMeetingDateIsoPeru(
                              selectedMeeting.fecha
                            );
                            const activeTerm = boardTerms.find(
                              (bt) =>
                                bt.activo &&
                                meetingDateIso >= bt.fecha_inicio &&
                                meetingDateIso <= bt.fecha_fin &&
                                ((item.userId && bt.user_id === item.userId) ||
                                  (item.rosterId &&
                                    bt.roster_id === item.rosterId))
                            );

                            return (
                              <div
                                key={item.key}
                                className={`grid gap-3 border-b border-slate-100 px-2 py-4 text-sm last:border-b-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center ${
                                  isModified ? "rounded-xl bg-brand-50/40" : ""
                                }`}
                              >
                                <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                                  <span className="font-semibold leading-5 text-slate-900">
                                    {item.nombre}
                                  </span>
                                  {activeTerm ? (
                                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                                      Dirigente ({activeTerm.cargo}) · S/{" "}
                                      {fineDirigenteInput || "50"}
                                    </span>
                                  ) : (
                                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                                      Vecino · S/ {fineVecinoInput || "30"}
                                    </span>
                                  )}
                                  {item.isPadron && (
                                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                      Padrón
                                    </span>
                                  )}
                                  {isModified && (
                                    <span className="rounded-full bg-brand-100 px-2 py-0.5 text-[10px] font-semibold text-brand-800">
                                      Sin guardar
                                    </span>
                                  )}
                                  {item.respuesta !== "pendiente" && (
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${respMeta.badgeClass}`}
                                    >
                                      {respMeta.label}
                                    </span>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={savingAttendanceBatch}
                                    onClick={() =>
                                      handleSelectAttendanceDraft(
                                        item.key,
                                        item.userId,
                                        item.rosterId,
                                        "asistio"
                                      )
                                    }
                                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                                      displayedStatus === "asistio"
                                        ? "bg-emerald-600 text-white"
                                        : "border border-slate-300 bg-white text-slate-700 hover:bg-emerald-50"
                                    }`}
                                  >
                                    Asistió
                                  </button>
                                  <button
                                    type="button"
                                    disabled={savingAttendanceBatch}
                                    onClick={() =>
                                      handleSelectAttendanceDraft(
                                        item.key,
                                        item.userId,
                                        item.rosterId,
                                        "falta_justificada"
                                      )
                                    }
                                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                                      displayedStatus === "falta_justificada"
                                        ? "bg-amber-500 text-white"
                                        : "border border-slate-300 bg-white text-slate-700 hover:bg-amber-50"
                                    }`}
                                  >
                                    Justificada
                                  </button>
                                  <button
                                    type="button"
                                    disabled={savingAttendanceBatch}
                                    onClick={() =>
                                      handleSelectAttendanceDraft(
                                        item.key,
                                        item.userId,
                                        item.rosterId,
                                        "falta_injustificada"
                                      )
                                    }
                                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                                      displayedStatus === "falta_injustificada"
                                        ? "bg-red-600 text-white"
                                        : "border border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                                    }`}
                                  >
                                    Falta injustificada
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </>
                    );
                  })()}
                </div>
                )}

                {/* Sección 2: Grabaciones y Transcripciones (solo Directiva) */}
                {canManageMeetings && (
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <Mic className="h-5 w-5 text-brand-700" />
                        <h4 className="text-sm font-bold text-slate-900">
                          Bloques de Audio y Transcripciones ({recordings.length}
                          )
                        </h4>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        Retención mínima Ley 29733: elimina los audios de
                        Storage tras generar y revisar el borrador del acta.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {recordings.some(
                        (r) =>
                          r.estado === "error" ||
                          r.estado === "transcribiendo" ||
                          r.estado === "subido"
                      ) && (
                        <button
                          type="button"
                          onClick={handleRetryFailedTranscriptions}
                          disabled={retryingAudio || generatingAI || purgingAudio}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 transition hover:bg-amber-100 disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${
                              retryingAudio ? "animate-spin" : ""
                            }`}
                          />
                          {retryingAudio
                            ? "Reintentando..."
                            : `Reintentar transcripción (${
                                recordings.filter(
                                  (r) =>
                                    r.estado === "error" ||
                                    r.estado === "transcribiendo" ||
                                    r.estado === "subido"
                                ).length
                              })`}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={handleGenerateMinuteAI}
                        disabled={generatingAI || purgingAudio || retryingAudio}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-brand-800 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-900 disabled:opacity-50"
                      >
                        {generatingAI ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        Generar borrador de acta (IA)
                      </button>

                      <button
                        type="button"
                        onClick={handlePurgeAudio}
                        disabled={
                          purgingAudio ||
                          generatingAI ||
                          activeAudioCount === 0
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {purgingAudio ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                        Eliminar audios de Storage (Ley 29733)
                      </button>

                      {recordings.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowRecordingBlocks((v) => !v)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                        >
                          {showRecordingBlocks
                            ? "Ocultar detalle de bloques"
                            : `Ver detalle de bloques (${recordings.length})`}
                        </button>
                      )}
                    </div>
                  </div>

                  {recordings.length === 0 ? (
                    <p className="mt-4 rounded-xl bg-slate-50 p-4 text-xs text-slate-600">
                      No hay grabaciones registradas para esta reunión. Puedes
                      grabar bloques de audio con notificación visible desde la
                      App Android o redactar el acta manualmente abajo.
                    </p>
                  ) : showRecordingBlocks ? (
                    <div className="mt-4 space-y-3">
                      {recordings.map((rec, idx) => {
                        const recMeta = RECORDING_STATUS_META[rec.estado];
                        const recTranscripts = transcriptsByRec[rec.id] ?? [];
                        return (
                          <div
                            key={rec.id}
                            className="rounded-xl border border-slate-200 bg-slate-50/70 p-4"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-bold text-slate-800">
                                  Bloque #{idx + 1}
                                </span>
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${recMeta.badgeClass}`}
                                >
                                  {recMeta.label}
                                </span>
                              </div>
                              <span className="text-[11px] text-slate-500">
                                {formatDateTimePE(rec.created_at)}
                              </span>
                            </div>

                            {recTranscripts.length > 0 ? (
                              <div className="mt-2.5 space-y-2">
                                {recTranscripts.map((t) => (
                                  <div
                                    key={t.id}
                                    className="rounded-lg border border-slate-200 bg-white p-3 text-xs leading-relaxed text-slate-700"
                                  >
                                    <p className="whitespace-pre-line">
                                      {t.texto}
                                    </p>
                                    {t.proveedor && (
                                      <p className="mt-1.5 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                                        Transcripción: {t.proveedor}
                                      </p>
                                    )}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <p className="mt-2 text-xs italic text-slate-500">
                                Sin texto transcrito aún.
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
                )}

                {/* Sección 3: Editor de Acta, Acuerdos, Hash SHA-256 y Conformidades */}
                <form
                  onSubmit={handleSaveMinute}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-2">
                      <FileText className="h-5 w-5 text-brand-700" />
                      <h4 className="text-sm font-bold text-slate-900">
                        Acta Oficial de la Reunión
                      </h4>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          MINUTE_STATUS_META[minuteEstado].badgeClass
                        }`}
                      >
                        {MINUTE_STATUS_META[minuteEstado].label}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={handlePrintMinute}
                      disabled={!minuteContent.trim()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-brand-300 bg-brand-50 px-3.5 py-2 text-xs font-semibold text-brand-900 transition hover:bg-brand-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      Imprimir / Guardar PDF para Libro Legalizado
                    </button>
                  </div>

                  {/* Controles de estado y plazo de observaciones */}
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="minute-estado"
                        className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                      >
                        Estado del acta
                      </label>
                      <select
                        id="minute-estado"
                        value={minuteEstado}
                        onChange={(e) =>
                          setMinuteEstado(e.target.value as MinuteStatus)
                        }
                        className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
                      >
                        <option value="borrador">1. Borrador</option>
                        <option value="revision">2. En revisión</option>
                        <option value="aprobada">3. Aprobada</option>
                        <option value="asentada_en_libro">
                          4. Asentada en libro legalizado
                        </option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="minute-plazo-obs"
                        className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                      >
                        Plazo de observaciones (opcional)
                      </label>
                      <input
                        id="minute-plazo-obs"
                        type="datetime-local"
                        value={minutePlazoObs}
                        onChange={(e) => setMinutePlazoObs(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
                      />
                    </div>
                  </div>

                  {/* Editor de contenido */}
                  <div className="mt-4">
                    <label
                      htmlFor="minute-contenido"
                      className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                    >
                      Contenido del acta (usa secciones &ldquo;## Temas
                      tratados&rdquo; y &ldquo;## Acuerdos&rdquo;)
                    </label>
                    <textarea
                      id="minute-contenido"
                      rows={12}
                      value={minuteContent}
                      onChange={(e) => setMinuteContent(e.target.value)}
                      placeholder={`## Temas tratados\n- Evaluación de seguridad en la cuadra\n- Mantenimiento de luminarias\n\n## Acuerdos\n- Coordinar patrullaje nocturno con Serenazgo | Responsable: Presidente | Plazo: 30/11/2026`}
                      className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 font-mono text-xs leading-relaxed text-slate-900 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
                    />
                  </div>

                  {/* Vista previa estructurada: Temas tratados y Acuerdos */}
                  {(structured.temasTratados.length > 0 ||
                    structured.acuerdos.length > 0) && (
                    <div className="mt-5 grid gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                      {structured.temasTratados.length > 0 && (
                        <div>
                          <h5 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-700">
                            <ListChecks className="h-3.5 w-3.5 text-brand-700" />
                            Temas tratados
                          </h5>
                          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-700">
                            {structured.temasTratados.map((tema, i) => (
                              <li key={i}>{tema}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {structured.acuerdos.length > 0 && (
                        <div>
                          <h5 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                            Acuerdos, responsables y plazos
                          </h5>
                          <div className="mt-2 overflow-x-auto rounded-lg border border-slate-200 bg-white">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-slate-100 text-slate-700">
                                <tr>
                                  <th className="px-3 py-2 font-semibold">
                                    Acuerdo
                                  </th>
                                  <th className="px-3 py-2 font-semibold">
                                    Responsable
                                  </th>
                                  <th className="px-3 py-2 font-semibold">
                                    Plazo
                                  </th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200 text-slate-700">
                                {structured.acuerdos.map((a, i) => (
                                  <tr key={i}>
                                    <td className="px-3 py-2">{a.acuerdo}</td>
                                    <td className="px-3 py-2 font-medium">
                                      {a.responsable || "Directiva"}
                                    </td>
                                    <td className="px-3 py-2">
                                      {a.plazo || "Por definir"}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Hash SHA-256 de integridad */}
                  {minute?.hash_sha256 && (
                    <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                      <Hash className="h-4 w-4 shrink-0 text-brand-700" />
                      <span className="font-semibold text-slate-700">
                        Integridad SHA-256:
                      </span>
                      <code className="break-all font-mono text-[11px] text-slate-800">
                        {minute.hash_sha256}
                      </code>
                    </div>
                  )}

                  <div className="mt-4 flex justify-end">
                    <button
                      type="submit"
                      disabled={savingMinute}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {savingMinute ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Guardando acta...
                        </>
                      ) : (
                        <>
                          <Save className="h-3.5 w-3.5" />
                          Guardar acta
                        </>
                      )}
                    </button>
                  </div>

                  {/* Doble Confirmación Directiva + Generar PDF y Difundir por WhatsApp */}
                  {minute && (
                    <div className="mt-6 rounded-2xl border border-brand-200 bg-brand-50/40 p-4 sm:p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ShieldCheck className="h-5 w-5 text-brand-700" />
                          <h5 className="text-sm font-bold text-slate-900">
                            Doble Confirmación Directiva (requisito para generar
                            PDF y difundir)
                          </h5>
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            isDoubleConfirmed
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {isDoubleConfirmed
                            ? "Doble confirmación completa"
                            : "Pendiente de firmas directivas"}
                        </span>
                      </div>

                      <div className="mt-4 grid gap-3 sm:grid-cols-2">
                        {/* Tarjeta Presidente */}
                        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4">
                          <div>
                            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                              Presidente
                            </p>
                            {minute.aprobada_presidente_at ? (
                              <div className="mt-1.5 space-y-0.5">
                                <p className="text-xs font-semibold text-emerald-700">
                                  ✅ Confirmado por{" "}
                                  {(minute.aprobada_presidente_por &&
                                    memberNames[
                                      minute.aprobada_presidente_por
                                    ]) ||
                                    "Presidente"}
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  {formatDateTimePE(
                                    minute.aprobada_presidente_at
                                  )}
                                </p>
                              </div>
                            ) : (
                              <p className="mt-1.5 text-xs font-medium text-amber-700">
                                ⏳ Pendiente de confirmación
                              </p>
                            )}
                          </div>

                          {canConfirmPresidente &&
                            !minute.aprobada_presidente_at && (
                              <button
                                type="button"
                                disabled={confirmingRole !== null}
                                onClick={() =>
                                  handleConfirmByRole("presidente")
                                }
                                className="mt-3 inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-800 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-brand-900 disabled:opacity-50"
                              >
                                {confirmingRole === "presidente" ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <UserCheck className="h-3.5 w-3.5" />
                                )}
                                Confirmar como Presidente
                              </button>
                            )}
                        </div>

                        {/* Tarjeta Secretario/a */}
                        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4">
                          <div>
                            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                              Secretario/a
                            </p>
                            {minute.aprobada_secretario_at ? (
                              <div className="mt-1.5 space-y-0.5">
                                <p className="text-xs font-semibold text-emerald-700">
                                  ✅ Confirmado por{" "}
                                  {(minute.aprobada_secretario_por &&
                                    memberNames[
                                      minute.aprobada_secretario_por
                                    ]) ||
                                    "Secretario/a"}
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  {formatDateTimePE(
                                    minute.aprobada_secretario_at
                                  )}
                                </p>
                              </div>
                            ) : (
                              <p className="mt-1.5 text-xs font-medium text-amber-700">
                                ⏳ Pendiente de confirmación
                              </p>
                            )}
                          </div>

                          {canConfirmSecretario &&
                            !minute.aprobada_secretario_at && (
                              <button
                                type="button"
                                disabled={confirmingRole !== null}
                                onClick={() =>
                                  handleConfirmByRole("secretario")
                                }
                                className="mt-3 inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-800 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-brand-900 disabled:opacity-50"
                              >
                                {confirmingRole === "secretario" ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <UserCheck className="h-3.5 w-3.5" />
                                )}
                                Confirmar como Secretario/a
                              </button>
                            )}
                        </div>
                      </div>

                      <p className="mt-3 text-[11px] text-slate-600">
                        <em>
                          Si editas y guardas el texto del acta, ambas
                          confirmaciones se reinician automáticamente para
                          garantizar integridad.
                        </em>
                      </p>

                      {/* Acción principal condicional: Generar PDF y Difundir */}
                      <div className="mt-4 flex flex-wrap items-center gap-2.5 border-t border-brand-200/70 pt-4">
                        <button
                          type="button"
                          onClick={handleGeneratePdf}
                          disabled={!isDoubleConfirmed || generatingPdf}
                          className="inline-flex items-center gap-2 rounded-xl bg-brand-800 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-900 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {generatingPdf ? (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin" />
                              Generando PDF oficial...
                            </>
                          ) : (
                            <>📄 Generar PDF y Difundir por WhatsApp</>
                          )}
                        </button>

                        {!isDoubleConfirmed && (
                          <span className="text-xs text-amber-800">
                            Requiere confirmación de Presidente y Secretario/a.
                          </span>
                        )}
                      </div>

                      {/* Acciones post-generación (cuando pdfUrl o minute.pdf_path existe) */}
                      {(pdfUrl || minute.pdf_path) && (
                        <div className="mt-4 flex flex-wrap items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                          {pdfUrl ? (
                            <a
                              href={pdfUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-xl border border-brand-300 bg-white px-3.5 py-2 text-xs font-semibold text-brand-900 shadow-sm transition hover:bg-brand-50"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              Descargar / Ver PDF oficial
                            </a>
                          ) : (
                            <button
                              type="button"
                              onClick={handleGeneratePdf}
                              disabled={!isDoubleConfirmed || generatingPdf}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-brand-300 bg-white px-3.5 py-2 text-xs font-semibold text-brand-900 shadow-sm transition hover:bg-brand-50 disabled:opacity-50"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              Descargar / Ver PDF oficial
                            </button>
                          )}

                          <a
                            href={whatsappShareUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            📲 Difundir al grupo de WhatsApp
                          </a>

                          <button
                            type="button"
                            onClick={handleCopyWhatsAppMessage}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                          >
                            {copiedWa ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                                Mensaje copiado
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                Copiar mensaje para WhatsApp
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Cuadro de conformidades digitales y acuses de recibido */}
                  <div className="mt-6 border-t border-slate-200 pt-5">
                    <div className="flex items-center gap-2">
                      <FileCheck2 className="h-4 w-4 text-brand-700" />
                      <h5 className="text-sm font-bold text-slate-900">
                        Conformidades Digitales y Acuses de Recibido (
                        {signatures.length})
                      </h5>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Respaldo interno de conocimiento y conformidad vecinal
                      para asentar en el libro de actas legalizado.
                    </p>

                    {signatures.length === 0 ? (
                      <p className="mt-3 text-xs text-slate-500">
                        Aún no se registran conformidades ni acuses de recibido
                        para esta acta.
                      </p>
                    ) : (
                      <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 text-slate-700">
                            <tr>
                              <th className="px-3.5 py-2 font-semibold">
                                Vecino
                              </th>
                              <th className="px-3.5 py-2 font-semibold">
                                Tipo de registro
                              </th>
                              <th className="px-3.5 py-2 font-semibold">
                                Fecha y hora (Perú)
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 text-slate-700">
                            {signatures.map((sig) => (
                              <tr key={sig.id}>
                                <td className="px-3.5 py-2 font-medium text-slate-900">
                                  {memberNames[sig.user_id] ??
                                    "Vecino registrado"}
                                </td>
                                <td className="px-3.5 py-2">
                                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-800">
                                    <ShieldCheck className="h-3 w-3" />
                                    {SIGNATURE_TYPE_LABELS[sig.tipo]}
                                  </span>
                                </td>
                                <td className="px-3.5 py-2">
                                  {formatDateTimePE(sig.firmado_at)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </form>
              </>
            )}
            </div>
          </div>
        )}
      </div>

      {/* ===================================================================== */}
      {/* VISTA LIMPIA OPTIMIZADA PARA IMPRESIÓN / PDF (LIBRO LEGALIZADO)       */}
      {/* ===================================================================== */}
      {selectedMeeting && (
        <div className="print-only hidden bg-white text-slate-900">
          <div className="border-b-2 border-slate-900 pb-4 text-center">
            <p className="text-xs font-bold uppercase tracking-widest text-slate-600">
              {groupName || "Asociación Bello Horizonte"} — Perú
            </p>
            <h1 className="mt-1 text-2xl font-extrabold uppercase tracking-tight text-slate-900">
              Acta de Reunión Vecinal
            </h1>
            <p className="mt-1 text-xs text-slate-600">
              Documento oficial de respaldo para asiento en Libro de Actas
              Legalizado
            </p>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3 rounded border border-slate-300 p-4 text-xs">
            <div>
              <span className="font-bold uppercase text-slate-600">
                Reunión:
              </span>{" "}
              <span className="font-semibold">{selectedMeeting.titulo}</span>
            </div>
            <div>
              <span className="font-bold uppercase text-slate-600">
                Fecha y hora:
              </span>{" "}
              <span>{formatDateTimePE(selectedMeeting.fecha)}</span>
            </div>
            <div>
              <span className="font-bold uppercase text-slate-600">Lugar:</span>{" "}
              <span>{selectedMeeting.lugar || "No especificado"}</span>
            </div>
            <div>
              <span className="font-bold uppercase text-slate-600">
                Estado del acta:
              </span>{" "}
              <span>{MINUTE_STATUS_META[minuteEstado].label}</span>
            </div>
            <section className="col-span-2">
              <h2 className="font-bold uppercase text-slate-600">
                Relación de asistencia según padrón activo
              </h2>
              {rosterAttendanceError ? (
                <p className="mt-2 text-xs text-red-700">
                  No se pudo cargar la relación de asistencia:{" "}
                  {rosterAttendanceError}
                </p>
              ) : rosterAttendance.length === 0 ? (
                <p className="mt-2 text-xs text-slate-600">
                  No hay fichas activas del padrón para esta reunión.
                </p>
              ) : (
                <>
                  <table className="mt-2 w-full border-collapse border border-slate-400 text-left text-xs">
                    <thead>
                      <tr className="bg-slate-100">
                        <th className="border border-slate-400 px-2 py-1 font-bold">
                          Nombre
                        </th>
                        <th className="border border-slate-400 px-2 py-1 font-bold">
                          Cargo
                        </th>
                        <th className="border border-slate-400 px-2 py-1 font-bold">
                          Asistencia
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rosterAttendance.map((entry) => (
                        <tr key={entry.roster_id}>
                          <td className="border border-slate-400 px-2 py-1">
                            {entry.nombre}
                          </td>
                          <td className="border border-slate-400 px-2 py-1">
                            {entry.cargo}
                          </td>
                          <td className="border border-slate-400 px-2 py-1">
                            {
                              ATTENDANCE_REAL_STATUS_LABELS[
                                entry.estado_asistencia
                              ]
                            }
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="mt-2 text-xs text-slate-600">
                    Asistieron: {rosterAttendanceCounts.asistio} · Faltas
                    justificadas: {rosterAttendanceCounts.justificadas} ·
                    Faltas injustificadas: {rosterAttendanceCounts.injustificadas}{" "}
                    · Sin registrar: {rosterAttendanceCounts.pendientes}
                  </p>
                </>
              )}
            </section>
          </div>

          <section className="mt-6">
            <h2 className="border-b border-slate-300 pb-1 text-sm font-bold uppercase tracking-wide text-slate-900">
              Contenido del Acta
            </h2>
            <div className="mt-3 whitespace-pre-line text-xs leading-relaxed text-slate-800">
              {minuteContent || "Sin contenido registrado."}
            </div>
          </section>

          {structured.acuerdos.length > 0 && (
            <section className="mt-6">
              <h2 className="border-b border-slate-300 pb-1 text-sm font-bold uppercase tracking-wide text-slate-900">
                Cuadro Resumen de Acuerdos, Responsables y Plazos
              </h2>
              <table className="mt-3 w-full border-collapse border border-slate-400 text-left text-xs">
                <thead>
                  <tr className="bg-slate-100">
                    <th className="border border-slate-400 px-2.5 py-1.5 font-bold">
                      Acuerdo
                    </th>
                    <th className="border border-slate-400 px-2.5 py-1.5 font-bold">
                      Responsable
                    </th>
                    <th className="border border-slate-400 px-2.5 py-1.5 font-bold">
                      Plazo
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {structured.acuerdos.map((a, idx) => (
                    <tr key={idx}>
                      <td className="border border-slate-400 px-2.5 py-1.5">
                        {a.acuerdo}
                      </td>
                      <td className="border border-slate-400 px-2.5 py-1.5">
                        {a.responsable || "Directiva"}
                      </td>
                      <td className="border border-slate-400 px-2.5 py-1.5">
                        {a.plazo || "Por definir"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <section className="mt-6">
            <h2 className="border-b border-slate-300 pb-1 text-sm font-bold uppercase tracking-wide text-slate-900">
              Cuadro de Conformidades Digitales y Acuses de Recibido
            </h2>
            {signatures.length === 0 ? (
              <p className="mt-2 text-xs text-slate-600">
                Sin conformidades digitales registradas a la fecha de impresión.
              </p>
            ) : (
              <table className="mt-3 w-full border-collapse border border-slate-400 text-left text-xs">
                <thead>
                  <tr className="bg-slate-100">
                    <th className="border border-slate-400 px-2.5 py-1.5 font-bold">
                      Socio / Vecino
                    </th>
                    <th className="border border-slate-400 px-2.5 py-1.5 font-bold">
                      Tipo de conformidad
                    </th>
                    <th className="border border-slate-400 px-2.5 py-1.5 font-bold">
                      Fecha y hora (Perú)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {signatures.map((sig) => (
                    <tr key={sig.id}>
                      <td className="border border-slate-400 px-2.5 py-1.5">
                        {memberNames[sig.user_id] ?? "Vecino registrado"}
                      </td>
                      <td className="border border-slate-400 px-2.5 py-1.5">
                        {SIGNATURE_TYPE_LABELS[sig.tipo]}
                      </td>
                      <td className="border border-slate-400 px-2.5 py-1.5">
                        {formatDateTimePE(sig.firmado_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <div className="mt-8 border-t border-slate-400 pt-3 text-[11px] text-slate-700">
            <p>
              <strong>Hash SHA-256 del contenido guardado del acta:</strong>{" "}
              <code className="break-all font-mono">
                {minute?.hash_sha256 || "Pendiente de guardar acta"}
              </code>
            </p>
            <p className="mt-1 text-slate-500">
              Respaldo digital generado desde el Portal de Asociación Bello
              Horizonte. El hash corresponde al contenido guardado del acta;
              la relación de asistencia impresa refleja los registros actuales
              del padrón. Las conformidades digitales constituyen constancia
              interna de conocimiento y aprobación previa al asiento físico en
              el Libro de Actas legalizado.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
