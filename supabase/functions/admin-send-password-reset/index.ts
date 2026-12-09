/**
 * Sends an email recovery link for a target app user, after confirming the
 * caller is an active administrator in the requested group.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

import {
  corsHeaders,
  jsonCorsResponse,
} from '../_shared/meetingsAi.ts';
import { createSupabaseAdminClient } from '../_shared/supabaseAdmin.ts';
import { getPasswordResetRedirect, isValidUuid } from './validation.ts';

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

  if (req.method !== 'POST') {
    return jsonCorsResponse({ ok: false, error: 'Method Not Allowed' }, 405);
  }

  const jwt = extractBearerToken(req);
  if (!jwt) {
    return jsonCorsResponse(
      { ok: false, error: 'Cabecera Authorization Bearer requerida.' },
      401,
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonCorsResponse({ ok: false, error: 'Payload JSON inválido.' }, 400);
  }

  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return jsonCorsResponse({ ok: false, error: 'Payload JSON inválido.' }, 400);
  }

  const payload = body as Record<string, unknown>;
  const groupId = typeof payload.groupId === 'string' ? payload.groupId.trim() : '';
  const userId = typeof payload.userId === 'string' ? payload.userId.trim() : '';
  const redirectTo = getPasswordResetRedirect(payload.redirectTo);

  if (!isValidUuid(groupId)) {
    return jsonCorsResponse({ ok: false, error: 'groupId debe ser un UUID válido.' }, 400);
  }
  if (!isValidUuid(userId)) {
    return jsonCorsResponse({ ok: false, error: 'userId debe ser un UUID válido.' }, 400);
  }
  if (!redirectTo) {
    return jsonCorsResponse(
      {
        ok: false,
        error: 'redirectTo debe ser una URL absoluta HTTP(S) con la ruta /reset-password.',
      },
      400,
    );
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim() ?? '';
  const anonKey =
    Deno.env.get('SUPABASE_ANON_KEY')?.trim() ||
    Deno.env.get('SUPABASE_PUBLISHABLE_KEY')?.trim() ||
    '';
  const adminKey =
    Deno.env.get('SUPABASE_SECRET_KEY')?.trim() ||
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim() ||
    '';
  if (!supabaseUrl || !anonKey || !adminKey) {
    return jsonCorsResponse(
      { ok: false, error: 'Configuración de Supabase incompleta (URL o claves requeridas).' },
      500,
    );
  }

  try {
    const supabaseAdmin = createSupabaseAdminClient();
    const {
      data: { user: caller },
      error: authError,
    } = await supabaseAdmin.auth.getUser(jwt);

    if (authError || !caller) {
      return jsonCorsResponse({ ok: false, error: 'Token de sesión inválido o expirado.' }, 401);
    }

    const { data: callerMembership, error: callerMembershipError } = await supabaseAdmin
      .from('memberships')
      .select('id')
      .eq('group_id', groupId)
      .eq('user_id', caller.id)
      .eq('estado', 'activo')
      .in('rol', ['admin', 'presidente'])
      .maybeSingle();

    if (callerMembershipError) {
      return jsonCorsResponse({ ok: false, error: 'Error al validar permisos del administrador.' }, 500);
    }
    if (!callerMembership) {
      return jsonCorsResponse(
        { ok: false, error: 'Acceso denegado: se requiere admin o presidente activo del grupo.' },
        403,
      );
    }

    const { data: targetMembership, error: targetMembershipError } = await supabaseAdmin
      .from('memberships')
      .select('id')
      .eq('group_id', groupId)
      .eq('user_id', userId)
      .maybeSingle();

    if (targetMembershipError) {
      return jsonCorsResponse({ ok: false, error: 'Error al validar la membresía del usuario.' }, 500);
    }
    if (!targetMembership) {
      return jsonCorsResponse(
        { ok: false, error: 'El usuario no tiene una membresía en el grupo indicado.' },
        404,
      );
    }

    const { data: targetAuthResult, error: targetAuthError } =
      await supabaseAdmin.auth.admin.getUserById(userId);
    if (targetAuthError) {
      return jsonCorsResponse({ ok: false, error: 'Error al consultar la cuenta del usuario.' }, 500);
    }

    if (!targetAuthResult.user) {
      return jsonCorsResponse({ ok: false, error: 'Cuenta de usuario no encontrada.' }, 404);
    }

    const targetEmail = targetAuthResult.user.email?.trim();
    if (!targetEmail) {
      return jsonCorsResponse(
        { ok: false, error: 'La cuenta del usuario no tiene un correo electrónico recuperable.' },
        422,
      );
    }

    const supabasePublic = createClient(supabaseUrl, anonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    let recoveryFailed: boolean;
    try {
      const { error } = await supabasePublic.auth.resetPasswordForEmail(targetEmail, {
        redirectTo,
      });
      recoveryFailed = Boolean(error);
    } catch {
      return jsonCorsResponse({ ok: false, error: 'No se pudo enviar el enlace de recuperación.' }, 502);
    }

    if (recoveryFailed) {
      return jsonCorsResponse({ ok: false, error: 'No se pudo enviar el enlace de recuperación.' }, 502);
    }

    return jsonCorsResponse({
      ok: true,
      message: 'Se envió el enlace de recuperación al correo asociado a la cuenta.',
    });
  } catch {
    return jsonCorsResponse({ ok: false, error: 'Error interno al procesar la recuperación.' }, 500);
  }
});
