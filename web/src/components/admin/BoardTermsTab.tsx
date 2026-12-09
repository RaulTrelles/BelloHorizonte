"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarRange, Loader2, RefreshCw } from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import type {
  BoardTermRow,
  DirectoryEntry,
  MemberRole,
  RosterRow,
} from "@/types/database";

interface BoardTermsTabProps {
  groupId: string;
  currentUserId: string;
  currentRole: MemberRole;
}

const BOARD_CARGO_OPTIONS = [
  "Presidenta",
  "Vicepresidenta",
  "Tesorera",
  "Secretaria",
  "Fiscal",
  "Vocal",
  "Suplente",
] as const;

function todayIsoPeru(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function addYearsIso(isoDate: string, years: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  if ([year, month, day].some(Number.isNaN)) return isoDate;
  return new Date(Date.UTC(year + years, month - 1, day))
    .toISOString()
    .slice(0, 10);
}

function formatDateOnlyPE(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function BoardTermsTab({
  groupId,
  currentUserId,
  currentRole,
}: BoardTermsTabProps) {
  const canEdit = currentRole === "admin" || currentRole === "presidente";
  const canReadRoster =
    canEdit || currentRole === "tesorero";

  const [terms, setTerms] = useState<BoardTermRow[]>([]);
  const [directory, setDirectory] = useState<DirectoryEntry[]>([]);
  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [subjectKey, setSubjectKey] = useState("");
  const [cargo, setCargo] = useState<string>("Presidenta");
  const [startDate, setStartDate] = useState(() => todayIsoPeru());
  const [endDate, setEndDate] = useState(() => addYearsIso(todayIsoPeru(), 3));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingTermId, setDeletingTermId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const loadTerms = useCallback(async () => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("No se pudo conectar con Supabase.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      const { data: directoryData, error: directoryError } = await supabase.rpc(
        "get_group_directory",
        { p_group_id: groupId }
      );
      if (directoryError) throw directoryError;

      const { data: termsData, error: termsError } = await supabase
        .from("board_terms")
        .select("*")
        .eq("group_id", groupId)
        .order("fecha_inicio", { ascending: false });
      if (termsError) throw termsError;

      let rosterData: RosterRow[] = [];
      if (canReadRoster) {
        const { data, error } = await supabase
          .from("association_roster")
          .select("*")
          .eq("group_id", groupId)
          .order("apellidos_nombres", { ascending: true });
        if (error) throw error;
        rosterData = (data ?? []) as RosterRow[];
      }

      setDirectory((directoryData ?? []) as DirectoryEntry[]);
      setTerms((termsData ?? []) as BoardTermRow[]);
      setRoster(rosterData);
    } catch (error) {
      setErrorMsg(
        error instanceof Error
          ? error.message
          : "No se pudieron cargar los períodos de Junta Directiva."
      );
    } finally {
      setLoading(false);
    }
  }, [canReadRoster, groupId]);

  useEffect(() => {
    void loadTerms();
  }, [loadTerms]);

  async function handleAddTerm(event: React.FormEvent) {
    event.preventDefault();
    if (!canEdit) return;
    if (!subjectKey || !cargo.trim() || !startDate || !endDate) {
      setErrorMsg("Selecciona un vecino, cargo y rango de fechas del mandato.");
      return;
    }
    if (endDate < startDate) {
      setErrorMsg("La fecha de fin debe ser mayor o igual a la fecha de inicio.");
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("No se pudo conectar con Supabase.");
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      let userId: string | null = null;
      let rosterId: string | null = null;
      if (subjectKey.startsWith("user:")) {
        userId = subjectKey.slice(5);
        rosterId = roster.find((entry) => entry.linked_user_id === userId)?.id ?? null;
      } else if (subjectKey.startsWith("roster:")) {
        rosterId = subjectKey.slice(7);
        userId = roster.find((entry) => entry.id === rosterId)?.linked_user_id ?? null;
      }

      const { error } = await supabase.from("board_terms").insert({
        group_id: groupId,
        user_id: userId,
        roster_id: rosterId,
        cargo: cargo.trim(),
        fecha_inicio: startDate,
        fecha_fin: endDate,
        activo: true,
        created_by: currentUserId,
      });
      if (error) throw error;

      setSubjectKey("");
      setInfoMsg(
        `Período de ${cargo} registrado del ${formatDateOnlyPE(
          startDate
        )} al ${formatDateOnlyPE(endDate)}.`
      );
      await loadTerms();
    } catch (error) {
      setErrorMsg(
        error instanceof Error
          ? error.message
          : "No se pudo registrar el período directivo."
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteTerm(termId: string) {
    if (!canEdit) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("No se pudo conectar con Supabase.");
      return;
    }

    setDeletingTermId(termId);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const { error } = await supabase
        .from("board_terms")
        .delete()
        .eq("id", termId)
        .eq("group_id", groupId);
      if (error) throw error;
      setInfoMsg("Período directivo eliminado.");
      await loadTerms();
    } catch (error) {
      setErrorMsg(
        error instanceof Error
          ? error.message
          : "No se pudo eliminar el período directivo."
      );
    } finally {
      setDeletingTermId(null);
    }
  }

  function getTermName(term: BoardTermRow): string {
    if (term.user_id) {
      const member = directory.find((entry) => entry.user_id === term.user_id);
      if (member) return member.nombre;
      const linkedRoster = roster.find(
        (entry) => entry.linked_user_id === term.user_id
      );
      if (linkedRoster) return linkedRoster.apellidos_nombres;
    }
    if (term.roster_id) {
      const entry = roster.find((item) => item.id === term.roster_id);
      if (entry) return entry.apellidos_nombres;
    }
    return "Vecino no disponible";
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="rounded-xl bg-brand-100 p-2 text-brand-800">
              <CalendarRange className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Junta Directiva por Períodos ({terms.length})
              </h2>
              <p className="mt-1 max-w-3xl text-sm text-slate-600">
                Consulta y administra los cargos directivos por rango de fechas.
                Los períodos vigentes se usan para identificar dirigentes en el
                registro de asistencia y multas.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadTerms()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Actualizar
          </button>
        </div>

        {infoMsg && (
          <p role="status" className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">
            {infoMsg}
          </p>
        )}
        {errorMsg && (
          <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
            {errorMsg}
          </p>
        )}

        {canEdit && (
          <form
            onSubmit={handleAddTerm}
            className="mt-5 grid gap-3 rounded-xl border border-brand-100 bg-brand-50/40 p-4 sm:grid-cols-12"
          >
            <div className="sm:col-span-4">
              <label
                htmlFor="board-term-subject"
                className="block text-xs font-bold uppercase text-slate-600"
              >
                Vecino / Dirigente
              </label>
              <select
                id="board-term-subject"
                required
                value={subjectKey}
                onChange={(event) => setSubjectKey(event.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900"
              >
                <option value="">Selecciona vecino...</option>
                {directory
                  .filter((entry) => entry.user_id !== null)
                  .map((entry) => (
                    <option
                      key={`user:${entry.user_id}`}
                      value={`user:${entry.user_id}`}
                    >
                      {entry.nombre} (App)
                    </option>
                  ))}
                {roster
                  .filter((entry) => entry.estado === "activo" && !entry.linked_user_id)
                  .map((entry) => (
                    <option key={`roster:${entry.id}`} value={`roster:${entry.id}`}>
                      {entry.apellidos_nombres} (Padrón)
                    </option>
                  ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="board-term-cargo"
                className="block text-xs font-bold uppercase text-slate-600"
              >
                Cargo
              </label>
              <select
                id="board-term-cargo"
                value={cargo}
                onChange={(event) => setCargo(event.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900"
              >
                {BOARD_CARGO_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="board-term-start"
                className="block text-xs font-bold uppercase text-slate-600"
              >
                Inicio
              </label>
              <input
                id="board-term-start"
                type="date"
                required
                value={startDate}
                onChange={(event) => {
                  setStartDate(event.target.value);
                  if (event.target.value) {
                    setEndDate(addYearsIso(event.target.value, 3));
                  }
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm text-slate-900"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="board-term-end"
                className="block text-xs font-bold uppercase text-slate-600"
              >
                Fin
              </label>
              <input
                id="board-term-end"
                type="date"
                required
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm text-slate-900"
              />
            </div>

            <div className="flex items-end sm:col-span-2">
              <button
                type="submit"
                disabled={saving}
                className="w-full rounded-lg bg-brand-900 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
              >
                {saving ? "Guardando..." : "Asignar período"}
              </button>
            </div>
          </form>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-10 text-sm text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Cargando períodos...
          </div>
        ) : terms.length === 0 ? (
          <p className="mt-5 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
            Aún no hay períodos directivos registrados.
          </p>
        ) : (
          <div className="mt-5 divide-y divide-slate-100">
            {terms.map((term) => {
              const today = todayIsoPeru();
              const isCurrent =
                term.activo && today >= term.fecha_inicio && today <= term.fecha_fin;
              const isFuture = term.activo && today < term.fecha_inicio;
              return (
                <div
                  key={term.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-semibold text-slate-900">
                      {getTermName(term)}
                    </span>
                    <span className="rounded-full bg-brand-100 px-2.5 py-0.5 text-xs font-bold text-brand-900">
                      {term.cargo}
                    </span>
                    <span className="text-slate-600">
                      {formatDateOnlyPE(term.fecha_inicio)} —{" "}
                      {formatDateOnlyPE(term.fecha_fin)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                        isCurrent
                          ? "bg-amber-100 text-amber-900"
                          : isFuture
                          ? "bg-blue-100 text-blue-800"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {isCurrent
                        ? "Vigente"
                        : isFuture
                        ? "Próximo período"
                        : "Finalizado"}
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        disabled={deletingTermId === term.id}
                        onClick={() => void handleDeleteTerm(term.id)}
                        className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                      >
                        {deletingTermId === term.id ? "Eliminando..." : "Eliminar"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
