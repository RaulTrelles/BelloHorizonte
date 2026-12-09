"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, ShieldAlert, X, Lock } from "lucide-react";

const NAV_LINKS = [
  { href: "/#app-android", label: "App Android" },
];

export function Navbar() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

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

          <Link
            href="/admin"
            className="ml-1 inline-flex items-center gap-1.5 rounded-xl border border-amber-300/40 bg-amber-400 px-4 py-2 text-sm font-bold text-slate-950 shadow-md shadow-amber-950/30 transition hover:bg-amber-300"
          >
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            Acceso
          </Link>
        </nav>

        {/* Botón Menú Móvil */}
        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          className="inline-flex items-center justify-center rounded-lg p-2 text-brand-100 hover:bg-white/10 hover:text-white md:hidden"
          aria-expanded={mobileOpen}
          aria-label={mobileOpen ? "Cerrar menú" : "Abrir menú"}
        >
          {mobileOpen ? (
            <X className="h-6 w-6" aria-hidden="true" />
          ) : (
            <Menu className="h-6 w-6" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Menú Móvil */}
      {mobileOpen && (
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
            <Link
              href="/admin"
              onClick={() => setMobileOpen(false)}
              className="mt-2 inline-flex items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-300"
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              Acceso
            </Link>
          </nav>
        </div>
      )}
    </header>
  );
}
