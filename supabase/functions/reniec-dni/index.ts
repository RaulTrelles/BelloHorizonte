import { corsHeaders, jsonCorsResponse } from '../_shared/meetingsAi.ts';
import { createSupabaseAdminClient } from '../_shared/supabaseAdmin.ts';

function extractBearerToken(req: Request): string | null {
  const header = req.headers.get('authorization') ?? req.headers.get('Authorization');
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 200, headers: corsHeaders });
  }

  if (req.method !== 'POST' && req.method !== 'GET') {
    return jsonCorsResponse({ found: false, error: 'Method Not Allowed' }, 405);
  }

  const jwt = extractBearerToken(req);
  if (!jwt) {
    return jsonCorsResponse(
      { found: false, error: 'Se requiere sesión autenticada.' },
      401,
    );
  }

  const supabase = createSupabaseAdminClient();
  const { data: userData, error: userErr } = await supabase.auth.getUser(jwt);
  if (userErr || !userData?.user) {
    return jsonCorsResponse(
      { found: false, error: 'Sesión inválida o expirada.' },
      401,
    );
  }

  let rawNumero = '';
  if (req.method === 'GET') {
    rawNumero = new URL(req.url).searchParams.get('numero') ?? '';
  } else {
    try {
      const body = (await req.json()) as Record<string, unknown>;
      rawNumero = typeof body?.numero === 'string' ? body.numero : '';
    } catch {
      return jsonCorsResponse({ found: false, error: 'Payload JSON inválido.' }, 400);
    }
  }

  const cleanDni = rawNumero.replace(/\D/g, '');
  if (!/^\d{8}$/.test(cleanDni)) {
    return jsonCorsResponse(
      { found: false, error: 'El DNI debe tener exactamente 8 dígitos.' },
      400,
    );
  }

  const apiKey = Deno.env.get('API_KEY_APIS_NET_PE') ?? '';
  if (!apiKey) {
    return jsonCorsResponse(
      {
        found: false,
        error: 'API RENIEC no configurada en Supabase (falta API_KEY_APIS_NET_PE).',
      },
      503,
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
          Accept: 'application/json',
        },
        signal: controller.signal,
      },
    );
    clearTimeout(timer);

    if (!dniResp.ok) {
      return jsonCorsResponse({
        found: false,
        dni: cleanDni,
        error: 'DNI no encontrado en RENIEC.',
      });
    }

    const data = (await dniResp.json()) as {
      nombreCompleto?: string;
      nombres?: string;
      apellidoPaterno?: string;
      apellidoMaterno?: string;
    };

    const apellidoPaterno = (data.apellidoPaterno ?? '').trim();
    const apellidoMaterno = (data.apellidoMaterno ?? '').trim();
    const nombres = (data.nombres ?? '').trim();
    const apellidosNombres =
      `${apellidoPaterno} ${apellidoMaterno} ${nombres}`.replace(/\s+/g, ' ').trim() ||
      (data.nombreCompleto ?? '').trim();

    if (!apellidosNombres) {
      return jsonCorsResponse({ found: false, dni: cleanDni, error: 'DNI no encontrado en RENIEC.' });
    }

    return jsonCorsResponse({
      found: true,
      dni: cleanDni,
      apellidosNombres,
      nombreCompleto: (data.nombreCompleto ?? apellidosNombres).trim(),
      nombres,
      apellidoPaterno,
      apellidoMaterno,
      source: 'RENIEC_API',
    });
  } catch {
    return jsonCorsResponse(
      { found: false, error: 'Tiempo de espera agotado consultando RENIEC.' },
      504,
    );
  }
});
