"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Users,
  KeyRound,
  RefreshCw,
  Copy,
  Check,
  Loader2,
  AlertCircle,
  ShieldCheck,
} from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import type {
  DirectoryEntry,
  MemberRole,
  MemberStatus,
  RosterRow,
} from "@/types/database";

interface MembersTabProps {
  groupId: string;
  currentUserId: string;
  currentRole: MemberRole;
}

const ROLE_LABELS: Record<MemberRole, string> = {
  admin: "Administrador",
  presidente: "Presidenta",
  tesorero: "Tesorera",
  secretario: "Secretaria",
  fiscal: "Fiscal",
  vocal: "Vocal",
  suplente: "Suplente",
  miembro: "Vecino",
};

const ALL_ROLES: MemberRole[] = [
  "miembro",
  "presidente",
  "tesorero",
  "secretario",
  "fiscal",
  "vocal",
  "suplente",
  "admin",
];

const STATUS_BADGES: Record<MemberStatus, string> = {
  pendiente: "bg-amber-100 text-amber-800 ring-1 ring-inset ring-amber-200",
  activo: "bg-emerald-100 text-emerald-800 ring-1 ring-inset ring-emerald-200",
  suspendido: "bg-red-100 text-red-800 ring-1 ring-inset ring-red-200",
  retirado: "bg-slate-200 text-slate-700 ring-1 ring-inset ring-slate-300",
};

const getTodayLimaIso = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "America/Lima" });

const formatRosterDate = (iso?: string | null) => {
  if (!iso) return "—";
  const parts = iso.split("T")[0].split("-");
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

export function MembersTab({
  groupId,
  currentUserId,
  currentRole,
}: MembersTabProps) {
  const isAdmin = currentRole === "admin";
  // Aprobar solicitudes: Admin, Presidenta, Tesorera, Fiscal o Vocal
  const canApprovePending =
    currentRole === "admin" ||
    currentRole === "presidente" ||
    currentRole === "tesorero" ||
    currentRole === "fiscal" ||
    currentRole === "vocal";
  // Retirar vecinos: EXCLUSIVO Admin y Presidenta
  const canApproveOrRemove =
    currentRole === "admin" || currentRole === "presidente";
  const canManageRoster =
    currentRole === "admin" ||
    currentRole === "presidente" ||
    currentRole === "tesorero";
  const canEditRoster = isAdmin || currentRole === "presidente";

  const [directory, setDirectory] = useState<DirectoryEntry[]>([]);
  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [membershipStatusByUserId, setMembershipStatusByUserId] = useState<
    Map<string, MemberStatus>
  >(() => new Map());
  const [csvText, setCsvText] = useState("");
  const [importingCsv, setImportingCsv] = useState(false);
  const [newDni, setNewDni] = useState("");
  const [newFullName, setNewFullName] = useState("");
  const [newMz, setNewMz] = useState("");
  const [newLote, setNewLote] = useState("");
  const [newFechaDesde, setNewFechaDesde] = useState(() => getTodayLimaIso());
  const [searchingDni, setSearchingDni] = useState(false);
  const [savingRosterOne, setSavingRosterOne] = useState(false);
  const [editingRosterId, setEditingRosterId] = useState<string | null>(null);
  const [editDni, setEditDni] = useState("");
  const [editFullName, setEditFullName] = useState("");
  const [editMz, setEditMz] = useState("");
  const [editLote, setEditLote] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editRole, setEditRole] = useState<MemberRole>("miembro");
  const [editFechaDesde, setEditFechaDesde] = useState("");
  const [editFechaHasta, setEditFechaHasta] = useState("");
  const [savingRosterEdit, setSavingRosterEdit] = useState(false);
  const [deletingRosterId, setDeletingRosterId] = useState<string | null>(null);
  const [rosterToDelete, setRosterToDelete] = useState<RosterRow | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [rosterSearch, setRosterSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [loadingCode, setLoadingCode] = useState(false);
  const [regeneratingCode, setRegeneratingCode] = useState(false);
  const [confirmRegenerateCode, setConfirmRegenerateCode] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const copiedTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimeoutRef.current !== null) {
        clearTimeout(copiedTimeoutRef.current);
      }
    };
  }, []);

  const loadMembers = useCallback(async () => {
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
      setDirectory((directoryData ?? []) as DirectoryEntry[]);

      if (!canApprovePending) {
        setMembershipStatusByUserId(new Map());
        setRoster([]);
        return;
      }

      const { data: membershipRows, error: membershipsError } = await supabase
        .from("memberships")
        .select("user_id, estado")
        .eq("group_id", groupId);
      if (membershipsError) throw membershipsError;

      const statusMap = new Map<string, MemberStatus>();
      for (const membership of membershipRows ?? []) {
        statusMap.set(membership.user_id, membership.estado);
      }
      setMembershipStatusByUserId(statusMap);

      if (canApprovePending) {
        const { data: rosterRows, error: rosterError } = await supabase
          .from("association_roster")
          .select("*")
          .eq("group_id", groupId)
          .order("apellidos_nombres", { ascending: true });
        if (rosterError) throw rosterError;
        setRoster((rosterRows ?? []) as RosterRow[]);
      } else {
        setRoster([]);
      }
    } catch (err) {
      setDirectory([]);
      setMembershipStatusByUserId(new Map());
      setRoster([]);
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo cargar la lista de miembros."
      );
    } finally {
      setLoading(false);
    }
  }, [groupId, canApprovePending, canManageRoster]);

  const loadInviteCode = useCallback(async () => {
    if (!isAdmin) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setLoadingCode(true);
    try {
      const { data, error } = await supabase.rpc("get_group_invite_code", {
        p_group_id: groupId,
      });
      if (error) throw error;
      setInviteCode(typeof data === "string" ? data : null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo consultar el código de invitación."
      );
    } finally {
      setLoadingCode(false);
    }
  }, [groupId, isAdmin]);

  useEffect(() => {
    loadMembers();
    loadInviteCode();
  }, [loadMembers, loadInviteCode]);

  async function handleRegenerateCode() {
    if (!isAdmin) return;
    setConfirmRegenerateCode(false);

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg(
        "No se pudo conectar con Supabase. Actualiza la página e inténtalo nuevamente."
      );
      return;
    }

    setRegeneratingCode(true);
    setErrorMsg(null);
    try {
      const { data, error } = await supabase.rpc("regenerate_group_code", {
        p_group_id: groupId,
      });
      if (error) throw error;
      setInviteCode(typeof data === "string" ? data : null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo regenerar el código de invitación."
      );
    } finally {
      setRegeneratingCode(false);
    }
  }

  async function handleCopyCode() {
    if (!inviteCode) return;
    try {
      await navigator.clipboard.writeText(inviteCode);
      setCopiedCode(true);
      if (copiedTimeoutRef.current !== null) {
        clearTimeout(copiedTimeoutRef.current);
      }
      copiedTimeoutRef.current = setTimeout(() => {
        setCopiedCode(false);
        copiedTimeoutRef.current = null;
      }, 2000);
    } catch {
      // Fallback silencioso si el navegador bloquea el portapapeles
    }
  }

  async function handleLookupReniecDni() {
    const clean = newDni.replace(/\D/g, "");
    if (clean.length !== 8) {
      setErrorMsg("Ingresa un DNI válido de 8 dígitos para consultar RENIEC.");
      return;
    }
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setSearchingDni(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) {
        setErrorMsg("Sesión expirada. Vuelve a iniciar sesión.");
        return;
      }

      const res = await fetch(`/api/reniec/dni?numero=${clean}`, {
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
      });
      const json = (await res.json()) as {
        found?: boolean;
        apellidosNombres?: string;
        nombreCompleto?: string;
        error?: string;
      };

      if (json.found && (json.apellidosNombres || json.nombreCompleto)) {
        const resolved = json.apellidosNombres || json.nombreCompleto || "";
        setNewFullName(resolved);
        setInfoMsg(`RENIEC encontrado: ${resolved}`);
      } else {
        setErrorMsg(
          json.error || "DNI no encontrado en RENIEC. Puedes ingresar el nombre manualmente."
        );
      }
    } catch {
      setErrorMsg("No se pudo conectar con la consulta RENIEC.");
    } finally {
      setSearchingDni(false);
    }
  }

  async function handleAddRosterSingle(e: React.FormEvent) {
    e.preventDefault();
    if (!canManageRoster || !newFullName.trim()) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setSavingRosterOne(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const cleanDni = newDni.replace(/\D/g, "");
      const { error } = await supabase.from("association_roster").insert({
        group_id: groupId,
        apellidos_nombres: newFullName.trim(),
        manzana: newMz.trim().toUpperCase() || null,
        lote: newLote.trim() || null,
        dni: cleanDni.length === 8 ? cleanDni : null,
        fecha_desde: newFechaDesde || getTodayLimaIso(),
        fecha_hasta: null,
        created_by: currentUserId,
      });
      if (error) throw error;
      setNewDni("");
      setNewFullName("");
      setNewMz("");
      setNewLote("");
      setNewFechaDesde(getTodayLimaIso());
      setInfoMsg("Vecino registrado en el Padrón Oficial.");
      await loadMembers();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo registrar al vecino en el padrón."
      );
    } finally {
      setSavingRosterOne(false);
    }
  }

  function startEditRoster(r: RosterRow) {
    if (!canEditRoster) return;
    setEditingRosterId(r.id);
    setEditDni(r.dni ?? "");
    setEditFullName(r.apellidos_nombres ?? "");
    setEditMz(r.manzana ?? "");
    setEditLote(r.lote ?? "");
    setEditPhone(r.telefono ?? "");
    setEditEmail(r.correo ?? "");
    setEditRole(r.rol_asignado ?? "miembro");
    setEditFechaDesde(r.fecha_desde ?? getTodayLimaIso());
    setEditFechaHasta(r.fecha_hasta ?? "");
    setErrorMsg(null);
    setInfoMsg(null);
  }

  async function handleLookupReniecForEdit() {
    const clean = editDni.replace(/\D/g, "");
    if (clean.length !== 8) {
      setErrorMsg("Ingresa un DNI válido de 8 dígitos para consultar RENIEC.");
      return;
    }
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setSearchingDni(true);
    setErrorMsg(null);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) return;
      const res = await fetch(`/api/reniec/dni?numero=${clean}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const json = (await res.json()) as {
        found?: boolean;
        apellidosNombres?: string;
        nombreCompleto?: string;
        error?: string;
      };
      if (json.found && (json.apellidosNombres || json.nombreCompleto)) {
        setEditFullName(json.apellidosNombres || json.nombreCompleto || "");
        setInfoMsg("Nombre actualizado desde RENIEC.");
      } else {
        setErrorMsg(json.error || "DNI no encontrado en RENIEC.");
      }
    } finally {
      setSearchingDni(false);
    }
  }

  async function handleSaveRosterEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!canEditRoster || !editingRosterId || !editFullName.trim()) return;
    if (editFechaHasta && editFechaDesde && editFechaHasta < editFechaDesde) {
      setErrorMsg("La fecha Hasta no puede ser anterior a la fecha Desde.");
      return;
    }
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setSavingRosterEdit(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const cleanDni = editDni.replace(/\D/g, "");
      const { error } = await supabase
        .from("association_roster")
        .update({
          apellidos_nombres: editFullName.trim(),
          manzana: editMz.trim().toUpperCase() || null,
          lote: editLote.trim() || null,
          dni: cleanDni.length === 8 ? cleanDni : null,
          telefono: editPhone.trim() || null,
          correo: editEmail.trim().toLowerCase() || null,
          rol_asignado: editRole,
          fecha_desde: editFechaDesde || getTodayLimaIso(),
          fecha_hasta: editFechaHasta || null,
        })
        .eq("id", editingRosterId)
        .eq("group_id", groupId);

      if (error) throw error;
      setEditingRosterId(null);
      setInfoMsg("Datos del vecino actualizados en el Padrón Oficial.");
      await loadMembers();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudieron guardar los cambios del vecino."
      );
    } finally {
      setSavingRosterEdit(false);
    }
  }

  async function handleConfirmDeleteRosterEntry() {
    const entry = rosterToDelete;
    if (!canApproveOrRemove || !entry || deletingRosterId) return;

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("No se pudo conectar con Supabase. Actualiza la página e inténtalo nuevamente.");
      setRosterToDelete(null);
      return;
    }

    setDeletingRosterId(entry.id);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const { error } = await supabase.rpc("delete_association_roster_entry", {
        p_roster_id: entry.id,
      });
      if (error) throw error;
      setInfoMsg(`${entry.apellidos_nombres} fue eliminado del padrón.`);
      setRosterToDelete(null);
      await loadMembers();
    } catch (err) {
      const message =
        typeof err === "object" &&
        err !== null &&
        "message" in err &&
        typeof err.message === "string"
          ? err.message
          : "";
      const normalized = message.toLowerCase();
      if (
        /roster_has_financial_records|cuota|deuda|pago|cargo|finanz|tesorer|saldo|payment|charge|financ/.test(
          normalized
        )
      ) {
        setErrorMsg(
          "No se puede eliminar del padrón: este vecino tiene cuotas, pagos o cargos financieros asociados. Conserva el registro para mantener el historial contable."
        );
      } else if (
        /roster_has_attendance_history|historial|history|acta|reuni[oó]n|asistencia|multa|fine|auditor/.test(
          normalized
        )
      ) {
        setErrorMsg(
          "No se puede eliminar del padrón: este vecino tiene historial asociado (por ejemplo, reuniones, multas o actas) que debe conservarse."
        );
      } else if (/roster_not_found/.test(normalized)) {
        setErrorMsg("La ficha ya no existe o fue eliminada. Actualiza la lista.");
      } else if (/roster_delete_not_authorized|permission denied|not authorized/.test(normalized)) {
        setErrorMsg("No tienes permiso para eliminar fichas del padrón.");
      } else if (/pgrst202|could not find the function|schema cache/.test(normalized)) {
        setErrorMsg(
          "El borrado aún no está habilitado en Supabase. Falta aplicar la migración del padrón."
        );
      } else {
        setErrorMsg(
          message
            ? `No se pudo eliminar del padrón: ${message}`
            : "No se pudo eliminar del padrón. Inténtalo nuevamente."
        );
      }
      setRosterToDelete(null);
    } finally {
      setDeletingRosterId(null);
    }
  }

  async function handleImportRosterCsv(e: React.FormEvent) {
    e.preventDefault();
    if (!canManageRoster || !csvText.trim()) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setImportingCsv(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const lines = csvText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !l.toLowerCase().startsWith("apellidos"));

      const rows = lines
        .map((line) => {
          const [apellidos_nombres, manzana, lote, dni] = line
            .split(/[;,]/)
            .map((c) => c.trim());
          return {
            group_id: groupId,
            apellidos_nombres: apellidos_nombres || "",
            manzana: manzana || null,
            lote: lote || null,
            dni: dni ? dni.replace(/[^0-9]/g, "") : null,
            created_by: currentUserId,
          };
        })
        .filter((r) => r.apellidos_nombres.length > 0);

      if (rows.length === 0) {
        setErrorMsg("No se detectaron filas válidas (formato: Apellidos y Nombres, Mz, Lote, DNI).");
        return;
      }

      const { error } = await supabase.from("association_roster").insert(rows);
      if (error) throw error;
      setCsvText("");
      setInfoMsg(`Se procesaron ${rows.length} registros en el Padrón Oficial.`);
      await loadMembers();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Error al cargar el padrón CSV."
      );
    } finally {
      setImportingCsv(false);
    }
  }

  const normalizedRosterSearch = rosterSearch.trim().toLocaleLowerCase();
  const filteredRoster = roster.filter((entry) => {
    if (!normalizedRosterSearch) return true;
    return [
      entry.apellidos_nombres,
      entry.dni ?? "",
      entry.manzana ?? "",
      entry.lote ?? "",
    ].some((value) => value.toLocaleLowerCase().includes(normalizedRosterSearch));
  });

  function renderRosterEntry(
    r: RosterRow,
    appMembershipStatus: MemberStatus | null = null
  ) {
    const isEditing = editingRosterId === r.id;
    if (isEditing) {
      return (
        <form
          key={r.id}
          onSubmit={handleSaveRosterEdit}
          className="mt-3 space-y-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3"
        >
          <div className="grid gap-2 sm:grid-cols-12">
            <div className="flex gap-1.5 sm:col-span-4">
              <input
                value={editDni}
                onChange={(e) =>
                  setEditDni(e.target.value.replace(/\D/g, "").slice(0, 8))
                }
                placeholder="DNI (8 dígitos)"
                maxLength={8}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
              />
              <button
                type="button"
                disabled={searchingDni || editDni.length !== 8}
                onClick={handleLookupReniecForEdit}
                className="shrink-0 rounded-lg bg-brand-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
              >
                {searchingDni ? "..." : "RENIEC"}
              </button>
            </div>
            <input
              required
              value={editFullName}
              onChange={(e) => setEditFullName(e.target.value)}
              placeholder="Apellidos y Nombres"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-6"
            />
            <input
              value={editMz}
              onChange={(e) => setEditMz(e.target.value)}
              placeholder="Mz."
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-1"
            />
            <input
              value={editLote}
              onChange={(e) => setEditLote(e.target.value)}
              placeholder="Lote"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-1"
            />
          </div>
          <div className="grid gap-2 sm:grid-cols-12">
            <input
              value={editPhone}
              onChange={(e) => setEditPhone(e.target.value)}
              placeholder="Celular (+51 9XXXXXXXX)"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-4"
            />
            <input
              type="email"
              value={editEmail}
              onChange={(e) => setEditEmail(e.target.value)}
              placeholder="Correo electrónico (opcional)"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-4"
            />
            <select
              value={editRole}
              onChange={(e) => setEditRole(e.target.value as MemberRole)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-2"
            >
              {ALL_ROLES.map((roleOpt) => (
                <option key={roleOpt} value={roleOpt}>
                  {ROLE_LABELS[roleOpt]}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-1.5 sm:col-span-5">
              <label className="shrink-0 text-[11px] font-semibold text-slate-600">
                Desde:
              </label>
              <input
                type="date"
                required
                value={editFechaDesde}
                onChange={(e) => setEditFechaDesde(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="flex items-center gap-1.5 sm:col-span-5">
              <label className="shrink-0 text-[11px] font-semibold text-slate-600">
                Hasta (retiro):
              </label>
              <input
                type="date"
                value={editFechaHasta}
                onChange={(e) => setEditFechaHasta(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="flex justify-end gap-1.5 sm:col-span-2">
              <button
                type="button"
                onClick={() => setEditingRosterId(null)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingRosterEdit}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {savingRosterEdit ? "..." : "Guardar"}
              </button>
            </div>
          </div>
        </form>
      );
    }

    return (
      <div
        key={r.id}
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 p-3 text-xs"
      >
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-900">
              {r.apellidos_nombres}
            </span>
            {(r.manzana || r.lote) && (
              <span className="text-slate-500">
                Mz. {r.manzana ?? "-"} Lt. {r.lote ?? "-"}
              </span>
            )}
            {r.dni && (
              <span className="font-mono text-[11px] text-slate-500">
                DNI: {r.dni}
              </span>
            )}
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
              {ROLE_LABELS[r.rol_asignado]}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                r.estado === "retirado"
                  ? STATUS_BADGES.retirado
                  : STATUS_BADGES[appMembershipStatus ?? "pendiente"]
              }`}
            >
              {r.estado === "retirado"
                ? "Retirado del padrón"
                : !r.linked_user_id
                ? "Pendiente de App"
                : appMembershipStatus === "activo"
                ? "Acceso App activo"
                : appMembershipStatus === "pendiente"
                ? "Solicitud App pendiente"
                : appMembershipStatus === "suspendido"
                ? "Acceso App suspendido"
                : appMembershipStatus === "retirado"
                ? "Acceso App retirado"
                : "Cuenta vinculada; revisar usuario App"}
            </span>
          </div>
          {(r.telefono || r.correo || r.fecha_desde || r.fecha_hasta) && (
            <div className="flex flex-wrap gap-3 text-[11px] text-slate-500">
              <span>
                Desde: <strong className="text-slate-700">{formatRosterDate(r.fecha_desde)}</strong>
              </span>
              <span>
                Hasta:{" "}
                <strong className={r.fecha_hasta ? "text-rose-700" : "text-slate-400"}>
                  {formatRosterDate(r.fecha_hasta)}
                </strong>
              </span>
              {r.telefono && <span>Tel: {r.telefono}</span>}
              {r.correo && <span>Correo: {r.correo}</span>}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          {canEditRoster && (
            <button
              type="button"
              onClick={() => startEditRoster(r)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
            >
              Editar
            </button>
          )}
          {canApproveOrRemove && (
            <button
              type="button"
              disabled={deletingRosterId === r.id}
              onClick={() => setRosterToDelete(r)}
              className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
            >
              {deletingRosterId === r.id ? "Eliminando…" : "Eliminar del padrón"}
            </button>
          )}
        </div>
      </div>
    );
  }

  // Directorio de nombres y cargos para miembros activos que no administran el padrón.
  if (!canApprovePending) {
    return (
      <div className="space-y-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Directorio de Vecinos del Padrón ({directory.length})
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Junta Directiva primero; luego vecinos activos del padrón en
                orden alfabético. Solo nombre y cargo (privacidad Ley 29733).
              </p>
            </div>
            <button
              type="button"
              onClick={loadMembers}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Actualizar
            </button>
          </div>
          {loading ? (
            <div className="flex items-center justify-center py-10 text-xs text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Cargando directorio…
            </div>
          ) : (
            <div className="mt-4 divide-y divide-slate-100">
              {directory.map((d) => (
                <div
                  key={d.membership_id}
                  className="flex items-center justify-between gap-3 py-2.5 text-sm"
                >
                  <div>
                    <span className="font-semibold text-slate-900">{d.nombre}</span>
                    <div className="mt-0.5 flex flex-wrap gap-3 text-[11px] text-slate-500">
                      <span>
                        Desde: <strong className="text-slate-700">{formatRosterDate(d.fecha_desde)}</strong>
                      </span>
                      <span>
                        Hasta:{" "}
                        <strong className={d.fecha_hasta ? "text-rose-700" : "text-slate-400"}>
                          {formatRosterDate(d.fecha_hasta)}
                        </strong>
                      </span>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      d.es_directiva
                        ? "bg-brand-100 text-brand-800"
                        : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {d.etiqueta_rol}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {infoMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-semibold text-emerald-800">
          {infoMsg}
        </div>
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

      {canManageRoster && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-sm font-bold text-slate-900">Registro e importación del Padrón Oficial ({roster.length} propietarios)</h3>
        <p className="mt-0.5 text-xs text-slate-500">Registra vecinos por DNI (autocompletado RENIEC) o por carga masiva CSV antes de que instalen la app. Se cobrará desde su fecha de asociado hacia adelante.</p>
        <form onSubmit={handleAddRosterSingle} className="mt-3 grid gap-2 rounded-xl border border-brand-100 bg-brand-50/40 p-3 sm:grid-cols-12">
          <div className="flex gap-1.5 sm:col-span-3">
            <input value={newDni} onChange={(e) => setNewDni(e.target.value.replace(/\D/g, "").slice(0, 8))} placeholder="DNI (8 dígitos)" maxLength={8} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs" />
            <button type="button" disabled={searchingDni || newDni.length !== 8} onClick={handleLookupReniecDni} className="shrink-0 rounded-lg bg-brand-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-800 disabled:opacity-50">{searchingDni ? "..." : "RENIEC"}</button>
          </div>
          <input required value={newFullName} onChange={(e) => setNewFullName(e.target.value)} placeholder="Apellidos y Nombres" className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-3" />
          <input value={newMz} onChange={(e) => setNewMz(e.target.value)} placeholder="Mz." className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-1" />
          <input value={newLote} onChange={(e) => setNewLote(e.target.value)} placeholder="Lote" className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-1" />
          <div className="flex items-center gap-1 sm:col-span-2">
            <label className="shrink-0 text-[11px] font-semibold text-slate-600" title="Fecha de asociado (Desde)">Desde:</label>
            <input type="date" required value={newFechaDesde} onChange={(e) => setNewFechaDesde(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs" />
          </div>
          <button type="submit" disabled={savingRosterOne || !newFullName.trim()} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 sm:col-span-2">{savingRosterOne ? "..." : "+ Agregar"}</button>
        </form>
        <form onSubmit={handleImportRosterCsv} className="mt-3 space-y-2">
          <textarea rows={3} value={csvText} onChange={(e) => setCsvText(e.target.value)} placeholder="Sandoval Lozano Klintón, B, 5, 73681099" className="w-full rounded-xl border border-slate-300 p-3 font-mono text-xs" />
          <button type="submit" disabled={importingCsv || !csvText.trim()} className="rounded-xl bg-brand-800 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-900 disabled:opacity-50">{importingCsv ? "Importando..." : "Importar al Padrón Oficial"}</button>
        </form>
      </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Padrón Oficial ({roster.length})
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Cada vecino aparece una sola vez. Las cuentas y accesos de la App se
            administran en “Usuarios de la App”.
          </p>
        </div>
        <div className="flex gap-2">
          <input
            type="search"
            aria-label="Buscar en el padrón"
            value={rosterSearch}
            onChange={(event) => setRosterSearch(event.target.value)}
            placeholder="Buscar nombre, DNI, manzana o lote"
            className="min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-800"
          />
          <button
            type="button"
            onClick={() => void loadMembers()}
            disabled={loading}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            />
            Actualizar
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="flex items-center justify-center gap-2 p-12 text-sm text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin text-brand-700" />
            Cargando Padrón Oficial...
          </div>
        ) : filteredRoster.length === 0 ? (
          <div className="p-12 text-center">
            <Users className="mx-auto h-8 w-8 text-slate-400" />
            <p className="mt-3 text-sm font-medium text-slate-700">
              No hay fichas que coincidan con la búsqueda.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 p-3">
            {filteredRoster.map((entry) =>
              renderRosterEntry(
                entry,
                entry.linked_user_id
                  ? membershipStatusByUserId.get(entry.linked_user_id) ?? null
                  : null
              )
            )}
          </div>
        )}
      </div>
      {confirmRegenerateCode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="regenerate-code-title"
            aria-describedby="regenerate-code-description"
            onKeyDown={(event) => {
              if (event.key === "Escape" && !regeneratingCode) {
                setConfirmRegenerateCode(false);
              }
            }}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
          >
            <h2
              id="regenerate-code-title"
              className="text-lg font-bold text-slate-900"
            >
              Regenerar código de invitación
            </h2>
            <p
              id="regenerate-code-description"
              className="mt-2 text-sm text-slate-600"
            >
              El código anterior dejará de funcionar para nuevos registros.
              ¿Deseas continuar?
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                disabled={regeneratingCode}
                onClick={() => setConfirmRegenerateCode(false)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={regeneratingCode}
                onClick={handleRegenerateCode}
                className="inline-flex items-center gap-2 rounded-xl bg-brand-800 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-900 disabled:opacity-50"
              >
                {regeneratingCode && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}
                Regenerar código
              </button>
            </div>
          </div>
        </div>
      )}
      {rosterToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-roster-title"
            aria-describedby="delete-roster-description"
            onKeyDown={(event) => {
              if (
                event.key === "Escape" &&
                deletingRosterId !== rosterToDelete.id
              ) {
                setRosterToDelete(null);
              }
            }}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
          >
            <h2
              id="delete-roster-title"
              className="text-lg font-bold text-slate-900"
            >
              Eliminar ficha del padrón
            </h2>
            <p
              id="delete-roster-description"
              className="mt-2 text-sm text-slate-600"
            >
              ¿Deseas eliminar a{" "}
              <strong>{rosterToDelete.apellidos_nombres}</strong>? La cuenta y
              membresía de la aplicación no se eliminarán.
            </p>
            <p className="mt-2 text-sm text-slate-600">
              Solo se podrá borrar si no tiene deudas, pagos ni historial
              asociado.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                disabled={deletingRosterId === rosterToDelete.id}
                onClick={() => setRosterToDelete(null)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingRosterId === rosterToDelete.id}
                onClick={handleConfirmDeleteRosterEntry}
                className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deletingRosterId === rosterToDelete.id && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}
                {deletingRosterId === rosterToDelete.id
                  ? "Eliminando…"
                  : "Eliminar ficha"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
