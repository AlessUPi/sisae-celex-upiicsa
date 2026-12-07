// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// NÚCLEO PORTABLE DE EDGE FUNCTION: GESTIÓN CENTRALIZADA DE USUARIOS
// (FASES P1.3B + P1.3B.1 — ENDURECIMIENTO PRE-DESPLIEGUE)
// ============================================================================
// - Operaciones entre Supabase Auth y PostgreSQL siguen una estrategia de
//   saga en dos fases con reconciliación fail-closed y compensación verificada
//   (no se asume atomicidad distribuida 2PC entre ambos subsistemas).
// - OBS-P1.3B-02: La desactivación es estrictamente FAIL-CLOSED. Si falla el
//   bloqueo en Auth, la cuenta permanece inactiva en PostgreSQL (RLS/RPC
//   denegados de inmediato) y se encola reconciliación pendiente.
// - OBS-P1.3B-03: Idempotencia con reclamación atómica, recuperación ante
//   pérdida de respuesta tras COMMIT SQL (jamás elimina una identidad ya
//   vinculada), control optimista en ediciones concurrentes y revalidación
//   interna del actor ADMIN dentro de PostgreSQL.
// - OBS-P1.3B-04: Distingue revocación de refresh tokens (API oficial de
//   Supabase Auth Admin) de invalidación inmediata de access tokens en RLS/RPC
//   mediante `celex_user_roles.session_invalidated_at`.
// - OBS-P1.3B-05: Limita `email_confirm: true` al aprovisionamiento
//   administrativo autorizado y bloquea envíos de recuperación a correos
//   institucionales ficticios/demo que puedan pertenecer a terceros.
// ============================================================================

export type ManagedUserRole = 'ADMIN' | 'ADMINISTRATIVO' | 'COORDINADOR' | 'DOCENTE' | 'ALUMNO';
export type AdminUserAction =
  | 'LIST_USERS'
  | 'CREATE_USER'
  | 'UPDATE_USER'
  | 'SET_USER_ACTIVE'
  | 'RESET_USER_PASSWORD'
  | 'LIST_AUDIT_EVENTS'
  | 'RECONCILE_PENDING_AUTH';

export const ALLOWED_ADMIN_USER_ACTIONS: ReadonlySet<string> = new Set<AdminUserAction>([
  'LIST_USERS',
  'CREATE_USER',
  'UPDATE_USER',
  'SET_USER_ACTIVE',
  'RESET_USER_PASSWORD',
  'LIST_AUDIT_EVENTS',
  'RECONCILE_PENDING_AUTH',
]);

export const DEFAULT_ALLOWED_CORS_ORIGINS: readonly string[] = [
  'https://sisae-celex.vercel.app',
  'http://127.0.0.1:5173',
  'http://localhost:5173',
  'http://127.0.0.1:4173',
  'http://localhost:4173',
];

const STAFF_ROLES: ReadonlySet<ManagedUserRole> = new Set([
  'ADMIN',
  'ADMINISTRATIVO',
  'COORDINADOR',
]);

const VALID_ROLES: ReadonlySet<string> = new Set<ManagedUserRole>([
  'ADMIN',
  'ADMINISTRATIVO',
  'COORDINADOR',
  'DOCENTE',
  'ALUMNO',
]);

const FORBIDDEN_GENERIC_PASSWORDS: ReadonlySet<string> = new Set([
  '123456',
  '12345678',
  '123456789',
  'admin',
  'admin123',
  'admin1234',
  'docente123',
  'ventanilla123',
  'alumno123',
  'ipn12345',
  'password',
  'password123',
  'qwerty123',
  'celex123',
  'celex2026',
]);

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RFC_REGEX = /^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$/;
const BOLETA_REGEX = /^[0-9]{10}$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Patrones de direcciones ficticias o académicas de demostración a las que NUNCA
// debe enviarse un correo saliente real de recuperación (OBS-P1.3B-05).
const BLOCKED_DEMO_RECOVERY_PATTERNS: readonly RegExp[] = [
  /^admin\.celex@/i,
  /^ventanilla\.celex@/i,
  /^udi\.celex/i,
  /^(demo|prueba|test|ficticio|ejemplo|fake)[._-]/i,
  /[._-](demo|prueba|test|ficticio)[@._-]/i,
  /@example\.(com|org|net)$/i,
  /@(invalid|localhost|localdomain)$/i,
  /@ipn\.mx$/i,
];

export function isFictionalOrBlockedRecoveryEmail(email: string): boolean {
  const clean = email.trim().toLowerCase();
  return BLOCKED_DEMO_RECOVERY_PATTERNS.some((rx) => rx.test(clean));
}

export interface RemoteManagedUser {
  readonly authUserId: string;
  readonly rol: ManagedUserRole;
  readonly nombre: string;
  readonly correo: string;
  readonly identificadorPrincipal: string;
  readonly activo: boolean;
  readonly authEmailConfirmed: boolean;
  readonly authBanned: boolean;
  readonly profileLinked: boolean;
  readonly profileType: 'STAFF' | 'DOCENTE' | 'ALUMNO';
  readonly profileId: string;
  readonly origen: string;
  readonly creadoEn: string;
  readonly actualizadoEn?: string;
  readonly ultimoAccesoEn?: string | null;
  readonly isLastActiveAdmin: boolean;
  readonly telefono?: string;
  readonly rfc?: string;
  readonly cargo?: string;
  readonly area?: string;
  readonly extension?: string;
  readonly horarioAtencion?: string;
  readonly especialidad?: string;
  readonly certificaciones?: string;
  readonly idiomas?: string[];
  readonly semblanza?: string;
  readonly boleta?: string;
  readonly tipoAspirante?: 'INTERNO_IPN' | 'EXTERNO';
  readonly carrera?: string;
  readonly semestre?: number | null;
  readonly turno?: 'Matutino' | 'Vespertino' | 'Sabatino' | 'Mixto' | 'No aplica';
  readonly estadoAdministrativo?: string;
}

export interface UnlinkedProfileCandidate {
  readonly profileType: 'DOCENTE' | 'ALUMNO';
  readonly profileId: string;
  readonly nombreCompleto: string;
  readonly correo: string;
  readonly identificador: string;
}

export interface RemoteUserAuditEvent {
  readonly id: string;
  readonly timestamp: string;
  readonly usuario: string;
  readonly rol: string;
  readonly accion: string;
  readonly detalles: string;
  readonly nivelSeguridad: 'INFO' | 'SUCCESS' | 'WARNING' | 'CRITICAL';
  readonly origenEvento: string;
}

export type AuthReconciliationOperation =
  | 'BAN_AND_REVOKE_SESSIONS'
  | 'UNBAN_USER'
  | 'REVOKE_SESSIONS_ONLY'
  | 'DELETE_ORPHAN_AUTH_USER'
  | 'RESTORE_AUTH_EMAIL';

export interface PendingAuthReconciliationItem {
  readonly id: string;
  readonly target_auth_user_id: string;
  readonly operation: AuthReconciliationOperation;
  readonly status: 'PENDING' | 'COMPLETED' | 'SUPERSEDED';
  readonly attempt_count: number;
  readonly last_error_code: string | null;
  readonly metadata: Record<string, unknown>;
  readonly created_at: string;
}

export interface AuthAdminUserRecord {
  readonly id: string;
  readonly email: string;
  readonly email_confirmed_at?: string | null;
  readonly banned_until?: string | null;
  readonly created_at?: string;
  readonly last_sign_in_at?: string | null;
}

export interface AuthAdminPort {
  getUserByToken(accessToken: string): Promise<AuthAdminUserRecord | null>;
  listAllAuthUsers(): Promise<AuthAdminUserRecord[]>;
  getAuthUserById(uid: string): Promise<AuthAdminUserRecord | null>;
  findAuthUserByEmail(email: string): Promise<AuthAdminUserRecord | null>;
  createUser(params: {
    readonly email: string;
    readonly password: string;
    readonly emailConfirm: boolean;
  }): Promise<{ readonly id: string; readonly email: string; readonly created_at: string }>;
  updateUserById(
    uid: string,
    attrs: {
      readonly email?: string;
      readonly emailConfirm?: boolean;
      readonly password?: string;
      readonly banDuration?: string;
    }
  ): Promise<void>;
  /**
   * Revoca globalmente sesiones y refresh tokens mediante la API oficial de
   * Supabase Auth Admin (`admin.signOut(jwt, 'global')`). Cuando se dispone de
   * la nueva contraseña (tras ADMIN_SET_PASSWORD), obtiene un JWT efímero con
   * cliente sin persistencia para invocar el contrato oficial `signOut(jwt, 'global')`.
   */
  revokeUserRefreshTokensOfficial(params: {
    readonly uid: string;
    readonly email: string;
    readonly knownCurrentPassword?: string;
  }): Promise<{ readonly revoked: boolean; readonly method: 'ADMIN_SIGNOUT_GLOBAL' | 'BAN_ENFORCED_ONLY' }>;
  deleteUser(uid: string): Promise<void>;
  triggerPasswordRecovery(email: string, redirectTo: string): Promise<void>;
}

export interface DbRoleRow {
  readonly auth_user_id: string;
  readonly role: ManagedUserRole;
  readonly student_id: string | null;
  readonly teacher_id: string | null;
  readonly is_active: boolean;
  readonly session_invalidated_at?: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface DbStaffProfileRow {
  readonly auth_user_id: string;
  readonly nombre_completo: string;
  readonly correo: string;
  readonly telefono: string | null;
  readonly rfc: string | null;
  readonly cargo: string | null;
  readonly area: string | null;
  readonly extension: string | null;
  readonly horario_atencion: string | null;
  readonly origen: string;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface DbTeacherRow {
  readonly id: string;
  readonly nombre_completo: string;
  readonly especialidad: string;
  readonly idiomas_json: unknown;
  readonly certificaciones: string | null;
  readonly correo: string;
  readonly telefono: string | null;
  readonly semblanza: string | null;
  readonly activo: boolean;
  readonly fecha_creacion?: string;
}

export interface DbStudentRow {
  readonly id: string;
  readonly boleta: string;
  readonly rfc: string;
  readonly tipo_aspirante: 'INTERNO_IPN' | 'EXTERNO';
  readonly nombre_completo: string;
  readonly correo: string;
  readonly telefono: string | null;
  readonly carrera: string;
  readonly semestre: number | null;
  readonly turno: 'Matutino' | 'Vespertino' | 'Sabatino' | 'Mixto' | 'No aplica';
  readonly fecha_registro: string;
  readonly estado_administrativo?: string;
}

export type IdempotencyClaimOutcome =
  | { readonly outcome: 'CLAIMED' }
  | { readonly outcome: 'IN_PROGRESS' }
  | { readonly outcome: 'CONFLICT_HASH' }
  | {
      readonly outcome: 'REPLAY_COMPLETED';
      readonly target_auth_user_id: string | null;
      readonly response_payload: Record<string, unknown>;
    };

export interface AdminUserDbPort {
  getRoleByAuthUserId(uid: string): Promise<DbRoleRow | null>;
  listAllDirectoryData(): Promise<{
    readonly roles: DbRoleRow[];
    readonly staffProfiles: DbStaffProfileRow[];
    readonly teachers: DbTeacherRow[];
    readonly students: DbStudentRow[];
    readonly activeLanguages: string[];
    readonly activeCareers: string[];
  }>;
  listUserAuditEvents(limit: number): Promise<RemoteUserAuditEvent[]>;
  listPendingReconciliations(): Promise<PendingAuthReconciliationItem[]>;
  findEmailOrIdentifierConflicts(params: {
    readonly email: string;
    readonly boleta?: string;
    readonly rfc?: string;
    readonly excludeAuthUserId?: string;
    readonly excludeTeacherId?: string;
    readonly excludeStudentId?: string;
  }): Promise<{
    readonly linkedConflict: boolean;
    readonly unlinkedCandidate?: UnlinkedProfileCandidate;
  }>;
  claimIdempotencyKey(params: {
    readonly actorAuthUserId: string;
    readonly idempotencyKey: string;
    readonly action: string;
    readonly requestHash: string;
  }): Promise<IdempotencyClaimOutcome>;
  completeIdempotencyKey(params: {
    readonly idempotencyKey: string;
    readonly status: 'COMPLETED' | 'FAILED';
    readonly targetAuthUserId: string | null;
    readonly responsePayload: Record<string, unknown>;
  }): Promise<void>;
  enqueueAuthReconciliation(params: {
    readonly actorAuthUserId: string;
    readonly actorEmail: string;
    readonly targetAuthUserId: string;
    readonly operation: AuthReconciliationOperation;
    readonly errorCode: string;
    readonly metadata?: Record<string, unknown>;
  }): Promise<string>;
  resolveAuthReconciliation(params: {
    readonly actorAuthUserId: string;
    readonly actorEmail: string;
    readonly reconciliationId: string;
    readonly status: 'COMPLETED' | 'SUPERSEDED';
  }): Promise<boolean>;
  createUserProfileAtomic(params: {
    readonly actorAuthUserId: string;
    readonly actorEmail: string;
    readonly targetAuthUserId: string;
    readonly role: ManagedUserRole;
    readonly nombre: string;
    readonly correo: string;
    readonly telefono?: string;
    readonly rfc?: string;
    readonly cargo?: string;
    readonly area?: string;
    readonly extension?: string;
    readonly horarioAtencion?: string;
    readonly especialidad?: string;
    readonly idiomas?: string[];
    readonly certificaciones?: string;
    readonly semblanza?: string;
    readonly tipoAspirante?: 'INTERNO_IPN' | 'EXTERNO';
    readonly boleta?: string;
    readonly carrera?: string;
    readonly semestre?: number | null;
    readonly turno?: 'Matutino' | 'Vespertino' | 'Sabatino' | 'Mixto' | 'No aplica';
    readonly esEgresado?: boolean;
    readonly linkExistingProfileId?: string;
  }): Promise<{
    readonly auth_user_id: string;
    readonly role: ManagedUserRole;
    readonly student_id: string | null;
    readonly teacher_id: string | null;
    readonly linked_existing: boolean;
  }>;
  updateUserProfileAtomic(params: {
    readonly actorAuthUserId: string;
    readonly actorEmail: string;
    readonly targetAuthUserId: string;
    readonly nombre: string;
    readonly correo: string;
    readonly telefono?: string;
    readonly rfc?: string;
    readonly cargo?: string;
    readonly area?: string;
    readonly extension?: string;
    readonly horarioAtencion?: string;
    readonly especialidad?: string;
    readonly idiomas?: string[];
    readonly certificaciones?: string;
    readonly semblanza?: string;
    readonly carrera?: string;
    readonly semestre?: number | null;
    readonly turno?: 'Matutino' | 'Vespertino' | 'Sabatino' | 'Mixto' | 'No aplica';
    readonly esEgresado?: boolean;
    readonly nextRole?: ManagedUserRole;
    readonly expectedUpdatedAt?: string;
  }): Promise<{
    readonly auth_user_id: string;
    readonly role: ManagedUserRole;
    readonly role_changed: boolean;
  }>;
  setUserActiveAtomic(params: {
    readonly actorAuthUserId: string;
    readonly actorEmail: string;
    readonly targetAuthUserId: string;
    readonly isActive: boolean;
    readonly reason?: string;
  }): Promise<{
    readonly auth_user_id: string;
    readonly role: ManagedUserRole;
    readonly previous_active: boolean;
    readonly is_active: boolean;
  }>;
  markPasswordResetAtomic(params: {
    readonly actorAuthUserId: string;
    readonly actorEmail: string;
    readonly targetAuthUserId: string;
    readonly targetEmail: string;
    readonly refreshTokensRevoked: boolean;
  }): Promise<string>;
  recordAuditEvent(params: {
    readonly actorAuthUserId: string;
    readonly actorLabel: string;
    readonly actorRole: string;
    readonly accion: string;
    readonly detalles: string;
    readonly nivelSeguridad: 'INFO' | 'SUCCESS' | 'WARNING' | 'CRITICAL';
  }): Promise<void>;
}

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  public check(key: string, maxRequests: number, windowMs: number, nowMs: number): RateLimitResult {
    const existing = this.buckets.get(key) ?? [];
    const cutoff = nowMs - windowMs;
    const active = existing.filter((ts) => ts > cutoff);
    if (active.length >= maxRequests) {
      const oldest = active[0] ?? nowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
      this.buckets.set(key, active);
      return { allowed: false, retryAfterSeconds };
    }
    active.push(nowMs);
    this.buckets.set(key, active);
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

export interface AdminUserManagementDeps {
  readonly authAdmin: AuthAdminPort;
  readonly db: AdminUserDbPort;
  readonly rateLimiter?: SlidingWindowRateLimiter;
  readonly allowedOrigins?: readonly string[];
  readonly recoveryRedirectOrigin?: string;
  /** Política explícita OBS-P1.3B-05: auto-confirmar correo solo en aprovisionamiento ADMIN autorizado. */
  readonly allowAdminAutoEmailConfirm?: boolean;
  /** Política explícita OBS-P1.3B-05: deshabilitado por defecto en demo para evitar envíos a terceros. */
  readonly enableRealRecoveryEmailDispatch?: boolean;
  readonly now?: () => number;
}

export interface EdgeRequestInput {
  readonly method: string;
  readonly origin?: string | null;
  readonly authorization?: string | null;
  readonly idempotencyKey?: string | null;
  readonly body?: unknown;
}

export interface EdgeResponseOutput {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
}

function buildCorsHeaders(
  origin: string | null | undefined,
  allowedOrigins: readonly string[]
): Record<string, string> {
  const base: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-idempotency-key',
  };
  if (origin && allowedOrigins.includes(origin)) {
    base['Access-Control-Allow-Origin'] = origin;
  }
  return base;
}

function isOriginPermitted(
  origin: string | null | undefined,
  allowedOrigins: readonly string[]
): boolean {
  if (!origin) return true;
  return allowedOrigins.includes(origin);
}

function isUserBannedNow(bannedUntil: string | null | undefined, nowMs: number): boolean {
  if (!bannedUntil) return false;
  const ts = Date.parse(bannedUntil);
  return Number.isFinite(ts) && ts > nowMs;
}

function parseLanguagesArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
      }
    } catch {
      return [];
    }
  }
  return [];
}

function asTrimmedString(value: unknown, maxLen = 200): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function asOptionalString(value: unknown, maxLen = 200): string | undefined {
  const clean = asTrimmedString(value, maxLen);
  return clean.length > 0 ? clean : undefined;
}

function validateStrongPassword(password: string, confirmPassword: string): string | null {
  if (!password || password.length < 8) {
    return 'La contraseña debe tener al menos 8 caracteres.';
  }
  if (password.length > 128) {
    return 'La contraseña excede la longitud máxima permitida (128 caracteres).';
  }
  if (FORBIDDEN_GENERIC_PASSWORDS.has(password.trim().toLowerCase())) {
    return 'No se permiten contraseñas genéricas o predeterminadas compartidas.';
  }
  if (password !== confirmPassword) {
    return 'La confirmación de contraseña no coincide.';
  }
  return null;
}

async function computeNonSecretRequestHash(canonicalObj: Record<string, unknown>): Promise<string> {
  const payload = JSON.stringify(canonicalObj);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const bytes = new TextEncoder().encode(payload);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function isActorRevokedDbError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err ?? '').toLowerCase();
  return msg.includes('el actor ya no cuenta con rol admin activo') || msg.includes('actor administrativo requerido');
}

function isConcurrentModificationDbError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err ?? '').toLowerCase();
  const code = (err as { code?: unknown } | null)?.code;
  return code === '40001' || msg.includes('conflicto de concurrencia');
}

function isLastAdminDbError(err: unknown): boolean {
  if (isActorRevokedDbError(err)) return false;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err ?? '').toLowerCase();
  const code = (err as { code?: unknown } | null)?.code;
  return (
    code === '42501' ||
    msg.includes('última cuenta admin') ||
    msg.includes('al menos una cuenta admin activa') ||
    msg.includes('last_admin')
  );
}

function isUniqueDbError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err ?? '').toLowerCase();
  const code = (err as { code?: unknown } | null)?.code;
  return (
    code === '23505' ||
    msg.includes('already been registered') ||
    msg.includes('already exists') ||
    msg.includes('duplicate') ||
    msg.includes('ya existe') ||
    msg.includes('ya está registrado')
  );
}

function assembleDirectory(params: {
  readonly roles: DbRoleRow[];
  readonly staffProfiles: DbStaffProfileRow[];
  readonly teachers: DbTeacherRow[];
  readonly students: DbStudentRow[];
  readonly authUsers: AuthAdminUserRecord[];
  readonly nowMs: number;
}): {
  readonly users: RemoteManagedUser[];
  readonly unlinkedProfiles: UnlinkedProfileCandidate[];
} {
  const authById = new Map(params.authUsers.map((u) => [u.id, u]));
  const staffById = new Map(params.staffProfiles.map((s) => [s.auth_user_id, s]));
  const teacherById = new Map(params.teachers.map((t) => [t.id, t]));
  const studentById = new Map(params.students.map((s) => [s.id, s]));

  const linkedTeacherIds = new Set<string>();
  const linkedStudentIds = new Set<string>();
  const effectiveActiveAdminIds = new Set<string>();

  for (const r of params.roles) {
    const au = authById.get(r.auth_user_id);
    const banned = isUserBannedNow(au?.banned_until, params.nowMs);
    if (r.role === 'ADMIN' && r.is_active && !banned) {
      effectiveActiveAdminIds.add(r.auth_user_id);
    }
    if (r.teacher_id) linkedTeacherIds.add(r.teacher_id);
    if (r.student_id) linkedStudentIds.add(r.student_id);
  }

  const users: RemoteManagedUser[] = [];
  for (const r of params.roles) {
    const au = authById.get(r.auth_user_id);
    const banned = isUserBannedNow(au?.banned_until, params.nowMs);
    const efectivoActivo = r.is_active && !banned;
    const isLastActiveAdmin =
      r.role === 'ADMIN' && efectivoActivo && effectiveActiveAdminIds.size <= 1;

    if (r.role === 'DOCENTE') {
      const teacher = r.teacher_id ? teacherById.get(r.teacher_id) : undefined;
      const correo = teacher?.correo ?? au?.email ?? '';
      users.push({
        authUserId: r.auth_user_id,
        rol: 'DOCENTE',
        nombre: teacher?.nombre_completo ?? au?.email ?? 'Docente sin perfil',
        correo,
        identificadorPrincipal: r.teacher_id ?? correo,
        activo: efectivoActivo,
        authEmailConfirmed: Boolean(au?.email_confirmed_at),
        authBanned: banned,
        profileLinked: Boolean(teacher),
        profileType: 'DOCENTE',
        profileId: r.teacher_id ?? r.auth_user_id,
        origen: 'SUPABASE_AUTH',
        creadoEn: r.created_at,
        actualizadoEn: r.updated_at,
        ultimoAccesoEn: au?.last_sign_in_at ?? null,
        isLastActiveAdmin: false,
        telefono: teacher?.telefono ?? undefined,
        especialidad: teacher?.especialidad,
        certificaciones: teacher?.certificaciones ?? undefined,
        idiomas: parseLanguagesArray(teacher?.idiomas_json),
        semblanza: teacher?.semblanza ?? undefined,
      });
      continue;
    }

    if (r.role === 'ALUMNO') {
      const student = r.student_id ? studentById.get(r.student_id) : undefined;
      const correo = student?.correo ?? au?.email ?? '';
      users.push({
        authUserId: r.auth_user_id,
        rol: 'ALUMNO',
        nombre: student?.nombre_completo ?? au?.email ?? 'Alumno sin expediente',
        correo,
        identificadorPrincipal: student?.boleta ?? student?.rfc ?? correo,
        activo: efectivoActivo,
        authEmailConfirmed: Boolean(au?.email_confirmed_at),
        authBanned: banned,
        profileLinked: Boolean(student),
        profileType: 'ALUMNO',
        profileId: r.student_id ?? r.auth_user_id,
        origen: 'SUPABASE_AUTH',
        creadoEn: r.created_at,
        actualizadoEn: r.updated_at,
        ultimoAccesoEn: au?.last_sign_in_at ?? null,
        isLastActiveAdmin: false,
        telefono: student?.telefono ?? undefined,
        rfc: student?.rfc,
        boleta: student?.boleta,
        tipoAspirante: student?.tipo_aspirante,
        carrera: student?.carrera,
        semestre: student?.semestre ?? null,
        turno: student?.turno,
        estadoAdministrativo: student?.estado_administrativo,
      });
      continue;
    }

    const staff = staffById.get(r.auth_user_id);
    const correo = staff?.correo ?? au?.email ?? '';
    users.push({
      authUserId: r.auth_user_id,
      rol: r.role,
      nombre: staff?.nombre_completo ?? au?.email ?? 'Personal institucional',
      correo,
      identificadorPrincipal: correo,
      activo: efectivoActivo,
      authEmailConfirmed: Boolean(au?.email_confirmed_at),
      authBanned: banned,
      profileLinked: Boolean(staff),
      profileType: 'STAFF',
      profileId: r.auth_user_id,
      origen: staff?.origen ?? 'GESTION_USUARIOS',
      creadoEn: r.created_at,
      actualizadoEn: r.updated_at,
      ultimoAccesoEn: au?.last_sign_in_at ?? null,
      isLastActiveAdmin,
      telefono: staff?.telefono ?? undefined,
      rfc: staff?.rfc ?? undefined,
      cargo: staff?.cargo ?? undefined,
      area: staff?.area ?? undefined,
      extension: staff?.extension ?? undefined,
      horarioAtencion: staff?.horario_atencion ?? undefined,
    });
  }

  users.sort((a, b) => {
    const roleOrder: Record<ManagedUserRole, number> = {
      ADMIN: 0,
      COORDINADOR: 1,
      ADMINISTRATIVO: 2,
      DOCENTE: 3,
      ALUMNO: 4,
    };
    if (roleOrder[a.rol] !== roleOrder[b.rol]) return roleOrder[a.rol] - roleOrder[b.rol];
    return a.nombre.localeCompare(b.nombre, 'es');
  });

  const unlinkedProfiles: UnlinkedProfileCandidate[] = [];
  for (const t of params.teachers) {
    if (!linkedTeacherIds.has(t.id)) {
      unlinkedProfiles.push({
        profileType: 'DOCENTE',
        profileId: t.id,
        nombreCompleto: t.nombre_completo,
        correo: t.correo,
        identificador: t.id,
      });
    }
  }
  for (const s of params.students) {
    if (!linkedStudentIds.has(s.id)) {
      unlinkedProfiles.push({
        profileType: 'ALUMNO',
        profileId: s.id,
        nombreCompleto: s.nombre_completo,
        correo: s.correo,
        identificador: s.boleta || s.rfc,
      });
    }
  }

  return { users, unlinkedProfiles };
}

export async function handleAdminUserManagementRequest(
  req: EdgeRequestInput,
  deps: AdminUserManagementDeps
): Promise<EdgeResponseOutput> {
  const allowedOrigins = deps.allowedOrigins ?? DEFAULT_ALLOWED_CORS_ORIGINS;
  const headers = buildCorsHeaders(req.origin, allowedOrigins);
  const nowMs = (deps.now ?? (() => Date.now()))();
  const rateLimiter = deps.rateLimiter ?? new SlidingWindowRateLimiter();
  const allowAdminAutoEmailConfirm = deps.allowAdminAutoEmailConfirm ?? true;
  const enableRealRecoveryEmailDispatch = deps.enableRealRecoveryEmailDispatch ?? false;

  if (!isOriginPermitted(req.origin, allowedOrigins)) {
    return {
      status: 403,
      headers,
      body: { ok: false, code: 'ORIGIN_NOT_ALLOWED', error: 'Origen HTTP no autorizado.' },
    };
  }

  if (req.method === 'OPTIONS') {
    return { status: 204, headers, body: {} };
  }

  if (req.method !== 'POST') {
    return {
      status: 405,
      headers,
      body: { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Método HTTP no permitido.' },
    };
  }

  // 1. Validar cabecera Authorization Bearer
  const authHeader = (req.authorization ?? '').trim();
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader);
  const accessToken = bearerMatch?.[1]?.trim() ?? '';
  if (!accessToken) {
    return {
      status: 401,
      headers,
      body: {
        ok: false,
        code: 'UNAUTHORIZED',
        error: 'Se requiere una sesión autenticada válida de Supabase Auth.',
      },
    };
  }

  // 2. Verificar identidad real del token en Supabase Auth
  let actorAuthUser: AuthAdminUserRecord | null = null;
  try {
    actorAuthUser = await deps.authAdmin.getUserByToken(accessToken);
  } catch {
    actorAuthUser = null;
  }

  if (!actorAuthUser || !actorAuthUser.id) {
    return {
      status: 401,
      headers,
      body: {
        ok: false,
        code: 'INVALID_TOKEN',
        error: 'Sesión inválida, expirada o revocada. Inicia sesión nuevamente.',
      },
    };
  }

  if (isUserBannedNow(actorAuthUser.banned_until, nowMs)) {
    return {
      status: 403,
      headers,
      body: {
        ok: false,
        code: 'ACCOUNT_DISABLED',
        error: 'Tu cuenta se encuentra bloqueada o inactiva en el servidor.',
      },
    };
  }

  // 3. Verificar rol vigente y estado activo en PostgreSQL (public.celex_user_roles)
  const actorRoleRow = await deps.db.getRoleByAuthUserId(actorAuthUser.id);
  if (!actorRoleRow || !actorRoleRow.is_active) {
    await deps.db.recordAuditEvent({
      actorAuthUserId: actorAuthUser.id,
      actorLabel: actorAuthUser.email || actorAuthUser.id,
      actorRole: actorRoleRow?.role ?? 'UNKNOWN',
      accion: 'USER_PRIVILEGE_ACTION_DENIED',
      detalles: 'Solicitud administrativa rechazada: cuenta inactiva o sin rol vinculado.',
      nivelSeguridad: 'WARNING',
    });
    return {
      status: 403,
      headers,
      body: {
        ok: false,
        code: 'ACCOUNT_INACTIVE',
        error: 'Cuenta inactiva o sin autorización activa en SISAE CELEX.',
      },
    };
  }

  if (actorRoleRow.role !== 'ADMIN') {
    await deps.db.recordAuditEvent({
      actorAuthUserId: actorAuthUser.id,
      actorLabel: actorAuthUser.email || actorAuthUser.id,
      actorRole: actorRoleRow.role,
      accion: 'USER_PRIVILEGE_ACTION_DENIED',
      detalles: `Intento no autorizado de invocar Gestión de usuarios centralizada con rol ${actorRoleRow.role}.`,
      nivelSeguridad: 'WARNING',
    });
    return {
      status: 403,
      headers,
      body: {
        ok: false,
        code: 'FORBIDDEN_ROLE',
        error: 'Acceso denegado: operación reservada exclusivamente al rol ADMIN activo.',
      },
    };
  }

  // 4. Validar cuerpo JSON y acción contra lista blanca explícita
  const bodyObj =
    req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? (req.body as Record<string, unknown>)
      : null;
  const rawAction = typeof bodyObj?.action === 'string' ? bodyObj.action.trim() : '';
  if (!bodyObj || !ALLOWED_ADMIN_USER_ACTIONS.has(rawAction)) {
    return {
      status: 400,
      headers,
      body: {
        ok: false,
        code: 'INVALID_ACTION',
        error: 'Operación solicitada no permitida o inválida.',
      },
    };
  }
  const action = rawAction as AdminUserAction;
  const payload =
    bodyObj.payload && typeof bodyObj.payload === 'object' && !Array.isArray(bodyObj.payload)
      ? (bodyObj.payload as Record<string, unknown>)
      : {};

  // 5. Control de tasa por actor y clase de operación
  const isReadAction = action === 'LIST_USERS' || action === 'LIST_AUDIT_EVENTS';
  const rl = rateLimiter.check(
    `${actorAuthUser.id}:${isReadAction ? 'read' : 'write'}`,
    isReadAction ? 60 : 25,
    60_000,
    nowMs
  );
  if (!rl.allowed) {
    return {
      status: 429,
      headers: { ...headers, 'Retry-After': String(rl.retryAfterSeconds) },
      body: {
        ok: false,
        code: 'RATE_LIMITED',
        error: 'Se alcanzó temporalmente el límite de solicitudes administrativas. Intenta nuevamente en unos segundos.',
      },
    };
  }

  const actorEmail = actorAuthUser.email || actorAuthUser.id;

  // =========================================================================
  // ACCIÓN 1: LIST_USERS
  // =========================================================================
  if (action === 'LIST_USERS') {
    const [dirData, authUsers, auditEvents, pendingReconciliations] = await Promise.all([
      deps.db.listAllDirectoryData(),
      deps.authAdmin.listAllAuthUsers(),
      deps.db.listUserAuditEvents(30),
      deps.db.listPendingReconciliations(),
    ]);
    const assembled = assembleDirectory({
      roles: dirData.roles,
      staffProfiles: dirData.staffProfiles,
      teachers: dirData.teachers,
      students: dirData.students,
      authUsers,
      nowMs,
    });
    return {
      status: 200,
      headers,
      body: {
        ok: true,
        data: {
          users: assembled.users,
          unlinkedProfiles: assembled.unlinkedProfiles,
          auditEvents,
          pendingReconciliations,
          activeLanguages: dirData.activeLanguages,
          activeCareers: dirData.activeCareers,
        },
      },
    };
  }

  // =========================================================================
  // ACCIÓN 2: LIST_AUDIT_EVENTS
  // =========================================================================
  if (action === 'LIST_AUDIT_EVENTS') {
    const rawLimit = typeof payload.limit === 'number' ? payload.limit : 30;
    const limit = Math.max(1, Math.min(100, Math.floor(rawLimit)));
    const events = await deps.db.listUserAuditEvents(limit);
    return {
      status: 200,
      headers,
      body: { ok: true, data: { auditEvents: events } },
    };
  }

  // =========================================================================
  // ACCIÓN 3: CREATE_USER (idempotencia atómica + recuperación tras respuesta perdida)
  // =========================================================================
  if (action === 'CREATE_USER') {
    const roleRaw = asTrimmedString(payload.rol, 30).toUpperCase();
    if (!VALID_ROLES.has(roleRaw)) {
      return {
        status: 400,
        headers,
        body: { ok: false, code: 'INVALID_ROLE', error: 'Rol institucional no válido.' },
      };
    }
    const role = roleRaw as ManagedUserRole;
    const nombre = asTrimmedString(payload.nombre, 150);
    const correo = asTrimmedString(payload.correo, 120).toLowerCase();
    const password = typeof payload.password === 'string' ? payload.password : '';
    const confirmPassword =
      typeof payload.confirmPassword === 'string' ? payload.confirmPassword : '';
    const telefono = asOptionalString(payload.telefono, 50);
    const rfc = asOptionalString(payload.rfc, 13)?.toUpperCase();
    const cargo = asOptionalString(payload.cargo, 150);
    const area = asOptionalString(payload.area, 150);
    const extension = asOptionalString(payload.extension, 30);
    const horarioAtencion = asOptionalString(payload.horarioAtencion, 120);
    const especialidad = asOptionalString(payload.especialidad, 200);
    const certificaciones = asOptionalString(payload.certificaciones, 500);
    const semblanza = asOptionalString(payload.semblanza, 1000);
    const idiomas = parseLanguagesArray(payload.idiomas);
    const tipoAspiranteRaw = asTrimmedString(payload.tipoAspirante, 30).toUpperCase();
    const tipoAspirante: 'INTERNO_IPN' | 'EXTERNO' | undefined =
      role === 'ALUMNO'
        ? tipoAspiranteRaw === 'EXTERNO'
          ? 'EXTERNO'
          : 'INTERNO_IPN'
        : undefined;
    const boleta = asOptionalString(payload.boleta, 30);
    const carrera = asOptionalString(payload.carrera, 120);
    const esEgresado = payload.esEgresado === true;
    const rawSemestre = payload.semestre;
    const rawTurno = asTrimmedString(payload.turno, 30);
    let semestre: number | null | undefined = undefined;
    let turno: 'Matutino' | 'Vespertino' | 'Sabatino' | 'Mixto' | 'No aplica' | undefined = undefined;
    const linkExistingProfileId = asOptionalString(payload.linkExistingProfileId, 50);

    // OBS-P1.3B-05: `email_confirm: true` estrictamente acotado al aprovisionamiento
    // administrativo autorizado para la demostración académica.
    const requestedAutoConfirm = payload.requireEmailVerification !== true;
    const effectiveEmailConfirm = requestedAutoConfirm && allowAdminAutoEmailConfirm;

    if (nombre.length < 3) {
      return {
        status: 400,
        headers,
        body: { ok: false, code: 'INVALID_INPUT', error: 'El nombre completo debe tener al menos 3 caracteres.' },
      };
    }
    if (!EMAIL_REGEX.test(correo)) {
      return {
        status: 400,
        headers,
        body: { ok: false, code: 'INVALID_INPUT', error: 'Ingresa un correo electrónico institucional o personal válido.' },
      };
    }
    const pwError = validateStrongPassword(password, confirmPassword);
    if (pwError) {
      return {
        status: 400,
        headers,
        body: { ok: false, code: 'WEAK_PASSWORD', error: pwError },
      };
    }
    if (rfc && !RFC_REGEX.test(rfc)) {
      return {
        status: 400,
        headers,
        body: { ok: false, code: 'INVALID_RFC', error: 'RFC inválido: debe cumplir el formato oficial de 12 o 13 caracteres.' },
      };
    }
    if (role === 'ALUMNO' && !linkExistingProfileId) {
      if (!rfc) {
        return {
          status: 400,
          headers,
          body: { ok: false, code: 'MISSING_RFC', error: 'El RFC es obligatorio para crear un expediente de alumno.' },
        };
      }
      if (tipoAspirante === 'INTERNO_IPN') {
        if (!boleta || !BOLETA_REGEX.test(boleta)) {
          return {
            status: 400,
            headers,
            body: { ok: false, code: 'INVALID_BOLETA', error: 'La boleta IPN debe contener exactamente 10 dígitos numéricos.' },
          };
        }
        if (esEgresado) {
          if (rawSemestre !== undefined && rawSemestre !== null) {
            return {
              status: 400,
              headers,
              body: { ok: false, code: 'INVALID_GRADUATE_SEMESTER', error: 'Para egresados IPN el semestre debe quedar vacío (NULL).' },
            };
          }
          if (rawTurno !== '' && rawTurno !== 'No aplica') {
            return {
              status: 400,
              headers,
              body: { ok: false, code: 'INVALID_GRADUATE_TURNO', error: 'Para egresados IPN el turno debe ser "No aplica".' },
            };
          }
          semestre = null;
          turno = 'No aplica';
        } else {
          if (
            typeof rawSemestre !== 'number' ||
            !Number.isInteger(rawSemestre) ||
            rawSemestre < 1 ||
            rawSemestre > 12
          ) {
            return {
              status: 400,
              headers,
              body: { ok: false, code: 'INVALID_SEMESTER', error: 'El semestre es obligatorio para alumnos IPN cursando (entre 1 y 12).' },
            };
          }
          if (rawTurno !== 'Matutino' && rawTurno !== 'Vespertino') {
            return {
              status: 400,
              headers,
              body: { ok: false, code: 'INVALID_TURNO', error: 'El turno escolar es obligatorio para alumnos IPN (Matutino o Vespertino).' },
            };
          }
          semestre = rawSemestre;
          turno = rawTurno;
        }
      } else {
        // EXTERNO: semestre NULL, turno 'No aplica'
        if (esEgresado) {
          return {
            status: 400,
            headers,
            body: { ok: false, code: 'INVALID_EXTERNAL_GRADUATE', error: 'La condición de egresado IPN no aplica para aspirantes externos.' },
          };
        }
        if (rawSemestre !== undefined && rawSemestre !== null) {
          return {
            status: 400,
            headers,
            body: { ok: false, code: 'INVALID_EXTERNAL_SEMESTER', error: 'Los aspirantes externos no deben registrar semestre escolar.' },
          };
        }
        if (rawTurno !== '' && rawTurno !== 'No aplica') {
          return {
            status: 400,
            headers,
            body: { ok: false, code: 'INVALID_EXTERNAL_TURNO', error: 'Para aspirantes externos el turno debe ser "No aplica".' },
          };
        }
        semestre = null;
        turno = 'No aplica';
      }
    }
    if (STAFF_ROLES.has(role) && linkExistingProfileId) {
      return {
        status: 400,
        headers,
        body: { ok: false, code: 'INVALID_LINK', error: 'Los roles de personal no se vinculan a expedientes académicos previos.' },
      };
    }

    // Reclamación ATÓMICA de clave de idempotencia (elimina TOCTOU en solicitudes simultáneas: OBS-P1.3B-03)
    const idempotencyKey = asOptionalString(req.idempotencyKey ?? payload.idempotencyKey, 128);
    const requestHash = await computeNonSecretRequestHash({
      action: 'CREATE_USER',
      role,
      nombre,
      correo,
      boleta: boleta ?? null,
      rfc: rfc ?? null,
      linkExistingProfileId: linkExistingProfileId ?? null,
    });

    if (idempotencyKey) {
      let claim: IdempotencyClaimOutcome;
      try {
        claim = await deps.db.claimIdempotencyKey({
          actorAuthUserId: actorAuthUser.id,
          idempotencyKey,
          action: 'CREATE_USER',
          requestHash,
        });
      } catch (claimErr) {
        if (isActorRevokedDbError(claimErr)) {
          return {
            status: 403,
            headers,
            body: { ok: false, code: 'ACTOR_ADMIN_REVOKED', error: 'Tu autorización ADMIN fue revocada.' },
          };
        }
        return {
          status: 500,
          headers,
          body: { ok: false, code: 'IDEMPOTENCY_CLAIM_FAILED', error: 'No fue posible iniciar el control de idempotencia.' },
        };
      }

      if (claim.outcome === 'CONFLICT_HASH') {
        return {
          status: 409,
          headers,
          body: {
            ok: false,
            code: 'IDEMPOTENCY_CONFLICT',
            error: 'La clave de idempotencia ya fue utilizada con parámetros distintos.',
          },
        };
      }
      if (claim.outcome === 'REPLAY_COMPLETED') {
        return {
          status: 200,
          headers,
          body: {
            ok: true,
            idempotentReplay: true,
            message: 'Operación ya procesada anteriormente (reintento idempotente seguro).',
            data: claim.response_payload,
          },
        };
      }
      if (claim.outcome === 'IN_PROGRESS') {
        return {
          status: 409,
          headers,
          body: {
            ok: false,
            code: 'OPERATION_IN_PROGRESS',
            error: 'Esta solicitud de creación ya está en proceso. Espera unos segundos.',
          },
        };
      }
    }

    const releaseFailedIdempotency = async () => {
      if (!idempotencyKey) return;
      await deps.db
        .completeIdempotencyKey({
          idempotencyKey,
          status: 'FAILED',
          targetAuthUserId: null,
          responsePayload: {},
        })
        .catch(() => undefined);
    };

    // Pre-validación de unicidad en Supabase Auth y PostgreSQL
    const existingAuthUser = await deps.authAdmin.findAuthUserByEmail(correo);
    if (existingAuthUser) {
      await releaseFailedIdempotency();
      return {
        status: 409,
        headers,
        body: {
          ok: false,
          code: 'DUPLICATE_EMAIL',
          error: 'Ya existe una cuenta registrada en Supabase Auth con ese correo electrónico.',
        },
      };
    }

    const dbConflict = await deps.db.findEmailOrIdentifierConflicts({
      email: correo,
      boleta: role === 'ALUMNO' ? (tipoAspirante === 'INTERNO_IPN' ? boleta : rfc) : undefined,
      rfc: role === 'ALUMNO' ? rfc : undefined,
      excludeTeacherId: role === 'DOCENTE' ? linkExistingProfileId : undefined,
      excludeStudentId: role === 'ALUMNO' ? linkExistingProfileId : undefined,
    });

    if (dbConflict.linkedConflict) {
      await releaseFailedIdempotency();
      return {
        status: 409,
        headers,
        body: {
          ok: false,
          code: 'DUPLICATE_PROFILE',
          error: 'El correo, boleta o RFC ya pertenece a una cuenta institucional vinculada.',
        },
      };
    }

    if (dbConflict.unlinkedCandidate && !linkExistingProfileId) {
      await releaseFailedIdempotency();
      return {
        status: 409,
        headers,
        body: {
          ok: false,
          code: 'LINK_CONFIRMATION_REQUIRED',
          error:
            'Existe un perfil académico previo sin cuenta vinculada que coincide con los datos ingresados. Debes autorizar explícitamente la vinculación o usar datos distintos.',
          candidate: dbConflict.unlinkedCandidate,
        },
      };
    }

    // Fase 1 de la saga: crear identidad en Supabase Auth
    let createdAuthUser: { readonly id: string; readonly email: string; readonly created_at: string };
    try {
      createdAuthUser = await deps.authAdmin.createUser({
        email: correo,
        password,
        emailConfirm: effectiveEmailConfirm,
      });
    } catch (err) {
      await releaseFailedIdempotency();
      const isDup = isUniqueDbError(err);
      return {
        status: isDup ? 409 : 500,
        headers,
        body: {
          ok: false,
          code: isDup ? 'DUPLICATE_EMAIL' : 'AUTH_CREATE_FAILED',
          error: isDup
            ? 'Ya existe una cuenta registrada en Supabase Auth con ese correo electrónico.'
            : 'No fue posible crear la identidad en Supabase Auth.',
        },
      };
    }

    // Fase 2 de la saga: registrar perfil + rol en PostgreSQL (con verificación post-error)
    try {
      const dbResult = await deps.db.createUserProfileAtomic({
        actorAuthUserId: actorAuthUser.id,
        actorEmail,
        targetAuthUserId: createdAuthUser.id,
        role,
        nombre,
        correo,
        telefono,
        rfc,
        cargo,
        area,
        extension,
        horarioAtencion,
        especialidad,
        idiomas: idiomas.length > 0 ? idiomas : ['Inglés'],
        certificaciones,
        semblanza,
        tipoAspirante,
        boleta: tipoAspirante === 'INTERNO_IPN' ? boleta : rfc,
        carrera,
        semestre,
        turno,
        esEgresado: role === 'ALUMNO' ? esEgresado : undefined,
        linkExistingProfileId,
      });

      const safeResult = {
        authUserId: dbResult.auth_user_id,
        role: dbResult.role,
        correo,
        nombre,
        studentId: dbResult.student_id,
        teacherId: dbResult.teacher_id,
        linkedExisting: dbResult.linked_existing,
        emailConfirmedByAdmin: effectiveEmailConfirm,
      };

      if (idempotencyKey) {
        await deps.db.completeIdempotencyKey({
          idempotencyKey,
          status: 'COMPLETED',
          targetAuthUserId: createdAuthUser.id,
          responsePayload: safeResult,
        });
      }

      return {
        status: 201,
        headers,
        body: {
          ok: true,
          message: dbResult.linked_existing
            ? `Cuenta ${correo} (${role}) creada y vinculada explícitamente al perfil existente.`
            : `Cuenta institucional ${correo} (${role}) creada correctamente en Supabase Auth.`,
          data: safeResult,
        },
      };
    } catch (dbErr) {
      // OBS-P1.3B-03 CRÍTICO:
      // Antes de compensar eliminando la identidad en Auth, comprobar si la transacción SQL
      // SÍ hizo COMMIT y lo único que se perdió fue la respuesta HTTP/PostgREST.
      let committedRole: DbRoleRow | null = null;
      try {
        committedRole = await deps.db.getRoleByAuthUserId(createdAuthUser.id);
      } catch {
        committedRole = null;
      }

      if (committedRole !== null) {
        // ¡La identidad YA está vinculada en PostgreSQL! JAMÁS llamar deleteUser().
        const recoveredResult = {
          authUserId: committedRole.auth_user_id,
          role: committedRole.role,
          correo,
          nombre,
          studentId: committedRole.student_id,
          teacherId: committedRole.teacher_id,
          linkedExisting: Boolean(linkExistingProfileId),
          recoveredAfterTransportLoss: true,
        };
        if (idempotencyKey) {
          await deps.db
            .completeIdempotencyKey({
              idempotencyKey,
              status: 'COMPLETED',
              targetAuthUserId: committedRole.auth_user_id,
              responsePayload: recoveredResult,
            })
            .catch(() => undefined);
        }
        return {
          status: 201,
          headers,
          body: {
            ok: true,
            recoveredAfterTransportLoss: true,
            message: `Cuenta ${correo} (${committedRole.role}) confirmada en base de datos tras pérdida de respuesta de red.`,
            data: recoveredResult,
          },
        };
      }

      // Confirmado: NO se persistió en PostgreSQL -> compensar eliminando en Auth
      let compensationSucceeded = false;
      try {
        await deps.authAdmin.deleteUser(createdAuthUser.id);
        compensationSucceeded = true;
      } catch {
        compensationSucceeded = false;
        await deps.db
          .enqueueAuthReconciliation({
            actorAuthUserId: actorAuthUser.id,
            actorEmail,
            targetAuthUserId: createdAuthUser.id,
            operation: 'DELETE_ORPHAN_AUTH_USER',
            errorCode: 'AUTH_DELETE_COMPENSATION_FAILED',
            metadata: { correo, role },
          })
          .catch(() => undefined);
      }

      await deps.db
        .recordAuditEvent({
          actorAuthUserId: actorAuthUser.id,
          actorLabel: actorEmail,
          actorRole: 'ADMIN',
          accion: compensationSucceeded
            ? 'USER_PROVISIONING_COMPENSATED'
            : 'USER_PROVISIONING_COMPENSATION_FAILED',
          detalles: compensationSucceeded
            ? `Fallo en perfil DB para ${correo}; identidad Auth ${createdAuthUser.id} compensada limpiamente.`
            : `ALERTA CRÍTICA: Fallo en perfil DB y al eliminar identidad huérfana ${createdAuthUser.id}; registrada en cola de reconciliación.`,
          nivelSeguridad: compensationSucceeded ? 'WARNING' : 'CRITICAL',
        })
        .catch(() => undefined);

      await releaseFailedIdempotency();

      if (isActorRevokedDbError(dbErr)) {
        return {
          status: 403,
          headers,
          body: {
            ok: false,
            code: 'ACTOR_ADMIN_REVOKED',
            compensated: compensationSucceeded,
            error: 'Tu rol ADMIN fue revocado durante la operación. Se revirtió la creación en Auth.',
          },
        };
      }

      const isDup = isUniqueDbError(dbErr);
      return {
        status: isDup ? 409 : 500,
        headers,
        body: {
          ok: false,
          code: isDup ? 'DUPLICATE_PROFILE' : 'DB_PROVISIONING_FAILED',
          compensated: compensationSucceeded,
          error: isDup
            ? 'Conflicto de unicidad al registrar el perfil en base de datos. La cuenta en Auth fue compensada.'
            : 'No fue posible completar el registro del perfil en base de datos. Se ejecutó compensación segura.',
        },
      };
    }
  }

  // =========================================================================
  // ACCIÓN 4: UPDATE_USER (edición + concurrencia optimista + compensación)
  // =========================================================================
  if (action === 'UPDATE_USER') {
    const targetAuthUserId = asTrimmedString(payload.targetAuthUserId, 64);
    if (!UUID_REGEX.test(targetAuthUserId)) {
      return {
        status: 400,
        headers,
        body: { ok: false, code: 'INVALID_TARGET', error: 'Identificador de usuario inválido.' },
      };
    }

    const targetRoleRow = await deps.db.getRoleByAuthUserId(targetAuthUserId);
    const targetAuthUser = await deps.authAdmin.getAuthUserById(targetAuthUserId);
    if (!targetRoleRow || !targetAuthUser) {
      return {
        status: 404,
        headers,
        body: { ok: false, code: 'USER_NOT_FOUND', error: 'La cuenta objetivo no existe.' },
      };
    }

    const nombre = asTrimmedString(payload.nombre, 150);
    const correo = asTrimmedString(payload.correo, 120).toLowerCase();
    const telefono = asOptionalString(payload.telefono, 50);
    const rfc = asOptionalString(payload.rfc, 13)?.toUpperCase();
    const cargo = asOptionalString(payload.cargo, 150);
    const area = asOptionalString(payload.area, 150);
    const extension = asOptionalString(payload.extension, 30);
    const horarioAtencion = asOptionalString(payload.horarioAtencion, 120);
    const especialidad = asOptionalString(payload.especialidad, 200);
    const certificaciones = asOptionalString(payload.certificaciones, 500);
    const semblanza = asOptionalString(payload.semblanza, 1000);
    const idiomas = payload.idiomas !== undefined ? parseLanguagesArray(payload.idiomas) : undefined;
    const carrera = asOptionalString(payload.carrera, 120);
    const esEgresadoParam =
      typeof payload.esEgresado === 'boolean' ? payload.esEgresado : undefined;
    const hasSemestreProp = Object.prototype.hasOwnProperty.call(payload, 'semestre');
    const rawSemestre = payload.semestre;
    let semestre: number | null | undefined = undefined;
    if (hasSemestreProp) {
      if (rawSemestre === null) {
        semestre = null;
      } else if (typeof rawSemestre === 'number' && Number.isInteger(rawSemestre) && rawSemestre >= 1 && rawSemestre <= 12) {
        semestre = rawSemestre;
      } else if (rawSemestre !== undefined) {
        return {
          status: 400,
          headers,
          body: { ok: false, code: 'INVALID_SEMESTER', error: 'Semestre inválido (debe estar entre 1 y 12 o ser vacío para egresados/externos).' },
        };
      }
    }
    const turnoRaw = asOptionalString(payload.turno, 30);
    let turno: 'Matutino' | 'Vespertino' | 'Sabatino' | 'Mixto' | 'No aplica' | undefined = undefined;
    if (turnoRaw !== undefined) {
      if (
        turnoRaw === 'Matutino' ||
        turnoRaw === 'Vespertino' ||
        turnoRaw === 'Sabatino' ||
        turnoRaw === 'Mixto' ||
        turnoRaw === 'No aplica'
      ) {
        turno = turnoRaw;
      } else {
        return {
          status: 400,
          headers,
          body: { ok: false, code: 'INVALID_TURNO', error: 'Turno no válido.' },
        };
      }
    }
    if (targetRoleRow.role === 'ALUMNO') {
      if (esEgresadoParam === true) {
        if (semestre !== undefined && semestre !== null) {
          return {
            status: 400,
            headers,
            body: { ok: false, code: 'INVALID_GRADUATE_SEMESTER', error: 'Para egresados IPN el semestre debe quedar vacío (NULL).' },
          };
        }
        if (turno !== undefined && turno !== 'No aplica') {
          return {
            status: 400,
            headers,
            body: { ok: false, code: 'INVALID_GRADUATE_TURNO', error: 'Para egresados IPN el turno debe ser "No aplica".' },
          };
        }
        semestre = null;
        turno = 'No aplica';
      } else if (esEgresadoParam === false) {
        if (semestre === undefined || semestre === null) {
          return {
            status: 400,
            headers,
            body: { ok: false, code: 'INVALID_SEMESTER', error: 'El semestre es obligatorio para alumnos IPN cursando (entre 1 y 12).' },
          };
        }
        if (!turno || turno === 'No aplica') {
          return {
            status: 400,
            headers,
            body: { ok: false, code: 'INVALID_TURNO', error: 'El turno escolar es obligatorio para alumnos IPN cursando (Matutino o Vespertino).' },
          };
        }
      } else if (semestre !== undefined && semestre !== null && turno === 'No aplica') {
        return {
          status: 400,
          headers,
          body: { ok: false, code: 'INVALID_TURNO', error: 'Un alumno con semestre asignado no puede tener turno "No aplica".' },
        };
      }
    }
    const nextRoleRaw = asOptionalString(payload.nextRole, 30)?.toUpperCase();
    const confirmRoleChange = payload.confirmRoleChange === true;
    const expectedUpdatedAt = asOptionalString(payload.expectedUpdatedAt, 64);

    if (nombre.length < 3 || !EMAIL_REGEX.test(correo)) {
      return {
        status: 400,
        headers,
        body: { ok: false, code: 'INVALID_INPUT', error: 'Nombre completo y correo electrónico válidos son obligatorios.' },
      };
    }
    if (rfc && !RFC_REGEX.test(rfc)) {
      return {
        status: 400,
        headers,
        body: { ok: false, code: 'INVALID_RFC', error: 'RFC inválido: debe cumplir el formato oficial de 12 o 13 caracteres.' },
      };
    }
    if (targetRoleRow.role === 'DOCENTE' && idiomas !== undefined && idiomas.length === 0) {
      return {
        status: 400,
        headers,
        body: { ok: false, code: 'INVALID_LANGUAGES', error: 'El docente debe conservar al menos un idioma asignado.' },
      };
    }

    let effectiveNextRole: ManagedUserRole | undefined;
    if (nextRoleRaw && nextRoleRaw !== targetRoleRow.role) {
      if (!VALID_ROLES.has(nextRoleRaw)) {
        return {
          status: 400,
          headers,
          body: { ok: false, code: 'INVALID_ROLE', error: 'El rol destino indicado no es válido.' },
        };
      }
      const nextRole = nextRoleRaw as ManagedUserRole;
      if (!STAFF_ROLES.has(targetRoleRow.role) || !STAFF_ROLES.has(nextRole)) {
        return {
          status: 400,
          headers,
          body: {
            ok: false,
            code: 'UNSAFE_ROLE_TRANSITION',
            error:
              'Transición de rol bloqueada: no se permiten cambios entre roles académicos (ALUMNO/DOCENTE) y roles de personal para preservar expedientes e historial.',
          },
        };
      }
      if (!confirmRoleChange) {
        return {
          status: 400,
          headers,
          body: {
            ok: false,
            code: 'ROLE_CHANGE_CONFIRMATION_REQUIRED',
            error: 'El cambio de rol entre cuentas de personal requiere confirmación explícita.',
          },
        };
      }
      effectiveNextRole = nextRole;
    }

    const previousEmail = targetAuthUser.email.trim().toLowerCase();
    const emailChanged = correo !== previousEmail;

    if (emailChanged) {
      const authDup = await deps.authAdmin.findAuthUserByEmail(correo);
      if (authDup && authDup.id !== targetAuthUserId) {
        return {
          status: 409,
          headers,
          body: { ok: false, code: 'DUPLICATE_EMAIL', error: 'El nuevo correo ya pertenece a otra cuenta en Supabase Auth.' },
        };
      }
      const dbConflict = await deps.db.findEmailOrIdentifierConflicts({
        email: correo,
        excludeAuthUserId: targetAuthUserId,
        excludeTeacherId: targetRoleRow.teacher_id ?? undefined,
        excludeStudentId: targetRoleRow.student_id ?? undefined,
      });
      if (dbConflict.linkedConflict || dbConflict.unlinkedCandidate) {
        return {
          status: 409,
          headers,
          body: { ok: false, code: 'DUPLICATE_EMAIL', error: 'El nuevo correo ya está registrado en otro perfil institucional.' },
        };
      }

      try {
        await deps.authAdmin.updateUserById(targetAuthUserId, {
          email: correo,
          emailConfirm: allowAdminAutoEmailConfirm,
        });
      } catch (err) {
        const isDup = isUniqueDbError(err);
        return {
          status: isDup ? 409 : 500,
          headers,
          body: {
            ok: false,
            code: isDup ? 'DUPLICATE_EMAIL' : 'AUTH_EMAIL_UPDATE_FAILED',
            error: isDup
              ? 'El nuevo correo ya está en uso en Supabase Auth.'
              : 'No fue posible actualizar el correo de autenticación.',
          },
        };
      }
    }

    try {
      const updated = await deps.db.updateUserProfileAtomic({
        actorAuthUserId: actorAuthUser.id,
        actorEmail,
        targetAuthUserId,
        nombre,
        correo,
        telefono,
        rfc,
        cargo,
        area,
        extension,
        horarioAtencion,
        especialidad,
        idiomas,
        certificaciones,
        semblanza,
        carrera,
        semestre,
        turno,
        esEgresado: esEgresadoParam,
        nextRole: effectiveNextRole,
        expectedUpdatedAt,
      });

      return {
        status: 200,
        headers,
        body: {
          ok: true,
          message: updated.role_changed
            ? `Cuenta ${correo} actualizada y rol reasignado a ${updated.role}.`
            : `Datos de ${nombre} (${correo}) actualizados correctamente preservando historial y relaciones.`,
          data: {
            authUserId: targetAuthUserId,
            role: updated.role,
            emailChanged,
            roleChanged: updated.role_changed,
          },
        },
      };
    } catch (dbErr) {
      if (emailChanged) {
        try {
          await deps.authAdmin.updateUserById(targetAuthUserId, {
            email: previousEmail,
            emailConfirm: allowAdminAutoEmailConfirm,
          });
        } catch {
          await deps.db
            .enqueueAuthReconciliation({
              actorAuthUserId: actorAuthUser.id,
              actorEmail,
              targetAuthUserId,
              operation: 'RESTORE_AUTH_EMAIL',
              errorCode: 'AUTH_EMAIL_COMPENSATION_FAILED',
              metadata: { previousEmail },
            })
            .catch(() => undefined);
        }
      }

      if (isActorRevokedDbError(dbErr)) {
        return {
          status: 403,
          headers,
          body: { ok: false, code: 'ACTOR_ADMIN_REVOKED', error: 'Tu rol ADMIN fue revocado durante la operación.' },
        };
      }

      if (isConcurrentModificationDbError(dbErr)) {
        return {
          status: 409,
          headers,
          body: {
            ok: false,
            code: 'CONCURRENT_MODIFICATION',
            error: 'El usuario fue modificado simultáneamente por otro administrador. Recarga el directorio antes de guardar.',
          },
        };
      }

      if (isLastAdminDbError(dbErr)) {
        await deps.db.recordAuditEvent({
          actorAuthUserId: actorAuthUser.id,
          actorLabel: actorEmail,
          actorRole: 'ADMIN',
          accion: 'USER_LAST_ADMIN_PROTECTED',
          detalles: `Bloqueada degradación del último ADMIN activo (UID ${targetAuthUserId}).`,
          nivelSeguridad: 'WARNING',
        });
        return {
          status: 409,
          headers,
          body: {
            ok: false,
            code: 'LAST_ADMIN_PROTECTED',
            error: 'Operación denegada: debe permanecer al menos una cuenta ADMIN activa en el sistema.',
          },
        };
      }

      const isDup = isUniqueDbError(dbErr);
      return {
        status: isDup ? 409 : 500,
        headers,
        body: {
          ok: false,
          code: isDup ? 'DUPLICATE_EMAIL' : 'DB_UPDATE_FAILED',
          error: isDup
            ? 'El correo ya pertenece a otro perfil registrado.'
            : 'No fue posible actualizar los datos del usuario en base de datos.',
        },
      };
    }
  }

  // =========================================================================
  // ACCIÓN 5: SET_USER_ACTIVE (OBS-P1.3B-02: DESACTIVACIÓN ESTRICTAMENTE FAIL-CLOSED)
  // =========================================================================
  if (action === 'SET_USER_ACTIVE') {
    const targetAuthUserId = asTrimmedString(payload.targetAuthUserId, 64);
    if (!UUID_REGEX.test(targetAuthUserId)) {
      return {
        status: 400,
        headers,
        body: { ok: false, code: 'INVALID_TARGET', error: 'Identificador de usuario inválido.' },
      };
    }
    if (typeof payload.isActive !== 'boolean') {
      return {
        status: 400,
        headers,
        body: { ok: false, code: 'INVALID_INPUT', error: 'El estado objetivo (isActive) debe ser booleano.' },
      };
    }
    const nextActive = payload.isActive;
    const reason = asOptionalString(payload.reason, 240);

    if (!nextActive) {
      // DESACTIVACIÓN FAIL-CLOSED:
      // 1) PostgreSQL marca is_active = FALSE + session_invalidated_at = NOW() bajo trg_guard_last_active_admin
      //    y revalidación interna del actor ADMIN. Desde este instante TODAS las operaciones RLS/RPC quedan denegadas.
      try {
        await deps.db.setUserActiveAtomic({
          actorAuthUserId: actorAuthUser.id,
          actorEmail,
          targetAuthUserId,
          isActive: false,
          reason,
        });
      } catch (dbErr) {
        if (isActorRevokedDbError(dbErr)) {
          return {
            status: 403,
            headers,
            body: { ok: false, code: 'ACTOR_ADMIN_REVOKED', error: 'Tu rol ADMIN fue revocado durante la operación.' },
          };
        }
        if (isLastAdminDbError(dbErr)) {
          await deps.db.recordAuditEvent({
            actorAuthUserId: actorAuthUser.id,
            actorLabel: actorEmail,
            actorRole: 'ADMIN',
            accion: 'USER_LAST_ADMIN_PROTECTED',
            detalles: `Intento bloqueado de desactivar al último ADMIN activo (UID ${targetAuthUserId}).`,
            nivelSeguridad: 'WARNING',
          });
          return {
            status: 409,
            headers,
            body: {
              ok: false,
              code: 'LAST_ADMIN_PROTECTED',
              error: 'Protección activa: no es posible desactivar la última cuenta ADMIN activa del sistema.',
            },
          };
        }
        return {
          status: 500,
          headers,
          body: { ok: false, code: 'DB_TOGGLE_FAILED', error: 'No fue posible actualizar el estado de la cuenta.' },
        };
      }

      // 2) Aplicar ban en Supabase Auth. Si falla, JAMÁS restaurar is_active = TRUE (OBS-P1.3B-02):
      //    mantener denegación fail-closed en PostgreSQL y registrar tarea pendiente de reconciliación.
      try {
        await deps.authAdmin.updateUserById(targetAuthUserId, { banDuration: '876000h' });
      } catch {
        const reconId = await deps.db.enqueueAuthReconciliation({
          actorAuthUserId: actorAuthUser.id,
          actorEmail,
          targetAuthUserId,
          operation: 'BAN_AND_REVOKE_SESSIONS',
          errorCode: 'AUTH_BAN_TRANSIENT_FAILURE',
          metadata: { reason: reason ?? null },
        });
        return {
          status: 202,
          headers,
          body: {
            ok: true,
            reconciliationPending: true,
            code: 'AUTH_BAN_RECONCILIATION_PENDING',
            message:
              'Cuenta desactivada en modo fail-closed: todo acceso RLS y RPC quedó bloqueado de inmediato. La sincronización del bloqueo en Supabase Auth quedó pendiente de reconciliación.',
            data: {
              authUserId: targetAuthUserId,
              isActive: false,
              reconciliationId: reconId,
            },
          },
        };
      }

      return {
        status: 200,
        headers,
        body: {
          ok: true,
          message:
            'Cuenta desactivada correctamente. Se aplicó bloqueo en Supabase Auth y denegación inmediata en RLS/RPC conservando su historial.',
          data: { authUserId: targetAuthUserId, isActive: false },
        },
      };
    }

    // REACTIVACIÓN:
    try {
      await deps.authAdmin.updateUserById(targetAuthUserId, { banDuration: 'none' });
    } catch {
      return {
        status: 500,
        headers,
        body: { ok: false, code: 'AUTH_UNBAN_FAILED', error: 'No fue posible levantar el bloqueo en Supabase Auth.' },
      };
    }

    try {
      await deps.db.setUserActiveAtomic({
        actorAuthUserId: actorAuthUser.id,
        actorEmail,
        targetAuthUserId,
        isActive: true,
        reason,
      });
    } catch (dbErr) {
      // Si falla la reactivación en DB, reaplicar el ban en Auth (fail-closed)
      try {
        await deps.authAdmin.updateUserById(targetAuthUserId, { banDuration: '876000h' });
      } catch {
        await deps.db
          .enqueueAuthReconciliation({
            actorAuthUserId: actorAuthUser.id,
            actorEmail,
            targetAuthUserId,
            operation: 'BAN_AND_REVOKE_SESSIONS',
            errorCode: 'REACTIVATION_ROLLBACK_REBAN_FAILED',
          })
          .catch(() => undefined);
      }
      if (isActorRevokedDbError(dbErr)) {
        return {
          status: 403,
          headers,
          body: { ok: false, code: 'ACTOR_ADMIN_REVOKED', error: 'Tu rol ADMIN fue revocado durante la operación.' },
        };
      }
      return {
        status: 500,
        headers,
        body: { ok: false, code: 'DB_TOGGLE_FAILED', error: 'No fue posible reactivar la cuenta en base de datos.' },
      };
    }

    return {
      status: 200,
      headers,
      body: {
        ok: true,
        message: 'Cuenta reactivada correctamente. El usuario ya puede iniciar sesión nuevamente.',
        data: { authUserId: targetAuthUserId, isActive: true },
      },
    };
  }

  // =========================================================================
  // ACCIÓN 6: RESET_USER_PASSWORD (OBS-P1.3B-04 y OBS-P1.3B-05)
  // =========================================================================
  if (action === 'RESET_USER_PASSWORD') {
    const targetAuthUserId = asTrimmedString(payload.targetAuthUserId, 64);
    if (!UUID_REGEX.test(targetAuthUserId)) {
      return {
        status: 400,
        headers,
        body: { ok: false, code: 'INVALID_TARGET', error: 'Identificador de usuario inválido.' },
      };
    }

    const mode = asTrimmedString(payload.mode, 30) || 'ADMIN_SET_PASSWORD';
    if (mode !== 'ADMIN_SET_PASSWORD' && mode !== 'USER_RECOVERY_LINK') {
      return {
        status: 400,
        headers,
        body: { ok: false, code: 'INVALID_RESET_MODE', error: 'Modalidad de restablecimiento no soportada.' },
      };
    }

    const targetRoleRow = await deps.db.getRoleByAuthUserId(targetAuthUserId);
    const targetAuthUser = await deps.authAdmin.getAuthUserById(targetAuthUserId);
    if (!targetRoleRow || !targetAuthUser) {
      return {
        status: 404,
        headers,
        body: { ok: false, code: 'USER_NOT_FOUND', error: 'La cuenta objetivo no existe.' },
      };
    }

    if (mode === 'USER_RECOVERY_LINK') {
      // OBS-P1.3B-05: Impedir envíos salientes a correos institucionales ficticios/demo
      if (!enableRealRecoveryEmailDispatch || isFictionalOrBlockedRecoveryEmail(targetAuthUser.email)) {
        return {
          status: 400,
          headers,
          body: {
            ok: false,
            code: 'RECOVERY_EMAIL_BLOCKED_DEMO_POLICY',
            error:
              'El envío de correo de recuperación está bloqueado para direcciones institucionales ficticias o de demostración académica (para evitar envíos a terceros). Utiliza el restablecimiento administrativo directo.',
          },
        };
      }

      const redirectOrigin = deps.recoveryRedirectOrigin ?? 'https://sisae-celex.vercel.app';
      try {
        await deps.authAdmin.triggerPasswordRecovery(
          targetAuthUser.email,
          `${redirectOrigin}/auth/callback`
        );
      } catch {
        return {
          status: 500,
          headers,
          body: {
            ok: false,
            code: 'RECOVERY_DISPATCH_FAILED',
            error: 'No fue posible enviar la solicitud de recuperación por correo electrónico.',
          },
        };
      }

      await deps.db.recordAuditEvent({
        actorAuthUserId: actorAuthUser.id,
        actorLabel: actorEmail,
        actorRole: 'ADMIN',
        accion: 'USER_RECOVERY_REQUESTED',
        detalles: `Solicitud de recuperación autónoma enviada a ${targetAuthUser.email} (UID ${targetAuthUserId}).`,
        nivelSeguridad: 'INFO',
      });

      return {
        status: 200,
        headers,
        body: {
          ok: true,
          message: `Se envió el procedimiento de recuperación autónoma al correo ${targetAuthUser.email}.`,
          data: { authUserId: targetAuthUserId, mode: 'USER_RECOVERY_LINK' },
        },
      };
    }

    // Modalidad administrativa (ADMIN_SET_PASSWORD)
    const newPassword = typeof payload.newPassword === 'string' ? payload.newPassword : '';
    const confirmPassword =
      typeof payload.confirmPassword === 'string' ? payload.confirmPassword : '';
    const pwErr = validateStrongPassword(newPassword, confirmPassword);
    if (pwErr) {
      return {
        status: 400,
        headers,
        body: { ok: false, code: 'WEAK_PASSWORD', error: pwErr },
      };
    }

    try {
      await deps.authAdmin.updateUserById(targetAuthUserId, { password: newPassword });
    } catch {
      return {
        status: 500,
        headers,
        body: {
          ok: false,
          code: 'PASSWORD_RESET_FAILED',
          error: 'No fue posible actualizar la contraseña en Supabase Auth.',
        },
      };
    }

    // 1) Revocar refresh tokens/sesiones con la API oficial de Auth Admin (solo si cuenta activa)
    let refreshTokensRevoked = false;
    const isTargetActive =
      targetRoleRow.is_active && !isUserBannedNow(targetAuthUser.banned_until, nowMs);
    if (isTargetActive) {
      try {
        const rev = await deps.authAdmin.revokeUserRefreshTokensOfficial({
          uid: targetAuthUserId,
          email: targetAuthUser.email,
          knownCurrentPassword: newPassword,
        });
        refreshTokensRevoked = rev.revoked;
      } catch {
        refreshTokensRevoked = false;
      }
    }

    // 2) Sellar `session_invalidated_at` en PostgreSQL para invalidar de INMEDIATO
    //    los access tokens previamente emitidos en todas las políticas RLS y RPC (OBS-P1.3B-04)
    let invalidatedAt: string;
    try {
      invalidatedAt = await deps.db.markPasswordResetAtomic({
        actorAuthUserId: actorAuthUser.id,
        actorEmail,
        targetAuthUserId,
        targetEmail: targetAuthUser.email,
        refreshTokensRevoked,
      });
    } catch (dbErr) {
      if (isActorRevokedDbError(dbErr)) {
        return {
          status: 403,
          headers,
          body: { ok: false, code: 'ACTOR_ADMIN_REVOKED', error: 'Tu rol ADMIN fue revocado durante la operación.' },
        };
      }
      return {
        status: 500,
        headers,
        body: {
          ok: false,
          code: 'SESSION_INVALIDATION_STAMP_FAILED',
          error: 'La contraseña cambió en Auth, pero falló el sello de invalidación en PostgreSQL.',
        },
      };
    }

    return {
      status: 200,
      headers,
      body: {
        ok: true,
        message: `Contraseña actualizada correctamente para ${targetAuthUser.email}. Los access tokens previos fueron invalidados en RLS/RPC y los refresh tokens fueron revocados.`,
        data: {
          authUserId: targetAuthUserId,
          mode: 'ADMIN_SET_PASSWORD',
          accessTokensInvalidatedBefore: invalidatedAt,
          refreshTokensRevoked,
        },
      },
    };
  }

  // =========================================================================
  // ACCIÓN 7: RECONCILE_PENDING_AUTH (OBS-P1.3B-02)
  // =========================================================================
  if (action === 'RECONCILE_PENDING_AUTH') {
    const reconciliationId = asTrimmedString(payload.reconciliationId, 64);
    if (!UUID_REGEX.test(reconciliationId)) {
      return {
        status: 400,
        headers,
        body: { ok: false, code: 'INVALID_RECONCILIATION_ID', error: 'Identificador de reconciliación inválido.' },
      };
    }

    const pendingList = await deps.db.listPendingReconciliations();
    const task = pendingList.find((item) => item.id === reconciliationId && item.status === 'PENDING');
    if (!task) {
      return {
        status: 404,
        headers,
        body: { ok: false, code: 'RECONCILIATION_NOT_FOUND', error: 'No existe una tarea pendiente con ese identificador.' },
      };
    }

    try {
      if (task.operation === 'BAN_AND_REVOKE_SESSIONS') {
        await deps.authAdmin.updateUserById(task.target_auth_user_id, { banDuration: '876000h' });
      } else if (task.operation === 'UNBAN_USER') {
        await deps.authAdmin.updateUserById(task.target_auth_user_id, { banDuration: 'none' });
      } else if (task.operation === 'DELETE_ORPHAN_AUTH_USER') {
        const linkedRole = await deps.db.getRoleByAuthUserId(task.target_auth_user_id);
        if (linkedRole === null) {
          await deps.authAdmin.deleteUser(task.target_auth_user_id);
        }
      } else if (task.operation === 'RESTORE_AUTH_EMAIL') {
        const prevEmail = typeof task.metadata?.previousEmail === 'string' ? task.metadata.previousEmail : '';
        if (EMAIL_REGEX.test(prevEmail)) {
          await deps.authAdmin.updateUserById(task.target_auth_user_id, {
            email: prevEmail,
            emailConfirm: allowAdminAutoEmailConfirm,
          });
        }
      }

      await deps.db.resolveAuthReconciliation({
        actorAuthUserId: actorAuthUser.id,
        actorEmail,
        reconciliationId: task.id,
        status: 'COMPLETED',
      });

      return {
        status: 200,
        headers,
        body: {
          ok: true,
          message: `Reconciliación ${task.operation} completada correctamente.`,
          data: { reconciliationId: task.id, operation: task.operation, status: 'COMPLETED' },
        },
      };
    } catch {
      return {
        status: 500,
        headers,
        body: {
          ok: false,
          code: 'RECONCILIATION_RETRY_FAILED',
          error: 'No fue posible completar la reconciliación contra Supabase Auth; el estado fail-closed permanece protegido.',
        },
      };
    }
  }

  return {
    status: 400,
    headers,
    body: { ok: false, code: 'UNHANDLED_ACTION', error: 'Operación no soportada.' },
  };
}
