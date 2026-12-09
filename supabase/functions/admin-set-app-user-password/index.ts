import { corsHeaders, jsonCorsResponse } from '../_shared/meetingsAi.ts';
import { createSupabaseAdminClient } from '../_shared/supabaseAdmin.ts';
import { isValidPassword, isValidUuid } from './validation.ts';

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
  const password = payload.password;

  if (!isValidUuid(groupId)) {
    return jsonCorsResponse({ ok: false, error: 'groupId debe ser un UUID válido.' }, 400);
  }
  if (!isValidUuid(userId)) {
    return jsonCorsResponse({ ok: false, error: 'userId debe ser un UUID válido.' }, 400);
  }
  if (!isValidPassword(password)) {
    return jsonCorsResponse(
      { ok: false, error: 'La contraseña debe tener al menos 8 caracteres.' },
      400,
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
      .eq('estado', 'activo')
      .maybeSingle();

    if (targetMembershipError) {
      return jsonCorsResponse({ ok: false, error: 'Error al validar la membresía del usuario.' }, 500);
    }
    if (!targetMembership) {
      return jsonCorsResponse(
        { ok: false, error: 'No se encontró un usuario activo en el grupo indicado.' },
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

    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(userId, {
      password,
    });
    if (updateError) {
      return jsonCorsResponse(
        { ok: false, error: 'No se pudo actualizar la contraseña. Verifica la política de seguridad.' },
        422,
      );
    }

    return jsonCorsResponse({
      ok: true,
      message: 'Contraseña actualizada sin enviar notificaciones.',
    });
  } catch {
    return jsonCorsResponse({ ok: false, error: 'Error interno al actualizar la contraseña.' }, 500);
  }
});
