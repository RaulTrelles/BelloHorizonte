import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const rawNumero = req.nextUrl.searchParams.get("numero") ?? "";
  const cleanDni = rawNumero.replace(/\D/g, "");

  if (!/^\d{8}$/.test(cleanDni)) {
    return NextResponse.json(
      { found: false, error: "El DNI debe tener exactamente 8 dígitos." },
      { status: 400 }
    );
  }

  // Verificar sesión autenticada en Supabase (evita abuso público de cuota RENIEC)
  const authHeader = req.headers.get("authorization") ?? "";
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!authHeader.startsWith("Bearer ") || !supabaseUrl || !supabaseAnonKey) {
    return NextResponse.json(
      { found: false, error: "Se requiere sesión autenticada." },
      { status: 401 }
    );
  }

  try {
    const authRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        apikey: supabaseAnonKey,
        Authorization: authHeader,
      },
      cache: "no-store",
    });
    if (!authRes.ok) {
      return NextResponse.json(
        { found: false, error: "Sesión inválida o expirada." },
        { status: 401 }
      );
    }
  } catch {
    return NextResponse.json(
      { found: false, error: "No se pudo verificar la sesión." },
      { status: 500 }
    );
  }

  const apiKey = process.env.API_KEY_APIS_NET_PE;
  if (!apiKey) {
    return NextResponse.json(
      {
        found: false,
        error:
          "API RENIEC no configurada en el servidor (falta API_KEY_APIS_NET_PE).",
      },
      { status: 503 }
    );
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);

    const dniResp = await fetch(
      `https://api.apis.net.pe/v2/reniec/dni?numero=${cleanDni}`,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
        signal: controller.signal,
        cache: "no-store",
      }
    );
    clearTimeout(timer);

    if (!dniResp.ok) {
      return NextResponse.json({
        found: false,
        dni: cleanDni,
        error: "DNI no encontrado en RENIEC.",
      });
    }

    const data = (await dniResp.json()) as {
      nombreCompleto?: string;
      nombres?: string;
      apellidoPaterno?: string;
      apellidoMaterno?: string;
    };

    const apellidoPaterno = (data.apellidoPaterno ?? "").trim();
    const apellidoMaterno = (data.apellidoMaterno ?? "").trim();
    const nombres = (data.nombres ?? "").trim();
    const apellidosNombres =
      `${apellidoPaterno} ${apellidoMaterno} ${nombres}`.replace(/\s+/g, " ").trim() ||
      (data.nombreCompleto ?? "").trim();

    if (!apellidosNombres) {
      return NextResponse.json({ found: false, dni: cleanDni });
    }

    return NextResponse.json({
      found: true,
      dni: cleanDni,
      apellidosNombres,
      nombreCompleto: (data.nombreCompleto ?? apellidosNombres).trim(),
      nombres,
      apellidoPaterno,
      apellidoMaterno,
      source: "RENIEC_API",
    });
  } catch {
    return NextResponse.json(
      { found: false, error: "Tiempo de espera agotado consultando RENIEC." },
      { status: 504 }
    );
  }
}
