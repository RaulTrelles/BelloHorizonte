import Link from "next/link";
import {
  MapPin,
  ShieldAlert,
  ArrowRight,
  PhoneCall,
  FileCheck2,
  Sparkles,
  CheckCircle2,
  Smartphone,
} from "lucide-react";
import { createSupabasePublicClient } from "@/lib/supabase";
import { DEFAULT_ASSOCIATION_INFO } from "@/lib/defaults";
import type {
  AssociationInfoRow,
  EmergencyPhone,
} from "@/types/database";
import { EmergencyBar } from "@/components/EmergencyBar";
import { AndroidGuideSection } from "@/components/AndroidGuideSection";

export const dynamic = "force-dynamic";

function parseEmergencyPhones(raw: unknown): EmergencyPhone[] {
  if (!Array.isArray(raw)) return DEFAULT_ASSOCIATION_INFO.telefonos_emergencia;
  const parsed = raw.filter(
    (item): item is EmergencyPhone =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as EmergencyPhone).nombre === "string" &&
      typeof (item as EmergencyPhone).numero === "string"
  );
  return parsed.length > 0
    ? parsed
    : DEFAULT_ASSOCIATION_INFO.telefonos_emergencia;
}

async function loadPublicPortalData(): Promise<{
  info: AssociationInfoRow;
}> {
  const supabase = createSupabasePublicClient();
  if (!supabase) {
    return { info: DEFAULT_ASSOCIATION_INFO };
  }

  try {
    const infoRes = await supabase
      .from("association_info")
      .select(
        "id, group_id, titulo, descripcion, direccion, telefonos_emergencia, directiva, politica_privacidad_url, updated_at"
      )
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const info: AssociationInfoRow = infoRes.data
      ? {
          id: infoRes.data.id,
          group_id: infoRes.data.group_id,
          titulo: infoRes.data.titulo || DEFAULT_ASSOCIATION_INFO.titulo,
          descripcion:
            infoRes.data.descripcion || DEFAULT_ASSOCIATION_INFO.descripcion,
          direccion:
            infoRes.data.direccion || DEFAULT_ASSOCIATION_INFO.direccion,
          telefonos_emergencia: parseEmergencyPhones(
            infoRes.data.telefonos_emergencia
          ),
          directiva: DEFAULT_ASSOCIATION_INFO.directiva,
          politica_privacidad_url:
            infoRes.data.politica_privacidad_url || "/privacidad",
          updated_at: infoRes.data.updated_at,
        }
      : DEFAULT_ASSOCIATION_INFO;

    return { info };
  } catch {
    return { info: DEFAULT_ASSOCIATION_INFO };
  }
}

export default async function HomePage() {
  const { info } = await loadPublicPortalData();

  return (
    <div>
      {/* Hero Comercial e Inspirador con Glassmorphism y Foto Oficial de la App */}
      <section className="relative flex items-center overflow-hidden bg-gradient-to-br from-slate-950 via-brand-950 to-brand-900 text-white lg:min-h-[calc(100vh-4rem)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 right-0 h-96 w-96 rounded-full bg-amber-400/20 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-16 h-96 w-96 rounded-full bg-sky-400/20 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 h-72 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand-400/10 blur-3xl"
        />

        <div className="relative mx-auto w-full max-w-[1680px] px-4 py-5 sm:px-6 sm:py-6 lg:px-10 lg:py-4">
          <div className="grid items-center gap-6 lg:grid-cols-12 lg:gap-10">
            {/* Columna izquierda (abajo en móvil, izquierda en escritorio): Mensaje comercial e inspirador */}
            <div className="order-2 rounded-3xl border border-white/15 bg-white/[0.06] p-6 shadow-2xl shadow-black/30 backdrop-blur-xl sm:p-8 lg:order-1 lg:col-span-8 lg:p-9">
              <div className="inline-flex items-center gap-2 rounded-full border border-amber-300/35 bg-amber-400/15 px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-amber-200 backdrop-blur-md">
                <Sparkles className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                Un mejor horizonte, juntos · {info.titulo}
              </div>

              <h1 className="mt-4 text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl lg:text-5xl">
                Tu comunidad{" "}
                <span className="bg-gradient-to-r from-amber-200 via-amber-300 to-sky-200 bg-clip-text text-transparent">
                  segura, unida y transparente
                </span>{" "}
                en todo momento
              </h1>

              <p className="mt-3 max-w-2xl text-sm leading-relaxed text-brand-100/95 sm:text-base">
                {info.descripcion}
              </p>

              {info.direccion && (
                <p className="mt-2.5 inline-flex items-center gap-2 text-xs font-medium text-brand-200 sm:text-sm">
                  <MapPin className="h-4 w-4 text-amber-300" aria-hidden="true" />
                  {info.direccion}
                </p>
              )}

              {/* Beneficios clave */}
              <div className="mt-5 grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border border-white/15 bg-white/[0.07] p-3.5 shadow-lg shadow-black/20 backdrop-blur-lg transition hover:border-white/25 hover:bg-white/[0.11]">
                  <p className="flex items-center gap-1.5 text-xs font-bold text-red-300">
                    <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                    Alerta en 1 toque
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-brand-100/90">
                    Sirena fuerte por altavoz en celulares vecinos incluso en silencio.
                  </p>
                </div>
                <div className="rounded-2xl border border-white/15 bg-white/[0.07] p-3.5 shadow-lg shadow-black/20 backdrop-blur-lg transition hover:border-white/25 hover:bg-white/[0.11]">
                  <p className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    Cuentas claras
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-brand-100/90">
                    Cuotas, conceptos, recibos y estado de cuenta individual al día.
                  </p>
                </div>
                <div className="rounded-2xl border border-white/15 bg-white/[0.07] p-3.5 shadow-lg shadow-black/20 backdrop-blur-lg transition hover:border-white/25 hover:bg-white/[0.11]">
                  <p className="flex items-center gap-1.5 text-xs font-bold text-sky-300">
                    <Smartphone className="h-4 w-4" aria-hidden="true" />
                    Asambleas y Actas
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-brand-100/90">
                    Asistencia, acuerdos y actas oficiales verificables en PDF.
                  </p>
                </div>
              </div>

              {/* CTAs principales */}
              <div className="mt-5 flex flex-wrap gap-3">
                <Link
                  href="/admin"
                  className="inline-flex items-center gap-2 rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-amber-950/30 transition hover:bg-amber-300"
                >
                  Ingresar al Portal Vecinal
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <a
                  href="/downloads/bello-horizonte.apk"
                  download="bello-horizonte.apk"
                  className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/15 px-5 py-2.5 text-sm font-semibold text-white shadow backdrop-blur-md transition hover:bg-white/25"
                >
                  Instalar App Android
                </a>
                <a
                  href="#emergencias"
                  className="inline-flex items-center gap-2 rounded-xl border border-red-400/50 bg-red-600/85 px-4 py-2.5 text-sm font-semibold text-white backdrop-blur-md transition hover:bg-red-600"
                >
                  <PhoneCall className="h-4 w-4" aria-hidden="true" />
                  Emergencias
                </a>
              </div>

              <div className="mt-4">
                <Link
                  href="/privacidad"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-200 transition hover:text-white"
                >
                  <FileCheck2 className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                  Protegido bajo Ley N.° 29733 · Ver Política de Privacidad →
                </Link>
              </div>
            </div>

            {/* Columna derecha (arriba en móvil, derecha en escritorio): Foto oficial de la App en marco Glassmorphism */}
            <div className="order-1 flex flex-col items-center pb-4 lg:order-2 lg:col-span-4 lg:pb-0">
              <div className="relative w-full max-w-[270px] sm:max-w-[300px] xl:max-w-[325px]">
                {/* Marco visual Glassmorphism del teléfono */}
                <div className="rounded-[2.4rem] border border-white/25 bg-white/[0.08] p-2 shadow-2xl shadow-black/60 backdrop-blur-2xl">
                  <div className="overflow-hidden rounded-[1.95rem] border border-white/15 bg-slate-900">
                    <img
                      src="/images/hero-bello-horizonte.png"
                      alt="App Oficial Asociación Bello Horizonte — Un mejor horizonte, juntos"
                      className="h-auto w-full object-cover"
                    />
                  </div>
                </div>

                {/* Badge flotante Glassmorphism con el ícono oficial de la app */}
                <div className="absolute -bottom-3 -left-3 flex items-center gap-3 rounded-2xl border border-white/25 bg-slate-900/70 p-2.5 shadow-xl backdrop-blur-xl">
                  <img
                    src="/images/app-icon.png"
                    alt="Ícono Bello Horizonte"
                    className="h-10 w-10 rounded-xl shadow"
                  />
                  <div>
                    <p className="text-xs font-extrabold text-white">
                      App Bello Horizonte
                    </p>
                    <p className="text-[11px] font-medium text-amber-300">
                      Alarma · Comunicados · Actas
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Números de Emergencia */}
      <EmergencyBar phones={info.telefonos_emergencia} />

      {/* Guía de App Android */}
      <AndroidGuideSection />
    </div>
  );
}
