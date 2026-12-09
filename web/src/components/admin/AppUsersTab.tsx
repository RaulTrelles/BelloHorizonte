"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Link2,
  RefreshCw,
  RotateCcw,
  Search,
  UserCheck,
  UserX,
} from "lucide-react";
import {
  getSupabaseBrowserClient,
  PROFILE_SAFE_COLUMNS,
} from "@/lib/supabase";
import type {
  MemberRole,
  MemberStatus,
  MembershipRow,
  ProfileRow,
} from "@/types/database";
import { formatDateTimePE } from "@/lib/format";

interface AppUsersTabProps {
  groupId: string;
  currentUserId: string;
  currentRole: MemberRole;
}

interface AppUser {
  membership: MembershipRow;
  nombre: string;
  telefono: string | null;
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

const STATUS_LABELS: Record<MemberStatus, string> = {
  pendiente: "Pendiente",
  activo: "Activo",
  suspendido: "Suspendido",
  retirado: "Retirado",
};

const STATUS_STYLES: Record<MemberStatus, string> = {
  pendiente: "bg-amber-100 text-amber-800",
  activo: "bg-emerald-100 text-emerald-800",
  suspendido: "bg-red-100 text-red-800",
  retirado: "bg-slate-200 text-slate-700",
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

export function AppUsersTab({
  groupId,
  currentUserId,
  currentRole,
}: AppUsersTabProps) {
  const isAdmin = currentRole === "admin";
  const canManageAccess = isAdmin || currentRole === "presidente";
  const canApprovePending = [
    "admin",
    "presidente",
    "tesorero",
  ].includes(currentRole);

  const [users, setUsers] = useState<AppUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [resetLoadingId, setResetLoadingId] = useState<string | null>(null);
  const [userToLinkRoster, setUserToLinkRoster] = useState<AppUser | null>(null);
  const [linkLoadingId, setLinkLoadingId] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [userToChangePassword, setUserToChangePassword] =
    useState<AppUser | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [passwordChangeLoading, setPasswordChangeLoading] = useState(false);
  const [passwordChangeError, setPasswordChangeError] = useState<string | null>(
    null
  );
  const [memberToRetire, setMemberToRetire] = useState<AppUser | null>(null);
  const [retirementReason, setRetirementReason] = useState(
    "Retiro aprobado por directiva"
  );
  const [filterStatus, setFilterStatus] = useState<"todos" | MemberStatus>(
    "todos"
  );
  const [search, setSearch] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("No se pudo conectar con Supabase.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      const { data: membershipRows, error: membershipsError } = await supabase
        .from("memberships")
        .select(
          "id, group_id, user_id, rol, estado, aprobado_por, retirado_at, retirado_por, motivo_retiro, created_at"
        )
        .eq("group_id", groupId)
        .order("created_at", { ascending: false });
      if (membershipsError) throw membershipsError;

      const rows = (membershipRows ?? []) as MembershipRow[];
      const userIds = Array.from(new Set(rows.map((row) => row.user_id)));
      const profilesById = new Map<string, ProfileRow>();

      if (userIds.length > 0) {
        const { data: profiles, error: profilesError } = await supabase
          .from("profiles")
          .select(PROFILE_SAFE_COLUMNS)
          .in("id", userIds);
        if (profilesError) throw profilesError;
        for (const profile of (profiles ?? []) as ProfileRow[]) {
          profilesById.set(profile.id, profile);
        }
      }

      setUsers(
        rows.map((membership) => {
          const profile = profilesById.get(membership.user_id);
          return {
            membership,
            nombre: profile?.nombre?.trim() || "Usuario sin nombre",
            telefono: profile?.telefono ?? null,
          };
        })
      );
    } catch (error) {
      setUsers([]);
      setErrorMsg(
        error instanceof Error
          ? error.message
          : "No se pudieron cargar los usuarios de la App."
      );
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const counts = useMemo(
    () => ({
      todos: users.length,
      pendiente: users.filter((user) => user.membership.estado === "pendiente")
        .length,
      activo: users.filter((user) => user.membership.estado === "activo").length,
      suspendido: users.filter((user) => user.membership.estado === "suspendido")
        .length,
      retirado: users.filter((user) => user.membership.estado === "retirado")
        .length,
    }),
    [users]
  );

  const visibleUsers = useMemo(() => {
    const normalizedSearch = search.trim().toLocaleLowerCase();
    return users.filter((user) => {
      const matchesStatus =
        filterStatus === "todos" || user.membership.estado === filterStatus;
      const matchesSearch =
        !normalizedSearch ||
        user.nombre.toLocaleLowerCase().includes(normalizedSearch) ||
        ROLE_LABELS[user.membership.rol].toLocaleLowerCase().includes(normalizedSearch);
      return matchesStatus && matchesSearch;
    });
  }, [filterStatus, search, users]);

  async function approveUser(user: AppUser) {
    if (!canApprovePending || user.membership.estado !== "pendiente") return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("No se pudo conectar con Supabase.");
      return;
    }

    setActionLoadingId(user.membership.id);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const { data, error } = await supabase.rpc(
        "approve_member_and_link_roster",
        { p_membership_id: user.membership.id }
      );
      if (error) throw error;

      const result = data as {
        linked_to_roster?: boolean;
        charges_transferred?: number;
      } | null;
      setInfoMsg(
        result?.linked_to_roster
          ? `Usuario aprobado y vinculado al padrón; ${result.charges_transferred ?? 0} cargos vinculados.`
          : "Usuario aprobado correctamente."
      );
      await loadUsers();
    } catch (error) {
      setErrorMsg(
        error instanceof Error
          ? error.message
          : "No se pudo aprobar al usuario."
      );
    } finally {
      setActionLoadingId(null);
    }
  }

  async function linkUserToRoster() {
    const user = userToLinkRoster;
    if (
      !canApprovePending ||
      !user ||
      user.membership.estado !== "activo" ||
      linkLoadingId
    ) {
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setLinkError("No se pudo conectar con Supabase.");
      return;
    }

    setLinkLoadingId(user.membership.id);
    setLinkError(null);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const { data, error } = await supabase.rpc(
        "approve_member_and_link_roster",
        { p_membership_id: user.membership.id }
      );
      if (error) throw error;

      const result = data as {
        linked_to_roster?: boolean;
        charges_transferred?: number;
      } | null;
      if (!result?.linked_to_roster) {
        throw new Error(
          "No se encontró una ficha activa con el mismo DNI, o ya está vinculada a otra cuenta."
        );
      }

      setInfoMsg(
        `La cuenta de ${user.nombre} se vinculó al padrón; ${result.charges_transferred ?? 0} cargos transferidos.`
      );
      setUserToLinkRoster(null);
      await loadUsers();
    } catch (error) {
      setLinkError(
        error instanceof Error
          ? error.message
          : "No se pudo vincular la cuenta con el padrón."
      );
    } finally {
      setLinkLoadingId(null);
    }
  }

  async function updateAccess(user: AppUser, nextStatus: MemberStatus) {
    if (
      nextStatus === "retirado" ||
      (nextStatus === "activo" && !canApprovePending) ||
      (nextStatus !== "activo" && !canManageAccess)
    ) {
      return;
    }
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("No se pudo conectar con Supabase.");
      return;
    }

    setActionLoadingId(user.membership.id);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const { error } = await supabase
        .from("memberships")
        .update({ estado: nextStatus })
        .eq("id", user.membership.id)
        .eq("group_id", groupId);
      if (error) throw error;
      setInfoMsg(
        nextStatus === "activo"
          ? "Acceso a la App reactivado."
          : "Acceso a la App suspendido."
      );
      await loadUsers();
    } catch (error) {
      setErrorMsg(
        error instanceof Error
          ? error.message
          : "No se pudo actualizar el acceso del usuario."
      );
    } finally {
      setActionLoadingId(null);
    }
  }

  async function retireUser() {
    const user = memberToRetire;
    if (!canManageAccess || !user || actionLoadingId) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("No se pudo conectar con Supabase.");
      setMemberToRetire(null);
      return;
    }

    setMemberToRetire(null);
    setActionLoadingId(user.membership.id);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const { error } = await supabase.rpc("remove_group_member", {
        p_membership_id: user.membership.id,
        p_motivo: retirementReason.trim() || null,
      });
      if (error) throw error;
      setInfoMsg(
        "Acceso al grupo retirado. El padrón oficial y la cuenta de autenticación se conservan."
      );
      await loadUsers();
    } catch (error) {
      setErrorMsg(
        error instanceof Error
          ? error.message
          : "No se pudo retirar el acceso del usuario."
      );
    } finally {
      setActionLoadingId(null);
    }
  }

  async function changeRole(user: AppUser, nextRole: MemberRole) {
    if (!isAdmin) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("No se pudo conectar con Supabase.");
      return;
    }

    setActionLoadingId(user.membership.id);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const { error } = await supabase.rpc("update_member_role", {
        p_membership_id: user.membership.id,
        p_new_role: nextRole,
      });
      if (error) throw error;
      setInfoMsg(`Rol actualizado a ${ROLE_LABELS[nextRole]}.`);
      await loadUsers();
    } catch (error) {
      setErrorMsg(
        error instanceof Error
          ? error.message
          : "No se pudo cambiar el rol."
      );
    } finally {
      setActionLoadingId(null);
    }
  }

  async function sendPasswordReset(user: AppUser) {
    if (!canManageAccess || user.membership.estado !== "activo") return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("No se pudo conectar con Supabase.");
      return;
    }

    setResetLoadingId(user.membership.id);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const { data, error } = await supabase.functions.invoke(
        "admin-send-password-reset",
        {
          body: {
            groupId,
            userId: user.membership.user_id,
            redirectTo: `${window.location.origin}/reset-password`,
          },
        }
      );
      if (error) throw error;
      if (data?.ok !== true) {
        throw new Error("No se confirmó el envío del enlace de recuperación.");
      }
      setInfoMsg(
        `Se envió un enlace de recuperación al correo de la cuenta de ${user.nombre}.`
      );
    } catch (error) {
      setErrorMsg(
        error instanceof Error
          ? error.message
          : "No se pudo enviar el enlace de recuperación."
      );
    } finally {
      setResetLoadingId(null);
    }
  }

  function openPasswordChange(user: AppUser) {
    if (!canManageAccess || user.membership.estado !== "activo") return;
    setErrorMsg(null);
    setInfoMsg(null);
    setPasswordChangeError(null);
    setNewPassword("");
    setConfirmNewPassword("");
    setUserToChangePassword(user);
  }

  function closePasswordChange() {
    if (passwordChangeLoading) return;
    setUserToChangePassword(null);
    setNewPassword("");
    setConfirmNewPassword("");
    setPasswordChangeError(null);
  }

  async function changeUserPassword(
    event: React.FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();
    const user = userToChangePassword;
    if (!canManageAccess || !user || passwordChangeLoading) return;
    setPasswordChangeError(null);

    if (newPassword.length < 8) {
      setPasswordChangeError("La contraseña debe tener al menos 8 caracteres.");
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordChangeError("Las contraseñas no coinciden.");
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setPasswordChangeError("No se pudo conectar con Supabase.");
      return;
    }

    setPasswordChangeLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke(
        "admin-set-app-user-password",
        {
          body: {
            groupId,
            userId: user.membership.user_id,
            password: newPassword,
          },
        }
      );
      if (error) throw error;
      if (data?.ok !== true) {
        throw new Error(
          data?.error ?? "No se confirmó el cambio de contraseña."
        );
      }

      setInfoMsg(
        `La contraseña de ${user.nombre} se actualizó sin enviar notificaciones.`
      );
      setUserToChangePassword(null);
      setNewPassword("");
      setConfirmNewPassword("");
    } catch (error) {
      setPasswordChangeError(
        error instanceof Error
          ? error.message
          : "No se pudo actualizar la contraseña."
      );
    } finally {
      setPasswordChangeLoading(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Mantenimiento de usuarios de la App
            </h2>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">
              Administra el acceso al grupo, los roles y las contraseñas. Estas
              acciones no eliminan la ficha del padrón oficial.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadUsers()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Actualizar
          </button>
        </div>

        {infoMsg && (
          <p
            role="status"
            className="mt-4 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            {infoMsg}
          </p>
        )}
        {errorMsg && (
          <p
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            {errorMsg}
          </p>
        )}

        <div className="mt-5 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {(["pendiente", "activo", "suspendido", "retirado"] as const).map(
            (status) => (
              <div
                key={status}
                className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2"
              >
                <p className="text-xs text-slate-500">{STATUS_LABELS[status]}</p>
                <p className="text-lg font-bold text-slate-900">{counts[status]}</p>
              </div>
            )
          )}
        </div>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row">
          <label className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar usuario o rol"
              className="w-full rounded-xl border border-slate-300 py-2 pl-9 pr-3 text-sm text-slate-900"
            />
          </label>
          <select
            aria-label="Filtrar usuarios por estado"
            value={filterStatus}
            onChange={(event) =>
              setFilterStatus(event.target.value as "todos" | MemberStatus)
            }
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
          >
            <option value="todos">Todos los estados ({counts.todos})</option>
            {(["pendiente", "activo", "suspendido", "retirado"] as const).map(
              (status) => (
                <option key={status} value={status}>
                  {STATUS_LABELS[status]} ({counts[status]})
                </option>
              )
            )}
          </select>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="flex items-center justify-center gap-2 p-12 text-sm text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin text-brand-700" />
            Cargando usuarios de la App...
          </div>
        ) : visibleUsers.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-600">
            No hay usuarios que coincidan con el filtro.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {visibleUsers.map((user) => {
              const { membership } = user;
              const isSelf = membership.user_id === currentUserId;
              const busy = actionLoadingId === membership.id;
              const resetBusy = resetLoadingId === membership.id;
              const linkBusy = linkLoadingId === membership.id;
              return (
                <article
                  key={membership.id}
                  className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold text-slate-900">
                        {user.nombre}
                        {isSelf && (
                          <span className="ml-1.5 text-xs font-normal text-slate-500">
                            (Tú)
                          </span>
                        )}
                      </h3>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLES[membership.estado]}`}
                      >
                        {STATUS_LABELS[membership.estado]}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                        {ROLE_LABELS[membership.rol]}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                      {user.telefono && <span>{user.telefono}</span>}
                      <span>Alta: {formatDateTimePE(membership.created_at)}</span>
                      {membership.motivo_retiro && (
                        <span>Motivo de baja: {membership.motivo_retiro}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isAdmin && membership.estado === "activo" && (
                      <select
                        aria-label={`Cambiar rol de ${user.nombre}`}
                        disabled={busy}
                        value={membership.rol}
                        onChange={(event) =>
                          void changeRole(
                            user,
                            event.target.value as MemberRole
                          )
                        }
                        className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700"
                      >
                        {ALL_ROLES.map((role) => (
                          <option key={role} value={role}>
                            {ROLE_LABELS[role]}
                          </option>
                        ))}
                      </select>
                    )}

                    {membership.estado === "pendiente" && canApprovePending && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void approveUser(user)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {busy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <UserCheck className="h-3.5 w-3.5" />
                        )}
                        Aprobar
                      </button>
                    )}

                    {membership.estado === "activo" && canManageAccess && (
                      <>
                        {!isSelf && (
                          <button
                            type="button"
                            disabled={busy || resetBusy}
                            onClick={() => void updateAccess(user, "suspendido")}
                            className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                          >
                            Suspender acceso
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy || resetBusy}
                          onClick={() => void sendPasswordReset(user)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          {resetBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <KeyRound className="h-3.5 w-3.5" />
                          )}
                          Enviar enlace para cambiar clave
                        </button>
                        <button
                          type="button"
                          disabled={busy || resetBusy}
                          onClick={() => openPasswordChange(user)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2 text-xs font-semibold text-brand-800 hover:bg-brand-100 disabled:opacity-50"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          Cambiar clave directamente
                        </button>
                        {!isSelf && (
                          <button
                            type="button"
                            disabled={busy || resetBusy}
                            onClick={() => {
                              setRetirementReason(
                                "Retiro aprobado por directiva"
                              );
                              setMemberToRetire(user);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                          >
                            <UserX className="h-3.5 w-3.5" />
                            Retirar del grupo
                          </button>
                        )}
                      </>
                    )}

                    {(membership.estado === "suspendido" ||
                      membership.estado === "retirado") &&
                      canApprovePending && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void updateAccess(user, "activo")}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-brand-700 px-3 py-2 text-xs font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
                        >
                          {busy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RotateCcw className="h-3.5 w-3.5" />
                          )}
                          Reactivar acceso
                        </button>
                      )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {userToLinkRoster && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="link-app-user-roster-title"
            aria-describedby="link-app-user-roster-description"
            onKeyDown={(event) => {
              if (event.key === "Escape" && !linkLoadingId) {
                setUserToLinkRoster(null);
                setLinkError(null);
              }
            }}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
          >
            <h2
              id="link-app-user-roster-title"
              className="text-lg font-bold text-slate-900"
            >
              Vincular cuenta con el padrón
            </h2>
            <p
              id="link-app-user-roster-description"
              className="mt-2 text-sm text-slate-600"
            >
              Se buscará una ficha activa cuyo DNI coincida con el perfil de{" "}
              <strong>{userToLinkRoster.nombre}</strong>. Si coincide y no está
              vinculada a otra cuenta, se enlazará y se transferirán los cargos,
              multas y asistencias previas asociados a esa ficha.
            </p>
            {linkError && (
              <p
                role="alert"
                className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
              >
                {linkError}
              </p>
            )}
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                disabled={Boolean(linkLoadingId)}
                onClick={() => {
                  setUserToLinkRoster(null);
                  setLinkError(null);
                }}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={Boolean(linkLoadingId)}
                onClick={() => void linkUserToRoster()}
                className="inline-flex items-center gap-2 rounded-xl bg-brand-800 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-900 disabled:opacity-50"
              >
                {linkLoadingId && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}
                {linkLoadingId ? "Vinculando..." : "Confirmar vínculo"}
              </button>
            </div>
          </div>
        </div>
      )}

      {memberToRetire && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="retire-app-user-title"
            aria-describedby="retire-app-user-description"
            onKeyDown={(event) => {
              if (event.key === "Escape" && !actionLoadingId) {
                setMemberToRetire(null);
              }
            }}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
          >
            <h2
              id="retire-app-user-title"
              className="text-lg font-bold text-slate-900"
            >
              Retirar acceso al grupo
            </h2>
            <p
              id="retire-app-user-description"
              className="mt-2 text-sm text-slate-600"
            >
              Se dará de baja a <strong>{memberToRetire.nombre}</strong> de este
              grupo. Su ficha del padrón oficial y su cuenta de autenticación
              deben conservarse.
            </p>
            <label
              htmlFor="app-user-retirement-reason"
              className="mt-4 block text-sm font-semibold text-slate-700"
            >
              Motivo
            </label>
            <textarea
              id="app-user-retirement-reason"
              rows={3}
              value={retirementReason}
              onChange={(event) => setRetirementReason(event.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
            />
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                disabled={actionLoadingId === memberToRetire.membership.id}
                onClick={() => setMemberToRetire(null)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={actionLoadingId === memberToRetire.membership.id}
                onClick={() => void retireUser()}
                className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {actionLoadingId === memberToRetire.membership.id && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}
                Confirmar retiro
              </button>
            </div>
          </div>
        </div>
      )}

      {userToChangePassword && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="change-app-user-password-title"
            aria-describedby="change-app-user-password-description"
            onKeyDown={(event) => {
              if (event.key === "Escape") closePasswordChange();
            }}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
          >
            <h2
              id="change-app-user-password-title"
              className="text-lg font-bold text-slate-900"
            >
              Cambiar contraseña
            </h2>
            <p
              id="change-app-user-password-description"
              className="mt-2 text-sm text-slate-600"
            >
              Establece una nueva contraseña para{" "}
              <strong>{userToChangePassword.nombre}</strong>. No se enviará
              ningún correo ni notificación. Comparte la clave por un canal
              seguro y recomienda al usuario cambiarla luego.
            </p>

            {passwordChangeError && (
              <p
                role="alert"
                className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
              >
                {passwordChangeError}
              </p>
            )}

            <form onSubmit={changeUserPassword} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="app-user-new-password"
                  className="block text-sm font-semibold text-slate-700"
                >
                  Nueva contraseña
                </label>
                <input
                  id="app-user-new-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  required
                  autoFocus
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
                />
              </div>
              <div>
                <label
                  htmlFor="app-user-confirm-password"
                  className="block text-sm font-semibold text-slate-700"
                >
                  Confirmar contraseña
                </label>
                <input
                  id="app-user-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  required
                  value={confirmNewPassword}
                  onChange={(event) =>
                    setConfirmNewPassword(event.target.value)
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={passwordChangeLoading}
                  onClick={closePasswordChange}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={
                    passwordChangeLoading ||
                    newPassword.length < 8 ||
                    newPassword !== confirmNewPassword
                  }
                  className="inline-flex items-center gap-2 rounded-xl bg-brand-800 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-900 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {passwordChangeLoading && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  {passwordChangeLoading
                    ? "Actualizando..."
                    : "Actualizar contraseña"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
