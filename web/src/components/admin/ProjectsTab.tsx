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
  ChevronDown,
  ChevronUp,
  Search,
} from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import { ConceptPendingSummary } from "@/components/admin/ConceptPendingSummary";
import type {
  MemberRole,
  ProjectCategory,
  ProjectCategoryRow,
  ProjectMilestoneRow,
  ProjectProgressRow,
  ProjectStatus,
} from "@/types/database";

interface ProjectsTabProps {
  groupId: string;
  currentUserId: string;
  currentRole: MemberRole;
}

const DEFAULT_CATEGORY_LABELS: Record<string, string> = {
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
  const isAdmin = currentRole === "admin";
  const canManageProjects =
    currentRole === "admin" ||
    currentRole === "presidente" ||
    currentRole === "tesorero";
  const canEditTreasury = currentRole === "admin" || currentRole === "tesorero";

  const [projects, setProjects] = useState<ProjectProgressRow[]>([]);
  const [categories, setCategories] = useState<ProjectCategoryRow[]>([]);
  const [showCatPanel, setShowCatPanel] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [savingCat, setSavingCat] = useState(false);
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
  const [metaDinamica, setMetaDinamica] = useState(true);
  const [metaRecaudacion, setMetaRecaudacion] = useState("");
  const [costoServicio, setCostoServicio] = useState("");

  // Edición de proyecto existente
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editCategory, setEditCategory] = useState<ProjectCategory>("agua");
  const [editDescription, setEditDescription] = useState("");
  const [editMetaDinamica, setEditMetaDinamica] = useState(false);
  const [editMeta, setEditMeta] = useState("");
  const [editCostoServicio, setEditCostoServicio] = useState("");
  const [editStatus, setEditStatus] = useState<ProjectStatus>("aprobado");

  // Nuevo hito / trámite
  const [milestoneProjectId, setMilestoneProjectId] = useState<string | null>(
    null
  );
  const [milestoneTitle, setMilestoneTitle] = useState("");
  const [milestoneEntity, setMilestoneEntity] = useState("");
  const [milestoneExp, setMilestoneExp] = useState("");

  // Filtros y acordeón compacto para muchos conceptos
  const [projectSearch, setProjectSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [expandedProjectId, setExpandedProjectId] = useState<string | null>(
    null
  );

  const loadProjects = useCallback(async () => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setLoading(true);
    setErrorMsg(null);

    try {
      const [projRes, catRes] = await Promise.all([
        supabase.rpc("get_group_projects_progress", { p_group_id: groupId }),
        supabase
          .from("project_categories")
          .select("id, group_id, slug, nombre, activo, created_at")
          .eq("group_id", groupId)
          .order("nombre", { ascending: true }),
      ]);
      if (projRes.error) throw projRes.error;
      const list = (projRes.data ?? []) as ProjectProgressRow[];
      setProjects(list);
      if (!catRes.error && Array.isArray(catRes.data)) {
        setCategories(catRes.data as ProjectCategoryRow[]);
      }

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
          : "No se pudieron cargar los conceptos."
      );
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  async function handleAddCategory(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdmin || !newCatName.trim()) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    const cleanName = newCatName.trim();
    const slug = cleanName
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "");

    if (!slug) {
      setErrorMsg("Ingresa un nombre de categoría válido.");
      return;
    }

    setSavingCat(true);
    setErrorMsg(null);
    try {
      const { error } = await supabase.from("project_categories").insert({
        group_id: groupId,
        slug,
        nombre: cleanName,
        activo: true,
        created_by: currentUserId,
      });
      if (error) throw error;
      setNewCatName("");
      await loadProjects();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "No se pudo crear la categoría."
      );
    } finally {
      setSavingCat(false);
    }
  }

  async function handleToggleCategory(cat: ProjectCategoryRow) {
    if (!isAdmin) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    const { error } = await supabase
      .from("project_categories")
      .update({ activo: !cat.activo })
      .eq("id", cat.id)
      .eq("group_id", groupId);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    await loadProjects();
  }

  function getCategoryLabel(slug: string): string {
    const found = categories.find((c) => c.slug === slug);
    if (found) return found.nombre;
    return DEFAULT_CATEGORY_LABELS[slug] ?? slug;
  }

  const activeCategoryOptions =
    categories.filter((c) => c.activo).length > 0
      ? categories
          .filter((c) => c.activo)
          .map((c) => ({ slug: c.slug, nombre: c.nombre }))
      : Object.entries(DEFAULT_CATEGORY_LABELS).map(([slug, nombre]) => ({
          slug,
          nombre,
        }));

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    if (!canManageProjects || !titulo.trim()) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setSaving(true);
    setErrorMsg(null);
    try {
      const meta = metaDinamica ? 0 : Number(metaRecaudacion) || 0;
      const costo = Number(costoServicio) || 0;
      const { error } = await supabase.from("projects").insert({
        group_id: groupId,
        titulo: titulo.trim(),
        categoria,
        descripcion: descripcion.trim() || null,
        estado: "aprobado",
        meta_dinamica: metaDinamica,
        meta_recaudacion: meta >= 0 ? meta : 0,
        costo_servicio: costo >= 0 ? costo : 0,
        created_by: currentUserId,
      });
      if (error) throw error;
      setTitulo("");
      setDescripcion("");
      setMetaDinamica(true);
      setMetaRecaudacion("");
      setCostoServicio("");
      setShowForm(false);
      await loadProjects();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "No se pudo crear el concepto."
      );
    } finally {
      setSaving(false);
    }
  }

  function startEditProject(p: ProjectProgressRow) {
    setEditingProjectId(p.project_id);
    setEditTitle(p.titulo);
    setEditCategory(p.categoria);
    setEditDescription(p.descripcion ?? "");
    setEditMetaDinamica(Boolean(p.meta_dinamica));
    setEditMeta(String(p.meta_recaudacion ?? 0));
    setEditCostoServicio(String(p.costo_servicio ?? 0));
    setEditStatus(p.estado);
    setErrorMsg(null);
  }

  async function handleSaveProjectEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!canManageProjects || !editingProjectId || !editTitle.trim()) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    const parsedMeta = editMetaDinamica ? 0 : Math.max(0, Number(editMeta) || 0);
    const parsedCosto = Math.max(0, Number(editCostoServicio) || 0);

    setSaving(true);
    setErrorMsg(null);
    try {
      const { error } = await supabase
        .from("projects")
        .update({
          titulo: editTitle.trim(),
          categoria: editCategory,
          descripcion: editDescription.trim() || null,
          meta_dinamica: editMetaDinamica,
          meta_recaudacion: parsedMeta,
          costo_servicio: parsedCosto,
          estado: editStatus,
        })
        .eq("id", editingProjectId)
        .eq("group_id", groupId);
      if (error) throw error;
      setEditingProjectId(null);
      await loadProjects();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "No se pudo actualizar el concepto."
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
            Conceptos y Avance de la Asociación
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Agua, luz, pistas, trámites y avance de recaudación por concepto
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
          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowCatPanel((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2 text-xs font-semibold text-brand-800 hover:bg-brand-100"
            >
              <Plus className="h-3.5 w-3.5" />
              Categorías
            </button>
          )}
          {canManageProjects && (
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-900"
            >
              <Plus className="h-4 w-4" />
              Nuevo concepto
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

      {/* Pendiente de cobrar por periodo (Año/Mes/Total) y concepto con doble clic */}
      <ConceptPendingSummary groupId={groupId} />

      {showCatPanel && isAdmin && (
        <div className="space-y-3 rounded-2xl border border-brand-200 bg-white p-5 shadow-sm">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Gestionar Categorías de Conceptos (Solo Administrador)
            </h3>
            <p className="text-xs text-slate-500">
              Agrega nuevas categorías (ej. Parques y jardines, Desagüe, Cámaras,
              Titulación) o desactiva las que no uses.
            </p>
          </div>
          <form onSubmit={handleAddCategory} className="flex gap-2">
            <input
              required
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              placeholder="Ej. Parques y jardines"
              className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={savingCat || !newCatName.trim()}
              className="rounded-xl bg-brand-800 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-900 disabled:opacity-50"
            >
              {savingCat ? "..." : "+ Agregar categoría"}
            </button>
          </form>
          {categories.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => handleToggleCategory(c)}
                  title="Clic para activar o desactivar"
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                    c.activo
                      ? "bg-emerald-100 text-emerald-900 hover:bg-emerald-200"
                      : "bg-slate-100 text-slate-400 line-through hover:bg-slate-200"
                  }`}
                >
                  {c.nombre}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {showForm && canManageProjects && (
        <form
          onSubmit={handleCreateProject}
          className="grid gap-4 rounded-2xl border border-brand-200 bg-white p-5 shadow-sm sm:grid-cols-2"
        >
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700">
              Nombre del concepto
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
              {activeCategoryOptions.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.nombre}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Tipo de meta
            </label>
            <select
              value={metaDinamica ? "dinamica" : "fija"}
              onChange={(e) => setMetaDinamica(e.target.value === "dinamica")}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="dinamica">
                Dinámica según socios vigentes (cuotas mensuales)
              </option>
              <option value="fija">
                Presupuesto fijo total (obra / trámite)
              </option>
            </select>
          </div>
          {!metaDinamica && (
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Meta de recaudación total (S/)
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
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Costo del servicio / cuota por vecino (S/)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={costoServicio}
              onChange={(e) => setCostoServicio(e.target.value)}
              placeholder="Ej. 10.00"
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
              Guardar concepto
            </button>
          </div>
        </form>
      )}

      {canManageProjects && (loading ? (
        <div className="flex items-center justify-center py-10 text-sm text-slate-500">
          <Loader2 className="mr-2 h-5 w-5 animate-spin text-brand-700" />
          Cargando conceptos…
        </div>
      ) : projects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          Aún no hay conceptos registrados (agua, luz, pistas o trámites).
        </div>
      ) : (() => {
        const needle = projectSearch.trim().toLowerCase();
        const filteredProjects = projects.filter((p) => {
          if (categoryFilter !== "all" && p.categoria !== categoryFilter) {
            return false;
          }
          if (statusFilter !== "all" && p.estado !== statusFilter) {
            return false;
          }
          if (needle) {
            const hay = `${p.titulo} ${p.descripcion ?? ""} ${getCategoryLabel(p.categoria)}`.toLowerCase();
            if (!hay.includes(needle)) return false;
          }
          return true;
        });

        return (
          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            {/* Título + botón + Nuevo concepto + barra de filtros compacta */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 pt-3.5 pb-2.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Creación de Conceptos
                </h3>
                <p className="text-[11px] text-slate-500">
                  Crea conceptos con costo por vecino. La deuda mensual se genera en Tesorería (Asignación de Cuotas).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold text-slate-500">
                  Mostrando {filteredProjects.length} de {projects.length} conceptos
                </span>
                <button
                  type="button"
                  onClick={() => setShowForm((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-xl bg-brand-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-900"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {showForm ? "Cerrar formulario" : "Nuevo concepto"}
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 px-4 py-2.5">
              <div className="flex flex-1 flex-wrap items-center gap-2">
                <div className="relative min-w-[200px] flex-1 max-w-xs">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    value={projectSearch}
                    onChange={(e) => setProjectSearch(e.target.value)}
                    placeholder="Buscar concepto…"
                    className="w-full rounded-lg border border-slate-300 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs focus:border-brand-500 focus:bg-white focus:outline-none"
                  />
                </div>
                <select
                  aria-label="Filtrar por categoría"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
                >
                  <option value="all">Todas las categorías</option>
                  {activeCategoryOptions.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.nombre}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filtrar por estado"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
                >
                  <option value="all">Todos los estados</option>
                  {Object.entries(STATUS_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {filteredProjects.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No hay conceptos que coincidan con el filtro aplicado.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredProjects.map((p) => {
                  const milestones = milestonesByProject[p.project_id] ?? [];
                  const isExpanded =
                    expandedProjectId === p.project_id ||
                    editingProjectId === p.project_id ||
                    milestoneProjectId === p.project_id;

                  return (
                    <div key={p.project_id} className="transition hover:bg-slate-50/70">
                      {/* Fila compacta */}
                      <div className="grid grid-cols-1 items-center gap-3 px-4 py-2.5 lg:grid-cols-12">
                        {/* Título + categoría + descripción */}
                        <div className="min-w-0 lg:col-span-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-full bg-brand-100 px-2 py-0.5 text-[10px] font-semibold text-brand-800">
                              {getCategoryLabel(p.categoria)}
                            </span>
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                              {STATUS_LABELS[p.estado]}
                            </span>
                            {Number(p.costo_servicio) > 0 && (
                              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-200">
                                Costo: S/ {Number(p.costo_servicio).toFixed(2)}
                              </span>
                            )}
                            {p.meta_dinamica && (
                              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
                                Meta dinámica
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedProjectId(isExpanded ? null : p.project_id)
                            }
                            className="mt-1 block w-full truncate text-left text-sm font-bold text-slate-900 hover:text-brand-700"
                            title={p.titulo}
                          >
                            {p.titulo}
                          </button>
                          {p.descripcion && (
                            <p
                              className="truncate text-[11px] text-slate-500"
                              title={p.descripcion}
                            >
                              {p.descripcion}
                            </p>
                          )}
                        </div>

                        {/* Avance físico compacto (recalculado automáticamente) */}
                        <div className="lg:col-span-2">
                          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                            <span>Avance auto.</span>
                            <span>{p.avance_porcentaje}%</span>
                          </div>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-200">
                            <div
                              className="h-full rounded-full bg-brand-700 transition-all"
                              style={{ width: `${p.avance_porcentaje}%` }}
                            />
                          </div>
                        </div>

                        {/* Recaudación compacta */}
                        <div className="lg:col-span-3">
                          <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-900">
                            <span className="inline-flex items-center gap-1">
                              <Coins className="h-3 w-3" />
                              Recaudación
                            </span>
                            <span className="tabular-nums">
                              S/ {Number(p.total_recaudado).toFixed(2)} /{" "}
                              {Number(p.meta_recaudacion).toFixed(2)} ({p.porcentaje_recaudacion}%)
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-emerald-100">
                            <div
                              className="h-full rounded-full bg-emerald-600 transition-all"
                              style={{ width: `${p.porcentaje_recaudacion}%` }}
                            />
                          </div>
                        </div>

                        {/* Acciones compactas + expandir */}
                        <div className="flex flex-wrap items-center justify-end gap-1.5 lg:col-span-3">
                          <select
                            aria-label="Cambiar estado del concepto"
                            value={p.estado}
                            onChange={(e) =>
                              handleUpdateProgress(
                                p.project_id,
                                p.avance_porcentaje,
                                e.target.value as ProjectStatus
                              )
                            }
                            className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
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
                              if (editingProjectId === p.project_id) {
                                setEditingProjectId(null);
                              } else {
                                setExpandedProjectId(p.project_id);
                                startEditProject(p);
                              }
                            }}
                            className="rounded-lg border border-brand-200 bg-brand-50 px-2 py-1 text-[11px] font-semibold text-brand-800 hover:bg-brand-100"
                          >
                            {editingProjectId === p.project_id ? "Cerrar" : "Editar"}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedProjectId(isExpanded ? null : p.project_id)
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                            title="Ver trámites y acciones"
                          >
                            <span>
                              {p.hitos_completados}/{p.hitos_totales}
                            </span>
                            {isExpanded ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Panel expandible: Edición + Tesorería + Trámites */}
                      {isExpanded && (
                        <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-3 space-y-3">
                          {editingProjectId === p.project_id && (
                            <form
                              onSubmit={handleSaveProjectEdit}
                              className="grid gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 sm:grid-cols-2"
                            >
                              <div className="sm:col-span-2">
                                <label className="block text-xs font-semibold text-slate-700">
                                  Nombre del concepto
                                </label>
                                <input
                                  required
                                  value={editTitle}
                                  onChange={(e) => setEditTitle(e.target.value)}
                                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-slate-700">
                                  Categoría
                                </label>
                                <select
                                  value={editCategory}
                                  onChange={(e) => setEditCategory(e.target.value)}
                                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                                >
                                  {activeCategoryOptions.map((c) => (
                                    <option key={c.slug} value={c.slug}>
                                      {c.nombre}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-slate-700">
                                  Estado
                                </label>
                                <select
                                  value={editStatus}
                                  onChange={(e) =>
                                    setEditStatus(e.target.value as ProjectStatus)
                                  }
                                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                                >
                                  {Object.entries(STATUS_LABELS).map(([k, label]) => (
                                    <option key={k} value={k}>
                                      {label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-slate-700">
                                  Tipo de meta
                                </label>
                                <select
                                  value={editMetaDinamica ? "dinamica" : "fija"}
                                  onChange={(e) =>
                                    setEditMetaDinamica(e.target.value === "dinamica")
                                  }
                                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                                >
                                  <option value="dinamica">
                                    Dinámica según socios vigentes (cuotas mensuales)
                                  </option>
                                  <option value="fija">
                                    Presupuesto fijo total (obra / trámite)
                                  </option>
                                </select>
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-slate-700">
                                  Costo del servicio / cuota (S/)
                                </label>
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={editCostoServicio}
                                  onChange={(e) => setEditCostoServicio(e.target.value)}
                                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                                />
                              </div>
                              {!editMetaDinamica && (
                                <div className="sm:col-span-2">
                                  <label className="block text-xs font-semibold text-slate-700">
                                    Meta de recaudación total (S/)
                                  </label>
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={editMeta}
                                    onChange={(e) => setEditMeta(e.target.value)}
                                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                                  />
                                </div>
                              )}
                              <div className="sm:col-span-2">
                                <label className="block text-xs font-semibold text-slate-700">
                                  Descripción / Acuerdos
                                </label>
                                <textarea
                                  rows={2}
                                  value={editDescription}
                                  onChange={(e) => setEditDescription(e.target.value)}
                                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                                />
                              </div>
                              <div className="flex justify-end gap-2 sm:col-span-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingProjectId(null)}
                                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                                >
                                  Cancelar
                                </button>
                                <button
                                  type="submit"
                                  disabled={saving}
                                  className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                                >
                                  {saving ? "Guardando..." : "Guardar cambios"}
                                </button>
                              </div>
                            </form>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                              <FileText className="h-3.5 w-3.5 text-slate-500" />
                              Trámites, gestiones y actividades ({p.hitos_completados}/
                              {p.hitos_totales})
                            </p>
                            <div className="flex flex-wrap items-center gap-3">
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
                                + Registrar trámite, gestión o actividad
                              </button>
                            </div>
                          </div>

                          {milestoneProjectId === p.project_id && (
                            <form
                              onSubmit={handleAddMilestone}
                              className="grid gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-3"
                            >
                              <input
                                required
                                value={milestoneTitle}
                                onChange={(e) => setMilestoneTitle(e.target.value)}
                                placeholder="Trámite, gestión o actividad"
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

                          {milestones.length > 0 ? (
                            <ul className="space-y-1.5">
                              {milestones.map((m) => (
                                <li
                                  key={m.id}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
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
                                    {m.estado !== "completado" && (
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
                          ) : (
                            <p className="text-[11px] text-slate-400">
                              Sin trámites o actividades registradas en este concepto.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })())}
    </div>
  );
}
