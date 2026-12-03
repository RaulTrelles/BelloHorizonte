"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Users,
  KeyRound,
  RefreshCw,
  Copy,
  Check,
  UserCheck,
  UserX,
  RotateCcw,
  Loader2,
  AlertCircle,
  ShieldCheck,
  Smartphone,
  Phone,
  Home,
} from "lucide-react";
import {
  getSupabaseBrowserClient,
  PROFILE_SAFE_COLUMNS,
} from "@/lib/supabase";
import type {
  BoardTermRow,
  DirectoryEntry,
  GroupMemberName,
  MemberRole,
  MemberStatus,
  MembershipRow,
  ProfileRow,
  RosterRow,
} from "@/types/database";
import { formatDateTimePE } from "@/lib/format";

interface MembersTabProps {
  groupId: string;
  currentUserId: string;
  currentRole: MemberRole;
}

interface EnrichedMember {
  membership: MembershipRow;
  nombre: string;
  telefono: string | null;
  direccion_lote: string | null;
  device_brand: string | null;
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

function addYearsIso(isoDate: string, years: number): string {
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const d = new Date(Date.UTC(parts[0] + years, parts[1] - 1, parts[2] - 1));
  return d.toISOString().slice(0, 10);
}

function formatDateOnlyPE(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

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
  const canManageRoster = canApprovePending;

  const [members, setMembers] = useState<EnrichedMember[]>([]);
  const [directory, setDirectory] = useState<DirectoryEntry[]>([]);
  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [boardTerms, setBoardTerms] = useState<BoardTermRow[]>([]);
  const [termSubjectKey, setTermSubjectKey] = useState<string>("");
  const [termCargo, setTermCargo] = useState<string>("Presidenta");
  const [termStart, setTermStart] = useState<string>(() => todayIsoPeru());
  const [termEnd, setTermEnd] = useState<string>(() =>
    addYearsIso(todayIsoPeru(), 3)
  );
  const [savingTerm, setSavingTerm] = useState(false);
  const [deletingTermId, setDeletingTermId] = useState<string | null>(null);
  const [csvText, setCsvText] = useState("");
  const [importingCsv, setImportingCsv] = useState(false);
  const [newDni, setNewDni] = useState("");
  const [newFullName, setNewFullName] = useState("");
  const [newMz, setNewMz] = useState("");
  const [newLote, setNewLote] = useState("");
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
  const [savingRosterEdit, setSavingRosterEdit] = useState(false);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState<"todos" | MemberStatus>(
    "todos"
  );
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);

  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [loadingCode, setLoadingCode] = useState(false);
  const [regeneratingCode, setRegeneratingCode] = useState(false);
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
    if (!supabase) return;

    setLoading(true);
    setErrorMsg(null);

    try {
      // Directorio público (Nombre + Cargo/Vecino) y períodos de Junta Directiva
      const [dirRes, termsRes] = await Promise.all([
        supabase.rpc("get_group_directory", {
          p_group_id: groupId,
        }),
        supabase
          .from("board_terms")
          .select("*")
          .eq("group_id", groupId)
          .order("fecha_inicio", { ascending: false }),
      ]);
      if (Array.isArray(dirRes.data)) {
        setDirectory(dirRes.data as DirectoryEntry[]);
      }
      if (!termsRes.error && Array.isArray(termsRes.data)) {
        setBoardTerms(termsRes.data as BoardTermRow[]);
      }

      if (!canManageRoster) {
        setLoading(false);
        return;
      }

      const [membershipsRes, rosterRes] = await Promise.all([
        supabase
          .from("memberships")
          .select(
            "id, group_id, user_id, rol, estado, aprobado_por, retirado_at, retirado_por, motivo_retiro, created_at"
          )
          .eq("group_id", groupId)
          .order("created_at", { ascending: false }),
        supabase
          .from("association_roster")
          .select("*")
          .eq("group_id", groupId)
          .order("apellidos_nombres", { ascending: true }),
      ]);

      if (membershipsRes.error) throw membershipsRes.error;
      if (!rosterRes.error && Array.isArray(rosterRes.data)) {
        setRoster(rosterRes.data as RosterRow[]);
      }

      const rows = (membershipsRes.data ?? []) as MembershipRow[];
      const userIds = Array.from(new Set(rows.map((r) => r.user_id)));

      const profileMap = new Map<string, Partial<ProfileRow>>();

      if (userIds.length > 0) {
        if (canManageRoster) {
          // Columnas explícitas sin fcm_token (respetando privilegios de columna)
          const { data: profilesData, error: pErr } = await supabase
            .from("profiles")
            .select(PROFILE_SAFE_COLUMNS)
            .in("id", userIds);

          if (!pErr && profilesData) {
            for (const p of profilesData as ProfileRow[]) {
              profileMap.set(p.id, p);
            }
          }
        } else {
          const { data: namesData, error: nErr } = await supabase.rpc(
            "get_group_member_names",
            { p_group_id: groupId }
          );
          if (!nErr && Array.isArray(namesData)) {
            for (const n of namesData as GroupMemberName[]) {
              profileMap.set(n.user_id, { nombre: n.nombre });
            }
          }
        }
      }

      const enriched: EnrichedMember[] = rows.map((m) => {
        const p = profileMap.get(m.user_id);
        return {
          membership: m,
          nombre: p?.nombre?.trim() || "Vecino sin nombre",
          telefono: p?.telefono ?? null,
          direccion_lote: p?.direccion_lote ?? null,
          device_brand: p?.device_brand ?? null,
        };
      });

      setMembers(enriched);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo cargar la lista de miembros."
      );
    } finally {
      setLoading(false);
    }
  }, [groupId, canManageRoster]);

  async function handleAddBoardTerm(e: React.FormEvent) {
    e.preventDefault();
    if (!canApproveOrRemove) return;
    if (!termSubjectKey || !termCargo.trim() || !termStart || !termEnd) {
      setErrorMsg("Selecciona un vecino, cargo y rango de fechas del mandato.");
      return;
    }
    if (termEnd < termStart) {
      setErrorMsg("La fecha de fin debe ser mayor o igual a la fecha de inicio.");
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setSavingTerm(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      let userId: string | null = null;
      let rosterId: string | null = null;
      if (termSubjectKey.startsWith("user:")) {
        userId = termSubjectKey.slice(5);
        const linked = roster.find((r) => r.linked_user_id === userId);
        rosterId = linked?.id ?? null;
      } else if (termSubjectKey.startsWith("roster:")) {
        rosterId = termSubjectKey.slice(7);
        const r = roster.find((item) => item.id === rosterId);
        userId = r?.linked_user_id ?? null;
      }

      const { error } = await supabase.from("board_terms").insert({
        group_id: groupId,
        user_id: userId,
        roster_id: rosterId,
        cargo: termCargo.trim(),
        fecha_inicio: termStart,
        fecha_fin: termEnd,
        activo: true,
        created_by: currentUserId,
      });

      if (error) throw error;
      setTermSubjectKey("");
      setInfoMsg(
        `Mandato directivo (${termCargo}) registrado del ${formatDateOnlyPE(
          termStart
        )} al ${formatDateOnlyPE(termEnd)} (multa dirigente S/ 50 vigente en ese periodo).`
      );
      await loadMembers();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo registrar el período directivo."
      );
    } finally {
      setSavingTerm(false);
    }
  }

  async function handleDeleteBoardTerm(termId: string) {
    if (!canApproveOrRemove) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setDeletingTermId(termId);
    setErrorMsg(null);
    try {
      const { error } = await supabase
        .from("board_terms")
        .delete()
        .eq("id", termId);
      if (error) throw error;
      setInfoMsg("Mandato directivo eliminado.");
      await loadMembers();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "No se pudo eliminar el mandato."
      );
    } finally {
      setDeletingTermId(null);
    }
  }

  function resolveTermPersonName(term: BoardTermRow): string {
    if (term.user_id) {
      const m = members.find((item) => item.membership.user_id === term.user_id);
      if (m) return m.nombre;
      const d = directory.find((item) => item.user_id === term.user_id);
      if (d) return d.nombre;
    }
    if (term.roster_id) {
      const r = roster.find((item) => item.id === term.roster_id);
      if (r) return r.apellidos_nombres;
    }
    return "Dirigente";
  }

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
    const confirmed = window.confirm(
      "¿Regenerar el código de invitación? El código anterior dejará de funcionar para nuevos registros."
    );
    if (!confirmed) return;

    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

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

  async function handleUpdateStatus(
    membershipId: string,
    nextStatus: MemberStatus
  ) {
    if (nextStatus === "activo" && !canApprovePending) return;
    if (nextStatus !== "activo" && !canApproveOrRemove) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setActionLoadingId(membershipId);
    setErrorMsg(null);
    setInfoMsg(null);

    try {
      if (nextStatus === "activo") {
        // Aprueba y vincula automáticamente por DNI con el Padrón Oficial + transfiere cuotas/multas
        const { data, error } = await supabase.rpc(
          "approve_member_and_link_roster",
          { p_membership_id: membershipId }
        );
        if (error) throw error;
        const res = data as {
          linked_to_roster?: boolean;
          charges_transferred?: number;
        } | null;
        setInfoMsg(
          res?.linked_to_roster
            ? `Vecino aprobado y vinculado automáticamente al Padrón Oficial (${res.charges_transferred ?? 0} cargos vinculados).`
            : "Vecino aprobado correctamente."
        );
        await loadMembers();
        return;
      }

      if (nextStatus === "retirado") {
        const motivo = window.prompt(
          "Indica el motivo del retiro del vecino (quedará auditado):",
          "Retiro aprobado por directiva"
        );
        if (motivo === null) {
          setActionLoadingId(null);
          return;
        }
        const { error } = await supabase.rpc("remove_group_member", {
          p_membership_id: membershipId,
          p_motivo: motivo.trim() || null,
        });
        if (error) throw error;
        setInfoMsg("Vecino retirado del grupo (baja lógica auditada).");
        await loadMembers();
        return;
      }

      const updatePayload: {
        estado: MemberStatus;
        aprobado_por?: string;
      } = { estado: nextStatus };

      const { error } = await supabase
        .from("memberships")
        .update(updatePayload)
        .eq("id", membershipId)
        .eq("group_id", groupId);

      if (error) throw error;
      await loadMembers();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo actualizar el estado del miembro."
      );
    } finally {
      setActionLoadingId(null);
    }
  }

  async function handleChangeRole(membershipId: string, nextRole: MemberRole) {
    if (!isAdmin) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setActionLoadingId(membershipId);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const { error } = await supabase.rpc("update_member_role", {
        p_membership_id: membershipId,
        p_new_role: nextRole,
      });
      if (error) throw error;
      setInfoMsg(`Rol actualizado a ${ROLE_LABELS[nextRole]}.`);
      await loadMembers();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "No se pudo cambiar el rol."
      );
    } finally {
      setActionLoadingId(null);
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
        created_by: currentUserId,
      });
      if (error) throw error;
      setNewDni("");
      setNewFullName("");
      setNewMz("");
      setNewLote("");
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
    setEditingRosterId(r.id);
    setEditDni(r.dni ?? "");
    setEditFullName(r.apellidos_nombres ?? "");
    setEditMz(r.manzana ?? "");
    setEditLote(r.lote ?? "");
    setEditPhone(r.telefono ?? "");
    setEditEmail(r.correo ?? "");
    setEditRole(r.rol_asignado ?? "miembro");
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
    if (!isAdmin || !editingRosterId || !editFullName.trim()) return;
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

  const counts = {
    todos: members.length,
    pendiente: members.filter((m) => m.membership.estado === "pendiente")
      .length,
    activo: members.filter((m) => m.membership.estado === "activo").length,
    suspendido: members.filter((m) => m.membership.estado === "suspendido")
      .length,
    retirado: members.filter((m) => m.membership.estado === "retirado").length,
  };

  const filteredMembers =
    filterStatus === "todos"
      ? members
      : members.filter((m) => m.membership.estado === filterStatus);

  // Vista de Directorio Público (Nombre + Cargo/Vecino) para socios que no son Admin/Presidenta/Tesorera
  if (!canManageRoster) {
    return (
      <div className="space-y-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Directorio de Vecinos Registrados ({directory.length})
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Listado oficial de socios activos (Ley 29733: solo nombre y cargo).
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
                  className="flex items-center justify-between py-2.5 text-sm"
                >
                  <span className="font-semibold text-slate-900">{d.nombre}</span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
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

      {/* Períodos de Junta Directiva por rango de fechas (Multa Dirigente S/ 50 vs Vecino S/ 30) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Junta Directiva por Períodos ({boardTerms.length})
            </h3>
            <p className="text-xs text-slate-500">
              Define los cargos elegidos por rango de fechas (ej. 3 años). Durante
              su período vigente, la falta injustificada genera multa de{" "}
              <strong className="text-slate-800">Dirigente</strong>; fuera
              de ese período o para el resto, aplica tarifa de{" "}
              <strong className="text-slate-800">Vecino</strong> según el
              tarifario vigente.
            </p>
          </div>
        </div>

        {canApproveOrRemove && (
          <form
            onSubmit={handleAddBoardTerm}
            className="mt-4 grid gap-3 rounded-xl border border-brand-100 bg-brand-50/40 p-3.5 sm:grid-cols-12"
          >
            <div className="sm:col-span-4">
              <label className="block text-[11px] font-bold uppercase text-slate-600">
                Vecino / Dirigente
              </label>
              <select
                required
                value={termSubjectKey}
                onChange={(e) => setTermSubjectKey(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="">Selecciona vecino...</option>
                {members
                  .filter((m) => m.membership.estado === "activo")
                  .map((m) => (
                    <option
                      key={`user:${m.membership.user_id}`}
                      value={`user:${m.membership.user_id}`}
                    >
                      {m.nombre} (App)
                    </option>
                  ))}
                {roster
                  .filter((r) => r.estado === "activo" && !r.linked_user_id)
                  .map((r) => (
                    <option key={`roster:${r.id}`} value={`roster:${r.id}`}>
                      {r.apellidos_nombres} (Padrón)
                    </option>
                  ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold uppercase text-slate-600">
                Cargo
              </label>
              <select
                value={termCargo}
                onChange={(e) => setTermCargo(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                {BOARD_CARGO_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold uppercase text-slate-600">
                Inicio
              </label>
              <input
                type="date"
                required
                value={termStart}
                onChange={(e) => {
                  const next = e.target.value;
                  setTermStart(next);
                  if (next) setTermEnd(addYearsIso(next, 3));
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold uppercase text-slate-600">
                Fin (3 años)
              </label>
              <input
                type="date"
                required
                value={termEnd}
                onChange={(e) => setTermEnd(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
              />
            </div>

            <div className="flex items-end sm:col-span-2">
              <button
                type="submit"
                disabled={savingTerm}
                className="w-full rounded-lg bg-brand-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-800 disabled:opacity-50"
              >
                {savingTerm ? "Guardando..." : "Asignar período"}
              </button>
            </div>
          </form>
        )}

        {boardTerms.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">
            Aún no hay períodos directivos registrados. Asigna a la Presidenta y
            miembros de la directiva con su rango de 3 años para aplicar la multa
            de dirigente automáticamente en las reuniones dentro de ese período.
          </p>
        ) : (
          <div className="mt-4 divide-y divide-slate-100">
            {boardTerms.map((term) => {
              const today = todayIsoPeru();
              const isCurrent =
                term.activo && today >= term.fecha_inicio && today <= term.fecha_fin;
              const isFuture = term.activo && today < term.fecha_inicio;
              return (
                <div
                  key={term.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900">
                      {resolveTermPersonName(term)}
                    </span>
                    <span className="rounded-full bg-brand-100 px-2.5 py-0.5 text-[11px] font-bold text-brand-900">
                      {term.cargo}
                    </span>
                    <span className="text-slate-600">
                      {formatDateOnlyPE(term.fecha_inicio)} —{" "}
                      {formatDateOnlyPE(term.fecha_fin)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        isCurrent
                          ? "bg-amber-100 text-amber-900"
                          : isFuture
                          ? "bg-blue-100 text-blue-800"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {isCurrent
                        ? "Vigente · Dirigente"
                        : isFuture
                        ? "Próximo período"
                        : "Finalizado"}
                    </span>
                    {canApproveOrRemove && (
                      <button
                        type="button"
                        disabled={deletingTermId === term.id}
                        onClick={() => handleDeleteBoardTerm(term.id)}
                        className="rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                      >
                        {deletingTermId === term.id ? "..." : "Eliminar"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Tarjeta de Código de Invitación (solo admin activo) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-brand-700" aria-hidden="true" />
              <h2 className="text-base font-bold text-slate-900">
                Código de Invitación del Grupo
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Comparte este código con vecinos verificados para que soliciten
              unirse desde la App Android.
            </p>
          </div>

          {isAdmin ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 py-2">
                {loadingCode ? (
                  <Loader2 className="h-4 w-4 animate-spin text-brand-700" />
                ) : (
                  <code className="text-base font-extrabold tracking-widest text-brand-900">
                    {inviteCode ?? "—"}
                  </code>
                )}
              </div>

              <button
                type="button"
                onClick={handleCopyCode}
                disabled={!inviteCode}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                {copiedCode ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    Copiado
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copiar
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleRegenerateCode}
                disabled={regeneratingCode}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-800 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-brand-900 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${regeneratingCode ? "animate-spin" : ""}`}
                />
                Regenerar código
              </button>
            </div>
          ) : (
            <div className="inline-flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
              <ShieldCheck className="h-4 w-4 shrink-0 text-amber-600" />
              Solo el rol <strong>Administrador</strong> puede ver o regenerar
              el código y aprobar solicitudes.
            </div>
          )}
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Filtros y recarga */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          {(
            [
              { key: "todos", label: "Todos" },
              { key: "pendiente", label: "Pendientes" },
              { key: "activo", label: "Activos" },
              { key: "suspendido", label: "Suspendidos" },
              { key: "retirado", label: "Retirados" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilterStatus(tab.key)}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                filterStatus === tab.key
                  ? "bg-brand-800 text-white shadow-sm"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {tab.label}{" "}
              <span className="ml-1 opacity-80">({counts[tab.key]})</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={loadMembers}
          disabled={loading}
          className="inline-flex items-center gap-1.5 self-start rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Actualizar
        </button>
      </div>

      {/* Lista de miembros */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="flex items-center justify-center gap-2 p-12 text-sm text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin text-brand-700" />
            Cargando miembros del grupo...
          </div>
        ) : filteredMembers.length === 0 ? (
          <div className="p-12 text-center">
            <Users className="mx-auto h-8 w-8 text-slate-400" />
            <p className="mt-3 text-sm font-medium text-slate-700">
              No hay miembros en esta categoría.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {filteredMembers.map(
              ({
                membership,
                nombre,
                telefono,
                direccion_lote,
                device_brand,
              }) => {
                const isSelf = membership.user_id === currentUserId;
                const busy = actionLoadingId === membership.id;

                return (
                  <div
                    key={membership.id}
                    className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-slate-900">
                          {nombre}
                          {isSelf && (
                            <span className="ml-1.5 text-xs font-normal text-slate-500">
                              (Tú)
                            </span>
                          )}
                        </p>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                            STATUS_BADGES[membership.estado]
                          }`}
                        >
                          {membership.estado}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                          {ROLE_LABELS[membership.rol]}
                        </span>
                      </div>

                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                        {telefono && (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="h-3.5 w-3.5 text-slate-400" />
                            {telefono}
                          </span>
                        )}
                        {direccion_lote && (
                          <span className="inline-flex items-center gap-1">
                            <Home className="h-3.5 w-3.5 text-slate-400" />
                            {direccion_lote}
                          </span>
                        )}
                        {device_brand && (
                          <span className="inline-flex items-center gap-1">
                            <Smartphone className="h-3.5 w-3.5 text-slate-400" />
                            {device_brand}
                          </span>
                        )}
                        <span className="text-slate-400">
                          Registro: {formatDateTimePE(membership.created_at)}
                        </span>
                      </div>
                    </div>

                    {(canApprovePending || canApproveOrRemove) && (
                      <div className="flex flex-wrap items-center gap-2">
                        {isAdmin && membership.estado === "activo" && (
                          <select
                            aria-label="Cambiar rol"
                            disabled={busy}
                            value={membership.rol}
                            onChange={(e) =>
                              handleChangeRole(
                                membership.id,
                                e.target.value as MemberRole
                              )
                            }
                            className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
                          >
                            {ALL_ROLES.map((r) => (
                              <option key={r} value={r}>
                                {ROLE_LABELS[r]}
                              </option>
                            ))}
                          </select>
                        )}

                        {membership.estado === "pendiente" && canApprovePending && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                handleUpdateStatus(membership.id, "activo")
                              }
                              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {busy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <UserCheck className="h-3.5 w-3.5" />
                              )}
                              Aprobar y vincular DNI
                            </button>
                            {canApproveOrRemove && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  handleUpdateStatus(membership.id, "retirado")
                                }
                                className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-100 disabled:opacity-50"
                              >
                                <UserX className="h-3.5 w-3.5" />
                                Retirar
                              </button>
                            )}
                          </>
                        )}

                        {membership.estado === "activo" &&
                          !isSelf &&
                          canApproveOrRemove && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              handleUpdateStatus(membership.id, "retirado")
                            }
                            className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-100 disabled:opacity-50"
                          >
                            {busy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <UserX className="h-3.5 w-3.5" />
                            )}
                            Retirar vecino
                          </button>
                        )}

                        {(membership.estado === "suspendido" ||
                          membership.estado === "retirado") && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              handleUpdateStatus(membership.id, "activo")
                            }
                            className="inline-flex items-center gap-1.5 rounded-xl bg-brand-700 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-brand-800 disabled:opacity-50"
                          >
                            {busy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RotateCcw className="h-3.5 w-3.5" />
                            )}
                            Reactivar
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              }
            )}
          </div>
        )}
      </div>

      {/* Padrón Oficial Pre-registrado (Búsqueda RENIEC por DNI + Carga Masiva CSV) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-sm font-bold text-slate-900">
          Padrón Oficial Pre-registrado ({roster.length} propietarios)
        </h3>
        <p className="mt-0.5 text-xs text-slate-500">
          Registra vecinos por DNI (autocompletado RENIEC) o por carga masiva
          CSV antes de que instalen la app. Al vincularse heredarán sus cuotas y
          estado de cuenta.
        </p>

        {/* Alta rápida por DNI + RENIEC */}
        <form
          onSubmit={handleAddRosterSingle}
          className="mt-3 grid gap-2 rounded-xl border border-brand-100 bg-brand-50/40 p-3 sm:grid-cols-12"
        >
          <div className="flex gap-1.5 sm:col-span-4">
            <input
              value={newDni}
              onChange={(e) => setNewDni(e.target.value.replace(/\D/g, "").slice(0, 8))}
              placeholder="DNI (8 dígitos)"
              maxLength={8}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
            />
            <button
              type="button"
              disabled={searchingDni || newDni.length !== 8}
              onClick={handleLookupReniecDni}
              className="shrink-0 rounded-lg bg-brand-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
            >
              {searchingDni ? "..." : "RENIEC"}
            </button>
          </div>
          <input
            required
            value={newFullName}
            onChange={(e) => setNewFullName(e.target.value)}
            placeholder="Apellidos y Nombres"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-4"
          />
          <input
            value={newMz}
            onChange={(e) => setNewMz(e.target.value)}
            placeholder="Mz."
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-1"
          />
          <input
            value={newLote}
            onChange={(e) => setNewLote(e.target.value)}
            placeholder="Lote"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-1"
          />
          <button
            type="submit"
            disabled={savingRosterOne || !newFullName.trim()}
            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 sm:col-span-2"
          >
            {savingRosterOne ? "..." : "+ Agregar"}
          </button>
        </form>

        <form onSubmit={handleImportRosterCsv} className="mt-3 space-y-2">
          <textarea
            rows={3}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder="Sandoval Lozano Klintón, B, 5, 73681099"
            className="w-full rounded-xl border border-slate-300 p-3 font-mono text-xs"
          />
          <button
            type="submit"
            disabled={importingCsv || !csvText.trim()}
            className="rounded-xl bg-brand-800 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-900 disabled:opacity-50"
          >
            {importingCsv ? "Importando…" : "Importar al Padrón Oficial"}
          </button>
        </form>

        {roster.length > 0 && (
          <div className="mt-4 max-h-96 overflow-y-auto divide-y divide-slate-100 border-t border-slate-100">
            {roster.map((r) => {
              const isEditing = editingRosterId === r.id;
              if (isEditing) {
                return (
                  <form
                    key={r.id}
                    onSubmit={handleSaveRosterEdit}
                    className="space-y-2 rounded-xl bg-amber-50/60 p-3 my-2 border border-amber-200"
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
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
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
                    </div>
                    {(r.telefono || r.correo) && (
                      <div className="flex flex-wrap gap-3 text-[11px] text-slate-500">
                        {r.telefono && <span>Tel: {r.telefono}</span>}
                        {r.correo && <span>Correo: {r.correo}</span>}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        r.linked_user_id
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {r.linked_user_id ? "Vinculado en App" : "Pendiente de App"}
                    </span>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => startEditRoster(r)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Editar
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
