"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Wallet,
  Plus,
  RefreshCw,
  Loader2,
  AlertCircle,
  CheckCircle2,
  XCircle,
  Eye,
  Receipt,
  Gavel,
  Printer,
  FileSpreadsheet,
} from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import { formatDateTimePE } from "@/lib/format";
import {
  exportStatementToExcel,
  printStatementPdf,
  type StatementExportRow,
} from "@/lib/statementExport";
import type {
  AccountStatementRow,
  AttendanceFineRow,
  FeeConceptRow,
  FeeConceptType,
  FineRateScheduleRow,
  MeetingRow,
  MemberChargeRow,
  MemberRole,
  ProjectProgressRow,
} from "@/types/database";

function todayIsoPeru(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Lima",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function formatDateOnlyPE(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

const MONTH_SHORT_PE: Record<string, string> = {
  "01": "Ene",
  "02": "Feb",
  "03": "Mar",
  "04": "Abr",
  "05": "May",
  "06": "Jun",
  "07": "Jul",
  "08": "Ago",
  "09": "Sep",
  "10": "Oct",
  "11": "Nov",
  "12": "Dic",
};

function getIsoDateOnlyPE(iso?: string | null): string {
  if (!iso) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  if (/^\d{4}-\d{2}$/.test(iso)) return `${iso}-01`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Lima",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(d);
  } catch {
    return iso.slice(0, 10);
  }
}

function formatPeriodPE(iso?: string | null): string {
  if (!iso) return "—";
  if (/^\d{4}-\d{2}$/.test(iso)) {
    const [y, m] = iso.split("-");
    return `${MONTH_SHORT_PE[m] ?? m} ${y}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m] = iso.split("-");
    return `${MONTH_SHORT_PE[m] ?? m} ${y}`;
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  try {
    const ymd = getIsoDateOnlyPE(iso);
    const [y, m] = ymd.split("-");
    return `${MONTH_SHORT_PE[m] ?? m} ${y}`;
  } catch {
    return iso.slice(0, 7);
  }
}

function findRateForDate(
  schedules: FineRateScheduleRow[],
  isoDate: string
): FineRateScheduleRow | null {
  return (
    schedules.find(
      (s) =>
        s.activo &&
        s.vigente_desde <= isoDate &&
        (!s.vigente_hasta || s.vigente_hasta >= isoDate)
    ) ?? null
  );
}

interface TreasuryTabProps {
  groupId: string;
  currentUserId: string;
  currentRole: MemberRole;
  viewMode?: "member" | "cuotas" | "multas" | "estado_cuenta";
}

const MONTH_NAMES_PE: Record<string, string> = {
  "01": "Enero",
  "02": "Febrero",
  "03": "Marzo",
  "04": "Abril",
  "05": "Mayo",
  "06": "Junio",
  "07": "Julio",
  "08": "Agosto",
  "09": "Septiembre",
  "10": "Octubre",
  "11": "Noviembre",
  "12": "Diciembre",
};

function getYearMonthPE(iso?: string | null): { year: string; month: string } {
  if (!iso) return { year: "", month: "" };
  if (/^\d{4}-\d{2}$/.test(iso)) {
    return { year: iso.slice(0, 4), month: iso.slice(5, 7) };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    return { year: iso.slice(0, 4), month: iso.slice(5, 7) };
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { year: "", month: "" };
  try {
    const formatted = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Lima",
      year: "numeric",
      month: "2-digit",
    }).format(d);
    const [year, month] = formatted.split("-");
    return { year: year ?? "", month: month ?? "" };
  } catch {
    return { year: iso.slice(0, 4), month: iso.slice(5, 7) };
  }
}

export function TreasuryTab({
  groupId,
  currentUserId,
  currentRole,
  viewMode,
}: TreasuryTabProps) {
  // Regla innegociable: Presidenta SOLO VE tesorería; solo Tesorera y Admin cobran/crean cuotas.
  const canCollectPayments =
    currentRole === "tesorero" || currentRole === "admin";
  const canApproveFines =
    currentRole === "presidente" || currentRole === "admin";
  const canViewGroupTreasury =
    currentRole === "tesorero" ||
    currentRole === "presidente" ||
    currentRole === "admin";
  const effectiveViewMode: "member" | "cuotas" | "multas" | "estado_cuenta" =
    !canViewGroupTreasury ? "member" : viewMode ?? "cuotas";

  const [myStatement, setMyStatement] = useState<AccountStatementRow[]>([]);
  const [concepts, setConcepts] = useState<FeeConceptRow[]>([]);
  const [charges, setCharges] = useState<MemberChargeRow[]>([]);
  const [fines, setFines] = useState<AttendanceFineRow[]>([]);
  const [fineSchedules, setFineSchedules] = useState<FineRateScheduleRow[]>([]);
  const [projects, setProjects] = useState<ProjectProgressRow[]>([]);
  const [meetings, setMeetings] = useState<MeetingRow[]>([]);
  const [memberNames, setMemberNames] = useState<Record<string, string>>({});
  const [rosterNames, setRosterNames] = useState<Record<string, string>>({});

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Nueva cuota
  const [feeTitle, setFeeTitle] = useState("");
  const [feeType, setFeeType] = useState<FeeConceptType>("cuota_ordinaria");
  const [feeAmount, setFeeAmount] = useState("");
  const [feePeriod, setFeePeriod] = useState(() => todayIsoPeru().slice(0, 7));
  const [feeDueDate, setFeeDueDate] = useState("");
  const [feeProjectId, setFeeProjectId] = useState("");

  // Proponer multas por inasistencia (Dirigente S/ 50, Vecino S/ 30)
  const [fineMeetingId, setFineMeetingId] = useState("");
  const [fineDirigenteAmount, setFineDirigenteAmount] = useState("50");
  const [fineAmount, setFineAmount] = useState("30");

  // Nuevo tramo en Tarifario Histórico de Multas
  const [schedFrom, setSchedFrom] = useState(() => todayIsoPeru());
  const [schedTo, setSchedTo] = useState("");
  const [schedDirigente, setSchedDirigente] = useState("50");
  const [schedVecino, setSchedVecino] = useState("30");
  const [schedRef, setSchedRef] = useState("");
  const [savingSchedule, setSavingSchedule] = useState(false);

  // Filtros de Estado de Cuenta General (vecino, año, mes, concepto, estado)
  const [chargeNeighborFilter, setChargeNeighborFilter] = useState("all");
  const [chargeYearFilter, setChargeYearFilter] = useState("all");
  const [chargeMonthFilter, setChargeMonthFilter] = useState("all");
  const [chargeConceptFilter, setChargeConceptFilter] = useState("all");
  const [chargeStatusFilter, setChargeStatusFilter] = useState("all");

  const loadData = useCallback(async () => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setLoading(true);
    setErrorMsg(null);

    try {
      // 1. Mi Estado de Cuenta y Tarifario Histórico de Multas (visibles para socios activos)
      const [stmtRes, schedRes] = await Promise.all([
        supabase.rpc("get_my_account_statement", { p_group_id: groupId }),
        supabase
          .from("fine_rate_schedules")
          .select("*")
          .eq("group_id", groupId)
          .order("vigente_desde", { ascending: false }),
      ]);
      if (stmtRes.error) throw stmtRes.error;
      setMyStatement((stmtRes.data ?? []) as AccountStatementRow[]);
      if (!schedRes.error && Array.isArray(schedRes.data)) {
        const list = schedRes.data as FineRateScheduleRow[];
        setFineSchedules(list);
        const currentRate = findRateForDate(list, todayIsoPeru());
        if (currentRate) {
          setFineDirigenteAmount(String(currentRate.monto_dirigente));
          setFineAmount(String(currentRate.monto_vecino));
        }
      }

      if (!canViewGroupTreasury) {
        setLoading(false);
        return;
      }

      const [
        conceptsRes,
        chargesRes,
        finesRes,
        projectsRes,
        meetingsRes,
        namesRes,
        rosterRes,
      ] = await Promise.all([
        supabase
          .from("fee_concepts")
          .select("*")
          .eq("group_id", groupId)
          .order("created_at", { ascending: false }),
        supabase
          .from("member_charges")
          .select("*")
          .eq("group_id", groupId)
          .neq("estado", "anulado")
          .order("created_at", { ascending: false })
          .limit(200),
        supabase
          .from("attendance_fines")
          .select("*")
          .eq("group_id", groupId)
          .order("created_at", { ascending: false })
          .limit(100),
        supabase.rpc("get_group_projects_progress", { p_group_id: groupId }),
        supabase
          .from("meetings")
          .select("id, group_id, titulo, fecha, lugar, agenda, estado, created_by, created_at")
          .eq("group_id", groupId)
          .order("fecha", { ascending: false })
          .limit(20),
        supabase.rpc("get_group_member_names", { p_group_id: groupId }),
        supabase
          .from("association_roster")
          .select("id, apellidos_nombres")
          .eq("group_id", groupId),
      ]);

      setConcepts((conceptsRes.data ?? []) as FeeConceptRow[]);
      setCharges((chargesRes.data ?? []) as MemberChargeRow[]);
      setFines((finesRes.data ?? []) as AttendanceFineRow[]);
      setProjects((projectsRes.data ?? []) as ProjectProgressRow[]);
      setMeetings((meetingsRes.data ?? []) as MeetingRow[]);

      const nMap: Record<string, string> = {};
      for (const n of (namesRes.data ?? []) as { user_id: string; nombre: string }[]) {
        nMap[n.user_id] = n.nombre;
      }
      setMemberNames(nMap);

      const rMap: Record<string, string> = {};
      for (const r of (rosterRes.data ?? []) as { id: string; apellidos_nombres: string }[]) {
        rMap[r.id] = r.apellidos_nombres;
      }
      setRosterNames(rMap);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "No se pudo cargar tesorería."
      );
    } finally {
      setLoading(false);
    }
  }, [groupId, canViewGroupTreasury]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  function resolvePersonName(userId: string | null, rosterId: string | null) {
    if (userId && memberNames[userId]) return memberNames[userId];
    if (rosterId && rosterNames[rosterId]) return `${rosterNames[rosterId]} (Padrón)`;
    return "Vecino";
  }

  async function handleCreateFeeAndAssign(e: React.FormEvent) {
    e.preventDefault();
    if (!canCollectPayments || !feeTitle.trim()) return;
    const monto = Number(feeAmount);
    if (Number.isNaN(monto) || monto <= 0) {
      setErrorMsg("El monto de la cuota debe ser mayor a 0.");
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setSaving(true);
    setErrorMsg(null);
    setInfoMsg(null);

    try {
      const { data: created, error } = await supabase
        .from("fee_concepts")
        .insert({
          group_id: groupId,
          project_id: feeProjectId || null,
          titulo: feeTitle.trim(),
          tipo: feeType,
          monto,
          periodo: feePeriod || todayIsoPeru().slice(0, 7),
          fecha_vencimiento: feeDueDate || null,
          created_by: currentUserId,
        })
        .select("id")
        .single();
      if (error) throw error;

      const { data: assignedCount, error: genErr } = await supabase.rpc(
        "generate_charges_for_concept",
        { p_fee_concept_id: created.id }
      );
      if (genErr) throw genErr;

      setFeeTitle("");
      setFeeAmount("");
      setFeePeriod(todayIsoPeru().slice(0, 7));
      setFeeDueDate("");
      setFeeProjectId("");
      setInfoMsg(
        `Cuota creada y asignada a ${assignedCount ?? 0} vecinos activos/padrón.`
      );
      await loadData();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "No se pudo registrar la cuota."
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleRegisterPayment(charge: MemberChargeRow) {
    if (!canCollectPayments) return;
    const saldo = Math.max(
      0,
      Number(charge.monto_total) - Number(charge.monto_pagado)
    );
    const rawMonto = window.prompt(
      `Registrar pago para "${charge.descripcion}" (Saldo pendiente: S/ ${saldo.toFixed(2)}):`,
      saldo.toFixed(2)
    );
    if (rawMonto === null) return;
    const monto = Number(rawMonto);
    if (Number.isNaN(monto) || monto <= 0) {
      setErrorMsg("Monto inválido.");
      return;
    }
    const metodo =
      window.prompt(
        "Método de pago (efectivo, yape, plin, transferencia, deposito):",
        "yape"
      ) ?? "efectivo";
    const nroOp = window.prompt("N° de operación / referencia (opcional):", "");

    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setErrorMsg(null);
    setInfoMsg(null);
    const { data, error } = await supabase.rpc("register_member_payment", {
      p_charge_id: charge.id,
      p_monto: monto,
      p_metodo: metodo.trim().toLowerCase() || "efectivo",
      p_nro_operacion: nroOp?.trim() || null,
      p_observacion: null,
    });
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    setInfoMsg(`Pago registrado. Recibo: ${data?.recibo_numero ?? "OK"}`);
    await loadData();
  }

  async function handleAddFineSchedule(e: React.FormEvent) {
    e.preventDefault();
    if (!canViewGroupTreasury) return;
    const mDir = Number(schedDirigente);
    const mVec = Number(schedVecino);
    if (!schedFrom || Number.isNaN(mDir) || mDir < 0 || Number.isNaN(mVec) || mVec < 0) {
      setErrorMsg("Completa fecha de vigencia y montos válidos para el tramo.");
      return;
    }
    if (schedTo && schedTo < schedFrom) {
      setErrorMsg("La fecha fin del tramo debe ser mayor o igual a la fecha de inicio.");
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setSavingSchedule(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const { error } = await supabase.from("fine_rate_schedules").insert({
        group_id: groupId,
        vigente_desde: schedFrom,
        vigente_hasta: schedTo || null,
        monto_dirigente: mDir,
        monto_vecino: mVec,
        acuerdo_referencia: schedRef.trim() || null,
        activo: true,
        created_by: currentUserId,
      });
      if (error) throw error;
      setSchedTo("");
      setSchedRef("");
      setInfoMsg(
        `Nuevo tramo de multas registrado desde ${formatDateOnlyPE(schedFrom)} (Dirigente S/ ${mDir.toFixed(2)}, Vecino S/ ${mVec.toFixed(2)}).`
      );
      await loadData();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo guardar el tramo de multas."
      );
    } finally {
      setSavingSchedule(false);
    }
  }

  async function handleDeleteFineSchedule(id: string) {
    if (!canViewGroupTreasury) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setErrorMsg(null);
    const { error } = await supabase
      .from("fine_rate_schedules")
      .delete()
      .eq("id", id);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    setInfoMsg("Tramo de tarifario eliminado.");
    await loadData();
  }

  async function handleProposeFines(e: React.FormEvent) {
    e.preventDefault();
    if (!canCollectPayments || !fineMeetingId) return;
    const monto = Number(fineAmount);
    const montoDirigente = Number(fineDirigenteAmount);
    if (
      Number.isNaN(monto) ||
      monto <= 0 ||
      Number.isNaN(montoDirigente) ||
      montoDirigente <= 0
    ) {
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setSaving(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const { data, error } = await supabase.rpc("propose_attendance_fines", {
        p_meeting_id: fineMeetingId,
        p_monto: monto,
        p_motivo: "Inasistencia a reunión convocada",
        p_monto_dirigente: montoDirigente,
      });
      if (error) throw error;
      setInfoMsg(
        `Se propusieron ${data ?? 0} multas por inasistencia. Quedan pendientes de aprobación de la Presidenta.`
      );
      await loadData();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "No se pudieron proponer multas."
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleReviewFine(
    fineId: string,
    decision: "aprobada" | "exonerada"
  ) {
    if (!canApproveFines) return;
    const obs =
      decision === "exonerada"
        ? window.prompt("Motivo de exoneración (ej. descanso médico):", "")
        : null;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setErrorMsg(null);
    setInfoMsg(null);
    const { error } = await supabase.rpc("review_attendance_fine", {
      p_fine_id: fineId,
      p_decision: decision,
      p_observacion: obs,
    });
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    setInfoMsg(
      decision === "aprobada"
        ? "Multa aprobada y cargada automáticamente al Estado de Cuenta del vecino."
        : "Multa exonerada (S/ 0.00)."
    );
    await loadData();
  }

  const myBalance = myStatement.reduce(
    (acc, r) => acc + Number(r.saldo_pendiente || 0),
    0
  );
  const totalCollected = charges.reduce(
    (acc, c) => acc + Number(c.monto_pagado || 0),
    0
  );
  const totalPending = charges.reduce(
    (acc, c) =>
      c.estado === "exonerado" || c.estado === "anulado"
        ? acc
        : acc + Math.max(0, Number(c.monto_total) - Number(c.monto_pagado)),
    0
  );

  const headerTitle =
    effectiveViewMode === "member"
      ? "Mi Estado de Cuenta"
      : effectiveViewMode === "cuotas"
      ? "Asignación de Cuotas por Periodo"
      : effectiveViewMode === "multas"
      ? "Configuración y Gestión de Multas por Inasistencia"
      : "Estado de Cuenta General y Cobranzas";

  const headerSubtitle =
    effectiveViewMode === "member"
      ? "Consulta únicamente tu propio Estado de Cuenta de cuotas y multas."
      : effectiveViewMode === "cuotas"
      ? "Crea o asigna a todos los vecinos vigentes el concepto y monto para cada periodo."
      : effectiveViewMode === "multas"
      ? "Propón y aprueba multas por inasistencia y administra los importes por tramos según acuerdos."
      : "Filtra por vecino, año, mes y concepto para revisar totales, morosidad y registrar pagos.";

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <Wallet className="h-5 w-5 text-brand-700" />
            {headerTitle}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">{headerSubtitle}</p>
        </div>
        <button
          type="button"
          onClick={loadData}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Actualizar
        </button>
      </div>

      {currentRole === "presidente" && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
          <Eye className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            <strong>Modo Auditoría (Solo lectura en cobros):</strong> Como
            Presidenta puedes supervisar balances, deudores y{" "}
            <strong>aprobar o exonerar multas por inasistencia</strong>, pero el
            registro de pagos y cuotas corresponde exclusivamente a la{" "}
            <strong>Tesorera</strong> (protegido por RLS en base de datos).
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs font-medium text-red-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {errorMsg}
        </div>
      )}

      {infoMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {infoMsg}
        </div>
      )}

      {/* 1. Mi Estado de Cuenta (personal del usuario actual) */}
      {effectiveViewMode === "member" && (
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <Receipt className="h-4 w-4 text-brand-700" />
            Mi Estado de Cuenta
          </h3>
          <span
            className={`rounded-full px-3 py-1 text-xs font-bold ${
              myBalance > 0
                ? "bg-red-100 text-red-800"
                : "bg-emerald-100 text-emerald-800"
            }`}
          >
            Saldo pendiente: S/ {myBalance.toFixed(2)}
          </span>
        </div>

        {loading ? (
          <div className="flex items-center py-6 text-xs text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Consultando estado de cuenta…
          </div>
        ) : myStatement.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">
            No tienes cuotas ni multas pendientes registradas.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="pb-2 pr-3 font-semibold">Concepto</th>
                  <th className="whitespace-nowrap pb-2 pr-3 font-semibold">
                    Periodo
                  </th>
                  <th className="whitespace-nowrap pb-2 pr-3 font-semibold">
                    Fecha Concepto / Reunión
                  </th>
                  <th className="pb-2 pr-3 font-semibold">Tipo</th>
                  <th className="pb-2 pr-3 font-semibold">Total</th>
                  <th className="pb-2 pr-3 font-semibold">Pagado</th>
                  <th className="pb-2 pr-3 font-semibold">Saldo</th>
                  <th className="pb-2 font-semibold">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {myStatement.map((row) => {
                  const refDate = row.fecha_referencia || row.created_at;
                  return (
                  <tr key={row.charge_id}>
                    <td className="py-2.5 pr-3 font-medium text-slate-900">
                      {row.descripcion}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3">
                      <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                        {refDate ? formatPeriodPE(refDate) : "—"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-slate-600">
                      {refDate ? formatDateTimePE(refDate) : "—"}
                    </td>
                    <td className="py-2.5 pr-3 capitalize text-slate-600">
                      {row.tipo_origen}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3">
                      S/ {Number(row.monto_total).toFixed(2)}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-emerald-700">
                      S/ {Number(row.monto_pagado).toFixed(2)}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 font-bold text-slate-900">
                      S/ {Number(row.saldo_pendiente).toFixed(2)}
                    </td>
                    <td className="py-2.5">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold capitalize">
                        {row.estado}
                      </span>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      )}

      {/* 2. PÁGINA ASIGNACIÓN DE CUOTAS */}
      {canViewGroupTreasury && effectiveViewMode === "cuotas" && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold text-slate-500">
                Total Recaudado
              </p>
              <p className="mt-1 text-2xl font-bold text-emerald-700">
                S/ {totalCollected.toFixed(2)}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold text-slate-500">
                Por Cobrar (Morosidad)
              </p>
              <p className="mt-1 text-2xl font-bold text-red-700">
                S/ {totalPending.toFixed(2)}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold text-slate-500">
                Conceptos de Cuota Emitidos
              </p>
              <p className="mt-1 text-2xl font-bold text-slate-900">
                {concepts.length}
              </p>
            </div>
          </div>

          {/* Formulario exclusivo Tesorera / Admin: crear cuota y asignar */}
          {canCollectPayments && (
            <form
              onSubmit={handleCreateFeeAndAssign}
              className="space-y-3 rounded-2xl border border-brand-200 bg-white p-5 shadow-sm"
            >
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Plus className="h-4 w-4 text-brand-700" />
                Crear cuota y asignar a todos los vecinos
              </h3>
              <p className="text-xs text-slate-500">
                Selecciona un concepto de Creación de Conceptos (opcional) o ingresa una cuota libre e indica el periodo/fecha para asignar la deuda solo a los vecinos vigentes en esa fecha.
              </p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-12">
                <div className="lg:col-span-4">
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    Vincular a concepto guardado
                  </label>
                  <select
                    value={feeProjectId}
                    onChange={(e) => {
                      const selectedId = e.target.value;
                      setFeeProjectId(selectedId);
                      if (selectedId) {
                        const pr = projects.find((item) => item.project_id === selectedId);
                        if (pr) {
                          setFeeTitle(pr.titulo);
                          setFeeType("cuota_proyecto");
                          if (Number(pr.costo_servicio) > 0) {
                            setFeeAmount(String(Number(pr.costo_servicio)));
                          }
                        }
                      }
                    }}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  >
                    <option value="">Sin concepto vinculado (cuota libre)</option>
                    {projects.map((pr) => (
                      <option key={pr.project_id} value={pr.project_id}>
                        Concepto: {pr.titulo}
                        {Number(pr.costo_servicio) > 0
                          ? ` (S/ ${Number(pr.costo_servicio).toFixed(2)})`
                          : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="lg:col-span-4">
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    Descripción / Periodo de la cuota *
                  </label>
                  <input
                    required
                    value={feeTitle}
                    onChange={(e) => setFeeTitle(e.target.value)}
                    placeholder="Ej. Cuota mensual Diciembre 2026 / Agua"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    Tipo
                  </label>
                  <select
                    value={feeType}
                    onChange={(e) => setFeeType(e.target.value as FeeConceptType)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  >
                    <option value="cuota_ordinaria">Cuota ordinaria</option>
                    <option value="cuota_extraordinaria">
                      Cuota extraordinaria
                    </option>
                    <option value="cuota_proyecto">Cuota por concepto</option>
                  </select>
                </div>
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    Monto (S/) *
                  </label>
                  <input
                    required
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={feeAmount}
                    onChange={(e) => setFeeAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div className="lg:col-span-3">
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    Periodo *
                  </label>
                  <input
                    required
                    type="month"
                    value={feePeriod}
                    onChange={(e) => setFeePeriod(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div className="lg:col-span-3">
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    Fecha de vencimiento
                  </label>
                  <input
                    type="date"
                    value={feeDueDate}
                    onChange={(e) => setFeeDueDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div className="lg:col-span-3">
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    Fecha de creación (automática)
                  </label>
                  <input
                    type="text"
                    readOnly
                    disabled
                    value={formatDateOnlyPE(todayIsoPeru())}
                    className="w-full rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 text-xs font-medium text-slate-600"
                  />
                </div>
                <div className="flex items-end lg:col-span-3">
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full rounded-xl bg-brand-800 px-4 py-2.5 text-xs font-semibold text-white hover:bg-brand-900 disabled:opacity-50"
                  >
                    Crear cuota y generar cargos
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Historial de Cuotas Emitidas por Periodo */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-bold text-slate-900">
              Cuotas Asignadas por Periodo ({concepts.length})
            </h3>
            {concepts.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">
                Aún no se han emitido cuotas para los vecinos.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="pb-2 pr-3 font-semibold">Concepto / Cuota</th>
                      <th className="pb-2 pr-3 font-semibold">Tipo</th>
                      <th className="pb-2 pr-3 font-semibold">Periodo</th>
                      <th className="pb-2 pr-3 font-semibold">Vencimiento</th>
                      <th className="pb-2 pr-3 font-semibold">Creación</th>
                      <th className="pb-2 text-right font-semibold">Monto (S/)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {concepts.map((fc) => {
                      const periodSource =
                        fc.periodo || fc.fecha_vencimiento || fc.created_at;
                      const createdDateOnly = getIsoDateOnlyPE(fc.created_at);
                      return (
                        <tr key={fc.id}>
                          <td className="py-2 pr-3 font-semibold text-slate-900">
                            {fc.titulo}
                          </td>
                          <td className="py-2 pr-3 text-slate-600">
                            {fc.tipo === "cuota_ordinaria"
                              ? "Cuota ordinaria"
                              : fc.tipo === "cuota_extraordinaria"
                              ? "Cuota extraordinaria"
                              : "Cuota por concepto"}
                          </td>
                          <td className="whitespace-nowrap py-2 pr-3">
                            <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                              {formatPeriodPE(periodSource)}
                            </span>
                          </td>
                          <td className="whitespace-nowrap py-2 pr-3 text-slate-600">
                            {fc.fecha_vencimiento
                              ? formatDateOnlyPE(fc.fecha_vencimiento)
                              : "—"}
                          </td>
                          <td className="whitespace-nowrap py-2 pr-3 text-slate-500">
                            {createdDateOnly
                              ? formatDateOnlyPE(createdDateOnly)
                              : "—"}
                          </td>
                          <td className="whitespace-nowrap py-2 text-right font-bold text-slate-900">
                            S/ {Number(fc.monto).toFixed(2)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* 3. PÁGINA CONFIGURACIÓN Y GESTIÓN DE MULTAS */}
      {canViewGroupTreasury && effectiveViewMode === "multas" && (
        <>
          {/* Parte superior: Configuración y listado de importes por tramos */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-bold text-slate-900">
              Configuración de Importes por Tramos — Tarifario Histórico ({fineSchedules.length})
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Parametriza los montos por tramos de fecha según acuerdos de la
              Junta de Vecinos. Cada reunión aplica automáticamente el tramo
              vigente en su fecha.
            </p>

            {canViewGroupTreasury && (
              <form
                onSubmit={handleAddFineSchedule}
                className="mt-4 grid gap-2.5 rounded-xl border border-amber-200 bg-amber-50/40 p-3.5 sm:grid-cols-12"
              >
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold uppercase text-slate-600">
                    Desde *
                  </label>
                  <input
                    type="date"
                    required
                    value={schedFrom}
                    onChange={(e) => setSchedFrom(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold uppercase text-slate-600">
                    Hasta (opc.)
                  </label>
                  <input
                    type="date"
                    value={schedTo}
                    onChange={(e) => setSchedTo(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold uppercase text-slate-600">
                    Dirigente S/
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="0.5"
                    value={schedDirigente}
                    onChange={(e) => setSchedDirigente(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-bold"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold uppercase text-slate-600">
                    Vecino S/
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="0.5"
                    value={schedVecino}
                    onChange={(e) => setSchedVecino(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-bold"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold uppercase text-slate-600">
                    Acuerdo / Acta
                  </label>
                  <input
                    type="text"
                    value={schedRef}
                    onChange={(e) => setSchedRef(e.target.value)}
                    placeholder="Ej. Acta Nov 2026"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  />
                </div>
                <div className="flex items-end sm:col-span-2">
                  <button
                    type="submit"
                    disabled={savingSchedule}
                    className="w-full rounded-lg bg-brand-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
                  >
                    {savingSchedule ? "Guardando..." : "+ Nuevo tramo"}
                  </button>
                </div>
              </form>
            )}

            {fineSchedules.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">
                No hay tramos configurados todavía.
              </p>
            ) : (
              <div className="mt-3 divide-y divide-slate-100">
                {fineSchedules.map((s) => {
                  const today = todayIsoPeru();
                  const isCurrent =
                    s.activo &&
                    s.vigente_desde <= today &&
                    (!s.vigente_hasta || s.vigente_hasta >= today);
                  return (
                    <div
                      key={s.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">
                            Desde {formatDateOnlyPE(s.vigente_desde)}{" "}
                            {s.vigente_hasta
                              ? `hasta ${formatDateOnlyPE(s.vigente_hasta)}`
                              : "(vigente hasta nuevo acuerdo)"}
                          </span>
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                            Dirigente: S/ {Number(s.monto_dirigente).toFixed(2)}
                          </span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                            Vecino: S/ {Number(s.monto_vecino).toFixed(2)}
                          </span>
                        </div>
                        {s.acuerdo_referencia && (
                          <p className="text-[11px] text-slate-500">
                            {s.acuerdo_referencia}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            isCurrent
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {isCurrent ? "Vigente" : "Histórico"}
                        </span>
                        {canViewGroupTreasury && (
                          <button
                            type="button"
                            onClick={() => handleDeleteFineSchedule(s.id)}
                            className="rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                          >
                            Eliminar
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* 4. PÁGINA ESTADO DE CUENTA GENERAL (con filtros Vecino, Año, Mes, Concepto + Indicadores + Totales) */}
      {canViewGroupTreasury && effectiveViewMode === "estado_cuenta" && (() => {
            const getChargeRefIso = (c: MemberChargeRow) => {
              const fineMatch = c.fine_id
                ? fines.find((f) => f.id === c.fine_id)
                : undefined;
              const mtgMatch = fineMatch
                ? meetings.find((m) => m.id === fineMatch.meeting_id)
                : undefined;
              if (mtgMatch?.fecha) return mtgMatch.fecha;
              const fcMatch = c.fee_concept_id
                ? concepts.find((fc) => fc.id === c.fee_concept_id)
                : undefined;
              return (
                fcMatch?.periodo ||
                c.fecha_vencimiento ||
                fcMatch?.fecha_vencimiento ||
                c.created_at
              );
            };

            const uniqueNeighbors = Array.from(
              new Set(charges.map((c) => resolvePersonName(c.user_id, c.roster_id)))
            ).sort((a, b) => a.localeCompare(b));

            const uniqueYears = Array.from(
              new Set(
                charges
                  .map((c) => getYearMonthPE(getChargeRefIso(c)).year)
                  .filter(Boolean)
              )
            ).sort((a, b) => b.localeCompare(a));

            const getChargeConceptLabel = (c: MemberChargeRow) =>
              c.tipo_origen === "multa"
                ? "Multas por Inasistencia"
                : c.descripcion;

            const uniqueConcepts = Array.from(
              new Set(charges.map(getChargeConceptLabel).filter(Boolean))
            ).sort((a, b) => a.localeCompare(b));

            const visibleCharges = charges.filter((c) => {
              if (
                chargeNeighborFilter !== "all" &&
                resolvePersonName(c.user_id, c.roster_id) !== chargeNeighborFilter
              ) {
                return false;
              }
              const ym = getYearMonthPE(getChargeRefIso(c));
              if (chargeYearFilter !== "all" && ym.year !== chargeYearFilter) {
                return false;
              }
              if (chargeMonthFilter !== "all" && ym.month !== chargeMonthFilter) {
                return false;
              }
              if (
                chargeConceptFilter !== "all" &&
                getChargeConceptLabel(c) !== chargeConceptFilter
              ) {
                return false;
              }
              if (
                chargeStatusFilter !== "all" &&
                c.estado !== chargeStatusFilter
              ) {
                return false;
              }
              return true;
            });

            const filteredEmitido = visibleCharges.reduce(
              (acc, c) => acc + Number(c.monto_total || 0),
              0
            );
            const filteredPagado = visibleCharges.reduce(
              (acc, c) => acc + Number(c.monto_pagado || 0),
              0
            );
            const filteredSaldo = Math.max(0, filteredEmitido - filteredPagado);

            const handleExportCharges = (mode: "pdf" | "excel") => {
              if (visibleCharges.length === 0) return;
              const rows: StatementExportRow[] = visibleCharges.map((c) => {
                const fineMatch = c.fine_id
                  ? fines.find((f) => f.id === c.fine_id)
                  : undefined;
                const mtgMatch = fineMatch
                  ? meetings.find((m) => m.id === fineMatch.meeting_id)
                  : undefined;
                const total = Number(c.monto_total || 0);
                const pagado = Number(c.monto_pagado || 0);
                return {
                  vecino: resolvePersonName(c.user_id, c.roster_id),
                  lote: "",
                  tipo: c.tipo_origen === "multa" ? "Multa" : "Cuota",
                  concepto: c.descripcion,
                  fechaReunion: mtgMatch ? formatDateTimePE(mtgMatch.fecha) : "",
                  montoTotal: total,
                  montoPagado: pagado,
                  saldoPendiente: Math.max(0, total - pagado),
                  estado: c.estado,
                  recibos: "",
                };
              });

              const isSingle = chargeNeighborFilter !== "all";
              const title = isSingle
                ? `Estado de Cuenta — ${chargeNeighborFilter}`
                : "Estado de Cuenta General de Vecinos";

              if (mode === "excel") {
                exportStatementToExcel({
                  title,
                  rows,
                  fileNamePrefix: isSingle
                    ? `Estado_Cuenta_${chargeNeighborFilter}`
                    : "Estado_Cuenta_General",
                });
              } else {
                printStatementPdf({
                  title,
                  neighborName: isSingle ? chargeNeighborFilter : undefined,
                  rows,
                });
              }
            };

            return (
              <div className="space-y-4">
                {/* Indicadores superiores sobre el filtro actual */}
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <p className="text-xs font-semibold text-slate-500">
                      Total Generado (Filtro)
                    </p>
                    <p className="mt-1 text-2xl font-bold text-slate-900">
                      S/ {filteredEmitido.toFixed(2)}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <p className="text-xs font-semibold text-slate-500">
                      Total Recaudado (Filtro)
                    </p>
                    <p className="mt-1 text-2xl font-bold text-emerald-700">
                      S/ {filteredPagado.toFixed(2)}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <p className="text-xs font-semibold text-slate-500">
                      Por Cobrar / Saldo (Filtro)
                    </p>
                    <p className="mt-1 text-2xl font-bold text-red-700">
                      S/ {filteredSaldo.toFixed(2)}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <p className="text-xs font-semibold text-slate-500">
                      Cargos Mostrados
                    </p>
                    <p className="mt-1 text-2xl font-bold text-brand-800">
                      {visibleCharges.length}
                    </p>
                  </div>
                </div>

                {/* Tabla con filtros por Vecino, Año, Mes, Concepto y Estado */}
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <h3 className="text-sm font-bold text-slate-900">
                      Estado de Cuenta General ({visibleCharges.length})
                    </h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setChargeNeighborFilter("all");
                          setChargeYearFilter("all");
                          setChargeMonthFilter("all");
                          setChargeConceptFilter("all");
                          setChargeStatusFilter("all");
                        }}
                        className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Limpiar filtros
                      </button>
                      <button
                        type="button"
                        disabled={visibleCharges.length === 0}
                        onClick={() => handleExportCharges("pdf")}
                        className="inline-flex items-center gap-1 rounded-xl bg-brand-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-900 disabled:opacity-50"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        PDF / Imprimir
                      </button>
                      <button
                        type="button"
                        disabled={visibleCharges.length === 0}
                        onClick={() => handleExportCharges("excel")}
                        className="inline-flex items-center gap-1 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                        Excel
                      </button>
                    </div>
                  </div>

                  {/* Barra de filtros */}
                  <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                    <select
                      aria-label="Filtrar por vecino"
                      value={chargeNeighborFilter}
                      onChange={(e) => setChargeNeighborFilter(e.target.value)}
                      className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
                    >
                      <option value="all">
                        Todos los vecinos ({uniqueNeighbors.length})
                      </option>
                      {uniqueNeighbors.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Filtrar por año"
                      value={chargeYearFilter}
                      onChange={(e) => setChargeYearFilter(e.target.value)}
                      className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
                    >
                      <option value="all">Todos los años</option>
                      {uniqueYears.map((yr) => (
                        <option key={yr} value={yr}>
                          Año {yr}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Filtrar por mes"
                      value={chargeMonthFilter}
                      onChange={(e) => setChargeMonthFilter(e.target.value)}
                      className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
                    >
                      <option value="all">Todos los meses</option>
                      {Object.entries(MONTH_NAMES_PE).map(([num, label]) => (
                        <option key={num} value={num}>
                          {label}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Filtrar por concepto"
                      value={chargeConceptFilter}
                      onChange={(e) => setChargeConceptFilter(e.target.value)}
                      className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
                    >
                      <option value="all">
                        Todos los conceptos ({uniqueConcepts.length})
                      </option>
                      {uniqueConcepts.map((desc) => (
                        <option key={desc} value={desc}>
                          {desc}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Filtrar por estado"
                      value={chargeStatusFilter}
                      onChange={(e) => setChargeStatusFilter(e.target.value)}
                      className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
                    >
                      <option value="all">Todos los estados</option>
                      <option value="pendiente">Pendiente</option>
                      <option value="parcial">Parcial</option>
                      <option value="pagado">Pagado</option>
                    </select>
                  </div>

                  {visibleCharges.length === 0 ? (
                    <p className="mt-4 text-xs text-slate-500">
                      No hay cargos que coincidan con los filtros seleccionados.
                    </p>
                  ) : (
                    <div className="mt-4 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="pb-2 pr-3 font-semibold">Vecino</th>
                            <th className="pb-2 pr-3 font-semibold">Concepto</th>
                            <th className="pb-2 pr-3 font-semibold">Periodo</th>
                            <th className="pb-2 pr-3 font-semibold">Vencimiento</th>
                            <th className="pb-2 pr-3 font-semibold">Monto</th>
                            <th className="pb-2 pr-3 font-semibold">Pagado</th>
                            <th className="pb-2 pr-3 font-semibold">Saldo</th>
                            <th className="pb-2 pr-3 font-semibold">Estado</th>
                            {canCollectPayments && (
                              <th className="pb-2 text-right font-semibold">
                                Acción
                              </th>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {visibleCharges.map((c) => {
                            const refIso = getChargeRefIso(c);
                            const total = Number(c.monto_total || 0);
                            const pagado = Number(c.monto_pagado || 0);
                            const saldo = Math.max(0, total - pagado);
                            return (
                              <tr key={c.id}>
                                <td className="py-2 pr-3 font-semibold text-slate-900">
                                  {resolvePersonName(c.user_id, c.roster_id)}
                                </td>
                                <td className="py-2 pr-3 text-slate-600">
                                  {c.descripcion}
                                </td>
                                <td className="whitespace-nowrap py-2 pr-3">
                                  <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                                    {formatPeriodPE(refIso)}
                                  </span>
                                </td>
                                <td className="whitespace-nowrap py-2 pr-3 text-slate-500">
                                  {c.fecha_vencimiento
                                    ? formatDateOnlyPE(c.fecha_vencimiento)
                                    : "—"}
                                </td>
                                <td className="whitespace-nowrap py-2 pr-3">
                                  S/ {total.toFixed(2)}
                                </td>
                                <td className="whitespace-nowrap py-2 pr-3 text-emerald-700">
                                  S/ {pagado.toFixed(2)}
                                </td>
                                <td className="whitespace-nowrap py-2 pr-3 font-bold text-slate-900">
                                  S/ {saldo.toFixed(2)}
                                </td>
                                <td className="whitespace-nowrap py-2 pr-3">
                                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold capitalize">
                                    {c.estado}
                                  </span>
                                </td>
                                {canCollectPayments && (
                                  <td className="whitespace-nowrap py-2 text-right">
                                    {c.estado !== "pagado" &&
                                      c.estado !== "exonerado" && (
                                        <button
                                          type="button"
                                          onClick={() => handleRegisterPayment(c)}
                                          className="whitespace-nowrap rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                        >
                                          Registrar pago
                                        </button>
                                      )}
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold text-slate-900">
                            <td colSpan={4} className="py-2.5 pr-3 text-right">
                              TOTALES ({visibleCharges.length} cargos):
                            </td>
                            <td className="whitespace-nowrap py-2.5 pr-3">
                              S/ {filteredEmitido.toFixed(2)}
                            </td>
                            <td className="whitespace-nowrap py-2.5 pr-3 text-emerald-700">
                              S/ {filteredPagado.toFixed(2)}
                            </td>
                            <td className="whitespace-nowrap py-2.5 pr-3 text-red-700">
                              S/ {filteredSaldo.toFixed(2)}
                            </td>
                            <td colSpan={canCollectPayments ? 2 : 1} />
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
    </div>
  );
}
