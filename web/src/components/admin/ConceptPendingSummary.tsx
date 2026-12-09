"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  CheckCircle2,
  Coins,
  Loader2,
  Users,
  AlertCircle,
  X,
  Clock,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase";

interface ConceptPendingSummaryProps {
  groupId: string;
}

interface ConceptSummaryRow {
  concept_key: string;
  concept_title: string;
  tipo: string;
  monto_pagado: number;
  pagados_count: number;
  monto_pendiente: number;
  morosos_count: number;
}

interface DelinquentDetailRow {
  concept_key: string;
  concept_title: string;
  tipo: string;
  neighbor_key: string;
  neighbor_name: string;
  lote: string;
  periodo_label: string;
  monto_total: number;
  monto_pagado: number;
  saldo_pendiente: number;
}

const MONTH_OPTIONS = [
  { value: 1, label: "Enero" },
  { value: 2, label: "Febrero" },
  { value: 3, label: "Marzo" },
  { value: 4, label: "Abril" },
  { value: 5, label: "Mayo" },
  { value: 6, label: "Junio" },
  { value: 7, label: "Julio" },
  { value: 8, label: "Agosto" },
  { value: 9, label: "Septiembre" },
  { value: 10, label: "Octubre" },
  { value: 11, label: "Noviembre" },
  { value: 12, label: "Diciembre" },
] as const;

const SHORT_MONTHS: Record<string, string> = {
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

function formatPeriodLabel(ym: string): string {
  const [y, m] = ym.split("-");
  if (!y || !m) return ym;
  return `${SHORT_MONTHS[m] ?? m} ${y}`;
}

function getCurrentPeruYearMonth(): { year: number; month: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Lima",
      year: "numeric",
      month: "numeric",
    }).formatToParts(new Date());
    const y = Number(parts.find((p) => p.type === "year")?.value);
    const m = Number(parts.find((p) => p.type === "month")?.value);
    if (!Number.isNaN(y) && !Number.isNaN(m)) return { year: y, month: m };
  } catch {
    // Fallback
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

export function ConceptPendingSummary({ groupId }: ConceptPendingSummaryProps) {
  const initial = useMemo(() => getCurrentPeruYearMonth(), []);

  const [filterMode, setFilterMode] = useState<"periodo" | "total">("periodo");
  const [selectedYear, setSelectedYear] = useState<number>(initial.year);
  const [selectedMonth, setSelectedMonth] = useState<number | "all">(
    initial.month
  );

  const [summaryRows, setSummaryRows] = useState<ConceptSummaryRow[]>([]);
  const [totalDelinquents, setTotalDelinquents] = useState<
    DelinquentDetailRow[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Modal de doble clic sobre un concepto
  const [modalConcept, setModalConcept] = useState<ConceptSummaryRow | null>(
    null
  );
  const [modalDelinquents, setModalDelinquents] = useState<
    DelinquentDetailRow[]
  >([]);
  const [loadingModal, setLoadingModal] = useState(false);

  // Acordeón abierto/cerrado en vista Total
  const [expandedConcepts, setExpandedConcepts] = useState<
    Record<string, boolean>
  >({});

  function toggleConceptAccordion(key: string) {
    setExpandedConcepts((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  const yearOptions = useMemo(() => {
    const y = initial.year;
    return [y + 1, y, y - 1, y - 2];
  }, [initial.year]);

  const loadSummary = useCallback(async () => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setLoading(true);
    setErrorMsg(null);
    try {
      const pYear = filterMode === "total" ? null : selectedYear;
      const pMonth =
        filterMode === "total" || selectedMonth === "all"
          ? null
          : selectedMonth;

      const [sumRes, delinqRes] = await Promise.all([
        supabase.rpc("get_concept_collection_summary", {
          p_group_id: groupId,
          p_year: pYear,
          p_month: pMonth,
        }),
        filterMode === "total"
          ? supabase.rpc("get_concept_delinquents_detail", {
              p_group_id: groupId,
              p_concept_key: null,
              p_year: null,
              p_month: null,
            })
          : Promise.resolve({ data: [], error: null }),
      ]);

      if (sumRes.error) throw sumRes.error;
      if (delinqRes.error) throw delinqRes.error;

      setSummaryRows((sumRes.data ?? []) as ConceptSummaryRow[]);
      setTotalDelinquents((delinqRes.data ?? []) as DelinquentDetailRow[]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo cargar el resumen pendiente por concepto."
      );
    } finally {
      setLoading(false);
    }
  }, [groupId, filterMode, selectedYear, selectedMonth]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  async function openConceptModal(row: ConceptSummaryRow) {
    setModalConcept(row);
    setModalDelinquents([]);
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setLoadingModal(true);
    try {
      const pYear = filterMode === "total" ? null : selectedYear;
      const pMonth =
        filterMode === "total" || selectedMonth === "all"
          ? null
          : selectedMonth;

      const { data, error } = await supabase.rpc(
        "get_concept_delinquents_detail",
        {
          p_group_id: groupId,
          p_concept_key: row.concept_key,
          p_year: pYear,
          p_month: pMonth,
        }
      );
      if (error) throw error;
      setModalDelinquents((data ?? []) as DelinquentDetailRow[]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo cargar el detalle de morosos."
      );
    } finally {
      setLoadingModal(false);
    }
  }

  // Agrupación para vista Total: Concepto -> Quiebre por Vecino -> Periodos adeudados
  const totalGroupedByConcept = useMemo(() => {
    if (filterMode !== "total") return [];

    const summaryMap = new Map<string, ConceptSummaryRow>();
    for (const s of summaryRows) summaryMap.set(s.concept_key, s);

    const conceptMap = new Map<
      string,
      {
        summary: ConceptSummaryRow;
        neighbors: Map<
          string,
          {
            neighborKey: string;
            neighborName: string;
            lote: string;
            periodos: Array<{ periodo: string; saldo: number }>;
            totalSaldo: number;
          }
        >;
      }
    >();

    for (const s of summaryRows) {
      conceptMap.set(s.concept_key, { summary: s, neighbors: new Map() });
    }

    for (const d of totalDelinquents) {
      let cGroup = conceptMap.get(d.concept_key);
      if (!cGroup) {
        cGroup = {
          summary: summaryMap.get(d.concept_key) ?? {
            concept_key: d.concept_key,
            concept_title: d.concept_title,
            tipo: d.tipo,
            monto_pagado: 0,
            pagados_count: 0,
            monto_pendiente: 0,
            morosos_count: 0,
          },
          neighbors: new Map(),
        };
        conceptMap.set(d.concept_key, cGroup);
      }

      const existing = cGroup.neighbors.get(d.neighbor_key) ?? {
        neighborKey: d.neighbor_key,
        neighborName: d.neighbor_name,
        lote: d.lote,
        periodos: [],
        totalSaldo: 0,
      };
      existing.periodos.push({
        periodo: formatPeriodLabel(d.periodo_label),
        saldo: Number(d.saldo_pendiente || 0),
      });
      existing.totalSaldo += Number(d.saldo_pendiente || 0);
      cGroup.neighbors.set(d.neighbor_key, existing);
    }

    return Array.from(conceptMap.values()).map((c) => ({
      summary: c.summary,
      neighbors: Array.from(c.neighbors.values()).sort((a, b) =>
        a.neighborName.localeCompare(b.neighborName)
      ),
    }));
  }, [filterMode, summaryRows, totalDelinquents]);

  const totalPendingAll = summaryRows.reduce(
    (acc, r) => acc + Number(r.monto_pendiente || 0),
    0
  );
  const totalPaidAll = summaryRows.reduce(
    (acc, r) => acc + Number(r.monto_pagado || 0),
    0
  );

  return (
    <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      {/* Encabezado y filtros de periodo */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <Coins className="h-5 w-5 text-brand-700" />
            Pendiente de Cobrar por Concepto y Periodo
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Haz <strong>doble clic</strong> en cualquier concepto para ver el
            resumen recaudado (anónimo) y la lista de vecinos con saldo pendiente.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setFilterMode("periodo")}
              className={`rounded-lg px-3 py-1.5 transition ${
                filterMode === "periodo"
                  ? "bg-white text-brand-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Por periodo
            </button>
            <button
              type="button"
              onClick={() => setFilterMode("total")}
              className={`rounded-lg px-3 py-1.5 transition ${
                filterMode === "total"
                  ? "bg-brand-800 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Total
            </button>
          </div>

          {filterMode === "periodo" && (
            <div className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
              <CalendarDays className="h-3.5 w-3.5 text-brand-700" />
              <select
                aria-label="Filtrar pendiente por año"
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="bg-transparent font-semibold text-slate-800 outline-none"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <span className="text-slate-300">|</span>
              <select
                aria-label="Filtrar pendiente por mes"
                value={selectedMonth}
                onChange={(e) =>
                  setSelectedMonth(
                    e.target.value === "all" ? "all" : Number(e.target.value)
                  )
                }
                className="bg-transparent font-semibold text-slate-800 outline-none"
              >
                <option value="all">Todo el año</option>
                {MONTH_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* KPIs rápidos del filtro actual */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-red-200 bg-red-50/70 px-4 py-3">
          <p className="text-xs font-semibold text-red-900">
            Total Pendiente por Cobrar ({filterMode === "total" ? "Histórico" : "Periodo"})
          </p>
          <p className="mt-1 text-2xl font-extrabold text-red-700">
            S/ {totalPendingAll.toFixed(2)}
          </p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3">
          <p className="text-xs font-semibold text-emerald-900">
            Total Recaudado en el Filtro
          </p>
          <p className="mt-1 text-2xl font-extrabold text-emerald-700">
            S/ {totalPaidAll.toFixed(2)}
          </p>
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-brand-700" />
          Cargando resumen de cobranza…
        </div>
      ) : summaryRows.length === 0 ? (
        <p className="py-6 text-center text-xs text-slate-500">
          No hay cargos o conceptos registrados para este filtro.
        </p>
      ) : (
        <>
          {/* Tabla de resumen por concepto (doble clic para ver detalle de morosos) */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Concepto</th>
                  <th className="whitespace-nowrap py-2 pr-3">Tipo</th>
                  <th className="whitespace-nowrap py-2 pr-3">Recaudado</th>
                  <th className="whitespace-nowrap py-2 pr-3">Pagaron</th>
                  <th className="whitespace-nowrap py-2 pr-3">Pendiente</th>
                  <th className="whitespace-nowrap py-2 text-right">Morosos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summaryRows.map((r) => (
                  <tr
                    key={r.concept_key}
                    onDoubleClick={() => openConceptModal(r)}
                    title="Doble clic para ver el detalle de morosos"
                    className="cursor-pointer transition select-none hover:bg-brand-50/50"
                  >
                    <td className="py-2.5 pr-3 font-semibold text-slate-900">
                      {r.concept_title}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        {r.tipo}
                      </span>
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 font-semibold text-emerald-700">
                      S/ {Number(r.monto_pagado).toFixed(2)}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-slate-700">
                      {r.pagados_count} vecino(s)
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 font-bold text-red-700">
                      S/ {Number(r.monto_pendiente).toFixed(2)}
                    </td>
                    <td className="whitespace-nowrap py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => openConceptModal(r)}
                        className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                      >
                        {r.morosos_count} moroso(s)
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Vista especial del filtro TOTAL: Acordeón por conceptos con quiebre por vecino y periodo adeudado */}
          {filterMode === "total" && totalGroupedByConcept.length > 0 && (
            <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">
                    Resumen Total por Conceptos — Quiebre por Vecino Moroso y Periodo Adeudado
                  </h4>
                  <p className="text-xs text-slate-500">
                    Haz clic en cualquier concepto para desplegar los vecinos
                    morosos y los periodos adeudados.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const anyOpen = totalGroupedByConcept.some(
                      (c) => expandedConcepts[c.summary.concept_key]
                    );
                    if (anyOpen) {
                      setExpandedConcepts({});
                    } else {
                      const all: Record<string, boolean> = {};
                      for (const c of totalGroupedByConcept) {
                        all[c.summary.concept_key] = true;
                      }
                      setExpandedConcepts(all);
                    }
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                >
                  {totalGroupedByConcept.some(
                    (c) => expandedConcepts[c.summary.concept_key]
                  )
                    ? "Contraer todos"
                    : "Expandir todos"}
                </button>
              </div>

              {totalGroupedByConcept.map(({ summary, neighbors }) => {
                const isOpen = Boolean(expandedConcepts[summary.concept_key]);
                return (
                <div
                  key={summary.concept_key}
                  className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50/50"
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => toggleConceptAccordion(summary.concept_key)}
                    className={`flex w-full flex-wrap items-center justify-between gap-2 bg-white px-4 py-3 text-left transition hover:bg-slate-50 ${
                      isOpen ? "border-b border-slate-200" : ""
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {isOpen ? (
                        <ChevronUp className="h-4 w-4 shrink-0 text-brand-700" />
                      ) : (
                        <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                      )}
                      <span className="text-sm font-bold text-slate-900">
                        {summary.concept_title}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                        {summary.tipo}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <span className="text-emerald-700">
                        Pagado: <strong>S/ {Number(summary.monto_pagado).toFixed(2)}</strong> ({summary.pagados_count} vecinos)
                      </span>
                      <span className="text-red-700">
                        Pendiente: <strong>S/ {Number(summary.monto_pendiente).toFixed(2)}</strong> ({summary.morosos_count} morosos)
                      </span>
                    </div>
                  </button>

                  {isOpen && (neighbors.length === 0 ? (
                    <p className="bg-white px-4 py-3 text-xs font-medium text-emerald-700">
                      Todos los vecinos están al día en este concepto.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 bg-white">
                      {neighbors.map((n) => (
                        <div
                          key={n.neighborKey}
                          className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                        >
                          <div>
                            <p className="font-semibold text-slate-900">
                              {n.neighborName}
                              {n.lote && (
                                <span className="ml-2 font-normal text-slate-500">
                                  ({n.lote})
                                </span>
                              )}
                            </p>
                            <div className="mt-1 flex flex-wrap gap-1">
                              {n.periodos.map((p, idx) => (
                                <span
                                  key={`${p.periodo}-${idx}`}
                                  className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900"
                                >
                                  {p.periodo}: S/ {p.saldo.toFixed(2)}
                                </span>
                              ))}
                            </div>
                          </div>
                          <span className="whitespace-nowrap text-sm font-bold text-red-700">
                            Debe: S/ {n.totalSaldo.toFixed(2)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Modal al dar doble clic: Resumen pagado (anónimo) + Lista SOLO de morosos */}
      {modalConcept && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setModalConcept(null)}
        >
          <div
            className="max-h-[85vh] w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div>
                <span className="rounded-full bg-brand-100 px-2.5 py-0.5 text-[11px] font-semibold text-brand-800">
                  {modalConcept.tipo}
                </span>
                <h4 className="mt-1.5 text-base font-bold text-slate-900">
                  {modalConcept.concept_title}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setModalConcept(null)}
                aria-label="Cerrar detalle"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto p-5 max-h-[70vh]">
              {/* Resumen anónimo de pagos + resumen pendiente */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                    Resumen Pagado (Anónimo)
                  </p>
                  <p className="mt-1 text-xl font-extrabold text-emerald-700">
                    S/ {Number(modalConcept.monto_pagado).toFixed(2)}
                  </p>
                  <p className="mt-0.5 text-xs font-medium text-emerald-800">
                    {modalConcept.pagados_count} vecino(s) ya pagaron
                  </p>
                </div>

                <div className="rounded-xl border border-red-200 bg-red-50/70 p-3.5">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-red-900">
                    <Clock className="h-4 w-4 text-red-700" />
                    Pendiente por Cobrar
                  </p>
                  <p className="mt-1 text-xl font-extrabold text-red-700">
                    S/ {Number(modalConcept.monto_pendiente).toFixed(2)}
                  </p>
                  <p className="mt-0.5 text-xs font-medium text-red-800">
                    {modalConcept.morosos_count} vecino(s) con deuda pendiente
                  </p>
                </div>
              </div>

              {/* Listado EXCLUSIVO de morosos */}
              <div>
                <h5 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600">
                  <Users className="h-3.5 w-3.5 text-red-600" />
                  Vecinos que aún no han pagado ({modalDelinquents.length})
                </h5>

                {loadingModal ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
                    <Loader2 className="h-4 w-4 animate-spin text-brand-700" />
                    Cargando morosos…
                  </div>
                ) : modalDelinquents.length === 0 ? (
                  <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center text-xs font-semibold text-emerald-800">
                    ¡No hay morosos! Todos los vecinos cumplieron con este concepto en el periodo seleccionado.
                  </p>
                ) : (
                  <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
                    {modalDelinquents.map((d, idx) => (
                      <div
                        key={`${d.neighbor_key}-${d.periodo_label}-${idx}`}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-slate-900">
                            {d.neighbor_name}
                          </p>
                          <div className="mt-0.5 flex flex-wrap gap-2 text-[11px] text-slate-500">
                            {d.lote && <span>{d.lote}</span>}
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-900">
                              Periodo: {formatPeriodLabel(d.periodo_label)}
                            </span>
                          </div>
                        </div>
                        <span className="whitespace-nowrap font-bold text-red-700">
                          S/ {Number(d.saldo_pendiente).toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
