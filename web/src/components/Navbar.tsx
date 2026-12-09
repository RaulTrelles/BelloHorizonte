"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Menu, ShieldAlert, X, Lock, LogOut } from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase";

const NAV_LINKS = [
  { href: "/#app-android", label: "App Android" },
];

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const isAdminRoute = pathname.startsWith("/admin");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [adminMenuOpen, setAdminMenuOpen] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (active) {
        setIsAuthenticated(Boolean(data.session));
      }
    });

    const { data: subscription } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        setIsAuthenticated(Boolean(session));
      }
    );

    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  const handleSignOut = async () => {
    const supabase = getSupabaseBrowserClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    setMobileOpen(false);
    setAdminMenuOpen(false);
    router.push("/");
  };

  useEffect(() => {
    setMobileOpen(false);
    setAdminMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    const handleAdminMenuState = (event: Event) => {
      const custom = event as CustomEvent<{ open?: boolean }>;
      setAdminMenuOpen(Boolean(custom.detail?.open));
    };
    window.addEventListener("bh:admin-menu-state", handleAdminMenuState);
    return () => {
      window.removeEventListener("bh:admin-menu-state", handleAdminMenuState);
    };
  }, []);

  const handleHamburgerClick = () => {
    if (isAdminRoute) {
      window.dispatchEvent(new CustomEvent("bh:toggle-admin-menu"));
      return;
    }
    setMobileOpen((prev) => !prev);
  };

  const isDrawerOpen = isAdminRoute ? adminMenuOpen : mobileOpen;

  return (
    <header className="no-print sticky top-0 z-40 border-b border-white/10 bg-slate-950/75 text-white shadow-lg shadow-black/20 backdrop-blur-xl">
      <div className="mx-auto flex w-full max-w-[1680px] items-center justify-between px-4 py-3 sm:px-6 lg:px-10">
        <Link
          href="/"
          className="flex items-center gap-2.5 text-white transition hover:opacity-90"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-300/30 bg-white/[0.08] text-amber-300 shadow-sm backdrop-blur-md">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="leading-tight">
            <span className="block text-sm font-bold tracking-tight text-white sm:text-base">
              Asociación Bello Horizonte
            </span>
            <span className="block text-xs text-brand-200/80">
              Seguridad y Comunidad · Perú
            </span>
          </div>
        </Link>

        {/* Navegación Desktop */}
        <nav className="hidden items-center gap-2 md:flex" aria-label="Principal">
          {NAV_LINKS.map((link) => {
            const isActive =
              link.href === "/"
                ? pathname === "/"
                : !link.href.startsWith("/#") && pathname.startsWith(link.href);

            return (
              <Link
                key={link.href}
                href={link.href}
                className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
                  isActive
                    ? "bg-white/15 text-amber-200"
                    : "text-brand-100 hover:bg-white/10 hover:text-white"
                }`}
              >
                {link.label}
              </Link>
            );
          })}

          {isAuthenticated ? (
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="ml-1 inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-sm font-semibold text-white shadow-md backdrop-blur-md transition hover:border-red-400/50 hover:bg-red-500/20 hover:text-red-100"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Cerrar sesión
            </button>
          ) : (
            <Link
              href="/admin"
              className="ml-1 inline-flex items-center gap-1.5 rounded-xl border border-amber-300/40 bg-amber-400 px-4 py-2 text-sm font-bold text-slate-950 shadow-md shadow-amber-950/30 transition hover:bg-amber-300"
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Ingresar
            </Link>
          )}
        </nav>

        {/* Botón Menú Móvil */}
        <button
          type="button"
          onClick={handleHamburgerClick}
          className={`inline-flex items-center justify-center rounded-lg p-2 text-brand-100 hover:bg-white/10 hover:text-white ${
            isAdminRoute ? "lg:hidden" : "md:hidden"
          }`}
          aria-expanded={isDrawerOpen}
          aria-label={isDrawerOpen ? "Cerrar menú" : "Abrir menú"}
        >
          {isDrawerOpen ? (
            <X className="h-6 w-6" aria-hidden="true" />
          ) : (
            <Menu className="h-6 w-6" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Menú Móvil (solo rutas públicas; en /admin lo abre AdminDashboard) */}
      {!isAdminRoute && mobileOpen && (
        <div className="border-t border-white/10 bg-slate-950/90 px-4 pb-4 pt-2 backdrop-blur-xl md:hidden">
          <nav className="flex flex-col gap-1" aria-label="Menú móvil">
            {NAV_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-lg px-3 py-2.5 text-sm font-medium text-brand-100 hover:bg-white/10 hover:text-white"
              >
                {link.label}
              </Link>
            ))}
            {isAuthenticated ? (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="mt-2 inline-flex items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-500/20"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Cerrar sesión
              </button>
            ) : (
              <Link
                href="/admin"
                onClick={() => setMobileOpen(false)}
                className="mt-2 inline-flex items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-300"
              >
                <Lock className="h-4 w-4" aria-hidden="true" />
                Ingresar
              </Link>
            )}
          </nav>
        </div>
      )}
    </header>
  );
}
