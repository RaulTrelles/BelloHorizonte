"use client";

import {
  Smartphone,
  Volume2,
  BellRing,
  ShieldCheck,
} from "lucide-react";

export function AndroidGuideSection() {
  return (
    <section
      id="app-android"
      aria-labelledby="app-android-heading"
      className="mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:px-8"
    >
      <div className="mb-10 max-w-3xl">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-100 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-brand-800">
          <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
          App Móvil Android · Alarma Vecinal
        </span>
        <h2
          id="app-android-heading"
          className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl"
        >
          Botón de Pánico Comunitario (&ldquo;Robo en la cuadra&rdquo;)
        </h2>
        <p className="mt-3 text-base leading-relaxed text-slate-600">
          Al mantener pulsado el botón <strong>ALERTA</strong> por 2 segundos y
          confirmar, todos los vecinos activos reciben una sirena fuerte por el
          altavoz del celular (canal de alarma), incluso si el timbre está en
          silencio o la pantalla bloqueada.
        </p>
      </div>

      {/* Características clave */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <Volume2 className="h-6 w-6 text-red-600" aria-hidden="true" />
          <h3 className="mt-3 font-semibold text-slate-900">
            Sirena por altavoz (STREAM_ALARM)
          </h3>
          <p className="mt-1 text-sm text-slate-600">
            Reproduce la sirena al máximo volumen de alarma y restaura tu
            volumen original al confirmar &ldquo;Estoy enterado&rdquo;.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <ShieldCheck className="h-6 w-6 text-brand-700" aria-hidden="true" />
          <h3 className="mt-3 font-semibold text-slate-900">
            Anti-abuso y sin anonimato
          </h3>
          <p className="mt-1 text-sm text-slate-600">
            Requiere mantener 2 s + confirmación, límite de 1 alerta cada 2 min
            y siempre muestra el nombre del vecino que activó la alerta.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <BellRing className="h-6 w-6 text-amber-600" aria-hidden="true" />
          <h3 className="mt-3 font-semibold text-slate-900">
            Confirmación y cierre en vivo
          </h3>
          <p className="mt-1 text-sm text-slate-600">
            Los vecinos confirman recepción (&ldquo;Estoy enterado&rdquo;) y el
            emisor o admin puede detener todas las sirenas si se resuelve.
          </p>
        </div>
      </div>
    </section>
  );
}
