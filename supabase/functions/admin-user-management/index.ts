// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// SUPABASE EDGE FUNCTION ENTRYPOINT: admin-user-management (FASE P1.3B.1)
// ============================================================================
// - Ejecuta exclusivamente en el runtime Deno de Supabase Edge Functions.
// - Consume SUPABASE_URL, SUPABASE_ANON_KEY y SUPABASE_SERVICE_ROLE_KEY
//   únicamente desde Deno.env (cero secretos en frontend ni en VITE_*).
// - Revocación global compatible con GoTrueAdminApi.signOut(jwt, 'global').
// - ESTADO: PREPARADA LOCALMENTE — NO DESPLEGAR REMOTAMENTE SIN AUTORIZACIÓN.
// ============================================================================

import { createClient } from 'npm:@supabase/supabase-js@2.49.4';
import {
  DEFAULT_ALLOWED_CORS_ORIGINS,
  SlidingWindowRateLimiter,
  handleAdminUserManagementRequest,
  type AdminUserDbPort,
  type AuthAdminPort,
  type AuthAdminUserRecord,
  type DbRoleRow,
  type DbStaffProfileRow,
  type DbStudentRow,
  type DbTeacherRow,
  type IdempotencyClaimOutcome,
  type PendingAuthReconciliationItem,
  type RemoteUserAuditEvent,
} from './core.ts';

const USER_AUDIT_ACTIONS = [
  'BOOTSTRAP_CUENTA_INICIAL',
  'USER_ACCOUNT_CREATED',
  'USER_PROFILE_LINKED',
  'USER_ACCOUNT_UPDATED',
  'USER_ROLE_CHANGED',
  'USER_ACCOUNT_ACTIVATED',
  'USER_ACCOUNT_INACTIVATED',
  'USER_CREDENTIAL_RESET',
  'USER_RECOVERY_REQUESTED',
  'USER_LAST_ADMIN_PROTECTED',
  'USER_PRIVILEGE_ACTION_DENIED',
  'USER_PROVISIONING_COMPENSATED',
  'USER_PROVISIONING_COMPENSATION_FAILED',
  'USER_AUTH_RECONCILIATION_PENDING',
  'USER_AUTH_RECONCILIATION_COMPLETED',
  'AUTORREGISTRO_ALUMNO_REMOTO',
];

const rateLimiter = new SlidingWindowRateLimiter();

function createSupabasePorts(
  supabaseUrl: string,
  serviceRoleKey: string,
  anonKey: string
): {
  authAdmin: AuthAdminPort;
  db: AdminUserDbPort;
} {
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  const authAdmin: AuthAdminPort = {
    async getUserByToken(accessToken: string): Promise<AuthAdminUserRecord | null> {
      const { data, error } = await adminClient.auth.getUser(accessToken);
      if (error || !data.user) return null;
      return {
        id: data.user.id,
        email: data.user.email ?? '',
        email_confirmed_at: data.user.email_confirmed_at ?? null,
        banned_until: (data.user as unknown as { banned_until?: string | null }).banned_until ?? null,
        created_at: data.user.created_at,
        last_sign_in_at: data.user.last_sign_in_at ?? null,
      };
    },

    async listAllAuthUsers(): Promise<AuthAdminUserRecord[]> {
      const results: AuthAdminUserRecord[] = [];
      let page = 1;
      const perPage = 200;
      for (let guard = 0; guard < 20; guard += 1) {
        const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
        if (error) throw error;
        const batch = data.users ?? [];
        for (const u of batch) {
          results.push({
            id: u.id,
            email: u.email ?? '',
            email_confirmed_at: u.email_confirmed_at ?? null,
            banned_until: (u as unknown as { banned_until?: string | null }).banned_until ?? null,
            created_at: u.created_at,
            last_sign_in_at: u.last_sign_in_at ?? null,
          });
        }
        if (batch.length < perPage) break;
        page += 1;
      }
      return results;
    },

    async getAuthUserById(uid: string): Promise<AuthAdminUserRecord | null> {
      const { data, error } = await adminClient.auth.admin.getUserById(uid);
      if (error || !data.user) return null;
      return {
        id: data.user.id,
        email: data.user.email ?? '',
        email_confirmed_at: data.user.email_confirmed_at ?? null,
        banned_until: (data.user as unknown as { banned_until?: string | null }).banned_until ?? null,
        created_at: data.user.created_at,
        last_sign_in_at: data.user.last_sign_in_at ?? null,
      };
    },

    async findAuthUserByEmail(email: string): Promise<AuthAdminUserRecord | null> {
      const lower = email.trim().toLowerCase();
      const all = await this.listAllAuthUsers();
      return all.find((u) => u.email.trim().toLowerCase() === lower) ?? null;
    },

    async createUser(params) {
      const { data, error } = await adminClient.auth.admin.createUser({
        email: params.email,
        password: params.password,
        email_confirm: params.emailConfirm,
      });
      if (error || !data.user) throw error ?? new Error('AUTH_CREATE_FAILED');
      return {
        id: data.user.id,
        email: data.user.email ?? params.email,
        created_at: data.user.created_at,
      };
    },

    async updateUserById(uid, attrs) {
      const updatePayload: Record<string, unknown> = {};
      if (attrs.email !== undefined) updatePayload.email = attrs.email;
      if (attrs.emailConfirm !== undefined) updatePayload.email_confirm = attrs.emailConfirm;
      if (attrs.password !== undefined) updatePayload.password = attrs.password;
      if (attrs.banDuration !== undefined) updatePayload.ban_duration = attrs.banDuration;
      const { error } = await adminClient.auth.admin.updateUserById(uid, updatePayload);
      if (error) throw error;
    },

    async revokeUserRefreshTokensOfficial(params) {
      // OBS-P1.3B-04: GoTrueAdminApi.signOut(jwt, 'global') exige un JWT válido del usuario
      // objetivo (NO su UUID). Tras rotar su contraseña con updateUserById, se obtiene un
      // JWT efímero sin persistencia usando la llave pública anon y se invoca el contrato
      // oficial admin.signOut(jwt, 'global') para revocar todas las sesiones y refresh tokens.
      if (!params.knownCurrentPassword || !anonKey) {
        return { revoked: false, method: 'BAN_ENFORCED_ONLY' };
      }
      const ephemeralClient = createClient(supabaseUrl, anonKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      });
      const { data, error } = await ephemeralClient.auth.signInWithPassword({
        email: params.email,
        password: params.knownCurrentPassword,
      });
      const targetJwt = data.session?.access_token;
      if (error || !targetJwt) {
        return { revoked: false, method: 'BAN_ENFORCED_ONLY' };
      }
      const { error: signOutErr } = await adminClient.auth.admin.signOut(targetJwt, 'global');
      if (signOutErr) {
        return { revoked: false, method: 'BAN_ENFORCED_ONLY' };
      }
      return { revoked: true, method: 'ADMIN_SIGNOUT_GLOBAL' };
    },

    async deleteUser(uid: string) {
      const { error } = await adminClient.auth.admin.deleteUser(uid);
      if (error) throw error;
    },

    async triggerPasswordRecovery(email: string, redirectTo: string) {
      // Usa cliente público anon para disparar el correo oficial de recuperación (sin servicios de pago)
      const publicClient = createClient(supabaseUrl, anonKey || serviceRoleKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      });
      const { error } = await publicClient.auth.resetPasswordForEmail(email, { redirectTo });
      if (error) throw error;
    },
  };

  const db: AdminUserDbPort = {
    async getRoleByAuthUserId(uid: string): Promise<DbRoleRow | null> {
      const { data, error } = await adminClient
        .from('celex_user_roles')
        .select('auth_user_id, role, student_id, teacher_id, is_active, session_invalidated_at, created_at, updated_at')
        .eq('auth_user_id', uid)
        .maybeSingle();
      if (error) throw error;
      return (data as DbRoleRow | null) ?? null;
    },

    async listAllDirectoryData() {
      const [rolesRes, staffRes, teachersRes, studentsRes, langsRes, careersRes] = await Promise.all([
        adminClient
          .from('celex_user_roles')
          .select('auth_user_id, role, student_id, teacher_id, is_active, session_invalidated_at, created_at, updated_at'),
        adminClient
          .from('celex_staff_profiles')
          .select('auth_user_id, nombre_completo, correo, telefono, rfc, cargo, area, extension, horario_atencion, origen, created_at, updated_at'),
        adminClient
          .from('profesores_celex')
          .select('id, nombre_completo, especialidad, idiomas_json, certificaciones, correo, telefono, semblanza, activo, fecha_creacion'),
        adminClient
          .from('alumnos_celex')
          .select('id, boleta, rfc, tipo_aspirante, nombre_completo, correo, telefono, carrera, semestre, turno, fecha_registro, estado_administrativo'),
        adminClient
          .from('idiomas_celex')
          .select('nombre')
          .eq('activo', true)
          .order('nombre', { ascending: true }),
        adminClient
          .from('carreras_celex')
          .select('nombre')
          .eq('activo', true)
          .order('nombre', { ascending: true }),
      ]);

      if (rolesRes.error) throw rolesRes.error;
      if (staffRes.error) throw staffRes.error;
      if (teachersRes.error) throw teachersRes.error;
      if (studentsRes.error) throw studentsRes.error;

      return {
        roles: (rolesRes.data ?? []) as DbRoleRow[],
        staffProfiles: (staffRes.data ?? []) as DbStaffProfileRow[],
        teachers: (teachersRes.data ?? []) as DbTeacherRow[],
        students: (studentsRes.data ?? []) as DbStudentRow[],
        activeLanguages: ((langsRes.data ?? []) as Array<{ nombre: string }>).map((r) => r.nombre),
        activeCareers: ((careersRes.data ?? []) as Array<{ nombre: string }>).map((r) => r.nombre),
      };
    },

    async listUserAuditEvents(limit: number): Promise<RemoteUserAuditEvent[]> {
      const { data, error } = await adminClient
        .from('bitacora_auditoria_udi')
        .select('id, timestamp, usuario, rol, accion, detalles, nivel_seguridad, origen_evento')
        .in('accion', USER_AUDIT_ACTIONS)
        .order('timestamp', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id ?? ''),
        timestamp: String(row.timestamp ?? ''),
        usuario: String(row.usuario ?? ''),
        rol: String(row.rol ?? ''),
        accion: String(row.accion ?? ''),
        detalles: String(row.detalles ?? ''),
        nivelSeguridad:
          row.nivel_seguridad === 'SUCCESS' ||
          row.nivel_seguridad === 'WARNING' ||
          row.nivel_seguridad === 'CRITICAL'
            ? row.nivel_seguridad
            : 'INFO',
        origenEvento: String(row.origen_evento ?? 'SERVER_VERIFIED'),
      }));
    },

    async listPendingReconciliations(): Promise<PendingAuthReconciliationItem[]> {
      const { data, error } = await adminClient
        .from('admin_auth_reconciliation_queue')
        .select('id, target_auth_user_id, operation, status, attempt_count, last_error_code, metadata, created_at')
        .eq('status', 'PENDING')
        .order('created_at', { ascending: true })
        .limit(50);
      if (error) throw error;
      return (data ?? []) as PendingAuthReconciliationItem[];
    },

    async findEmailOrIdentifierConflicts(params) {
      const lowerEmail = params.email.trim().toLowerCase();
      const [rolesRes, staffRes, teachersRes, studentsRes] = await Promise.all([
        adminClient.from('celex_user_roles').select('auth_user_id, student_id, teacher_id'),
        adminClient.from('celex_staff_profiles').select('auth_user_id, correo'),
        adminClient.from('profesores_celex').select('id, nombre_completo, correo'),
        adminClient.from('alumnos_celex').select('id, nombre_completo, correo, boleta, rfc'),
      ]);

      const roles = (rolesRes.data ?? []) as Array<{
        auth_user_id: string;
        student_id: string | null;
        teacher_id: string | null;
      }>;
      const linkedTeacherIds = new Set(roles.map((r) => r.teacher_id).filter(Boolean));
      const linkedStudentIds = new Set(roles.map((r) => r.student_id).filter(Boolean));

      for (const s of (staffRes.data ?? []) as Array<{ auth_user_id: string; correo: string }>) {
        if (s.correo.trim().toLowerCase() === lowerEmail && s.auth_user_id !== params.excludeAuthUserId) {
          return { linkedConflict: true };
        }
      }

      for (const t of (teachersRes.data ?? []) as Array<{ id: string; nombre_completo: string; correo: string }>) {
        if (t.id === params.excludeTeacherId) continue;
        if (t.correo.trim().toLowerCase() === lowerEmail) {
          if (linkedTeacherIds.has(t.id)) {
            return { linkedConflict: true };
          }
          return {
            linkedConflict: false,
            unlinkedCandidate: {
              profileType: 'DOCENTE',
              profileId: t.id,
              nombreCompleto: t.nombre_completo,
              correo: t.correo,
              identificador: t.id,
            },
          };
        }
      }

      const upperBoleta = params.boleta?.trim().toUpperCase();
      const upperRfc = params.rfc?.trim().toUpperCase();
      for (const a of (studentsRes.data ?? []) as Array<{
        id: string;
        nombre_completo: string;
        correo: string;
        boleta: string;
        rfc: string;
      }>) {
        if (a.id === params.excludeStudentId) continue;
        const matches =
          a.correo.trim().toLowerCase() === lowerEmail ||
          (upperBoleta && a.boleta.trim().toUpperCase() === upperBoleta) ||
          (upperRfc && a.rfc.trim().toUpperCase() === upperRfc);
        if (matches) {
          if (linkedStudentIds.has(a.id)) {
            return { linkedConflict: true };
          }
          return {
            linkedConflict: false,
            unlinkedCandidate: {
              profileType: 'ALUMNO',
              profileId: a.id,
              nombreCompleto: a.nombre_completo,
              correo: a.correo,
              identificador: a.boleta || a.rfc,
            },
          };
        }
      }

      return { linkedConflict: false };
    },

    async claimIdempotencyKey(params): Promise<IdempotencyClaimOutcome> {
      const { data, error } = await adminClient.rpc('admin_claim_idempotency_key', {
        p_actor_auth_user_id: params.actorAuthUserId,
        p_idempotency_key: params.idempotencyKey,
        p_action: params.action,
        p_request_hash: params.requestHash,
      });
      if (error) throw error;
      return data as IdempotencyClaimOutcome;
    },

    async completeIdempotencyKey(params) {
      const { error } = await adminClient.rpc('admin_complete_idempotency_key', {
        p_idempotency_key: params.idempotencyKey,
        p_status: params.status,
        p_target_auth_user_id: params.targetAuthUserId,
        p_response_payload: params.responsePayload,
      });
      if (error) throw error;
    },

    async enqueueAuthReconciliation(params) {
      const { data, error } = await adminClient.rpc('admin_enqueue_auth_reconciliation', {
        p_actor_auth_user_id: params.actorAuthUserId,
        p_actor_email: params.actorEmail,
        p_target_auth_user_id: params.targetAuthUserId,
        p_operation: params.operation,
        p_error_code: params.errorCode,
        p_metadata: params.metadata ?? {},
      });
      if (error) throw error;
      return String(data);
    },

    async resolveAuthReconciliation(params) {
      const { data, error } = await adminClient.rpc('admin_resolve_auth_reconciliation', {
        p_actor_auth_user_id: params.actorAuthUserId,
        p_actor_email: params.actorEmail,
        p_reconciliation_id: params.reconciliationId,
        p_status: params.status,
      });
      if (error) throw error;
      return Boolean(data);
    },

    async createUserProfileAtomic(params) {
      const { data, error } = await adminClient.rpc('admin_create_user_profile_atomic', {
        p_actor_auth_user_id: params.actorAuthUserId,
        p_actor_email: params.actorEmail,
        p_target_auth_user_id: params.targetAuthUserId,
        p_role: params.role,
        p_nombre_completo: params.nombre,
        p_correo: params.correo,
        p_telefono: params.telefono ?? null,
        p_rfc: params.rfc ?? null,
        p_cargo: params.cargo ?? null,
        p_area: params.area ?? null,
        p_extension: params.extension ?? null,
        p_horario_atencion: params.horarioAtencion ?? null,
        p_especialidad: params.especialidad ?? null,
        p_idiomas_json: params.idiomas ?? null,
        p_certificaciones: params.certificaciones ?? null,
        p_semblanza: params.semblanza ?? null,
        p_tipo_aspirante: params.tipoAspirante ?? null,
        p_boleta: params.boleta ?? null,
        p_carrera: params.carrera ?? null,
        p_semestre: params.semestre ?? null,
        p_turno: params.turno ?? null,
        p_link_existing_profile_id: params.linkExistingProfileId ?? null,
        p_es_egresado: params.esEgresado === true,
      });
      if (error) throw error;
      return data as {
        auth_user_id: string;
        role: 'ADMIN' | 'ADMINISTRATIVO' | 'COORDINADOR' | 'DOCENTE' | 'ALUMNO';
        student_id: string | null;
        teacher_id: string | null;
        linked_existing: boolean;
      };
    },

    async updateUserProfileAtomic(params) {
      const { data, error } = await adminClient.rpc('admin_update_user_profile_atomic', {
        p_actor_auth_user_id: params.actorAuthUserId,
        p_actor_email: params.actorEmail,
        p_target_auth_user_id: params.targetAuthUserId,
        p_nombre_completo: params.nombre,
        p_correo: params.correo,
        p_telefono: params.telefono ?? null,
        p_rfc: params.rfc ?? null,
        p_cargo: params.cargo ?? null,
        p_area: params.area ?? null,
        p_extension: params.extension ?? null,
        p_horario_atencion: params.horarioAtencion ?? null,
        p_especialidad: params.especialidad ?? null,
        p_idiomas_json: params.idiomas ?? null,
        p_certificaciones: params.certificaciones ?? null,
        p_semblanza: params.semblanza ?? null,
        p_carrera: params.carrera ?? null,
        p_semestre: params.semestre ?? null,
        p_turno: params.turno ?? null,
        p_next_role: params.nextRole ?? null,
        p_expected_updated_at: params.expectedUpdatedAt ?? null,
        p_es_egresado: params.esEgresado ?? null,
      });
      if (error) throw error;
      return data as {
        auth_user_id: string;
        role: 'ADMIN' | 'ADMINISTRATIVO' | 'COORDINADOR' | 'DOCENTE' | 'ALUMNO';
        role_changed: boolean;
      };
    },

    async setUserActiveAtomic(params) {
      const { data, error } = await adminClient.rpc('admin_set_user_active_atomic', {
        p_actor_auth_user_id: params.actorAuthUserId,
        p_actor_email: params.actorEmail,
        p_target_auth_user_id: params.targetAuthUserId,
        p_is_active: params.isActive,
        p_reason: params.reason ?? null,
      });
      if (error) throw error;
      return data as {
        auth_user_id: string;
        role: 'ADMIN' | 'ADMINISTRATIVO' | 'COORDINADOR' | 'DOCENTE' | 'ALUMNO';
        previous_active: boolean;
        is_active: boolean;
      };
    },

    async markPasswordResetAtomic(params) {
      const { data, error } = await adminClient.rpc('admin_mark_password_reset_atomic', {
        p_actor_auth_user_id: params.actorAuthUserId,
        p_actor_email: params.actorEmail,
        p_target_auth_user_id: params.targetAuthUserId,
        p_target_email: params.targetEmail,
        p_refresh_tokens_revoked: params.refreshTokensRevoked,
      });
      if (error) throw error;
      return String(data);
    },

    async recordAuditEvent(params) {
      await adminClient.rpc('admin_record_user_audit_event', {
        p_actor_auth_user_id: params.actorAuthUserId,
        p_actor_label: params.actorLabel,
        p_actor_role: params.actorRole,
        p_accion: params.accion,
        p_detalles: params.detalles,
        p_nivel_seguridad: params.nivelSeguridad,
      });
    },
  };

  return { authAdmin, db };
}

Deno.serve(async (request: Request): Promise<Response> => {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const allowAdminAutoEmailConfirm =
    (Deno.env.get('SISAE_ALLOW_ADMIN_AUTO_EMAIL_CONFIRM') ?? 'true').toLowerCase() !== 'false';
  const enableRealRecoveryEmailDispatch =
    (Deno.env.get('SISAE_ENABLE_REAL_RECOVERY_EMAILS') ?? 'false').toLowerCase() === 'true';
  const origin = request.headers.get('origin');

  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(
      JSON.stringify({ ok: false, code: 'SERVER_MISCONFIGURED', error: 'Servicio administrativo no configurado.' }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      }
    );
  }

  let parsedBody: unknown = null;
  if (request.method === 'POST') {
    try {
      parsedBody = await request.json();
    } catch {
      return new Response(
        JSON.stringify({ ok: false, code: 'INVALID_JSON', error: 'Cuerpo JSON inválido.' }),
        {
          status: 400,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        }
      );
    }
  }

  const ports = createSupabasePorts(supabaseUrl, serviceRoleKey, anonKey);
  const result = await handleAdminUserManagementRequest(
    {
      method: request.method,
      origin,
      authorization: request.headers.get('authorization'),
      idempotencyKey: request.headers.get('x-idempotency-key'),
      body: parsedBody,
    },
    {
      authAdmin: ports.authAdmin,
      db: ports.db,
      rateLimiter,
      allowedOrigins: DEFAULT_ALLOWED_CORS_ORIGINS,
      recoveryRedirectOrigin: 'https://sisae-celex.vercel.app',
      allowAdminAutoEmailConfirm,
      enableRealRecoveryEmailDispatch,
    }
  );

  if (result.status === 204) {
    return new Response(null, { status: 204, headers: result.headers });
  }

  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers: result.headers,
  });
});
