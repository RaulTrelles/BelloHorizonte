"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Users,
  Siren,
  Megaphone,
  CalendarDays,
  FolderKanban,
  Wallet,
  BarChart3,
  Landmark,
  LogOut,
  ShieldAlert,
  Loader2,
  Lock,
  AlertCircle,
  Gavel,
  Receipt,
  X,
} from "lucide-react";
import {
  getSupabaseBrowserClient,
  GROUP_SAFE_COLUMNS,
  isSupabaseConfigured,
} from "@/lib/supabase";
import type { GroupRow, MemberRole, MembershipRow } from "@/types/database";
import { MembersTab } from "@/components/admin/MembersTab";
import { AlertsTab } from "@/components/admin/AlertsTab";
import { AnnouncementsTab } from "@/components/admin/AnnouncementsTab";
import { MeetingsTab } from "@/components/admin/MeetingsTab";
import { ProjectsTab } from "@/components/admin/ProjectsTab";
import { TreasuryTab } from "@/components/admin/TreasuryTab";
import { IncomeSummaryTab } from "@/components/admin/IncomeSummaryTab";
import { BoardTermsTab } from "@/components/admin/BoardTermsTab";
import { AppUsersTab } from "@/components/admin/AppUsersTab";

type AdminTab =
  | "miembros"
  | "usuarios-app"
  | "directiva"
  | "alertas"
  | "proyectos"
  | "mi_estado"
  | "tesoreria"
  | "multas"
  | "estado_cuenta"
  | "ingresos"
  | "comunicados"
  | "reuniones";

const ALLOWED_PORTAL_ROLES: MemberRole[] = [
  "admin",
  "presidente",
  "tesorero",
  "secretario",
  "fiscal",
  "vocal",
  "suplente",
  "miembro",
];

interface ManagedGroup {
  group: GroupRow;
  membership: MembershipRow;
}

export function AdminDashboard() {
  const router = useRouter();
  const configured = isSupabaseConfigured();

  const [checkingAuth, setCheckingAuth] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [managedGroups, setManagedGroups] = useState<ManagedGroup[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string>("");
  const [activeTab, setActiveTab] = useState<AdminTab>("alertas");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const handleToggle = () => {
      setMobileMenuOpen((prev) => !prev);
    };
    window.addEventListener("bh:toggle-admin-menu", handleToggle);
    return () => {
      window.removeEventListener("bh:toggle-admin-menu", handleToggle);
    };
  }, []);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("bh:admin-menu-state", { detail: { open: mobileMenuOpen } })
    );
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (!configured) {
      setCheckingAuth(false);
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setCheckingAuth(false);
      return;
    }

    let mounted = true;

    async function loadSessionAndRoles() {
      if (!supabase) return;

      try {
        const {
          data: { session },
          error: sessionErr,
        } = await supabase.auth.getSession();

        if (sessionErr) throw sessionErr;

        if (!session?.user) {
          router.replace("/login?redirect=/admin");
          return;
        }

        if (!mounted) return;
        setUserId(session.user.id);
        setUserEmail(session.user.email ?? null);

        // Consultar membresías activas (todos los 6 roles activos)
        const { data: membershipsData, error: mErr } = await supabase
          .from("memberships")
          .select("id, group_id, user_id, rol, estado, aprobado_por, created_at")
          .eq("user_id", session.user.id)
          .eq("estado", "activo")
          .in("rol", ALLOWED_PORTAL_ROLES);

        if (mErr) throw mErr;

        const eligible = (membershipsData ?? []) as MembershipRow[];
        if (eligible.length === 0) {
          if (mounted) {
            setManagedGroups([]);
            setCheckingAuth(false);
          }
          return;
        }

        const groupIds = eligible.map((m) => m.group_id);

        // Columnas explícitas sin `codigo` (respetando privilegios de columna en groups)
        const { data: groupsData, error: gErr } = await supabase
          .from("groups")
          .select(GROUP_SAFE_COLUMNS)
          .in("id", groupIds);

        if (gErr) throw gErr;

        const groupMap = new Map<string, GroupRow>();
        for (const g of (groupsData ?? []) as GroupRow[]) {
          groupMap.set(g.id, g);
        }

        const combined: ManagedGroup[] = eligible
          .map((m) => {
            const group = groupMap.get(m.group_id);
            return group ? { group, membership: m } : null;
          })
          .filter((item): item is ManagedGroup => item !== null);

        if (mounted) {
          setManagedGroups(combined);
          if (combined.length > 0) {
            setSelectedGroupId(combined[0].group.id);
          }
        }
      } catch (err) {
        if (mounted) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : "Error al verificar permisos de administración."
          );
        }
      } finally {
        if (mounted) setCheckingAuth(false);
      }
    }

    loadSessionAndRoles();

    return () => {
      mounted = false;
    };
  }, [configured, router]);

  async function handleSignOut() {
    const supabase = getSupabaseBrowserClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    router.replace("/");
  }

  if (!configured) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-950">
          <h1 className="text-lg font-bold">
            Configuración de Supabase requerida
          </h1>
          <p className="mt-2 text-sm">
            Para acceder a la Consola Administrativa, define las variables
            públicas <code>NEXT_PUBLIC_SUPABASE_URL</code> y{" "}
            <code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> en{" "}
            <code>web/.env.local</code> (toma como referencia{" "}
            <code>web/.env.example</code>).
          </p>
          <Link
            href="/"
            className="mt-4 inline-block text-sm font-semibold text-brand-800 underline"
          >
            Volver al portal público
          </Link>
        </div>
      </div>
    );
  }

  if (checkingAuth) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-sm text-slate-600">
        <Loader2 className="h-7 w-7 animate-spin text-brand-700" />
        Verificando sesión y permisos de directiva...
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 sm:px-6">
        <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-red-900">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
            <div>
              <h1 className="text-base font-bold">
                Error al cargar el panel administrativo
              </h1>
              <p className="mt-1 text-sm">{errorMsg}</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const currentManaged =
    managedGroups.find((g) => g.group.id === selectedGroupId) ??
    managedGroups[0];

  if (!userId || !currentManaged) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 sm:px-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-700">
            <Lock className="h-6 w-6" aria-hidden="true" />
          </span>
          <h1 className="mt-4 text-xl font-bold text-slate-900">
            Acceso restringido a la Directiva
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Tu cuenta (<strong>{userEmail}</strong>) no cuenta con un rol
            administrativo activo (<code>admin</code>, <code>presidente</code> o{" "}
            <code>secretario</code>) en ningún grupo de la Asociación Bello
            Horizonte.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/"
              className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              Ir al inicio
            </Link>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-800 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-900"
            >
              <LogOut className="h-4 w-4" />
              Cerrar sesión
            </button>
          </div>
        </div>
      </div>
    );
  }

  const { group, membership } = currentManaged;
  const isBoardFinance =
    membership.rol === "admin" ||
    membership.rol === "presidente" ||
    membership.rol === "tesorero";
  const canManageRoster =
    isBoardFinance ||
    membership.rol === "fiscal" ||
    membership.rol === "vocal";
  const canReviewAppUsers = [
    "admin",
    "presidente",
    "tesorero",
    "fiscal",
    "vocal",
  ].includes(membership.rol);

  const navSections = [
    {
      sectionTitle: "Seguridad y Comunidad",
      items: [
        { id: "alertas" as const, label: "Alertas (En vivo)", Icon: Siren },
        {
          id: "miembros" as const,
          label: canManageRoster ? "Vecinos y Padrón" : "Directorio Vecinos",
          Icon: Users,
        },
        ...(canReviewAppUsers
          ? [{ id: "usuarios-app" as const, label: "Usuarios de la App", Icon: Users }]
          : []),
        { id: "comunicados" as const, label: "Comunicados", Icon: Megaphone },
      ],
    },
    {
      sectionTitle: "Organización",
      items: [
        {
          id: "directiva" as const,
          label: "Junta Directiva",
          Icon: Landmark,
        },
      ],
    },
    {
      sectionTitle: "Finanzas y Conceptos",
      items: [
        { id: "proyectos" as const, label: "Conceptos y Avance", Icon: FolderKanban },
        { id: "mi_estado" as const, label: "Mi Estado de Cuenta", Icon: Wallet },
        ...(isBoardFinance
          ? [
              {
                id: "tesoreria" as const,
                label: "Asignación de Cuotas",
                Icon: Wallet,
              },
              {
                id: "multas" as const,
                label: "Config. de Multas",
                Icon: Gavel,
              },
              {
                id: "estado_cuenta" as const,
                label: "Estado de Cuenta General",
                Icon: Receipt,
              },
              {
                id: "ingresos" as const,
                label: "Resumen de Ingresos",
                Icon: BarChart3,
              },
            ]
          : []),
      ],
    },
    {
      sectionTitle: "Asambleas",
      items: [
        {
          id: "reuniones" as const,
          label: "Reuniones y Actas",
          Icon: CalendarDays,
        },
      ],
    },
  ];

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
      {/* Menú lateral desplegable en móvil desde el botón hamburguesa */}
      {mobileMenuOpen && (
        <div
          className="no-print fixed inset-0 z-50 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menú del portal"
        >
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 flex h-full w-80 max-w-[85vw] flex-col overflow-y-auto border-r border-slate-200 bg-white p-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-800 text-white">
                  <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900">
                    {group.nombre}
                  </p>
                  <span className="mt-1 inline-block rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-semibold capitalize text-brand-800">
                    Rol: {membership.rol}
                  </span>
                  {userEmail && (
                    <p className="mt-1 truncate text-[11px] text-slate-500" title={userEmail}>
                      {userEmail}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Cerrar menú"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {managedGroups.length > 1 && (
              <div className="mt-3 border-b border-slate-100 pb-3">
                <select
                  aria-label="Seleccionar grupo"
                  value={group.id}
                  onChange={(e) => setSelectedGroupId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-brand-600 focus:outline-none"
                >
                  {managedGroups.map((item) => (
                    <option key={item.group.id} value={item.group.id}>
                      {item.group.nombre} ({item.membership.rol})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <nav
              className="mt-4 flex-1 space-y-5"
              role="tablist"
              aria-label="Secciones administrativas móvil"
            >
              {navSections.map((sec) => (
                <div key={sec.sectionTitle}>
                  <p className="px-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    {sec.sectionTitle}
                  </p>
                  <div className="mt-1.5 space-y-1">
                    {sec.items.map(({ id, label, Icon }) => {
                      const active = activeTab === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => {
                            setActiveTab(id);
                            setMobileMenuOpen(false);
                          }}
                          className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition ${
                            active
                              ? "bg-brand-800 text-white shadow-sm"
                              : "text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span className="truncate">{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>

            <div className="mt-5 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void handleSignOut();
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Cerrar sesión
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)] lg:items-start">
        {/* Barra de navegación lateral izquierda (Sidebar — solo escritorio) */}
        <aside className="no-print hidden lg:sticky lg:top-6 lg:block">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            {/* Identidad y sesión */}
            <div className="flex items-start gap-3 border-b border-slate-100 pb-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-800 text-white">
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h1 className="truncate text-sm font-bold text-slate-900">
                  {group.nombre}
                </h1>
                <span className="mt-1 inline-block rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-semibold capitalize text-brand-800">
                  Rol: {membership.rol}
                </span>
                {userEmail && (
                  <p className="mt-1 truncate text-[11px] text-slate-500" title={userEmail}>
                    {userEmail}
                  </p>
                )}
              </div>
            </div>

            {managedGroups.length > 1 && (
              <div className="mt-3 border-b border-slate-100 pb-3">
                <select
                  aria-label="Seleccionar grupo"
                  value={group.id}
                  onChange={(e) => setSelectedGroupId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-brand-600 focus:outline-none"
                >
                  {managedGroups.map((item) => (
                    <option key={item.group.id} value={item.group.id}>
                      {item.group.nombre} ({item.membership.rol})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Menú agrupado por áreas */}
            <nav
              className="mt-4 space-y-5"
              role="tablist"
              aria-label="Secciones administrativas"
            >
              {navSections.map((sec) => (
                <div key={sec.sectionTitle}>
                  <p className="px-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    {sec.sectionTitle}
                  </p>
                  <div className="mt-1.5 space-y-1">
                    {sec.items.map(({ id, label, Icon }) => {
                      const active = activeTab === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setActiveTab(id)}
                          className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition ${
                            active
                              ? "bg-brand-800 text-white shadow-sm"
                              : "text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span className="truncate">{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>

            <div className="mt-5 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={handleSignOut}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Cerrar sesión
              </button>
            </div>
          </div>
        </aside>

        {/* Contenido principal */}
        <div className="min-w-0" role="tabpanel">
        {activeTab === "miembros" && (
          <MembersTab
            groupId={group.id}
            currentUserId={userId}
            currentRole={membership.rol}
          />
        )}

        {activeTab === "usuarios-app" && canReviewAppUsers && (
          <AppUsersTab
            groupId={group.id}
            currentUserId={userId}
            currentRole={membership.rol}
          />
        )}

        {activeTab === "directiva" && (
          <BoardTermsTab
            groupId={group.id}
            currentUserId={userId}
            currentRole={membership.rol}
          />
        )}

        {activeTab === "alertas" && (
          <AlertsTab
            groupId={group.id}
            currentUserId={userId}
            currentRole={membership.rol}
          />
        )}

        {activeTab === "proyectos" && (
          <ProjectsTab
            groupId={group.id}
            currentUserId={userId}
            currentRole={membership.rol}
          />
        )}

        {activeTab === "mi_estado" && (
          <TreasuryTab
            groupId={group.id}
            currentUserId={userId}
            currentRole={membership.rol}
            viewMode="member"
          />
        )}

        {activeTab === "tesoreria" && (
          <TreasuryTab
            groupId={group.id}
            currentUserId={userId}
            currentRole={membership.rol}
            viewMode={isBoardFinance ? "cuotas" : "member"}
          />
        )}

        {activeTab === "multas" && isBoardFinance && (
          <TreasuryTab
            groupId={group.id}
            currentUserId={userId}
            currentRole={membership.rol}
            viewMode="multas"
          />
        )}

        {activeTab === "estado_cuenta" && isBoardFinance && (
          <TreasuryTab
            groupId={group.id}
            currentUserId={userId}
            currentRole={membership.rol}
            viewMode="estado_cuenta"
          />
        )}

        {activeTab === "ingresos" && (
          <IncomeSummaryTab
            groupId={group.id}
            currentRole={membership.rol}
          />
        )}

        {activeTab === "comunicados" && (
          <AnnouncementsTab
            groupId={group.id}
            currentUserId={userId}
            currentRole={membership.rol}
          />
        )}

        {activeTab === "reuniones" && (
          <MeetingsTab
            groupId={group.id}
            groupName={group.nombre}
            currentUserId={userId}
            currentRole={membership.rol}
          />
        )}
      </div>
    </div>
    </div>
  );
}
