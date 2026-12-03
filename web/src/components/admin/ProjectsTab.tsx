"use client";

import { useCallback, useEffect, useState } from "react";
import {
  FolderKanban,
  Plus,
  RefreshCw,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Coins,
  FileText,
} from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import type {
  MemberRole,
  ProjectCategory,
  ProjectMilestoneRow,
  ProjectProgressRow,
  ProjectStatus,
} from "@/types/database";

interface ProjectsTabProps {
  groupId: string;
  currentUserId: string;
  currentRole: MemberRole;
}

const CATEGORY_LABELS: Record<ProjectCategory, string> = {
  agua: "Agua potable",
  luz: "Alumbrado / Luz",
  pistas: "Pistas y veredas",
  seguridad: "Seguridad",
  legal: "Trámite legal",
  infraestructura: "Infraestructura",
  otro: "Otro",
};

const STATUS_LABELS: Record<ProjectStatus, string> = {
  propuesta: "Propuesta",
  aprobado: "Aprobado en acta",
  en_tramite: "En trámite",
  en_ejecucion: "En ejecución",
  concluido: "Concluido",
  cancelado: "Cancelado",
};

export function ProjectsTab({
  groupId,
  currentUserId,
  currentRole,
}: ProjectsTabProps) {
  const canManageProjects =
    currentRole === "admin" ||
    currentRole === "presidente" ||
    currentRole === "tesorero";
  const canEditTreasury = currentRole === "admin" || currentRole === "tesorero";

  const [projects, setProjects] = useState<ProjectProgressRow[]>([]);
  const [milestonesByProject, setMilestonesByProject] = useState<
    Record<string, ProjectMilestoneRow[]>
  >({});
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Nuevo proyecto
  const [showForm, setShowForm] = useState(false);
  const [titulo, setTitulo] = useState("");
  const [categoria, setCategoria] = useState<ProjectCategory>("agua");
  const [descripcion, setDescripcion] = useState("");
  const [metaRecaudacion, setMetaRecaudacion] = useState("");

  // Nuevo hito / trámite
  const [milestoneProjectId, setMilestoneProjectId] = useState<string | null>(
    null
  );
  const [milestoneTitle, setMilestoneTitle] = useState("");
  const [milestoneEntity, setMilestoneEntity] = useState("");
  const [milestoneExp, setMilestoneExp] = useState("");

  const loadProjects = useCallback(async () => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setLoading(true);
    setErrorMsg(null);

    try {
      const { data, error } = await supabase.rpc(
        "get_group_projects_progress",
        { p_group_id: groupId }
      );
      if (error) throw error;
      const list = (data ?? []) as ProjectProgressRow[];
      setProjects(list);

      if (list.length > 0) {
        const ids = list.map((p) => p.project_id);
        const { data: mData } = await supabase
          .from("project_milestones")
          .select(
            "id, project_id, titulo, entidad, numero_expediente, estado, fecha_objetivo, fecha_completado, observaciones"
          )
          .in("project_id", ids)
          .order("created_at", { ascending: true });

        const grouped: Record<string, ProjectMilestoneRow[]> = {};
        for (const m of (mData ?? []) as ProjectMilestoneRow[]) {
          if (!grouped[m.project_id]) grouped[m.project_id] = [];
          grouped[m.project_id].push(m);
        }
        setMilestonesByProject(grouped);
      } else {
        setMilestonesByProject({});
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudieron cargar los proyectos."
      );
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    if (!canManageProjects || !titulo.trim()) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setSaving(true);
    setErrorMsg(null);
    try {
      const meta = Number(metaRecaudacion) || 0;
      const { error } = await supabase.from("projects").insert({
        group_id: groupId,
        titulo: titulo.trim(),
        categoria,
        descripcion: descripcion.trim() || null,
        estado: "aprobado",
        meta_recaudacion: meta >= 0 ? meta : 0,
        created_by: currentUserId,
      });
      if (error) throw error;
      setTitulo("");
      setDescripcion("");
      setMetaRecaudacion("");
      setShowForm(false);
      await loadProjects();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "No se pudo crear el proyecto."
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdateProgress(
    projectId: string,
    avance: number,
    estado: ProjectStatus
  ) {
    if (!canManageProjects) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setErrorMsg(null);
    const { error } = await supabase
      .from("projects")
      .update({ avance_porcentaje: avance, estado })
      .eq("id", projectId);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    await loadProjects();
  }

  async function handleUpdateManualCollection(project: ProjectProgressRow) {
    if (!canEditTreasury) return;
    const raw = window.prompt(
      `Registrar avance de recaudación adicional/manual para "${project.titulo}" (en S/, actual: S/ ${Number(project.monto_recaudado_manual).toFixed(2)}):`,
      String(project.monto_recaudado_manual)
    );
    if (raw === null) return;
    const value = Number(raw);
    if (Number.isNaN(value) || value < 0) {
      setErrorMsg("Ingresa un monto numérico válido (>= 0).");
      return;
    }
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    const { error } = await supabase
      .from("projects")
      .update({ monto_recaudado_manual: value })
      .eq("id", project.project_id);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    await loadProjects();
  }

  async function handleAddMilestone(e: React.FormEvent) {
    e.preventDefault();
    if (!milestoneProjectId || !milestoneTitle.trim()) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const { error } = await supabase.from("project_milestones").insert({
        project_id: milestoneProjectId,
        titulo: milestoneTitle.trim(),
        entidad: milestoneEntity.trim() || null,
        numero_expediente: milestoneExp.trim() || null,
        estado: "en_tramite",
        created_by: currentUserId,
      });
      if (error) throw error;
      setMilestoneTitle("");
      setMilestoneEntity("");
      setMilestoneExp("");
      setMilestoneProjectId(null);
      await loadProjects();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "No se pudo registrar el trámite."
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleCompleteMilestone(milestoneId: string) {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    const { error } = await supabase
      .from("project_milestones")
      .update({
        estado: "completado",
        fecha_completado: new Date().toISOString().slice(0, 10),
      })
      .eq("id", milestoneId);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    await loadProjects();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <FolderKanban className="h-5 w-5 text-brand-700" />
            Proyectos y Avance de la Asociación
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Agua, luz, pistas, trámites y avance de recaudación por proyecto
            (actualizado por Tesorería).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadProjects}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Actualizar
          </button>
          {canManageProjects && (
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-900"
            >
              <Plus className="h-4 w-4" />
              Nuevo proyecto
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs font-medium text-red-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {errorMsg}
        </div>
      )}

      {showForm && canManageProjects && (
        <form
          onSubmit={handleCreateProject}
          className="grid gap-4 rounded-2xl border border-brand-200 bg-white p-5 shadow-sm sm:grid-cols-2"
        >
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700">
              Nombre del proyecto
            </label>
            <input
              required
              value={titulo}
              onChange={(e) => setTitulo(e.target.value)}
              placeholder="Ej. Instalación de red de agua potable"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Categoría
            </label>
            <select
              value={categoria}
              onChange={(e) => setCategoria(e.target.value as ProjectCategory)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Meta de recaudación (S/)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={metaRecaudacion}
              onChange={(e) => setMetaRecaudacion(e.target.value)}
              placeholder="Ej. 15000.00"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700">
              Descripción / Acuerdos
            </label>
            <textarea
              rows={2}
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              placeholder="Resumen del acuerdo de asamblea y alcance de la obra o trámite..."
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-800 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-900 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Guardar proyecto
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-12 text-sm text-slate-500">
          <Loader2 className="mr-2 h-5 w-5 animate-spin text-brand-700" />
          Cargando proyectos…
        </div>
      ) : projects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          Aún no hay proyectos registrados (agua, luz, pistas o trámites).
        </div>
      ) : (
        <div className="grid gap-5">
          {projects.map((p) => {
            const milestones = milestonesByProject[p.project_id] ?? [];
            return (
              <div
                key={p.project_id}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-brand-100 px-2.5 py-0.5 text-xs font-semibold text-brand-800">
                        {CATEGORY_LABELS[p.categoria]}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                        {STATUS_LABELS[p.estado]}
                      </span>
                    </div>
                    <h3 className="mt-2 text-base font-bold text-slate-900">
                      {p.titulo}
                    </h3>
                    {p.descripcion && (
                      <p className="mt-1 text-xs text-slate-600">
                        {p.descripcion}
                      </p>
                    )}
                  </div>

                  {canManageProjects && (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Cambiar estado del proyecto"
                        value={p.estado}
                        onChange={(e) =>
                          handleUpdateProgress(
                            p.project_id,
                            p.avance_porcentaje,
                            e.target.value as ProjectStatus
                          )
                        }
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
                      >
                        {Object.entries(STATUS_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          const next = Math.min(100, p.avance_porcentaje + 10);
                          handleUpdateProgress(
                            p.project_id,
                            next,
                            next === 100 ? "concluido" : p.estado
                          );
                        }}
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        +10% avance
                      </button>
                    </div>
                  )}
                </div>

                {/* Barras de avance físico y recaudación */}
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div className="rounded-xl bg-slate-50 p-3.5">
                    <div className="flex justify-between text-xs font-semibold text-slate-700">
                      <span>Avance de obra / trámite</span>
                      <span>{p.avance_porcentaje}%</span>
                    </div>
                    <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full rounded-full bg-brand-700 transition-all"
                        style={{ width: `${p.avance_porcentaje}%` }}
                      />
                    </div>
                  </div>

                  <div className="rounded-xl bg-emerald-50/70 p-3.5">
                    <div className="flex items-center justify-between text-xs font-semibold text-emerald-900">
                      <span className="inline-flex items-center gap-1">
                        <Coins className="h-3.5 w-3.5" />
                        Recaudación del proyecto
                      </span>
                      <span>
                        S/ {Number(p.total_recaudado).toFixed(2)} / S/{" "}
                        {Number(p.meta_recaudacion).toFixed(2)} (
                        {p.porcentaje_recaudacion}%)
                      </span>
                    </div>
                    <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-emerald-200">
                      <div
                        className="h-full rounded-full bg-emerald-600 transition-all"
                        style={{ width: `${p.porcentaje_recaudacion}%` }}
                      />
                    </div>
                    {canEditTreasury && (
                      <button
                        type="button"
                        onClick={() => handleUpdateManualCollection(p)}
                        className="mt-2 text-[11px] font-semibold text-emerald-800 underline hover:text-emerald-950"
                      >
                        Actualizar recaudación (Tesorería)
                      </button>
                    )}
                  </div>
                </div>

                {/* Hitos y trámites */}
                <div className="mt-4 border-t border-slate-100 pt-3">
                  <div className="flex items-center justify-between">
                    <p className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                      <FileText className="h-3.5 w-3.5 text-slate-500" />
                      Trámites y gestiones ({p.hitos_completados}/
                      {p.hitos_totales})
                    </p>
                    {canManageProjects && (
                      <button
                        type="button"
                        onClick={() =>
                          setMilestoneProjectId(
                            milestoneProjectId === p.project_id
                              ? null
                              : p.project_id
                          )
                        }
                        className="text-xs font-semibold text-brand-700 hover:underline"
                      >
                        + Registrar trámite
                      </button>
                    )}
                  </div>

                  {milestoneProjectId === p.project_id && (
                    <form
                      onSubmit={handleAddMilestone}
                      className="mt-3 grid gap-2 rounded-xl bg-slate-50 p-3 sm:grid-cols-3"
                    >
                      <input
                        required
                        value={milestoneTitle}
                        onChange={(e) => setMilestoneTitle(e.target.value)}
                        placeholder="Trámite / Hito"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <input
                        value={milestoneEntity}
                        onChange={(e) => setMilestoneEntity(e.target.value)}
                        placeholder="Entidad (ej. Sedapal, Municipalidad)"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <div className="flex gap-1.5">
                        <input
                          value={milestoneExp}
                          onChange={(e) => setMilestoneExp(e.target.value)}
                          placeholder="N° Expediente"
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                        <button
                          type="submit"
                          disabled={saving}
                          className="rounded-lg bg-brand-800 px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          Guardar
                        </button>
                      </div>
                    </form>
                  )}

                  {milestones.length > 0 && (
                    <ul className="mt-2.5 space-y-1.5">
                      {milestones.map((m) => (
                        <li
                          key={m.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2 text-xs"
                        >
                          <div>
                            <span className="font-semibold text-slate-800">
                              {m.titulo}
                            </span>
                            {m.entidad && (
                              <span className="ml-2 text-slate-500">
                                · {m.entidad}
                              </span>
                            )}
                            {m.numero_expediente && (
                              <span className="ml-2 font-mono text-[11px] text-slate-500">
                                Exp. {m.numero_expediente}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                m.estado === "completado"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-amber-100 text-amber-800"
                              }`}
                            >
                              {m.estado}
                            </span>
                            {canManageProjects && m.estado !== "completado" && (
                              <button
                                type="button"
                                onClick={() => handleCompleteMilestone(m.id)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Completar
                              </button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
