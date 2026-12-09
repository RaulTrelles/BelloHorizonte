"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Megaphone,
  Plus,
  Eye,
  EyeOff,
  Trash2,
  Loader2,
  AlertCircle,
  Clock,
  Paperclip,
  FileText,
} from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import type {
  AnnouncementPriority,
  AnnouncementRow,
  MemberRole,
} from "@/types/database";
import { formatDateTimePE } from "@/lib/format";

interface AnnouncementsTabProps {
  groupId: string;
  currentUserId: string;
  currentRole: MemberRole;
}

const PRIORITY_BADGE: Record<AnnouncementPriority, string> = {
  urgente: "bg-red-100 text-red-800 ring-1 ring-inset ring-red-200",
  importante: "bg-amber-100 text-amber-800 ring-1 ring-inset ring-amber-200",
  normal: "bg-brand-100 text-brand-800 ring-1 ring-inset ring-brand-200",
};

export function AnnouncementsTab({
  groupId,
  currentUserId,
  currentRole,
}: AnnouncementsTabProps) {
  const canManageAnnouncements =
    currentRole === "admin" ||
    currentRole === "presidente" ||
    currentRole === "secretario" ||
    currentRole === "tesorero" ||
    currentRole === "fiscal" ||
    currentRole === "vocal";

  const [announcements, setAnnouncements] = useState<AnnouncementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [titulo, setTitulo] = useState("");
  const [contenido, setContenido] = useState("");
  const [prioridad, setPrioridad] = useState<AnnouncementPriority>("normal");
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadAnnouncements = useCallback(async () => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setLoading(true);
    setErrorMsg(null);
    try {
      const { data, error } = await supabase
        .from("announcements")
        .select(
          "id, group_id, author_id, titulo, contenido, prioridad, publicado, published_at, adjunto_url, adjunto_tipo, adjunto_nombre, created_at"
        )
        .eq("group_id", groupId)
        .order("published_at", { ascending: false });

      if (error) throw error;
      setAnnouncements((data ?? []) as AnnouncementRow[]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudieron cargar los comunicados."
      );
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    loadAnnouncements();
  }, [loadAnnouncements]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    if (!titulo.trim() || !contenido.trim()) {
      setErrorMsg("Completa el título y el contenido del comunicado.");
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setCreating(true);
    try {
      let adjuntoUrl: string | null = null;
      let adjuntoTipo: "imagen" | "pdf" | null = null;
      let adjuntoNombre: string | null = null;

      if (attachmentFile) {
        if (attachmentFile.size > 10 * 1024 * 1024) {
          throw new Error("El archivo adjunto no puede superar los 10 MB.");
        }
        const isPdf = attachmentFile.type === "application/pdf";
        const isImage = attachmentFile.type.startsWith("image/");
        if (!isPdf && !isImage) {
          throw new Error("Solo se permiten archivos PDF o imágenes (JPG, PNG, WEBP).");
        }

        const safeName = attachmentFile.name
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-zA-Z0-9._-]/g, "_");
        const storagePath = `${groupId}/${Date.now()}_${safeName}`;

        const { error: uploadErr } = await supabase.storage
          .from("announcements-media")
          .upload(storagePath, attachmentFile, {
            contentType: attachmentFile.type,
            upsert: false,
          });
        if (uploadErr) throw uploadErr;

        const { data: pub } = supabase.storage
          .from("announcements-media")
          .getPublicUrl(storagePath);

        adjuntoUrl = pub.publicUrl;
        adjuntoTipo = isPdf ? "pdf" : "imagen";
        adjuntoNombre = attachmentFile.name;
      }

      const { error } = await supabase.from("announcements").insert({
        group_id: groupId,
        author_id: currentUserId,
        titulo: titulo.trim(),
        contenido: contenido.trim(),
        prioridad,
        publicado: true,
        published_at: new Date().toISOString(),
        adjunto_url: adjuntoUrl,
        adjunto_tipo: adjuntoTipo,
        adjunto_nombre: adjuntoNombre,
      });

      if (error) throw error;

      setTitulo("");
      setContenido("");
      setPrioridad("normal");
      setAttachmentFile(null);
      await loadAnnouncements();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo crear el comunicado."
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleTogglePublish(item: AnnouncementRow) {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setBusyId(item.id);
    setErrorMsg(null);
    try {
      const nextPublished = !item.publicado;
      const { error } = await supabase
        .from("announcements")
        .update({
          publicado: nextPublished,
          ...(nextPublished ? { published_at: new Date().toISOString() } : {}),
        })
        .eq("id", item.id)
        .eq("group_id", groupId);

      if (error) throw error;
      await loadAnnouncements();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo actualizar la visibilidad del comunicado."
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(item: AnnouncementRow) {
    const confirmed = window.confirm(
      `¿Eliminar definitivamente el comunicado "${item.titulo}"?`
    );
    if (!confirmed) return;

    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setBusyId(item.id);
    setErrorMsg(null);
    try {
      const { error } = await supabase
        .from("announcements")
        .delete()
        .eq("id", item.id)
        .eq("group_id", groupId);

      if (error) throw error;
      await loadAnnouncements();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo eliminar el comunicado."
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Formulario de nuevo comunicado (solo Directiva / Admin) */}
      {canManageAnnouncements && (
      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
      >
        <div className="flex items-center gap-2">
          <Megaphone className="h-5 w-5 text-brand-700" aria-hidden="true" />
          <h2 className="text-base font-bold text-slate-900">
            Nuevo Comunicado Oficial
          </h2>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label
              htmlFor="ann-titulo"
              className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
            >
              Título
            </label>
            <input
              id="ann-titulo"
              type="text"
              required
              value={titulo}
              onChange={(e) => setTitulo(e.target.value)}
              placeholder="Ej. Asamblea vecinal de seguridad — Sábado 7:00 p. m."
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
            />
          </div>

          <div>
            <label
              htmlFor="ann-prioridad"
              className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
            >
              Prioridad
            </label>
            <select
              id="ann-prioridad"
              value={prioridad}
              onChange={(e) =>
                setPrioridad(e.target.value as AnnouncementPriority)
              }
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
            >
              <option value="normal">Normal</option>
              <option value="importante">Importante</option>
              <option value="urgente">Urgente</option>
            </select>
          </div>
        </div>

        <div className="mt-4">
          <label
            htmlFor="ann-contenido"
            className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
          >
            Contenido
          </label>
          <textarea
            id="ann-contenido"
            rows={4}
            required
            value={contenido}
            onChange={(e) => setContenido(e.target.value)}
            placeholder="Redacta el comunicado para los vecinos de Asociación Bello Horizonte..."
            className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
          />
        </div>

        <div className="mt-4">
          <label
            htmlFor="ann-adjunto"
            className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700"
          >
            <Paperclip className="h-3.5 w-3.5 text-brand-700" />
            Adjunto opcional (PDF o Imagen · máx. 10 MB)
          </label>
          <div className="mt-1.5 flex flex-wrap items-center gap-3">
            <input
              id="ann-adjunto"
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf"
              onChange={(e) => setAttachmentFile(e.target.files?.[0] ?? null)}
              className="block w-full max-w-md text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-brand-800 hover:file:bg-brand-100"
            />
            {attachmentFile && (
              <button
                type="button"
                onClick={() => setAttachmentFile(null)}
                className="text-xs font-semibold text-red-700 underline"
              >
                Quitar archivo
              </button>
            )}
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-slate-500">
            Solo visible para vecinos activos con sesión iniciada en la
            asociación.
          </p>

          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-800 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-900 disabled:opacity-50"
          >
            {creating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Guardando...
              </>
            ) : (
              <>
                <Plus className="h-4 w-4" />
                Publicar para vecinos
              </>
            )}
          </button>
        </div>
      </form>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Listado de comunicados */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="flex items-center justify-center gap-2 p-12 text-sm text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin text-brand-700" />
            Cargando comunicados...
          </div>
        ) : announcements.length === 0 ? (
          <div className="p-12 text-center">
            <Megaphone className="mx-auto h-8 w-8 text-slate-400" />
            <p className="mt-3 text-sm font-medium text-slate-700">
              Aún no hay comunicados creados.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {announcements.map((item) => {
              const busy = busyId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                          PRIORITY_BADGE[item.prioridad]
                        }`}
                      >
                        {item.prioridad}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          item.publicado
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-slate-200 text-slate-700"
                        }`}
                      >
                        {item.publicado ? "Publicado" : "Oculto (borrador)"}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                        <Clock className="h-3.5 w-3.5" />
                        {formatDateTimePE(item.published_at)}
                      </span>
                    </div>

                    <h3 className="mt-2 font-bold text-slate-900">
                      {item.titulo}
                    </h3>
                    <p className="mt-1 whitespace-pre-line text-sm text-slate-600">
                      {item.contenido}
                    </p>
                    {item.adjunto_url && item.adjunto_tipo === "imagen" && (
                      <a
                        href={item.adjunto_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-3 block max-w-md overflow-hidden rounded-xl border border-slate-200"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={item.adjunto_url}
                          alt={item.adjunto_nombre || item.titulo}
                          className="max-h-64 w-full object-cover"
                        />
                      </a>
                    )}
                    {item.adjunto_url && item.adjunto_tipo === "pdf" && (
                      <a
                        href={item.adjunto_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-3 inline-flex items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-3.5 py-2 text-xs font-semibold text-brand-800 hover:bg-brand-100"
                      >
                        <FileText className="h-4 w-4" />
                        Ver PDF adjunto ({item.adjunto_nombre || "documento.pdf"})
                      </a>
                    )}
                  </div>

                  {canManageAnnouncements && (
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleTogglePublish(item)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                    >
                      {busy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : item.publicado ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                      {item.publicado ? "Ocultar" : "Mostrar"}
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDelete(item)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-100 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Eliminar
                    </button>
                  </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
