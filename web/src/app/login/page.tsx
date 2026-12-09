"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ShieldAlert,
  Mail,
  Lock,
  User,
  Loader2,
  AlertCircle,
  CheckCircle2,
  ArrowLeft,
  Eye,
  EyeOff,
  Sparkles,
} from "lucide-react";
import {
  getSupabaseBrowserClient,
  isSupabaseConfigured,
} from "@/lib/supabase";

type AuthMode = "login" | "register";

function getSafeRedirect(raw: string | null): string {
  if (
    !raw ||
    !raw.startsWith("/") ||
    raw.startsWith("//") ||
    raw.includes("\\")
  ) {
    return "/admin";
  }
  return raw;
}

function LoginFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectTo = getSafeRedirect(searchParams.get("redirect"));

  const [mode, setMode] = useState<AuthMode>("login");
  const [dni, setDni] = useState("");
  const [nombre, setNombre] = useState("");
  const [telefono, setTelefono] = useState("+51 ");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [consentimiento, setConsentimiento] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const configured = isSupabaseConfigured();

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    supabase.auth.getSession().then(({ data }) => {
      if (data.session) {
        router.replace(redirectTo);
      }
    });
  }, [router, redirectTo]);

  async function handleGoogleSignIn() {
    setErrorMsg(null);
    setInfoMsg(null);

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg(
        "Supabase no está configurado. Define NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY."
      );
      return;
    }

    setGoogleLoading(true);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}${redirectTo}`,
        },
      });

      if (error) {
        setErrorMsg(
          error.message || "No se pudo iniciar sesión con Google."
        );
        setGoogleLoading(false);
      }
    } catch {
      setErrorMsg("Ocurrió un error inesperado al iniciar sesión con Google.");
      setGoogleLoading(false);
    }
  }

  async function handlePasswordResetRequest() {
    setErrorMsg(null);
    setInfoMsg(null);

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg(
        "Supabase no está configurado. Define NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY."
      );
      return;
    }

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setErrorMsg("Ingresa tu correo electrónico para recibir el enlace.");
      return;
    }

    setResetLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) throw error;
      setInfoMsg(
        "Si el correo está registrado, recibirás un enlace para restablecer tu contraseña."
      );
    } catch (error) {
      setErrorMsg(
        error instanceof Error
          ? error.message
          : "No se pudo enviar el enlace de recuperación."
      );
    } finally {
      setResetLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg(
        "Supabase no está configurado. Define NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY."
      );
      return;
    }

    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setErrorMsg("Ingresa tu correo electrónico y contraseña.");
      return;
    }

    if (mode === "register") {
      const cleanDni = dni.replace(/\D/g, "");
      if (cleanDni.length !== 8) {
        setErrorMsg("Ingresa tu número de DNI válido (8 dígitos) para relacionarte con el padrón.");
        return;
      }
      if (!nombre.trim()) {
        setErrorMsg("Ingresa tu nombre completo.");
        return;
      }
      const cleanPhone = telefono.replace(/\D/g, "");
      if (cleanPhone.length < 9) {
        setErrorMsg("Ingresa tu número de celular válido (Perú +51).");
        return;
      }
      if (password.length < 8) {
        setErrorMsg("La contraseña debe tener al menos 8 caracteres.");
        return;
      }
      if (!consentimiento) {
        setErrorMsg(
          "Debes aceptar la Política de Privacidad (Ley 29733) para registrarte."
        );
        return;
      }
    }

    setLoading(true);
    try {
      if (mode === "login") {
        const { error } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });

        if (error) {
          setErrorMsg(
            error.message === "Invalid login credentials"
              ? "Correo o contraseña incorrectos."
              : error.message
          );
          return;
        }

        router.replace(redirectTo);
        router.refresh();
      } else {
        const cleanDni = dni.replace(/\D/g, "");
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            data: {
              nombre: nombre.trim(),
              dni: cleanDni,
              telefono: telefono.trim(),
            },
          },
        });

        if (error) {
          setErrorMsg(error.message);
          return;
        }

        if (data.session) {
          // Registrar solicitud con DNI + celular + correo (queda pendiente hasta que apruebe directiva)
          const { data: reqData, error: reqErr } = await supabase.rpc(
            "request_membership_with_dni",
            {
              p_dni: cleanDni,
              p_nombre: nombre.trim(),
              p_telefono: telefono.trim(),
              p_correo: cleanEmail,
            }
          );

          if (reqErr) {
            setErrorMsg(reqErr.message);
            return;
          }

          const res = reqData as {
            found_in_roster?: boolean;
            roster_name?: string | null;
            estado?: string;
          } | null;

          if (res?.estado === "activo") {
            router.replace(redirectTo);
            router.refresh();
            return;
          }

          setInfoMsg(
            res?.found_in_roster
              ? `Solicitud enviada (${res.roster_name ?? nombre.trim()} — DNI encontrado en el Padrón Oficial). Quedarás activo y vinculado a tus cuotas en cuanto la Presidenta, Tesorera, Fiscal, Vocal o Administrador apruebe tu registro.`
              : "Solicitud enviada con tu DNI, correo y celular. En cuanto la Presidenta, Tesorera, Fiscal, Vocal o Administrador apruebe tu registro, podrás ingresar."
          );
          await supabase.auth.signOut();
          setMode("login");
          setPassword("");
        } else {
          setInfoMsg(
            "Cuenta creada correctamente. Revisa tu correo electrónico para confirmar tu registro y luego inicia sesión."
          );
          setMode("login");
          setPassword("");
        }
      }
    } catch {
      setErrorMsg("Ocurrió un error inesperado al conectar con autenticación.");
    } finally {
      setLoading(false);
    }
  }

  return (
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
        className="pointer-events-none absolute left-1/2 top-1/2 h-80 w-80 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand-400/15 blur-3xl"
      />

      <div className="relative mx-auto w-full max-w-6xl px-4 py-4 sm:px-6 sm:py-6 lg:px-8">
        <div className="mb-4 flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.07] px-3.5 py-1.5 text-xs font-medium text-brand-100 backdrop-blur-md transition hover:border-amber-300/40 hover:bg-white/[0.12] hover:text-amber-200"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Volver al Portal
          </Link>
        </div>

        <div className="grid items-center gap-6 lg:grid-cols-12 lg:gap-10">
          {/* Columna visual: Imagen oficial de Bello Horizonte con Glassmorphism */}
          <div className="order-1 lg:col-span-5">
            {/* Vista compacta en móvil */}
            <div className="relative overflow-hidden rounded-2xl border border-white/20 bg-white/[0.08] p-1.5 shadow-2xl shadow-black/50 backdrop-blur-xl lg:hidden">
              <div className="relative overflow-hidden rounded-xl">
                <img
                  src="/images/hero-bello-horizonte.png"
                  alt="Asociación Bello Horizonte — Un mejor horizonte, juntos"
                  className="h-36 w-full object-cover object-center"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/35 to-transparent" />
                <div className="absolute bottom-2.5 left-3 right-3 flex items-center gap-3">
                  <img
                    src="/images/app-icon.png"
                    alt="Ícono Bello Horizonte"
                    className="h-9 w-9 rounded-xl border border-white/25 shadow"
                  />
                  <div>
                    <p className="text-xs font-extrabold text-white">
                      Portal Vecinal Bello Horizonte
                    </p>
                    <p className="text-[11px] font-medium text-amber-300">
                      Un mejor horizonte, juntos
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Vista destacada en escritorio */}
            <div className="hidden flex-col items-center lg:flex">
              <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-amber-300/35 bg-amber-400/15 px-3.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-amber-200 backdrop-blur-md">
                <Sparkles className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                Portal Seguro · Ley N.° 29733
              </div>

              <div className="relative w-full max-w-[265px] pb-3">
                <div className="rounded-[2.3rem] border border-white/25 bg-white/[0.08] p-2 shadow-2xl shadow-black/60 backdrop-blur-2xl">
                  <div className="overflow-hidden rounded-[1.85rem] border border-white/15 bg-slate-900">
                    <img
                      src="/images/hero-bello-horizonte.png"
                      alt="Asociación Bello Horizonte — Un mejor horizonte, juntos"
                      className="h-auto w-full object-cover"
                    />
                  </div>
                </div>

                <div className="absolute bottom-0 -left-4 flex items-center gap-2.5 rounded-2xl border border-white/25 bg-slate-900/70 p-2.5 shadow-xl backdrop-blur-xl">
                  <img
                    src="/images/app-icon.png"
                    alt="Ícono Bello Horizonte"
                    className="h-10 w-10 rounded-xl shadow"
                  />
                  <div>
                    <p className="text-xs font-extrabold text-white">
                      Portal Bello Horizonte
                    </p>
                    <p className="text-[11px] font-medium text-amber-300">
                      Alarma · Finanzas · Actas
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Columna de formulario Glassmorphism */}
          <div className="order-2 mx-auto w-full max-w-lg lg:col-span-7">
            <div className="rounded-3xl border border-white/20 bg-white/[0.08] p-5 text-white shadow-2xl shadow-black/50 backdrop-blur-2xl sm:p-6">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-300/35 bg-amber-400/15 text-amber-300 shadow-md backdrop-blur-md">
                  <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <h1 className="text-lg font-bold text-white sm:text-xl">
                    {mode === "login" ? "Iniciar Sesión" : "Crear Cuenta"}
                  </h1>
                  <p className="text-xs text-brand-100/80">
                    Asociación Bello Horizonte · Acceso Directiva y Vecinos
                  </p>
                </div>
              </div>

              {/* Selector de modo */}
              <div className="mt-4 grid grid-cols-2 rounded-xl border border-white/15 bg-white/[0.06] p-1 backdrop-blur-md">
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    setErrorMsg(null);
                  }}
                  className={`rounded-lg py-1.5 text-sm font-semibold transition ${
                    mode === "login"
                      ? "bg-amber-400 text-slate-950 shadow-sm"
                      : "text-brand-100 hover:text-white"
                  }`}
                >
                  Ingresar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("register");
                    setErrorMsg(null);
                  }}
                  className={`rounded-lg py-1.5 text-sm font-semibold transition ${
                    mode === "register"
                      ? "bg-amber-400 text-slate-950 shadow-sm"
                      : "text-brand-100 hover:text-white"
                  }`}
                >
                  Registrarse
                </button>
              </div>

        {!configured && (
          <div className="mt-4 rounded-xl border border-amber-300/30 bg-amber-400/15 p-3 text-xs text-amber-100 backdrop-blur-md">
            <strong>Configuración pendiente:</strong> Define{" "}
            <code>NEXT_PUBLIC_SUPABASE_URL</code> y{" "}
            <code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> en{" "}
            <code>web/.env.local</code>.
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-xl border border-red-400/35 bg-red-500/20 p-3 text-xs text-red-100 backdrop-blur-md sm:text-sm"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-red-300"
              aria-hidden="true"
            />
            <span>{errorMsg}</span>
          </div>
        )}

        {infoMsg && (
          <div
            role="status"
            className="mt-4 flex items-start gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/20 p-3 text-xs text-emerald-100 backdrop-blur-md sm:text-sm"
          >
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300"
              aria-hidden="true"
            />
            <span>{infoMsg}</span>
          </div>
        )}

        {/* Botón Google OAuth */}
        <div className="mt-4">
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={googleLoading || loading || !configured}
            className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-white/25 bg-white/15 px-4 py-2 text-sm font-semibold text-white shadow-sm backdrop-blur-md transition hover:bg-white/25 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {googleLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Conectando con Google...
              </>
            ) : (
              <>
                <svg
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path
                    fill="#4285F4"
                    d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.09A12 12 0 0 0 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.29 14.29A7.2 7.2 0 0 1 4.91 12c0-.79.14-1.56.38-2.29V6.62H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l4-3.09z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l4 3.09c.94-2.84 3.59-4.95 6.71-4.95z"
                  />
                </svg>
                Continuar con Google
              </>
            )}
          </button>

          <div className="relative my-3.5">
            <div className="absolute inset-0 flex items-center" aria-hidden="true">
              <div className="w-full border-t border-white/15" />
            </div>
            <div className="relative flex justify-center text-xs">
              <span className="rounded-full bg-slate-900/70 px-3 py-0.5 text-brand-100/80 backdrop-blur-md">
                o continúa con tu correo
              </span>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === "register" && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="dni"
                    className="block text-[11px] font-semibold uppercase tracking-wide text-brand-100"
                  >
                    DNI (8 dígitos)
                  </label>
                  <input
                    id="dni"
                    type="text"
                    inputMode="numeric"
                    maxLength={8}
                    required
                    value={dni}
                    onChange={(e) =>
                      setDni(e.target.value.replace(/\D/g, "").slice(0, 8))
                    }
                    placeholder="Ej. 48027278"
                    className="mt-1 w-full rounded-xl border border-white/15 bg-white/[0.08] px-3.5 py-2 font-mono text-sm text-white placeholder:text-slate-400 focus:border-amber-300/70 focus:bg-white/[0.12] focus:outline-none focus:ring-2 focus:ring-amber-400/25"
                  />
                </div>

                <div>
                  <label
                    htmlFor="telefono"
                    className="block text-[11px] font-semibold uppercase tracking-wide text-brand-100"
                  >
                    Celular (Perú +51)
                  </label>
                  <input
                    id="telefono"
                    type="tel"
                    required
                    value={telefono}
                    onChange={(e) => setTelefono(e.target.value)}
                    placeholder="+51 987 654 321"
                    className="mt-1 w-full rounded-xl border border-white/15 bg-white/[0.08] px-3.5 py-2 text-sm text-white placeholder:text-slate-400 focus:border-amber-300/70 focus:bg-white/[0.12] focus:outline-none focus:ring-2 focus:ring-amber-400/25"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="nombre"
                  className="block text-[11px] font-semibold uppercase tracking-wide text-brand-100"
                >
                  Nombre completo
                </label>
                <div className="relative mt-1">
                  <User
                    className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-300"
                    aria-hidden="true"
                  />
                  <input
                    id="nombre"
                    type="text"
                    required
                    value={nombre}
                    onChange={(e) => setNombre(e.target.value)}
                    placeholder="Ej. María Quispe Mendoza"
                    className="w-full rounded-xl border border-white/15 bg-white/[0.08] py-2 pl-9 pr-3.5 text-sm text-white placeholder:text-slate-400 focus:border-amber-300/70 focus:bg-white/[0.12] focus:outline-none focus:ring-2 focus:ring-amber-400/25"
                  />
                </div>
              </div>
            </>
          )}

          <div>
            <label
              htmlFor="email"
              className="block text-[11px] font-semibold uppercase tracking-wide text-brand-100"
            >
              Correo electrónico
            </label>
            <div className="relative mt-1">
              <Mail
                className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-300"
                aria-hidden="true"
              />
              <input
                id="email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="vecino@ejemplo.pe"
                className="w-full rounded-xl border border-white/15 bg-white/[0.08] py-2 pl-9 pr-3.5 text-sm text-white placeholder:text-slate-400 focus:border-amber-300/70 focus:bg-white/[0.12] focus:outline-none focus:ring-2 focus:ring-amber-400/25"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="password"
              className="block text-[11px] font-semibold uppercase tracking-wide text-brand-100"
            >
              Contraseña
            </label>
            <div className="relative mt-1">
              <Lock
                className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-300"
                aria-hidden="true"
              />
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                required
                minLength={8}
                autoComplete={
                  mode === "login" ? "current-password" : "new-password"
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-white/15 bg-white/[0.08] py-2 pl-9 pr-10 text-sm text-white placeholder:text-slate-400 focus:border-amber-300/70 focus:bg-white/[0.12] focus:outline-none focus:ring-2 focus:ring-amber-400/25"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={
                  showPassword ? "Ocultar contraseña" : "Ver contraseña"
                }
                className="absolute right-2.5 top-1.5 rounded-md p-1 text-slate-300 transition hover:text-white"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {mode === "login" && (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={resetLoading || loading || googleLoading || !configured}
                onClick={() => void handlePasswordResetRequest()}
                className="text-xs font-semibold text-amber-300 underline hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {resetLoading
                  ? "Enviando enlace..."
                  : "¿Olvidaste tu contraseña?"}
              </button>
            </div>
          )}

          {mode === "register" && (
            <label className="flex items-start gap-2.5 text-xs text-brand-100/90">
              <input
                type="checkbox"
                checked={consentimiento}
                onChange={(e) => setConsentimiento(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-white/30 bg-white/10 text-amber-400 focus:ring-amber-400"
              />
              <span>
                Acepto el tratamiento de mis datos personales conforme a la{" "}
                <Link
                  href="/privacidad"
                  className="font-semibold text-amber-300 underline hover:text-amber-200"
                >
                  Política de Privacidad (Ley N.° 29733)
                </Link>
                .
              </span>
            </label>
          )}

          <button
            type="submit"
            disabled={loading || googleLoading || !configured}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-amber-950/30 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Procesando...
              </>
            ) : mode === "login" ? (
              "Iniciar sesión"
            ) : (
              "Registrarme"
            )}
          </button>
        </form>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center bg-gradient-to-br from-slate-950 via-brand-950 to-brand-900">
          <Loader2 className="h-6 w-6 animate-spin text-amber-300" />
        </div>
      }
    >
      <LoginFormContent />
    </Suspense>
  );
}
