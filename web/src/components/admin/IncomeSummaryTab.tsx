"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  RefreshCw,
  Loader2,
  AlertCircle,
  Search,
  ChevronDown,
  ChevronUp,
  X,
  Wallet,
  Clock,
  Gavel,
  Layers,
  CheckCircle2,
  Receipt,
  CalendarDays,
  Users,
  Printer,
  FileSpreadsheet,
} from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import type {
  FeeConceptRow,
  MemberChargeRow,
  MemberRole,
} from "@/types/database";
import { formatDateTimePE } from "@/lib/format";
import {
  exportStatementToExcel,
  printStatementPdf,
  type StatementExportRow,
} from "@/lib/statementExport";

interface IncomeSummaryTabProps {
  groupId: string;
  currentRole: MemberRole;
}

interface PaymentItem {
  id: string;
  charge_id: string;
  user_id: string | null;
  roster_id: string | null;
  monto: number;
  metodo: string;
  nro_operacion: string | null;
  recibo_numero: string | null;
  paid_at: string;
}

interface RosterLite {
  id: string;
  apellidos_nombres: string;
  manzana: string | null;
  lote: string | null;
  linked_user_id: string | null;
}

type IncomeCategory = "ordinaria" | "extraordinaria" | "concepto" | "multa";
type DetailCategoryFilter =
  | "todos"
  | "ordinaria"
  | "extraordinaria_concepto"
  | "multa";
type DetailStatusFilter = "todos" | "pendiente" | "pagado";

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

const CATEGORY_META: Record<
  IncomeCategory,
  { label: string; badgeClass: string }
> = {
  ordinaria: {
    label: "Ordinaria",
    badgeClass: "bg-blue-100 text-blue-800",
  },
  extraordinaria: {
    label: "Extraordinaria",
    badgeClass: "bg-violet-100 text-violet-800",
  },
  concepto: {
    label: "Concepto",
    badgeClass: "bg-teal-100 text-teal-800",
  },
  multa: {
    label: "Multa",
    badgeClass: "bg-red-100 text-red-800",
  },
};

function getYearMonthPeru(iso: string): { year: string; month: string } | null {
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
    // Fallback
  }
  return { year: String(d.getFullYear()), month: String(d.getMonth() + 1) };
}

function formatMoney(n: number): string {
  return `S/ ${n.toFixed(2)}`;
}

export function IncomeSummaryTab({
  groupId,
  currentRole,
}: IncomeSummaryTabProps) {
  const canViewSummary =
    currentRole === "admin" ||
    currentRole === "presidente" ||
    currentRole === "tesorero";

  const [concepts, setConcepts] = useState<FeeConceptRow[]>([]);
  const [charges, setCharges] = useState<MemberChargeRow[]>([]);
  const [payments, setPayments] = useState<PaymentItem[]>([]);
  const [fineMeetingMap, setFineMeetingMap] = useState<
    Record<string, { titulo: string; fecha: string }>
  >({});
  const [memberNames, setMemberNames] = useState<Record<string, string>>({});
  const [rosterList, setRosterList] = useState<RosterLite[]>([]);

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Filtros de periodo
  const [filterYear, setFilterYear] = useState<string>("all");
  const [filterMonth, setFilterMonth] = useState<string>("all");

  // Drill-down: Detalle por vecino
  const [detailCategory, setDetailCategory] =
    useState<DetailCategoryFilter>("todos");
  const [detailStatus, setDetailStatus] = useState<DetailStatusFilter>("todos");
  const [selectedRubroKey, setSelectedRubroKey] = useState<string | null>(null);
  const [selectedRubroTitle, setSelectedRubroTitle] = useState<string | null>(
    null
  );
  const [searchNeighbor, setSearchNeighbor] = useState("");
  const [selectedNeighborKey, setSelectedNeighborKey] = useState<string>("all");
  const [expandedNeighborKey, setExpandedNeighborKey] = useState<string | null>(
    null
  );

  const detailSectionRef = useRef<HTMLDivElement | null>(null);

  const loadData = useCallback(async () => {
    if (!canViewSummary) {
      setLoading(false);
      return;
    }
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setLoading(true);
    setErrorMsg(null);
    try {
      const [
        conceptsRes,
        chargesRes,
        paymentsRes,
        finesRes,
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
          .neq("estado", "exonerado")
          .order("created_at", { ascending: false })
          .limit(2000),
        supabase
          .from("payments")
          .select(
            "id, charge_id, user_id, roster_id, monto, metodo, nro_operacion, recibo_numero, paid_at"
          )
          .eq("group_id", groupId)
          .order("paid_at", { ascending: false })
          .limit(2000),
        supabase
          .from("attendance_fines")
          .select("id, meeting_id")
          .eq("group_id", groupId)
          .limit(2000),
        supabase
          .from("meetings")
          .select("id, titulo, fecha")
          .eq("group_id", groupId)
          .limit(500),
        supabase.rpc("get_group_member_names", { p_group_id: groupId }),
        supabase
          .from("association_roster")
          .select("id, apellidos_nombres, manzana, lote, linked_user_id")
          .eq("group_id", groupId),
      ]);

      if (conceptsRes.error) throw conceptsRes.error;
      if (chargesRes.error) throw chargesRes.error;
      if (paymentsRes.error) throw paymentsRes.error;

      setConcepts((conceptsRes.data ?? []) as FeeConceptRow[]);
      setCharges((chargesRes.data ?? []) as MemberChargeRow[]);
      setPayments((paymentsRes.data ?? []) as PaymentItem[]);

      const mtgById = new Map<string, { titulo: string; fecha: string }>();
      for (const m of (meetingsRes.data ?? []) as {
        id: string;
        titulo: string;
        fecha: string;
      }[]) {
        mtgById.set(m.id, { titulo: m.titulo, fecha: m.fecha });
      }
      const fMap: Record<string, { titulo: string; fecha: string }> = {};
      for (const f of (finesRes.data ?? []) as {
        id: string;
        meeting_id: string;
      }[]) {
        const mtg = mtgById.get(f.meeting_id);
        if (mtg) fMap[f.id] = mtg;
      }
      setFineMeetingMap(fMap);

      const nMap: Record<string, string> = {};
      for (const n of (namesRes.data ?? []) as {
        user_id: string;
        nombre: string;
      }[]) {
        nMap[n.user_id] = n.nombre;
      }
      setMemberNames(nMap);
      setRosterList((rosterRes.data ?? []) as RosterLite[]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo cargar el resumen financiero."
      );
    } finally {
      setLoading(false);
    }
  }, [groupId, canViewSummary]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const conceptById = useMemo(() => {
    const m = new Map<string, FeeConceptRow>();
    for (const c of concepts) m.set(c.id, c);
    return m;
  }, [concepts]);

  const rosterById = useMemo(() => {
    const m = new Map<string, RosterLite>();
    for (const r of rosterList) m.set(r.id, r);
    return m;
  }, [rosterList]);

  const rosterByUserId = useMemo(() => {
    const m = new Map<string, RosterLite>();
    for (const r of rosterList) {
      if (r.linked_user_id) m.set(r.linked_user_id, r);
    }
    return m;
  }, [rosterList]);

  const classifyCharge = useCallback(
    (c: MemberChargeRow): IncomeCategory => {
      if (c.tipo_origen === "multa") return "multa";
      const concept = c.fee_concept_id
        ? conceptById.get(c.fee_concept_id)
        : undefined;
      if (concept?.tipo === "cuota_ordinaria") return "ordinaria";
      if (concept?.tipo === "cuota_extraordinaria") return "extraordinaria";
      return "concepto";
    },
    [conceptById]
  );

  const getRubroKeyAndTitle = useCallback(
    (c: MemberChargeRow): { key: string; title: string; cat: IncomeCategory } => {
      const cat = classifyCharge(c);
      if (cat === "multa") {
        const mtgInfo = c.fine_id ? fineMeetingMap[c.fine_id] : undefined;
        if (mtgInfo) {
          const dateLabel = formatDateTimePE(mtgInfo.fecha);
          return {
            key: `multa:${mtgInfo.titulo}:${mtgInfo.fecha}`,
            title: `Multas — ${mtgInfo.titulo} (${dateLabel})`,
            cat,
          };
        }
        // Fallback si no hay fine_id vinculado
        const dashIdx = c.descripcion.indexOf("—");
        const meetingLabel =
          dashIdx >= 0 ? c.descripcion.slice(dashIdx + 1).trim() : "Generales";
        return {
          key: `multa:${meetingLabel}`,
          title: `Multas — ${meetingLabel}`,
          cat,
        };
      }
      if (c.fee_concept_id) {
        const concept = conceptById.get(c.fee_concept_id);
        return {
          key: `concept:${c.fee_concept_id}`,
          title: concept?.titulo || c.descripcion,
          cat,
        };
      }
      return {
        key: `desc:${c.descripcion}`,
        title: c.descripcion,
        cat,
      };
    },
    [classifyCharge, conceptById, fineMeetingMap]
  );

  const availableYears = useMemo(() => {
    const years = new Set<string>();
    for (const c of charges) {
      const ym = getYearMonthPeru(c.created_at);
      if (ym) years.add(ym.year);
    }
    for (const p of payments) {
      const ym = getYearMonthPeru(p.paid_at);
      if (ym) years.add(ym.year);
    }
    return Array.from(years).sort((a, b) => Number(b) - Number(a));
  }, [charges, payments]);

  const filteredCharges = useMemo(() => {
    return charges.filter((c) => {
      if (filterYear === "all" && filterMonth === "all") return true;
      const ym = getYearMonthPeru(c.created_at);
      if (!ym) return true;
      if (filterYear !== "all" && ym.year !== filterYear) return false;
      if (filterMonth !== "all" && ym.month !== filterMonth) return false;
      return true;
    });
  }, [charges, filterYear, filterMonth]);

  const filteredPayments = useMemo(() => {
    return payments.filter((p) => {
      if (filterYear === "all" && filterMonth === "all") return true;
      const ym = getYearMonthPeru(p.paid_at);
      if (!ym) return true;
      if (filterYear !== "all" && ym.year !== filterYear) return false;
      if (filterMonth !== "all" && ym.month !== filterMonth) return false;
      return true;
    });
  }, [payments, filterYear, filterMonth]);

  const paymentsByChargeId = useMemo(() => {
    const m = new Map<string, PaymentItem[]>();
    for (const p of payments) {
      const arr = m.get(p.charge_id) ?? [];
      arr.push(p);
      m.set(p.charge_id, arr);
    }
    return m;
  }, [payments]);

  // Totales ejecutivos por categoría
  const totals = useMemo(() => {
    const acc = {
      totalEmitido: 0,
      totalPagado: 0,
      totalPendiente: 0,
      ordinaria: { emitido: 0, pagado: 0, pendiente: 0, count: 0 },
      extraConcepto: { emitido: 0, pagado: 0, pendiente: 0, count: 0 },
      multa: { emitido: 0, pagado: 0, pendiente: 0, count: 0 },
    };

    for (const c of filteredCharges) {
      const total = Number(c.monto_total || 0);
      const pagado = Number(c.monto_pagado || 0);
      const pendiente = Math.max(0, total - pagado);
      acc.totalEmitido += total;
      acc.totalPagado += pagado;
      acc.totalPendiente += pendiente;

      const cat = classifyCharge(c);
      if (cat === "ordinaria") {
        acc.ordinaria.emitido += total;
        acc.ordinaria.pagado += pagado;
        acc.ordinaria.pendiente += pendiente;
        acc.ordinaria.count += 1;
      } else if (cat === "multa") {
        acc.multa.emitido += total;
        acc.multa.pagado += pagado;
        acc.multa.pendiente += pendiente;
        acc.multa.count += 1;
      } else {
        acc.extraConcepto.emitido += total;
        acc.extraConcepto.pagado += pagado;
        acc.extraConcepto.pendiente += pendiente;
        acc.extraConcepto.count += 1;
      }
    }
    return acc;
  }, [filteredCharges, classifyCharge]);

  // Ingresos por método de pago
  const paymentsByMethod = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of filteredPayments) {
      const key = (p.metodo || "efectivo").toLowerCase();
      map[key] = (map[key] ?? 0) + Number(p.monto || 0);
    }
    return Object.entries(map).sort((a, b) => b[1] - a[1]);
  }, [filteredPayments]);

  // Resumen agrupado por concepto / rubro
  const rubroSummaries = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        title: string;
        cat: IncomeCategory;
        emitido: number;
        pagado: number;
        pendiente: number;
        totalVecinos: number;
        vecinosPagados: number;
      }
    >();

    for (const c of filteredCharges) {
      const { key, title, cat } = getRubroKeyAndTitle(c);
      const total = Number(c.monto_total || 0);
      const pagado = Number(c.monto_pagado || 0);
      const pendiente = Math.max(0, total - pagado);

      const current = map.get(key) ?? {
        key,
        title,
        cat,
        emitido: 0,
        pagado: 0,
        pendiente: 0,
        totalVecinos: 0,
        vecinosPagados: 0,
      };
      current.emitido += total;
      current.pagado += pagado;
      current.pendiente += pendiente;
      current.totalVecinos += 1;
      if (pendiente <= 0.001) current.vecinosPagados += 1;
      map.set(key, current);
    }

    return Array.from(map.values()).sort((a, b) => b.emitido - a.emitido);
  }, [filteredCharges, getRubroKeyAndTitle]);

  // Detalle consolidado por vecino según los filtros activos de drill-down
  const neighborDetails = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        nombre: string;
        loteLabel: string | null;
        isPadronOnly: boolean;
        ordinariaPagado: number;
        ordinariaPendiente: number;
        extraPagado: number;
        extraPendiente: number;
        multaPagado: number;
        multaPendiente: number;
        totalEmitido: number;
        totalPagado: number;
        totalPendiente: number;
        charges: MemberChargeRow[];
      }
    >();

    for (const c of filteredCharges) {
      const { key: rKey, cat } = getRubroKeyAndTitle(c);

      if (selectedRubroKey && rKey !== selectedRubroKey) continue;
      if (!selectedRubroKey) {
        if (detailCategory === "ordinaria" && cat !== "ordinaria") continue;
        if (detailCategory === "multa" && cat !== "multa") continue;
        if (
          detailCategory === "extraordinaria_concepto" &&
          cat !== "extraordinaria" &&
          cat !== "concepto"
        ) {
          continue;
        }
      }

      // Clave única por persona (unifica user_id + roster_id vinculado)
      const linkedRoster = c.user_id
        ? rosterByUserId.get(c.user_id)
        : c.roster_id
        ? rosterById.get(c.roster_id)
        : undefined;
      const personKey = c.user_id
        ? `u:${c.user_id}`
        : linkedRoster?.linked_user_id
        ? `u:${linkedRoster.linked_user_id}`
        : c.roster_id
        ? `r:${c.roster_id}`
        : `c:${c.id}`;

      const nombre =
        (c.user_id && memberNames[c.user_id]) ||
        linkedRoster?.apellidos_nombres ||
        "Vecino";
      const loteLabel =
        linkedRoster && (linkedRoster.manzana || linkedRoster.lote)
          ? `Mz. ${linkedRoster.manzana ?? "-"} Lt. ${linkedRoster.lote ?? "-"}`
          : null;

      const total = Number(c.monto_total || 0);
      const pagado = Number(c.monto_pagado || 0);
      const pendiente = Math.max(0, total - pagado);

      const row = map.get(personKey) ?? {
        key: personKey,
        nombre,
        loteLabel,
        isPadronOnly: Boolean(!c.user_id && c.roster_id),
        ordinariaPagado: 0,
        ordinariaPendiente: 0,
        extraPagado: 0,
        extraPendiente: 0,
        multaPagado: 0,
        multaPendiente: 0,
        totalEmitido: 0,
        totalPagado: 0,
        totalPendiente: 0,
        charges: [],
      };

      if (cat === "ordinaria") {
        row.ordinariaPagado += pagado;
        row.ordinariaPendiente += pendiente;
      } else if (cat === "multa") {
        row.multaPagado += pagado;
        row.multaPendiente += pendiente;
      } else {
        row.extraPagado += pagado;
        row.extraPendiente += pendiente;
      }

      row.totalEmitido += total;
      row.totalPagado += pagado;
      row.totalPendiente += pendiente;
      row.charges.push(c);
      map.set(personKey, row);
    }

    const q = searchNeighbor.trim().toLowerCase();
    return Array.from(map.values())
      .filter((n) => {
        if (selectedNeighborKey !== "all" && n.key !== selectedNeighborKey) {
          return false;
        }
        if (detailStatus === "pendiente" && n.totalPendiente <= 0.001) {
          return false;
        }
        if (detailStatus === "pagado" && n.totalPendiente > 0.001) {
          return false;
        }
        if (q && !n.nombre.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        if (b.totalPendiente !== a.totalPendiente) {
          return b.totalPendiente - a.totalPendiente;
        }
        return a.nombre.localeCompare(b.nombre);
      });
  }, [
    filteredCharges,
    getRubroKeyAndTitle,
    selectedRubroKey,
    detailCategory,
    detailStatus,
    searchNeighbor,
    selectedNeighborKey,
    rosterByUserId,
    rosterById,
    memberNames,
  ]);

  // Lista completa de vecinos para el desplegable "Filtrar por vecino"
  const neighborOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of filteredCharges) {
      const linkedRoster = c.user_id
        ? rosterByUserId.get(c.user_id)
        : c.roster_id
        ? rosterById.get(c.roster_id)
        : undefined;
      const personKey = c.user_id
        ? `u:${c.user_id}`
        : linkedRoster?.linked_user_id
        ? `u:${linkedRoster.linked_user_id}`
        : c.roster_id
        ? `r:${c.roster_id}`
        : `c:${c.id}`;
      if (!map.has(personKey)) {
        const nombre =
          (c.user_id && memberNames[c.user_id]) ||
          linkedRoster?.apellidos_nombres ||
          "Vecino";
        map.set(personKey, nombre);
      }
    }
    return Array.from(map.entries())
      .map(([key, nombre]) => ({ key, nombre }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [filteredCharges, rosterByUserId, rosterById, memberNames]);

  function buildExportRows(
    neighbors: typeof neighborDetails
  ): StatementExportRow[] {
    const out: StatementExportRow[] = [];
    for (const n of neighbors) {
      for (const ch of n.charges) {
        const cat = classifyCharge(ch);
        const meta = CATEGORY_META[cat];
        const mtg = ch.fine_id ? fineMeetingMap[ch.fine_id] : undefined;
        const chPayments = paymentsByChargeId.get(ch.id) ?? [];
        const recibos = chPayments
          .map(
            (p) =>
              `${p.metodo}${p.recibo_numero ? ` #${p.recibo_numero}` : ""} S/ ${Number(p.monto).toFixed(2)}`
          )
          .join(" | ");
        const total = Number(ch.monto_total || 0);
        const pagado = Number(ch.monto_pagado || 0);
        out.push({
          vecino: n.nombre,
          lote: n.loteLabel ?? "",
          tipo: meta.label,
          concepto: ch.descripcion,
          fechaReunion: mtg ? formatDateTimePE(mtg.fecha) : "",
          montoTotal: total,
          montoPagado: pagado,
          saldoPendiente: Math.max(0, total - pagado),
          estado: ch.estado,
          recibos,
        });
      }
    }
    return out;
  }

  function handleExportCurrent(mode: "pdf" | "excel", singleNeighbor?: (typeof neighborDetails)[number]) {
    const targetList = singleNeighbor ? [singleNeighbor] : neighborDetails;
    if (targetList.length === 0) return;
    const rows = buildExportRows(targetList);
    const isSingle = targetList.length === 1;
    const single = isSingle ? targetList[0] : undefined;
    const title = isSingle
      ? `Estado de Cuenta Individual — ${single!.nombre}`
      : selectedRubroTitle
      ? `Estado de Cuenta — ${selectedRubroTitle}`
      : "Estado de Cuenta Consolidado de Vecinos";
    const subtitleParts: string[] = [];
    if (filterYear !== "all") subtitleParts.push(`Año: ${filterYear}`);
    if (filterMonth !== "all") {
      const mLabel =
        MONTH_OPTIONS.find((m) => m.value === filterMonth)?.label ?? filterMonth;
      subtitleParts.push(`Mes: ${mLabel}`);
    }
    if (detailStatus === "pendiente") subtitleParts.push("Filtro: Solo con saldo pendiente");
    if (detailStatus === "pagado") subtitleParts.push("Filtro: Al día");
    const subtitle = subtitleParts.join(" · ") || undefined;

    if (mode === "excel") {
      exportStatementToExcel({
        title,
        subtitle,
        rows,
        fileNamePrefix: isSingle
          ? `Estado_Cuenta_${single!.nombre}`
          : "Estado_Cuenta_Bello_Horizonte",
      });
    } else {
      printStatementPdf({
        title,
        subtitle,
        neighborName: single?.nombre,
        neighborLote: single?.loteLabel,
        rows,
      });
    }
  }

  function openDrilldown(opts: {
    category?: DetailCategoryFilter;
    status?: DetailStatusFilter;
    rubroKey?: string | null;
    rubroTitle?: string | null;
  }) {
    setSelectedRubroKey(opts.rubroKey ?? null);
    setSelectedRubroTitle(opts.rubroTitle ?? null);
    if (opts.category !== undefined) setDetailCategory(opts.category);
    if (opts.status !== undefined) setDetailStatus(opts.status);
    setExpandedNeighborKey(null);
    setTimeout(() => {
      detailSectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 50);
  }

  if (!canViewSummary) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600 shadow-sm">
        El resumen financiero consolidado está disponible únicamente para{" "}
        <strong>Tesorera, Presidenta y Administrador</strong>.
      </div>
    );
  }

  const cobroPct =
    totals.totalEmitido > 0
      ? Math.round((totals.totalPagado / totals.totalEmitido) * 100)
      : 0;

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <BarChart3 className="h-5 w-5 text-brand-700" />
            Resumen de Ingresos, Pendientes y Multas
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Haz clic en cualquier tarjeta o rubro para visualizar el{" "}
            <strong>detalle por vecino</strong>, sus cargos y recibos de pago.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
            <CalendarDays className="h-3.5 w-3.5 text-brand-700" />
            <select
              aria-label="Filtrar ingresos por año"
              value={filterYear}
              onChange={(e) => setFilterYear(e.target.value)}
              className="bg-transparent font-semibold text-slate-800 outline-none"
            >
              <option value="all">Todos los años</option>
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <span className="text-slate-300">|</span>
            <select
              aria-label="Filtrar ingresos por mes"
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
              className="bg-transparent font-semibold text-slate-800 outline-none"
            >
              <option value="all">Todos los meses</option>
              {MONTH_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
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
      </div>

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs font-medium text-red-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-12 text-sm text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin text-brand-700" />
          Cargando resumen financiero…
        </div>
      ) : (
        <>
          {/* Tarjetas KPI Clickeables */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <button
              type="button"
              onClick={() =>
                openDrilldown({
                  category: "todos",
                  status: "pagado",
                  rubroKey: null,
                  rubroTitle: null,
                })
              }
              className="group rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 text-left shadow-sm transition hover:border-emerald-400 hover:shadow"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-emerald-900">
                  Total Ingresos
                </span>
                <Wallet className="h-4 w-4 text-emerald-700" />
              </div>
              <p className="mt-1.5 text-2xl font-extrabold text-emerald-700">
                {formatMoney(totals.totalPagado)}
              </p>
              <p className="mt-1 text-[11px] font-medium text-emerald-800">
                {cobroPct}% recaudado de {formatMoney(totals.totalEmitido)}
              </p>
              <span className="mt-2 inline-block text-[11px] font-semibold text-emerald-900 underline-offset-2 group-hover:underline">
                Ver vecinos al día →
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                openDrilldown({
                  category: "todos",
                  status: "pendiente",
                  rubroKey: null,
                  rubroTitle: null,
                })
              }
              className="group rounded-2xl border border-amber-200 bg-amber-50/60 p-4 text-left shadow-sm transition hover:border-amber-400 hover:shadow"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-amber-900">
                  Pendiente por Cobrar
                </span>
                <Clock className="h-4 w-4 text-amber-700" />
              </div>
              <p className="mt-1.5 text-2xl font-extrabold text-amber-700">
                {formatMoney(totals.totalPendiente)}
              </p>
              <p className="mt-1 text-[11px] font-medium text-amber-800">
                Saldo pendiente total
              </p>
              <span className="mt-2 inline-block text-[11px] font-semibold text-amber-900 underline-offset-2 group-hover:underline">
                Ver deudores →
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                openDrilldown({
                  category: "ordinaria",
                  status: "todos",
                  rubroKey: null,
                  rubroTitle: null,
                })
              }
              className={`group rounded-2xl border p-4 text-left shadow-sm transition hover:shadow ${
                detailCategory === "ordinaria" && !selectedRubroKey
                  ? "border-blue-500 bg-blue-50/70 ring-1 ring-blue-300"
                  : "border-slate-200 bg-white hover:border-blue-300"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">
                  Pagos Ordinarios
                </span>
                <CheckCircle2 className="h-4 w-4 text-blue-600" />
              </div>
              <p className="mt-1.5 text-xl font-extrabold text-slate-900">
                {formatMoney(totals.ordinaria.pagado)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                Pendiente:{" "}
                <strong className="text-red-700">
                  {formatMoney(totals.ordinaria.pendiente)}
                </strong>
              </p>
              <span className="mt-2 inline-block text-[11px] font-semibold text-blue-700 underline-offset-2 group-hover:underline">
                Ver detalle por vecino →
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                openDrilldown({
                  category: "extraordinaria_concepto",
                  status: "todos",
                  rubroKey: null,
                  rubroTitle: null,
                })
              }
              className={`group rounded-2xl border p-4 text-left shadow-sm transition hover:shadow ${
                detailCategory === "extraordinaria_concepto" && !selectedRubroKey
                  ? "border-violet-500 bg-violet-50/70 ring-1 ring-violet-300"
                  : "border-slate-200 bg-white hover:border-violet-300"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">
                  Extraordinarios / Conceptos
                </span>
                <Layers className="h-4 w-4 text-violet-600" />
              </div>
              <p className="mt-1.5 text-xl font-extrabold text-slate-900">
                {formatMoney(totals.extraConcepto.pagado)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                Pendiente:{" "}
                <strong className="text-red-700">
                  {formatMoney(totals.extraConcepto.pendiente)}
                </strong>
              </p>
              <span className="mt-2 inline-block text-[11px] font-semibold text-violet-700 underline-offset-2 group-hover:underline">
                Ver detalle por vecino →
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                openDrilldown({
                  category: "multa",
                  status: "todos",
                  rubroKey: null,
                  rubroTitle: null,
                })
              }
              className={`group rounded-2xl border p-4 text-left shadow-sm transition hover:shadow ${
                detailCategory === "multa" && !selectedRubroKey
                  ? "border-red-500 bg-red-50/70 ring-1 ring-red-300"
                  : "border-slate-200 bg-white hover:border-red-300"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">
                  Multas por Inasistencia
                </span>
                <Gavel className="h-4 w-4 text-red-600" />
              </div>
              <p className="mt-1.5 text-xl font-extrabold text-slate-900">
                {formatMoney(totals.multa.pagado)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                Pendiente:{" "}
                <strong className="text-red-700">
                  {formatMoney(totals.multa.pendiente)}
                </strong>
              </p>
              <span className="mt-2 inline-block text-[11px] font-semibold text-red-700 underline-offset-2 group-hover:underline">
                Ver multas por vecino →
              </span>
            </button>
          </div>

          {/* Desglose por método de pago */}
          {paymentsByMethod.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700">
                <Receipt className="h-4 w-4 text-brand-700" />
                Ingresos por método de pago:
              </span>
              {paymentsByMethod.map(([method, amount]) => (
                <span
                  key={method}
                  className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold capitalize text-slate-800"
                >
                  {method}:{" "}
                  <strong className="text-emerald-700">
                    {formatMoney(amount)}
                  </strong>
                </span>
              ))}
            </div>
          )}

          {/* Resumen por Rubro / Concepto (Clickeable) */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                Resumen por Rubro / Concepto ({rubroSummaries.length})
              </h3>
              <span className="text-xs text-slate-500">
                Haz clic en cualquier fila para ver el detalle por vecino
              </span>
            </div>

            {rubroSummaries.length === 0 ? (
              <p className="mt-4 text-xs text-slate-500">
                No hay cargos registrados en el periodo seleccionado.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Tipo</th>
                      <th className="py-2 pr-3">Concepto / Rubro</th>
                      <th className="whitespace-nowrap py-2 pr-3">Cumplimiento</th>
                      <th className="whitespace-nowrap py-2 pr-3">Emitido</th>
                      <th className="whitespace-nowrap py-2 pr-3">Recaudado</th>
                      <th className="whitespace-nowrap py-2 pr-3">Pendiente</th>
                      <th className="whitespace-nowrap py-2 text-right">
                        Detalle
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rubroSummaries.map((r) => {
                      const pct =
                        r.emitido > 0
                          ? Math.round((r.pagado / r.emitido) * 100)
                          : 0;
                      const active = selectedRubroKey === r.key;
                      const meta = CATEGORY_META[r.cat];
                      return (
                        <tr
                          key={r.key}
                          onClick={() =>
                            openDrilldown({
                              rubroKey: r.key,
                              rubroTitle: r.title,
                              category: "todos",
                              status: "todos",
                            })
                          }
                          className={`cursor-pointer transition ${
                            active
                              ? "bg-brand-50/80"
                              : "hover:bg-slate-50"
                          }`}
                        >
                          <td className="whitespace-nowrap py-2.5 pr-3">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                            >
                              {meta.label}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 font-semibold text-slate-900">
                            {r.title}
                          </td>
                          <td className="whitespace-nowrap py-2.5 pr-3 text-slate-600">
                            <div className="flex items-center gap-2">
                              <span>
                                {r.vecinosPagados}/{r.totalVecinos} ({pct}%)
                              </span>
                              <div className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-slate-200 sm:block">
                                <div
                                  className="h-full bg-emerald-600"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td className="whitespace-nowrap py-2.5 pr-3 text-slate-700">
                            {formatMoney(r.emitido)}
                          </td>
                          <td className="whitespace-nowrap py-2.5 pr-3 font-semibold text-emerald-700">
                            {formatMoney(r.pagado)}
                          </td>
                          <td className="whitespace-nowrap py-2.5 pr-3 font-semibold text-red-700">
                            {formatMoney(r.pendiente)}
                          </td>
                          <td className="whitespace-nowrap py-2.5 text-right">
                            <span className="rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1 text-[11px] font-semibold text-brand-800">
                              Ver por vecino →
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

          {/* Detalle Interactivo por Vecino */}
          <div
            ref={detailSectionRef}
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Users className="h-4 w-4 text-brand-700" />
                  Detalle por Vecino ({neighborDetails.length})
                  {selectedRubroTitle && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-brand-100 px-2.5 py-0.5 text-xs font-semibold text-brand-900">
                      {selectedRubroTitle}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedRubroKey(null);
                          setSelectedRubroTitle(null);
                        }}
                        aria-label="Quitar filtro de rubro"
                        className="ml-0.5 rounded-full hover:bg-brand-200"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  )}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Haz clic en cualquier vecino para desplegar sus cargos
                  individuales y recibos de pago.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filtrar estado de cuenta por vecino"
                  value={selectedNeighborKey}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSelectedNeighborKey(val);
                    if (val !== "all") setExpandedNeighborKey(val);
                  }}
                  className="max-w-xs rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
                >
                  <option value="all">Todos los vecinos ({neighborOptions.length})</option>
                  {neighborOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.nombre}
                    </option>
                  ))}
                </select>
                <div className="relative w-full sm:w-48">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={searchNeighbor}
                    onChange={(e) => setSearchNeighbor(e.target.value)}
                    placeholder="Buscar vecino..."
                    className="w-full rounded-xl border border-slate-300 py-2 pl-8 pr-3 text-xs outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
                  />
                </div>
                <button
                  type="button"
                  disabled={neighborDetails.length === 0}
                  onClick={() => handleExportCurrent("pdf")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand-800 px-3 py-2 text-xs font-semibold text-white transition hover:bg-brand-900 disabled:opacity-50"
                >
                  <Printer className="h-3.5 w-3.5" />
                  PDF / Imprimir
                </button>
                <button
                  type="button"
                  disabled={neighborDetails.length === 0}
                  onClick={() => handleExportCurrent("excel")}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Excel
                </button>
              </div>
            </div>

            {/* Filtros rápidos del detalle */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "todos", label: "Todos los rubros" },
                    { id: "ordinaria", label: "Ordinarias" },
                    {
                      id: "extraordinaria_concepto",
                      label: "Extraordinarias / Conceptos",
                    },
                    { id: "multa", label: "Multas" },
                  ] as const
                ).map((pill) => {
                  const active = !selectedRubroKey && detailCategory === pill.id;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => {
                        setSelectedRubroKey(null);
                        setSelectedRubroTitle(null);
                        setDetailCategory(pill.id);
                      }}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                        active
                          ? "bg-brand-800 text-white"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      {pill.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5">
                {(
                  [
                    { id: "todos", label: "Todos" },
                    { id: "pendiente", label: "Con saldo pendiente" },
                    { id: "pagado", label: "Al día" },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setDetailStatus(st.id)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      detailStatus === st.id
                        ? "bg-slate-900 text-white"
                        : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            {neighborDetails.length === 0 ? (
              <p className="mt-4 text-center text-xs text-slate-500">
                No hay vecinos que coincidan con los filtros seleccionados.
              </p>
            ) : (
              <div className="mt-3 max-h-[65vh] overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-white border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Vecino</th>
                      <th className="whitespace-nowrap py-2 pr-3">Ordinarias</th>
                      <th className="whitespace-nowrap py-2 pr-3">
                        Extraord. / Conceptos
                      </th>
                      <th className="whitespace-nowrap py-2 pr-3">Multas</th>
                      <th className="whitespace-nowrap py-2 pr-3">Pagado</th>
                      <th className="whitespace-nowrap py-2 pr-3">Pendiente</th>
                      <th className="whitespace-nowrap py-2 text-right">
                        Movimientos
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {neighborDetails.map((n) => {
                      const isExpanded = expandedNeighborKey === n.key;
                      return (
                        <Fragment key={n.key}>
                          <tr
                            onClick={() =>
                              setExpandedNeighborKey(isExpanded ? null : n.key)
                            }
                            className={`cursor-pointer transition ${
                              isExpanded
                                ? "bg-brand-50/50"
                                : "hover:bg-slate-50"
                            }`}
                          >
                            <td className="py-2.5 pr-3">
                              <p className="font-semibold text-slate-900">
                                {n.nombre}
                              </p>
                              <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-500">
                                {n.loteLabel && <span>{n.loteLabel}</span>}
                                {n.isPadronOnly && (
                                  <span className="rounded bg-slate-100 px-1.5 text-[10px]">
                                    Padrón
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="whitespace-nowrap py-2.5 pr-3 text-slate-700">
                              {formatMoney(
                                n.ordinariaPagado + n.ordinariaPendiente
                              )}
                            </td>
                            <td className="whitespace-nowrap py-2.5 pr-3 text-slate-700">
                              {formatMoney(n.extraPagado + n.extraPendiente)}
                            </td>
                            <td className="whitespace-nowrap py-2.5 pr-3 text-slate-700">
                              {formatMoney(n.multaPagado + n.multaPendiente)}
                            </td>
                            <td className="whitespace-nowrap py-2.5 pr-3 font-semibold text-emerald-700">
                              {formatMoney(n.totalPagado)}
                            </td>
                            <td className="whitespace-nowrap py-2.5 pr-3 font-bold text-red-700">
                              {formatMoney(n.totalPendiente)}
                            </td>
                            <td className="whitespace-nowrap py-2.5 text-right">
                              <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700">
                                {n.charges.length}
                                {isExpanded ? (
                                  <ChevronUp className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                )}
                              </span>
                            </td>
                          </tr>

                          {/* Detalle expandido de cargos y pagos del vecino */}
                          {isExpanded && (
                            <tr>
                              <td
                                colSpan={7}
                                className="border-t border-slate-200 bg-slate-50/70 px-4 py-3"
                              >
                                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                                    Estado de Cuenta de {n.nombre}
                                  </p>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleExportCurrent("pdf", n);
                                      }}
                                      className="inline-flex items-center gap-1 rounded-lg bg-brand-800 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-brand-900"
                                    >
                                      <Printer className="h-3 w-3" />
                                      PDF
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleExportCurrent("excel", n);
                                      }}
                                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                                    >
                                      <FileSpreadsheet className="h-3 w-3" />
                                      Excel
                                    </button>
                                  </div>
                                </div>
                                <div className="space-y-2">
                                  {n.charges.map((ch) => {
                                    const cat = classifyCharge(ch);
                                    const meta = CATEGORY_META[cat];
                                    const chPayments =
                                      paymentsByChargeId.get(ch.id) ?? [];
                                    const saldo = Math.max(
                                      0,
                                      Number(ch.monto_total) -
                                        Number(ch.monto_pagado)
                                    );
                                    return (
                                      <div
                                        key={ch.id}
                                        className="rounded-xl border border-slate-200 bg-white p-3"
                                      >
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <div className="flex flex-wrap items-center gap-2">
                                            <span
                                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                                            >
                                              {meta.label}
                                            </span>
                                            <span className="font-semibold text-slate-900">
                                              {ch.descripcion}
                                            </span>
                                            {ch.fine_id &&
                                              fineMeetingMap[ch.fine_id] && (
                                                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                                                  Reunión:{" "}
                                                  {formatDateTimePE(
                                                    fineMeetingMap[ch.fine_id]
                                                      .fecha
                                                  )}
                                                </span>
                                              )}
                                          </div>
                                          <div className="flex items-center gap-3 whitespace-nowrap text-xs">
                                            <span className="text-slate-600">
                                              Total:{" "}
                                              <strong>
                                                {formatMoney(
                                                  Number(ch.monto_total)
                                                )}
                                              </strong>
                                            </span>
                                            <span className="text-emerald-700">
                                              Pagado:{" "}
                                              <strong>
                                                {formatMoney(
                                                  Number(ch.monto_pagado)
                                                )}
                                              </strong>
                                            </span>
                                            <span
                                              className={
                                                saldo > 0
                                                  ? "font-bold text-red-700"
                                                  : "font-semibold text-emerald-700"
                                              }
                                            >
                                              {saldo > 0
                                                ? `Saldo: ${formatMoney(saldo)}`
                                                : "Pagado"}
                                            </span>
                                          </div>
                                        </div>

                                        {chPayments.length > 0 && (
                                          <div className="mt-2 border-t border-slate-100 pt-2 text-[11px] text-slate-600">
                                            {chPayments.map((pay) => (
                                              <div
                                                key={pay.id}
                                                className="flex flex-wrap items-center justify-between gap-2 py-0.5"
                                              >
                                                <span>
                                                  Pago{" "}
                                                  <strong className="capitalize">
                                                    {pay.metodo}
                                                  </strong>
                                                  {pay.recibo_numero
                                                    ? ` · Recibo ${pay.recibo_numero}`
                                                    : ""}
                                                  {pay.nro_operacion
                                                    ? ` · Op. ${pay.nro_operacion}`
                                                    : ""}
                                                </span>
                                                <span className="whitespace-nowrap">
                                                  {formatDateTimePE(pay.paid_at)}{" "}
                                                  ·{" "}
                                                  <strong className="text-emerald-700">
                                                    {formatMoney(
                                                      Number(pay.monto)
                                                    )}
                                                  </strong>
                                                </span>
                                              </div>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
