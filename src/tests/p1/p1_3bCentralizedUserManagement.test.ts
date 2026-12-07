import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  DEFAULT_ALLOWED_CORS_ORIGINS,
  SlidingWindowRateLimiter,
  handleAdminUserManagementRequest,
  isFictionalOrBlockedRecoveryEmail,
  type AdminUserDbPort,
  type AuthAdminPort,
  type AuthAdminUserRecord,
  type DbRoleRow,
  type DbStaffProfileRow,
  type DbStudentRow,
  type DbTeacherRow,
  type IdempotencyClaimOutcome,
  type ManagedUserRole,
  type PendingAuthReconciliationItem,
  type RemoteUserAuditEvent,
} from '../../../supabase/functions/admin-user-management/core';
import { RemoteUserManagementRepository } from '../../layer3_data/remoteUserManagementRepository';
import {
  RemoteUserManagementService,
  filterRemoteManagedUsers,
  isStaffRoleTransitionAllowed,
  validateRemotePasswordStrength,
} from '../../layer2_business/remoteUserManagementService';
import { userManagementService } from '../../layer2_business/userManagementService';
import {
  setAuthConfigInputOverrideForTests,
  setAuthModeOverrideForTests,
} from '../../layer2_business/authModeConfig';
import type { AuthConfigInput } from '../../layer2_business/auth/authContracts';
import type { AuthSession } from '../../types';
import type { AuthSessionCoordinator } from '../../layer2_business/auth/authSessionCoordinator';
import { RemoteUserManagementView } from '../../layer1_presentation/components/coordination/RemoteUserManagementView';

const OFFICIAL_REMOTE_URL = 'https://ggfososkxgadtzomitxb.supabase.co';
const SYNTHETIC_PUBLISHABLE_KEY = 'sb_publishable_p1_3b_synthetic_key_001';
const ADMIN_1_UID = '11111111-1111-4111-8111-111111111111';
const COORD_UID = '22222222-2222-4222-8222-222222222222';
const STAFF_UID = '33333333-3333-4333-8333-333333333333';
const TEACHER_UID = '44444444-4444-4444-8444-444444444444';
const STUDENT_UID = '55555555-5555-4555-8555-555555555555';

function makeRemoteConfigInput(): AuthConfigInput {
  return {
    rawMode: 'SUPABASE_AUTH',
    rawSupabaseUrl: OFFICIAL_REMOTE_URL,
    rawSupabaseKey: SYNTHETIC_PUBLISHABLE_KEY,
    isBuildCommand: false,
    prod: false,
    dev: true,
    viteMode: 'development',
    nodeEnv: 'development',
    hostname: '127.0.0.1',
  };
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

interface StoredIdempotencyRow {
  idempotency_key: string;
  actor_auth_user_id: string;
  action: string;
  request_hash: string;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';
  target_auth_user_id: string | null;
  response_payload: Record<string, unknown>;
}

class LocalEdgeIntegrationHarness {
  public authUsers = new Map<string, Mutable<AuthAdminUserRecord> & { password: string }>();
  public tokenToUid = new Map<string, string>();
  public revokedRefreshUids: string[] = [];
  public deletedAuthUids: string[] = [];
  public recoveryDispatches: Array<{ email: string; redirectTo: string }> = [];
  public createdEmailConfirmFlags: boolean[] = [];

  public roles = new Map<string, DbRoleRow>();
  public staffProfiles = new Map<string, DbStaffProfileRow>();
  public teachers = new Map<string, Mutable<DbTeacherRow>>();
  public students = new Map<string, Mutable<DbStudentRow>>();
  public idempotency = new Map<string, StoredIdempotencyRow>();
  public reconciliations = new Map<string, Mutable<PendingAuthReconciliationItem>>();
  public auditEvents: RemoteUserAuditEvent[] = [];

  public failNextDbCreate = false;
  public commitThenDropDbCreateResponse = false;
  public failNextDbUpdate = false;
  public failNextAuthBan = false;
  public createUserDelayMs = 0;
  public revokeActorMidFlightUid: string | null = null;
  public allowAdminAutoEmailConfirm = true;
  public enableRealRecoveryEmailDispatch = false;

  private uidSeq = 10;
  private reconSeq = 0;
  private adminLockChain: Promise<void> = Promise.resolve();
  public rateLimiter = new SlidingWindowRateLimiter();

  constructor() {
    const nowIso = '2026-12-05T12:00:00.000Z';

    this.seedAuthUser(ADMIN_1_UID, 'admin.celex@ipn.mx', 'ClaveAdmin#2026', 'tok-admin-1');
    this.roles.set(ADMIN_1_UID, {
      auth_user_id: ADMIN_1_UID,
      role: 'ADMIN',
      student_id: null,
      teacher_id: null,
      is_active: true,
      session_invalidated_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    });
    this.staffProfiles.set(ADMIN_1_UID, {
      auth_user_id: ADMIN_1_UID,
      nombre_completo: 'Administrador del Sistema CELEX',
      correo: 'admin.celex@ipn.mx',
      telefono: '5556242000',
      rfc: null,
      cargo: 'Administrador General',
      area: 'CELEX UPIICSA',
      extension: '70100',
      horario_atencion: 'L-V 09:00-18:00',
      origen: 'BOOTSTRAP_REMOTO',
      created_at: nowIso,
      updated_at: nowIso,
    });

    this.seedAuthUser(COORD_UID, 'coord.prueba@ipn.mx', 'ClaveCoord#2026', 'tok-coord');
    this.roles.set(COORD_UID, {
      auth_user_id: COORD_UID,
      role: 'COORDINADOR',
      student_id: null,
      teacher_id: null,
      is_active: true,
      session_invalidated_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    });
    this.staffProfiles.set(COORD_UID, {
      auth_user_id: COORD_UID,
      nombre_completo: 'Coordinador Académico Demo',
      correo: 'coord.prueba@ipn.mx',
      telefono: '5556242001',
      rfc: null,
      cargo: 'Coordinador Académico',
      area: 'CELEX UPIICSA',
      extension: '70101',
      horario_atencion: 'L-V 09:00-17:00',
      origen: 'GESTION_USUARIOS',
      created_at: nowIso,
      updated_at: nowIso,
    });

    this.seedAuthUser(STAFF_UID, 'ventanilla.prueba@ipn.mx', 'ClaveStaff#2026', 'tok-staff');
    this.roles.set(STAFF_UID, {
      auth_user_id: STAFF_UID,
      role: 'ADMINISTRATIVO',
      student_id: null,
      teacher_id: null,
      is_active: true,
      session_invalidated_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    });
    this.staffProfiles.set(STAFF_UID, {
      auth_user_id: STAFF_UID,
      nombre_completo: 'Personal Ventanilla Demo',
      correo: 'ventanilla.prueba@ipn.mx',
      telefono: '5556242002',
      rfc: null,
      cargo: 'Ventanilla Control Escolar',
      area: 'CELEX UPIICSA',
      extension: null,
      horario_atencion: null,
      origen: 'GESTION_USUARIOS',
      created_at: nowIso,
      updated_at: nowIso,
    });

    this.seedAuthUser(TEACHER_UID, 'docente.vinculado@ipn.mx', 'ClaveDoc#2026', 'tok-teacher');
    this.teachers.set('prof-01', {
      id: 'prof-01',
      nombre_completo: 'Mtro. Docente Vinculado',
      especialidad: 'Inglés Académico',
      idiomas_json: ['Inglés'],
      certificaciones: 'CELTA',
      correo: 'docente.vinculado@ipn.mx',
      telefono: '5556242003',
      semblanza: 'Docente titular',
      activo: true,
    });
    this.roles.set(TEACHER_UID, {
      auth_user_id: TEACHER_UID,
      role: 'DOCENTE',
      student_id: null,
      teacher_id: 'prof-01',
      is_active: true,
      session_invalidated_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    });

    this.seedAuthUser(STUDENT_UID, 'estudiante.real@gmail.com', 'ClaveAlu#2026', 'tok-student');
    this.students.set('alu-01', {
      id: 'alu-01',
      boleta: '2026600001',
      rfc: 'ALUM010101ABC',
      tipo_aspirante: 'INTERNO_IPN',
      nombre_completo: 'Alumno Vinculado Demo',
      correo: 'estudiante.real@gmail.com',
      telefono: '5556242004',
      carrera: 'Ingeniería en Informática',
      semestre: 4,
      turno: 'Matutino',
      fecha_registro: '2026-08-15',
    });
    this.roles.set(STUDENT_UID, {
      auth_user_id: STUDENT_UID,
      role: 'ALUMNO',
      student_id: 'alu-01',
      teacher_id: null,
      is_active: true,
      session_invalidated_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    });

    this.teachers.set('prof-hist-99', {
      id: 'prof-hist-99',
      nombre_completo: 'Dra. Profesora Histórica',
      especialidad: 'Francés DELF',
      idiomas_json: ['Francés'],
      certificaciones: 'DALF C2',
      correo: 'prof.historica@ipn.mx',
      telefono: '5556242099',
      semblanza: 'Docente preexistente',
      activo: true,
    });

    this.students.set('alu-hist-99', {
      id: 'alu-hist-99',
      boleta: '2025600099',
      rfc: 'HIST990101XYZ',
      tipo_aspirante: 'INTERNO_IPN',
      nombre_completo: 'Estudiante Histórico Preexistente',
      correo: 'alumno.historico@ipn.mx',
      telefono: '5556242098',
      carrera: 'Licenciatura en Ciencias de la Informática',
      semestre: 6,
      turno: 'Vespertino',
      fecha_registro: '2025-08-10',
    });
  }

  private seedAuthUser(uid: string, email: string, password: string, token: string): void {
    this.authUsers.set(uid, {
      id: uid,
      email,
      password,
      email_confirmed_at: '2026-12-05T12:00:00.000Z',
      banned_until: null,
      created_at: '2026-12-05T12:00:00.000Z',
      last_sign_in_at: '2026-12-05T12:05:00.000Z',
    });
    this.tokenToUid.set(token, uid);
  }

  private nextUuid(): string {
    this.uidSeq += 1;
    const hex = this.uidSeq.toString(16).padStart(12, '0');
    return `99999999-9999-4999-8999-${hex}`;
  }

  private nextReconUuid(): string {
    this.reconSeq += 1;
    const hex = this.reconSeq.toString(16).padStart(12, '0');
    return `88888888-8888-4888-8888-${hex}`;
  }

  private assertActiveAdminActorSql(actorUid: string): void {
    if (this.revokeActorMidFlightUid && this.revokeActorMidFlightUid === actorUid) {
      const cur = this.roles.get(actorUid);
      if (cur) {
        this.roles.set(actorUid, { ...cur, is_active: false });
      }
      this.revokeActorMidFlightUid = null;
    }
    const r = this.roles.get(actorUid);
    const au = this.authUsers.get(actorUid);
    const banned = au?.banned_until ? Date.parse(au.banned_until) > Date.now() : false;
    if (!r || r.role !== 'ADMIN' || !r.is_active || banned) {
      throw Object.assign(
        new Error('Acceso denegado: el actor ya no cuenta con rol ADMIN activo vigente.'),
        { code: '42501' }
      );
    }
  }

  private async withLastAdminLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.adminLockChain;
    let release!: () => void;
    this.adminLockChain = new Promise<void>((r) => {
      release = r;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private countEffectiveOtherActiveAdmins(excludeUid: string): number {
    const now = Date.now();
    let count = 0;
    for (const r of this.roles.values()) {
      if (r.auth_user_id === excludeUid) continue;
      if (r.role !== 'ADMIN' || !r.is_active) continue;
      const au = this.authUsers.get(r.auth_user_id);
      const banned = au?.banned_until ? Date.parse(au.banned_until) > now : false;
      if (!banned) count += 1;
    }
    return count;
  }

  public getDeps() {
    const authAdmin: AuthAdminPort = {
      getUserByToken: async (token) => {
        const uid = this.tokenToUid.get(token);
        if (!uid) return null;
        const user = this.authUsers.get(uid);
        if (!user) return null;
        return {
          id: user.id,
          email: user.email,
          email_confirmed_at: user.email_confirmed_at,
          banned_until: user.banned_until,
          created_at: user.created_at,
          last_sign_in_at: user.last_sign_in_at,
        };
      },
      listAllAuthUsers: async () =>
        Array.from(this.authUsers.values()).map((u) => ({
          id: u.id,
          email: u.email,
          email_confirmed_at: u.email_confirmed_at,
          banned_until: u.banned_until,
          created_at: u.created_at,
          last_sign_in_at: u.last_sign_in_at,
        })),
      getAuthUserById: async (uid) => {
        const u = this.authUsers.get(uid);
        return u
          ? {
              id: u.id,
              email: u.email,
              email_confirmed_at: u.email_confirmed_at,
              banned_until: u.banned_until,
              created_at: u.created_at,
              last_sign_in_at: u.last_sign_in_at,
            }
          : null;
      },
      findAuthUserByEmail: async (email) => {
        const lower = email.trim().toLowerCase();
        for (const u of this.authUsers.values()) {
          if (u.email.toLowerCase() === lower) {
            return {
              id: u.id,
              email: u.email,
              email_confirmed_at: u.email_confirmed_at,
              banned_until: u.banned_until,
              created_at: u.created_at,
            };
          }
        }
        return null;
      },
      createUser: async ({ email, password, emailConfirm }) => {
        if (this.createUserDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, this.createUserDelayMs));
        }
        const lower = email.trim().toLowerCase();
        for (const u of this.authUsers.values()) {
          if (u.email.toLowerCase() === lower) {
            throw Object.assign(new Error('User already registered'), { code: '23505' });
          }
        }
        this.createdEmailConfirmFlags.push(emailConfirm);
        const id = this.nextUuid();
        const created_at = new Date().toISOString();
        this.authUsers.set(id, {
          id,
          email: lower,
          password,
          email_confirmed_at: emailConfirm ? created_at : null,
          banned_until: null,
          created_at,
          last_sign_in_at: null,
        });
        this.tokenToUid.set(`tok-${id}`, id);
        return { id, email: lower, created_at };
      },
      updateUserById: async (uid, attrs) => {
        const u = this.authUsers.get(uid);
        if (!u) throw new Error('AUTH_USER_NOT_FOUND');
        if (attrs.banDuration && attrs.banDuration !== 'none' && this.failNextAuthBan) {
          this.failNextAuthBan = false;
          throw new Error('SIMULATED_AUTH_BAN_FAILURE');
        }
        if (attrs.email !== undefined) u.email = attrs.email.trim().toLowerCase();
        if (attrs.password !== undefined) u.password = attrs.password;
        if (attrs.banDuration === 'none') {
          u.banned_until = null;
        } else if (attrs.banDuration) {
          u.banned_until = new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString();
        }
      },
      revokeUserRefreshTokensOfficial: async ({ uid, email, knownCurrentPassword }) => {
        const u = this.authUsers.get(uid);
        if (u && knownCurrentPassword && u.email === email && u.password === knownCurrentPassword) {
          this.revokedRefreshUids.push(uid);
          return { revoked: true, method: 'ADMIN_SIGNOUT_GLOBAL' };
        }
        return { revoked: false, method: 'BAN_ENFORCED_ONLY' };
      },
      deleteUser: async (uid) => {
        this.deletedAuthUids.push(uid);
        this.authUsers.delete(uid);
      },
      triggerPasswordRecovery: async (email, redirectTo) => {
        this.recoveryDispatches.push({ email, redirectTo });
      },
    };

    const db: AdminUserDbPort = {
      getRoleByAuthUserId: async (uid) => this.roles.get(uid) ?? null,
      listAllDirectoryData: async () => ({
        roles: Array.from(this.roles.values()),
        staffProfiles: Array.from(this.staffProfiles.values()),
        teachers: Array.from(this.teachers.values()),
        students: Array.from(this.students.values()),
        activeLanguages: ['Inglés', 'Francés', 'Alemán', 'Italiano', 'Portugués', 'Japonés'],
        activeCareers: [
          'Licenciatura en Ciencias de la Informática',
          'Ingeniería en Informática',
          'Ingeniería Industrial',
        ],
      }),
      listUserAuditEvents: async (limit) => this.auditEvents.slice(0, limit),
      listPendingReconciliations: async () =>
        Array.from(this.reconciliations.values()).filter((r) => r.status === 'PENDING'),
      findEmailOrIdentifierConflicts: async (params) => {
        const lowerEmail = params.email.trim().toLowerCase();
        const linkedTeachers = new Set(
          Array.from(this.roles.values()).map((r) => r.teacher_id).filter(Boolean)
        );
        const linkedStudents = new Set(
          Array.from(this.roles.values()).map((r) => r.student_id).filter(Boolean)
        );

        for (const s of this.staffProfiles.values()) {
          if (s.correo.toLowerCase() === lowerEmail && s.auth_user_id !== params.excludeAuthUserId) {
            return { linkedConflict: true };
          }
        }
        for (const t of this.teachers.values()) {
          if (t.id === params.excludeTeacherId) continue;
          if (t.correo.toLowerCase() === lowerEmail) {
            if (linkedTeachers.has(t.id)) return { linkedConflict: true };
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
        for (const a of this.students.values()) {
          if (a.id === params.excludeStudentId) continue;
          const match =
            a.correo.toLowerCase() === lowerEmail ||
            (params.boleta && a.boleta.toUpperCase() === params.boleta.toUpperCase()) ||
            (params.rfc && a.rfc.toUpperCase() === params.rfc.toUpperCase());
          if (match) {
            if (linkedStudents.has(a.id)) return { linkedConflict: true };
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
      claimIdempotencyKey: async (params): Promise<IdempotencyClaimOutcome> => {
        this.assertActiveAdminActorSql(params.actorAuthUserId);
        const existing = this.idempotency.get(params.idempotencyKey);
        if (!existing) {
          this.idempotency.set(params.idempotencyKey, {
            idempotency_key: params.idempotencyKey,
            actor_auth_user_id: params.actorAuthUserId,
            action: params.action,
            request_hash: params.requestHash,
            status: 'IN_PROGRESS',
            target_auth_user_id: null,
            response_payload: {},
          });
          return { outcome: 'CLAIMED' };
        }
        if (existing.request_hash !== params.requestHash || existing.action !== params.action) {
          return { outcome: 'CONFLICT_HASH' };
        }
        if (existing.status === 'COMPLETED') {
          return {
            outcome: 'REPLAY_COMPLETED',
            target_auth_user_id: existing.target_auth_user_id,
            response_payload: existing.response_payload,
          };
        }
        if (existing.status === 'IN_PROGRESS') {
          return { outcome: 'IN_PROGRESS' };
        }
        existing.status = 'IN_PROGRESS';
        return { outcome: 'CLAIMED' };
      },
      completeIdempotencyKey: async (params) => {
        const existing = this.idempotency.get(params.idempotencyKey);
        if (existing) {
          existing.status = params.status;
          existing.target_auth_user_id = params.targetAuthUserId;
          existing.response_payload = params.responsePayload;
        }
      },
      enqueueAuthReconciliation: async (params) => {
        this.assertActiveAdminActorSql(params.actorAuthUserId);
        const id = this.nextReconUuid();
        this.reconciliations.set(id, {
          id,
          target_auth_user_id: params.targetAuthUserId,
          operation: params.operation,
          status: 'PENDING',
          attempt_count: 1,
          last_error_code: params.errorCode,
          metadata: params.metadata ?? {},
          created_at: new Date().toISOString(),
        });
        this.auditEvents.unshift({
          id: `aud-${this.auditEvents.length + 1}`,
          timestamp: new Date().toISOString(),
          usuario: params.actorEmail,
          rol: 'ADMIN',
          accion: 'USER_AUTH_RECONCILIATION_PENDING',
          detalles: `Reconciliación ${params.operation} pendiente para ${params.targetAuthUserId}`,
          nivelSeguridad: 'WARNING',
          origenEvento: 'SERVER_VERIFIED',
        });
        return id;
      },
      resolveAuthReconciliation: async (params) => {
        this.assertActiveAdminActorSql(params.actorAuthUserId);
        const item = this.reconciliations.get(params.reconciliationId);
        if (!item || item.status !== 'PENDING') return false;
        item.status = params.status;
        this.auditEvents.unshift({
          id: `aud-${this.auditEvents.length + 1}`,
          timestamp: new Date().toISOString(),
          usuario: params.actorEmail,
          rol: 'ADMIN',
          accion: 'USER_AUTH_RECONCILIATION_COMPLETED',
          detalles: `Reconciliación ${item.operation} completada`,
          nivelSeguridad: 'SUCCESS',
          origenEvento: 'SERVER_VERIFIED',
        });
        return true;
      },
      createUserProfileAtomic: async (params) => {
        this.assertActiveAdminActorSql(params.actorAuthUserId);
        if (this.failNextDbCreate) {
          this.failNextDbCreate = false;
          throw new Error('SIMULATED_DB_CREATE_FAILURE');
        }
        const nowIso = new Date().toISOString();
        let studentId: string | null = null;
        let teacherId: string | null = null;
        let linkedExisting = false;

        if (params.role === 'DOCENTE') {
          if (params.linkExistingProfileId) {
            const existing = this.teachers.get(params.linkExistingProfileId);
            if (!existing) throw new Error('TEACHER_NOT_FOUND');
            existing.correo = params.correo;
            existing.activo = true;
            teacherId = existing.id;
            linkedExisting = true;
          } else {
            teacherId = `prof-${params.targetAuthUserId.slice(0, 8)}`;
            this.teachers.set(teacherId, {
              id: teacherId,
              nombre_completo: params.nombre,
              especialidad: params.especialidad ?? 'Docente CELEX',
              idiomas_json: params.idiomas ?? ['Inglés'],
              certificaciones: params.certificaciones ?? null,
              correo: params.correo,
              telefono: params.telefono ?? null,
              semblanza: params.semblanza ?? null,
              activo: true,
            });
          }
        } else if (params.role === 'ALUMNO') {
          if (params.linkExistingProfileId) {
            const existing = this.students.get(params.linkExistingProfileId);
            if (!existing) throw new Error('STUDENT_NOT_FOUND');
            existing.correo = params.correo;
            studentId = existing.id;
            linkedExisting = true;
          } else {
            studentId = `alu-${params.targetAuthUserId.slice(0, 8)}`;
            this.students.set(studentId, {
              id: studentId,
              boleta: params.boleta ?? params.rfc ?? studentId,
              rfc: params.rfc ?? 'ALUM010101ABC',
              tipo_aspirante: params.tipoAspirante ?? 'INTERNO_IPN',
              nombre_completo: params.nombre,
              correo: params.correo,
              telefono: params.telefono ?? null,
              carrera: params.carrera ?? 'Ingeniería en Informática',
              semestre: params.semestre ?? 1,
              turno: params.turno ?? 'Matutino',
              fecha_registro: nowIso.slice(0, 10),
            });
          }
        } else {
          this.staffProfiles.set(params.targetAuthUserId, {
            auth_user_id: params.targetAuthUserId,
            nombre_completo: params.nombre,
            correo: params.correo,
            telefono: params.telefono ?? null,
            rfc: params.rfc ?? null,
            cargo: params.cargo ?? null,
            area: params.area ?? null,
            extension: params.extension ?? null,
            horario_atencion: params.horarioAtencion ?? null,
            origen: 'GESTION_USUARIOS',
            created_at: nowIso,
            updated_at: nowIso,
          });
        }

        this.roles.set(params.targetAuthUserId, {
          auth_user_id: params.targetAuthUserId,
          role: params.role,
          student_id: studentId,
          teacher_id: teacherId,
          is_active: true,
          session_invalidated_at: null,
          created_at: nowIso,
          updated_at: nowIso,
        });

        this.auditEvents.unshift({
          id: `aud-${this.auditEvents.length + 1}`,
          timestamp: nowIso,
          usuario: params.actorEmail,
          rol: 'ADMIN',
          accion: linkedExisting ? 'USER_PROFILE_LINKED' : 'USER_ACCOUNT_CREATED',
          detalles: `Cuenta ${params.correo} (${params.role})`,
          nivelSeguridad: 'SUCCESS',
          origenEvento: 'SERVER_VERIFIED',
        });

        if (this.commitThenDropDbCreateResponse) {
          this.commitThenDropDbCreateResponse = false;
          throw new Error('SIMULATED_POST_COMMIT_TRANSPORT_LOSS');
        }

        return {
          auth_user_id: params.targetAuthUserId,
          role: params.role,
          student_id: studentId,
          teacher_id: teacherId,
          linked_existing: linkedExisting,
        };
      },
      updateUserProfileAtomic: async (params) =>
        this.withLastAdminLock(async () => {
          this.assertActiveAdminActorSql(params.actorAuthUserId);
          if (this.failNextDbUpdate) {
            this.failNextDbUpdate = false;
            throw new Error('SIMULATED_DB_UPDATE_FAILURE');
          }
          const existing = this.roles.get(params.targetAuthUserId);
          if (!existing) throw new Error('USER_NOT_FOUND');

          if (params.expectedUpdatedAt && existing.updated_at !== params.expectedUpdatedAt) {
            throw Object.assign(
              new Error('Conflicto de concurrencia: el registro fue modificado por otra sesión.'),
              { code: '40001' }
            );
          }

          let nextRole: ManagedUserRole = existing.role;
          let roleChanged = false;
          if (params.nextRole && params.nextRole !== existing.role) {
            if (existing.role === 'ADMIN' && existing.is_active) {
              if (this.countEffectiveOtherActiveAdmins(existing.auth_user_id) === 0) {
                throw Object.assign(
                  new Error('Operación denegada: debe permanecer al menos una cuenta ADMIN activa en el sistema.'),
                  { code: '42501' }
                );
              }
            }
            nextRole = params.nextRole;
            roleChanged = true;
          }

          this.roles.set(params.targetAuthUserId, {
            ...existing,
            role: nextRole,
            updated_at: new Date().toISOString(),
          });

          if (existing.teacher_id) {
            const t = this.teachers.get(existing.teacher_id);
            if (t) {
              t.nombre_completo = params.nombre;
              t.correo = params.correo;
              if (params.especialidad) t.especialidad = params.especialidad;
              if (params.idiomas) t.idiomas_json = params.idiomas;
            }
          } else if (existing.student_id) {
            const a = this.students.get(existing.student_id);
            if (a) {
              a.nombre_completo = params.nombre;
              a.correo = params.correo;
              if (params.carrera) a.carrera = params.carrera;
            }
          } else {
            const s = this.staffProfiles.get(params.targetAuthUserId);
            if (s) {
              this.staffProfiles.set(params.targetAuthUserId, {
                ...s,
                nombre_completo: params.nombre,
                correo: params.correo,
                cargo: params.cargo ?? s.cargo,
                area: params.area ?? s.area,
                updated_at: new Date().toISOString(),
              });
            }
          }

          this.auditEvents.unshift({
            id: `aud-${this.auditEvents.length + 1}`,
            timestamp: new Date().toISOString(),
            usuario: params.actorEmail,
            rol: 'ADMIN',
            accion: roleChanged ? 'USER_ROLE_CHANGED' : 'USER_ACCOUNT_UPDATED',
            detalles: `Edición de ${params.correo} (${nextRole})`,
            nivelSeguridad: 'INFO',
            origenEvento: 'SERVER_VERIFIED',
          });

          return {
            auth_user_id: params.targetAuthUserId,
            role: nextRole,
            role_changed: roleChanged,
          };
        }),
      setUserActiveAtomic: async (params) =>
        this.withLastAdminLock(async () => {
          this.assertActiveAdminActorSql(params.actorAuthUserId);
          const existing = this.roles.get(params.targetAuthUserId);
          if (!existing) throw new Error('USER_NOT_FOUND');

          if (existing.role === 'ADMIN' && existing.is_active && !params.isActive) {
            await Promise.resolve();
            if (this.countEffectiveOtherActiveAdmins(existing.auth_user_id) === 0) {
              throw Object.assign(
                new Error('Operación denegada: debe permanecer al menos una cuenta ADMIN activa en el sistema.'),
                { code: '42501' }
              );
            }
          }

          const prevActive = existing.is_active;
          const nowIso = new Date().toISOString();
          this.roles.set(params.targetAuthUserId, {
            ...existing,
            is_active: params.isActive,
            session_invalidated_at: !params.isActive ? nowIso : existing.session_invalidated_at,
            updated_at: nowIso,
          });

          if (existing.teacher_id) {
            const t = this.teachers.get(existing.teacher_id);
            if (t) t.activo = params.isActive;
          }

          this.auditEvents.unshift({
            id: `aud-${this.auditEvents.length + 1}`,
            timestamp: nowIso,
            usuario: params.actorEmail,
            rol: 'ADMIN',
            accion: params.isActive ? 'USER_ACCOUNT_ACTIVATED' : 'USER_ACCOUNT_INACTIVATED',
            detalles: `Cuenta ${params.targetAuthUserId} -> ${params.isActive ? 'ACTIVA' : 'INACTIVA'}`,
            nivelSeguridad: params.isActive ? 'SUCCESS' : 'WARNING',
            origenEvento: 'SERVER_VERIFIED',
          });

          return {
            auth_user_id: params.targetAuthUserId,
            role: existing.role,
            previous_active: prevActive,
            is_active: params.isActive,
          };
        }),
      markPasswordResetAtomic: async (params) => {
        this.assertActiveAdminActorSql(params.actorAuthUserId);
        const existing = this.roles.get(params.targetAuthUserId);
        if (!existing) throw new Error('USER_NOT_FOUND');
        const cutAt = new Date().toISOString();
        this.roles.set(params.targetAuthUserId, {
          ...existing,
          session_invalidated_at: cutAt,
          updated_at: cutAt,
        });
        this.auditEvents.unshift({
          id: `aud-${this.auditEvents.length + 1}`,
          timestamp: cutAt,
          usuario: params.actorEmail,
          rol: 'ADMIN',
          accion: 'USER_CREDENTIAL_RESET',
          detalles: `Restablecimiento administrativo de ${params.targetEmail}; invalidación RLS/RPC desde ${cutAt}`,
          nivelSeguridad: 'WARNING',
          origenEvento: 'SERVER_VERIFIED',
        });
        return cutAt;
      },
      recordAuditEvent: async (params) => {
        this.auditEvents.unshift({
          id: `aud-${this.auditEvents.length + 1}`,
          timestamp: new Date().toISOString(),
          usuario: params.actorLabel,
          rol: params.actorRole,
          accion: params.accion,
          detalles: params.detalles,
          nivelSeguridad: params.nivelSeguridad,
          origenEvento: 'SERVER_VERIFIED',
        });
      },
    };

    return {
      authAdmin,
      db,
      rateLimiter: this.rateLimiter,
      allowedOrigins: DEFAULT_ALLOWED_CORS_ORIGINS,
      recoveryRedirectOrigin: 'https://sisae-celex.vercel.app',
      allowAdminAutoEmailConfirm: this.allowAdminAutoEmailConfirm,
      enableRealRecoveryEmailDispatch: this.enableRealRecoveryEmailDispatch,
    };
  }

  public invoke(
    token: string | null,
    action: string,
    payload: Record<string, unknown> = {},
    options?: { origin?: string | null; idempotencyKey?: string }
  ) {
    return handleAdminUserManagementRequest(
      {
        method: 'POST',
        origin: options?.origin ?? 'http://127.0.0.1:5173',
        authorization: token ? `Bearer ${token}` : null,
        idempotencyKey: options?.idempotencyKey ?? null,
        body: { action, payload },
      },
      this.getDeps()
    );
  }
}

describe('Fase P1.3B + P1.3B.1 — Gestión centralizada de usuarios (Integración local, concurrencia, fail-closed y seguridad)', () => {
  let harness: LocalEdgeIntegrationHarness;

  beforeEach(() => {
    harness = new LocalEdgeIntegrationHarness();
    setAuthModeOverrideForTests(null);
    setAuthConfigInputOverrideForTests(makeRemoteConfigInput());
  });

  afterEach(() => {
    setAuthModeOverrideForTests(null);
    setAuthConfigInputOverrideForTests(null);
  });

  it('[1] Consulta de usuarios por ADMIN devuelve los 5 roles, perfiles sin vincular, reconciliaciones y cero contraseñas/tokens', async () => {
    const res = await harness.invoke('tok-admin-1', 'LIST_USERS');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    const data = res.body.data as {
      users: Array<{ rol: string; isLastActiveAdmin: boolean }>;
      unlinkedProfiles: Array<{ profileId: string }>;
      pendingReconciliations: unknown[];
    };
    expect(data.users).toHaveLength(5);
    expect(data.users.find((u) => u.rol === 'ADMIN')?.isLastActiveAdmin).toBe(true);
    expect(data.unlinkedProfiles.map((p) => p.profileId)).toContain('prof-hist-99');
    expect(data.unlinkedProfiles.map((p) => p.profileId)).toContain('alu-hist-99');
    expect(data.pendingReconciliations).toEqual([]);
    expect(JSON.stringify(res.body)).not.toContain('ClaveAdmin#2026');
    expect(JSON.stringify(res.body)).not.toContain('password');
  });

  it('[2, 12, 13, 14] Rechaza roles no autorizados, tokens inválidos, orígenes CORS externos, rate-limit 429, cuentas inactivas y acciones no permitidas', async () => {
    for (const token of ['tok-coord', 'tok-staff', 'tok-teacher', 'tok-student']) {
      const denied = await harness.invoke(token, 'LIST_USERS', { actorRole: 'ADMIN' });
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe('FORBIDDEN_ROLE');
    }

    expect((await harness.invoke(null, 'LIST_USERS')).status).toBe(401);
    const badTok = await harness.invoke('tok-forged-invalid', 'LIST_USERS');
    expect(badTok.status).toBe(401);
    expect(badTok.body.code).toBe('INVALID_TOKEN');

    const badOrigin = await harness.invoke('tok-admin-1', 'LIST_USERS', {}, {
      origin: 'https://evil.example.com',
    });
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.headers['Access-Control-Allow-Origin']).toBeUndefined();

    expect((await harness.invoke('tok-admin-1', 'DROP_ALL_USERS')).status).toBe(400);

    const burstLimiter = new SlidingWindowRateLimiter();
    let hit429 = false;
    for (let i = 0; i < 65; i += 1) {
      const r = await handleAdminUserManagementRequest(
        {
          method: 'POST',
          origin: 'http://127.0.0.1:5173',
          authorization: 'Bearer tok-admin-1',
          body: { action: 'LIST_AUDIT_EVENTS', payload: { limit: 5 } },
        },
        { ...harness.getDeps(), rateLimiter: burstLimiter, now: () => 1_800_000_000_000 }
      );
      if (r.status === 429) {
        hit429 = true;
        expect(r.body.code).toBe('RATE_LIMITED');
        expect(Number(r.headers['Retry-After'])).toBeGreaterThanOrEqual(1);
        break;
      }
    }
    expect(hit429).toBe(true);

    const adminRow = harness.roles.get(ADMIN_1_UID)!;
    harness.roles.set(ADMIN_1_UID, { ...adminRow, is_active: false });
    const inactiveRes = await harness.invoke('tok-admin-1', 'LIST_USERS');
    expect(inactiveRes.status).toBe(403);
    expect(inactiveRes.body.code).toBe('ACCOUNT_INACTIVE');
  });

  it('[3, 4, 5, OBS-05] Crea cuentas para los 5 roles, respeta política email_confirm, rechaza duplicados y valida campos/claves', async () => {
    const cases: Array<Record<string, unknown>> = [
      { rol: 'COORDINADOR', nombre: 'Mtra. Laura Coordinación', correo: 'laura.coord@ipn.mx', cargo: 'Coordinadora', area: 'CELEX', password: 'CoordPassword#2026', confirmPassword: 'CoordPassword#2026' },
      { rol: 'ADMINISTRATIVO', nombre: 'Lic. Jorge Ventanilla', correo: 'jorge.ventanilla@ipn.mx', cargo: 'Ventanilla', area: 'CELEX', password: 'StaffPassword#2026', confirmPassword: 'StaffPassword#2026' },
      { rol: 'DOCENTE', nombre: 'Prof. Carlos Docente', correo: 'carlos.docente@ipn.mx', especialidad: 'Alemán', idiomas: ['Alemán'], password: 'TeachPassword#2026', confirmPassword: 'TeachPassword#2026' },
      { rol: 'ALUMNO', nombre: 'Ana Estudiante IPN', correo: 'ana.alumno@ipn.mx', tipoAspirante: 'INTERNO_IPN', boleta: '2026601234', rfc: 'ESTU040506ABC', carrera: 'Ingeniería en Informática', semestre: 3, turno: 'Matutino', password: 'StudPassword#2026', confirmPassword: 'StudPassword#2026' },
      { rol: 'ADMIN', nombre: 'Ing. Segundo Administrador', correo: 'admin2.celex@ipn.mx', cargo: 'Subadmin', area: 'UDI', password: 'Admin2Password#2026', confirmPassword: 'Admin2Password#2026' },
    ];

    for (const payload of cases) {
      const res = await harness.invoke('tok-admin-1', 'CREATE_USER', payload);
      expect(res.status).toBe(201);
      expect(JSON.stringify(res.body)).not.toContain(String(payload.password));
    }

    // Cuando allowAdminAutoEmailConfirm = false, no auto-confirma correo
    harness.allowAdminAutoEmailConfirm = false;
    const noAutoConfirm = await harness.invoke('tok-admin-1', 'CREATE_USER', {
      rol: 'COORDINADOR',
      nombre: 'Coord Sin AutoConfirm',
      correo: 'coord.noconfirm@gmail.com',
      password: 'ValidPassword#2026',
      confirmPassword: 'ValidPassword#2026',
    });
    expect(noAutoConfirm.status).toBe(201);
    expect(harness.createdEmailConfirmFlags.at(-1)).toBe(false);

    // Duplicado y validaciones
    expect((await harness.invoke('tok-admin-1', 'CREATE_USER', {
      rol: 'COORDINADOR', nombre: 'Dup', correo: 'laura.coord@ipn.mx', password: 'UniquePassword#2026', confirmPassword: 'UniquePassword#2026',
    })).status).toBe(409);

    expect((await harness.invoke('tok-admin-1', 'CREATE_USER', {
      rol: 'COORDINADOR', nombre: 'Clave Débil', correo: 'weak@ipn.mx', password: 'admin123', confirmPassword: 'admin123',
    })).body.code).toBe('WEAK_PASSWORD');

    expect((await harness.invoke('tok-admin-1', 'CREATE_USER', {
      rol: 'ALUMNO', nombre: 'Boleta Mala', correo: 'boleta.mala@ipn.mx', tipoAspirante: 'INTERNO_IPN', boleta: '12345', rfc: 'MALA040506ABC', password: 'StudPassword#2026', confirmPassword: 'StudPassword#2026',
    })).body.code).toBe('INVALID_BOLETA');
  });

  it('[6] Nunca auto-vincula perfiles preexistentes por coincidencia de correo y exige vinculación explícita', async () => {
    const autoAttempt = await harness.invoke('tok-admin-1', 'CREATE_USER', {
      rol: 'DOCENTE',
      nombre: 'Dra. Profesora Histórica',
      correo: 'prof.historica@ipn.mx',
      password: 'LinkTeacher#2026',
      confirmPassword: 'LinkTeacher#2026',
    });
    expect(autoAttempt.status).toBe(409);
    expect(autoAttempt.body.code).toBe('LINK_CONFIRMATION_REQUIRED');

    const explicitLink = await harness.invoke('tok-admin-1', 'CREATE_USER', {
      rol: 'DOCENTE',
      nombre: 'Dra. Profesora Histórica',
      correo: 'prof.historica@ipn.mx',
      linkExistingProfileId: 'prof-hist-99',
      password: 'LinkTeacher#2026',
      confirmPassword: 'LinkTeacher#2026',
    });
    expect(explicitLink.status).toBe(201);
    expect(harness.auditEvents[0]?.accion).toBe('USER_PROFILE_LINKED');
  });

  it('[7, OBS-03] Edita cuentas sincronizando Auth/DB, detecta ediciones concurrentes (409) y bloquea transiciones inseguras de rol', async () => {
    const staleEdit = await harness.invoke('tok-admin-1', 'UPDATE_USER', {
      targetAuthUserId: COORD_UID,
      nombre: 'Edición Obsoleta',
      correo: 'coord.prueba@ipn.mx',
      expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
    });
    expect(staleEdit.status).toBe(409);
    expect(staleEdit.body.code).toBe('CONCURRENT_MODIFICATION');

    const editRes = await harness.invoke('tok-admin-1', 'UPDATE_USER', {
      targetAuthUserId: COORD_UID,
      nombre: 'Coordinador Actualizado',
      correo: 'coord.actualizado@ipn.mx',
      cargo: 'Coordinador Senior',
      nextRole: 'ADMINISTRATIVO',
      confirmRoleChange: true,
      expectedUpdatedAt: harness.roles.get(COORD_UID)!.updated_at,
    });
    expect(editRes.status).toBe(200);
    expect(harness.authUsers.get(COORD_UID)?.email).toBe('coord.actualizado@ipn.mx');
    expect(harness.roles.get(COORD_UID)?.role).toBe('ADMINISTRATIVO');

    const unsafeRole = await harness.invoke('tok-admin-1', 'UPDATE_USER', {
      targetAuthUserId: TEACHER_UID,
      nombre: 'Mtro. Docente Vinculado',
      correo: 'docente.vinculado@ipn.mx',
      nextRole: 'ADMIN',
      confirmRoleChange: true,
    });
    expect(unsafeRole.status).toBe(400);
    expect(unsafeRole.body.code).toBe('UNSAFE_ROLE_TRANSITION');
    expect(isStaffRoleTransitionAllowed('DOCENTE', 'ADMIN')).toBe(false);
  });

  it('[8, 9, 10, 20, OBS-02] Desactivación estrictamente fail-closed con cola de reconciliación, protección concurrente del último ADMIN y revocación inmediata', async () => {
    // Último ADMIN protegido
    const lastAdminBlock = await harness.invoke('tok-admin-1', 'SET_USER_ACTIVE', {
      targetAuthUserId: ADMIN_1_UID,
      isActive: false,
    });
    expect(lastAdminBlock.status).toBe(409);
    expect(lastAdminBlock.body.code).toBe('LAST_ADMIN_PROTECTED');

    // OBS-P1.3B-02: Si falla el ban en Supabase Auth, JAMÁS restaurar is_active = true!
    harness.failNextAuthBan = true;
    const partialDeact = await harness.invoke('tok-admin-1', 'SET_USER_ACTIVE', {
      targetAuthUserId: COORD_UID,
      isActive: false,
      reason: 'Baja preventiva',
    });
    expect(partialDeact.status).toBe(202);
    expect(partialDeact.body.reconciliationPending).toBe(true);
    expect(partialDeact.body.code).toBe('AUTH_BAN_RECONCILIATION_PENDING');
    // CRÍTICO: Permanece INACTIVA en PostgreSQL (fail-closed)
    expect(harness.roles.get(COORD_UID)?.is_active).toBe(false);
    const reconId = (partialDeact.body.data as { reconciliationId: string }).reconciliationId;

    // Completar reconciliación posteriormente
    const reconDone = await harness.invoke('tok-admin-1', 'RECONCILE_PENDING_AUTH', {
      reconciliationId: reconId,
    });
    expect(reconDone.status).toBe(200);
    expect(harness.authUsers.get(COORD_UID)?.banned_until).not.toBeNull();
    expect(harness.auditEvents[0]?.accion).toBe('USER_AUTH_RECONCILIATION_COMPLETED');

    // Crear segundo ADMIN y ejecutar dos desactivaciones concurrentes
    const createAdmin2 = await harness.invoke('tok-admin-1', 'CREATE_USER', {
      rol: 'ADMIN',
      nombre: 'Admin Dos',
      correo: 'admin2@ipn.mx',
      password: 'AdminTwoPass#2026',
      confirmPassword: 'AdminTwoPass#2026',
    });
    const admin2Uid = (createAdmin2.body.data as { authUserId: string }).authUserId;
    const admin2Token = `tok-${admin2Uid}`;

    const [r1, r2] = await Promise.all([
      harness.invoke('tok-admin-1', 'SET_USER_ACTIVE', { targetAuthUserId: admin2Uid, isActive: false }),
      harness.invoke(admin2Token, 'SET_USER_ACTIVE', { targetAuthUserId: ADMIN_1_UID, isActive: false }),
    ]);
    const sortedStatuses = [r1.status, r2.status].sort();
    expect(sortedStatuses[0]).toBe(200);
    // El segundo concurrente falla fail-closed: 403 (su propio rol ADMIN fue revocado antes de entrar al lock SQL) o 409 (último ADMIN protegido)
    expect([403, 409]).toContain(sortedStatuses[1]);
    const activeAdminsAfterRace = Array.from(harness.roles.values()).filter(
      (r) => r.role === 'ADMIN' && r.is_active
    );
    expect(activeAdminsAfterRace).toHaveLength(1);

    // El único ADMIN restante no puede desactivarse a sí mismo -> 409 LAST_ACTIVE_ADMIN_PROTECTED
    const survivingToken = r1.status === 200 ? 'tok-admin-1' : admin2Token;
    const survivingUid = r1.status === 200 ? ADMIN_1_UID : admin2Uid;
    const selfDeactLast = await harness.invoke(survivingToken, 'SET_USER_ACTIVE', {
      targetAuthUserId: survivingUid,
      isActive: false,
    });
    expect(selfDeactLast.status).toBe(409);

    // Sesión pre-emitida del ADMIN desactivado queda bloqueada de inmediato
    const disabledToken = r1.status === 200 ? admin2Token : 'tok-admin-1';
    const disabledUid = r1.status === 200 ? admin2Uid : ADMIN_1_UID;
    const postDeact = await harness.invoke(disabledToken, 'LIST_USERS');
    expect(postDeact.status).toBe(403);

    // Reactivación por el ADMIN activo
    const activeToken = r1.status === 200 ? 'tok-admin-1' : admin2Token;
    expect((await harness.invoke(activeToken, 'SET_USER_ACTIVE', { targetAuthUserId: disabledUid, isActive: true })).status).toBe(200);
    expect((await harness.invoke(disabledToken, 'LIST_USERS')).status).toBe(200);
  });

  it('[11, OBS-04, OBS-05] Restablecimiento administrativo invalida access tokens (session_invalidated_at) + revoca refresh tokens; bloquea recovery a correos ficticios', async () => {
    const newSecret = 'NuevaClaveSuperSegura#2026';
    const resetRes = await harness.invoke('tok-admin-1', 'RESET_USER_PASSWORD', {
      targetAuthUserId: COORD_UID,
      mode: 'ADMIN_SET_PASSWORD',
      newPassword: newSecret,
      confirmPassword: newSecret,
    });
    expect(resetRes.status).toBe(200);
    expect(harness.revokedRefreshUids).toContain(COORD_UID);
    expect(harness.roles.get(COORD_UID)?.session_invalidated_at).toBeTruthy();
    expect(JSON.stringify(resetRes.body)).not.toContain(newSecret);
    expect(JSON.stringify(harness.auditEvents)).not.toContain(newSecret);

    // OBS-P1.3B-05: Bloqueo de recovery a correos ficticios/demo
    expect(isFictionalOrBlockedRecoveryEmail('admin.celex@ipn.mx')).toBe(true);
    expect(isFictionalOrBlockedRecoveryEmail('coord.prueba@ipn.mx')).toBe(true);
    expect(isFictionalOrBlockedRecoveryEmail('estudiante.real@gmail.com')).toBe(false);

    const blockedByDemoFlag = await harness.invoke('tok-admin-1', 'RESET_USER_PASSWORD', {
      targetAuthUserId: STUDENT_UID,
      mode: 'USER_RECOVERY_LINK',
    });
    expect(blockedByDemoFlag.status).toBe(400);
    expect(blockedByDemoFlag.body.code).toBe('RECOVERY_EMAIL_BLOCKED_DEMO_POLICY');

    // Incluso con bandera habilitada, los correos @ipn.mx / ficticios siguen bloqueados
    harness.enableRealRecoveryEmailDispatch = true;
    const blockedFictional = await harness.invoke('tok-admin-1', 'RESET_USER_PASSWORD', {
      targetAuthUserId: COORD_UID,
      mode: 'USER_RECOVERY_LINK',
    });
    expect(blockedFictional.status).toBe(400);
    expect(blockedFictional.body.code).toBe('RECOVERY_EMAIL_BLOCKED_DEMO_POLICY');

    // Con bandera habilitada y correo real no ficticio -> despacha recuperación oficial
    const realRecovery = await harness.invoke('tok-admin-1', 'RESET_USER_PASSWORD', {
      targetAuthUserId: STUDENT_UID,
      mode: 'USER_RECOVERY_LINK',
    });
    expect(realRecovery.status).toBe(200);
    expect(harness.recoveryDispatches).toHaveLength(1);
    expect(harness.recoveryDispatches[0]?.email).toBe('estudiante.real@gmail.com');
  });

  it('[15, OBS-03] Idempotencia simultánea atómica (409 IN_PROGRESS + replay 200) y recuperación tras pérdida de respuesta post-COMMIT (sin borrar Auth)', async () => {
    // 1. Pérdida de respuesta DESPUÉS de COMMIT SQL -> NO debe eliminar la identidad en Auth!
    harness.commitThenDropDbCreateResponse = true;
    const deletedBefore = harness.deletedAuthUids.length;
    const recovered = await harness.invoke(
      'tok-admin-1',
      'CREATE_USER',
      {
        rol: 'COORDINADOR',
        nombre: 'Coord Commit Perdido',
        correo: 'coord.commit.perdido@ipn.mx',
        password: 'CommitLost#2026',
        confirmPassword: 'CommitLost#2026',
      },
      { idempotencyKey: 'idem-lost-resp-01' }
    );
    expect(recovered.status).toBe(201);
    expect(recovered.body.recoveredAfterTransportLoss).toBe(true);
    expect(harness.deletedAuthUids.length).toBe(deletedBefore);

    // Reintento posterior con la misma clave -> replay idempotente sin duplicar
    const replay = await harness.invoke(
      'tok-admin-1',
      'CREATE_USER',
      {
        rol: 'COORDINADOR',
        nombre: 'Coord Commit Perdido',
        correo: 'coord.commit.perdido@ipn.mx',
        password: 'CommitLost#2026',
        confirmPassword: 'CommitLost#2026',
      },
      { idempotencyKey: 'idem-lost-resp-01' }
    );
    expect(replay.status).toBe(200);
    expect(replay.body.idempotentReplay).toBe(true);

    // 2. Solicitudes simultáneas con la misma clave de idempotencia -> solo 1 crea (201), la concurrente recibe 409 IN_PROGRESS
    const simPayload = {
      rol: 'ADMINISTRATIVO',
      nombre: 'Ventanilla Simultánea',
      correo: 'ventanilla.sim@ipn.mx',
      password: 'SimPassword#2026',
      confirmPassword: 'SimPassword#2026',
    };
    harness.createUserDelayMs = 30;
    const [sim1, sim2] = await Promise.all([
      harness.invoke('tok-admin-1', 'CREATE_USER', simPayload, { idempotencyKey: 'idem-sim-01' }),
      harness.invoke('tok-admin-1', 'CREATE_USER', simPayload, { idempotencyKey: 'idem-sim-01' }),
    ]);
    harness.createUserDelayMs = 0;
    expect([sim1.status, sim2.status].sort()).toEqual([201, 409]);
    expect(Array.from(harness.authUsers.values()).filter((u) => u.email === 'ventanilla.sim@ipn.mx')).toHaveLength(1);

    // Reintento tras completarse -> replay 200 sin duplicar
    const simReplay = await harness.invoke('tok-admin-1', 'CREATE_USER', simPayload, { idempotencyKey: 'idem-sim-01' });
    expect(simReplay.status).toBe(200);
    expect(simReplay.body.idempotentReplay).toBe(true);
  });

  it('[16, OBS-03] Compensación ante fallo DB real (sin COMMIT) y revocación mid-flight del rol ADMIN del actor dentro de SQL', async () => {
    // 1. Fallo DB real (sin COMMIT) -> compensa eliminando la cuenta recién creada en Auth
    harness.failNextDbCreate = true;
    const authCountBefore = harness.authUsers.size;
    const failedCreate = await harness.invoke('tok-admin-1', 'CREATE_USER', {
      rol: 'COORDINADOR',
      nombre: 'Usuario Fallo Real',
      correo: 'fallo.real@ipn.mx',
      password: 'Compensate#2026',
      confirmPassword: 'Compensate#2026',
    });
    expect(failedCreate.status).toBe(500);
    expect(failedCreate.body.compensated).toBe(true);
    expect(harness.authUsers.size).toBe(authCountBefore);

    // 2. Revocación del rol ADMIN del actor en medio de la operación -> rechazada dentro de SQL (403 ACTOR_ADMIN_REVOKED)
    harness.revokeActorMidFlightUid = ADMIN_1_UID;
    const revokedMidFlight = await harness.invoke('tok-admin-1', 'UPDATE_USER', {
      targetAuthUserId: COORD_UID,
      nombre: 'Intento Revocado',
      correo: 'coord.prueba@ipn.mx',
    });
    expect(revokedMidFlight.status).toBe(403);
    expect(revokedMidFlight.body.code).toBe('ACTOR_ADMIN_REVOKED');
  });

  it('[17, 18] Separación estricta DEMO_ISOLATED vs SUPABASE_AUTH, ausencia de secretos en src/ y verificación estructural SQL', async () => {
    expect(userManagementService.listAccounts().ok).toBe(false);

    setAuthConfigInputOverrideForTests(null);
    setAuthModeOverrideForTests('DEMO_ISOLATED');
    const remoteSvc = new RemoteUserManagementService({
      repository: new RemoteUserManagementRepository({ invokeClientOverride: null }),
      coordinator: {
        getSession: (): AuthSession => ({
          isAuthenticated: true,
          authMode: 'DEMO_ISOLATED',
          user: { id: 'admin-local', identificador: 'admin@ipn.mx', nombre: 'Admin Demo', correo: 'admin@ipn.mx', rol: 'ADMIN' },
        }),
      } as unknown as AuthSessionCoordinator,
    });
    const blockedInDemo = await remoteSvc.listDirectory();
    expect(blockedInDemo.ok).toBe(false);
    if (!blockedInDemo.ok) expect(blockedInDemo.code).toBe('MODE_NOT_SUPABASE_AUTH');

    expect(validateRemotePasswordStrength('admin123', 'admin123')).not.toBeNull();
    expect(filterRemoteManagedUsers([], { role: 'ADMIN' })).toEqual([]);

    const frontendFilesToAudit = [
      'src/layer3_data/remoteUserManagementRepository.ts',
      'src/layer2_business/remoteUserManagementService.ts',
      'src/layer1_presentation/components/coordination/RemoteUserManagementView.tsx',
    ];
    for (const rel of frontendFilesToAudit) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      const codeOnly = content.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(codeOnly).not.toContain('SUPABASE_SERVICE_ROLE_KEY');
      expect(codeOnly).not.toContain('VITE_SUPABASE_SERVICE');
      expect(codeOnly).not.toMatch(/sb_secret_[A-Za-z0-9_-]+/);
      expect(codeOnly).not.toMatch(/from\s+['"][^'"]*dbRepository['"]/);
      expect(codeOnly).not.toMatch(/from\s+['"][^'"]*localManagedAccountsStore['"]/);
    }

    setAuthConfigInputOverrideForTests(makeRemoteConfigInput());
    setAuthModeOverrideForTests(null);
    const coordHtml = renderToStaticMarkup(
      React.createElement(RemoteUserManagementView, {
        session: {
          isAuthenticated: true,
          authMode: 'SUPABASE_AUTH',
          user: { authUserId: COORD_UID, id: COORD_UID, identificador: 'coord.prueba@ipn.mx', nombre: 'Coord', correo: 'coord.prueba@ipn.mx', rol: 'COORDINADOR' },
        },
        onSuccess: () => {},
        onError: () => {},
      })
    );
    expect(coordHtml).toContain('remote-user-mgmt-denied');

    const mig06 = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/20261206_phaseP1_3b_user_management_admin_support.sql'),
      'utf8'
    );
    expect(mig06).toContain('admin_auth_reconciliation_queue');
    expect(mig06).toContain('_assert_active_admin_actor');
    expect(mig06).toContain('session_invalidated_at');
    expect(mig06).not.toContain('pg_catalog.nullif(');

    const rollback96 = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/p1_1_manual/96_p1_3b_rollback_nondestructive.sql'),
      'utf8'
    );
    expect(rollback96).toContain('DROP TABLE IF EXISTS public.admin_auth_reconciliation_queue');
    expect(rollback96).toContain('DROP COLUMN IF EXISTS session_invalidated_at');
  });

  it('[P1.3B-AUTHZ-01..07] Rechazo directo en servidor (403 FORBIDDEN_ROLE) para COORDINADOR con JWT válido en consulta, creación, edición, restablecimiento, inactivación, reactivación y reconciliación sin mutar datos', async () => {
    const authSnapshotBefore = JSON.stringify(Array.from(harness.authUsers.entries()));
    const rolesSnapshotBefore = JSON.stringify(Array.from(harness.roles.entries()));
    const staffSnapshotBefore = JSON.stringify(Array.from(harness.staffProfiles.entries()));

    // 1. Consulta (LIST_USERS)
    const listRes = await harness.invoke('tok-coord', 'LIST_USERS');
    expect(listRes.status).toBe(403);
    expect(listRes.body.code).toBe('FORBIDDEN_ROLE');

    // 2. Creación (CREATE_USER)
    const createRes = await harness.invoke('tok-coord', 'CREATE_USER', {
      rol: 'COORDINADOR',
      nombre: 'Intento Coord',
      correo: 'intento.coord@example.invalid',
      password: 'SyntheticTestPass#2026',
      confirmPassword: 'SyntheticTestPass#2026',
    });
    expect(createRes.status).toBe(403);
    expect(createRes.body.code).toBe('FORBIDDEN_ROLE');

    // 3. Edición (UPDATE_USER)
    const updateRes = await harness.invoke('tok-coord', 'UPDATE_USER', {
      targetAuthUserId: STAFF_UID,
      nombre: 'Nombre Alterado',
      correo: 'ventanilla.prueba@ipn.mx',
    });
    expect(updateRes.status).toBe(403);
    expect(updateRes.body.code).toBe('FORBIDDEN_ROLE');

    // 4. Restablecimiento de contraseña (RESET_USER_PASSWORD)
    const resetRes = await harness.invoke('tok-coord', 'RESET_USER_PASSWORD', {
      targetAuthUserId: ADMIN_1_UID,
      mode: 'ADMIN_SET_PASSWORD',
      newPassword: 'HijackAdminPass#2026',
      confirmPassword: 'HijackAdminPass#2026',
    });
    expect(resetRes.status).toBe(403);
    expect(resetRes.body.code).toBe('FORBIDDEN_ROLE');

    // 5. Inactivación (SET_USER_ACTIVE = false)
    const deactRes = await harness.invoke('tok-coord', 'SET_USER_ACTIVE', {
      targetAuthUserId: STAFF_UID,
      isActive: false,
      reason: 'unauthorized_disable',
    });
    expect(deactRes.status).toBe(403);
    expect(deactRes.body.code).toBe('FORBIDDEN_ROLE');

    // 6. Reactivación (SET_USER_ACTIVE = true)
    const reactRes = await harness.invoke('tok-coord', 'SET_USER_ACTIVE', {
      targetAuthUserId: STAFF_UID,
      isActive: true,
      reason: 'unauthorized_enable',
    });
    expect(reactRes.status).toBe(403);
    expect(reactRes.body.code).toBe('FORBIDDEN_ROLE');

    // 7. Reconciliación pendiente (RECONCILE_PENDING_AUTH)
    const reconRes = await harness.invoke('tok-coord', 'RECONCILE_PENDING_AUTH', {
      reconciliationId: '88888888-8888-4888-8888-000000000099',
    });
    expect(reconRes.status).toBe(403);
    expect(reconRes.body.code).toBe('FORBIDDEN_ROLE');

    // Ningún usuario, rol ni perfil institucional sufrió modificaciones
    expect(JSON.stringify(Array.from(harness.authUsers.entries()))).toBe(authSnapshotBefore);
    expect(JSON.stringify(Array.from(harness.roles.entries()))).toBe(rolesSnapshotBefore);
    expect(JSON.stringify(Array.from(harness.staffProfiles.entries()))).toBe(staffSnapshotBefore);
    // Cada rechazo quedó auditado como USER_PRIVILEGE_ACTION_DENIED
    const deniedEvents = harness.auditEvents.filter((e) => e.accion === 'USER_PRIVILEGE_ACTION_DENIED');
    expect(deniedEvents.length).toBeGreaterThanOrEqual(7);
  });

  it('[P1.3B-AUTHZ-08..11] Imposibilidad de escalación por manipulación de payload, protección del último ADMIN activo y validación estructural de Migración 06B', async () => {
    // Manipulación directa del cuerpo HTTP (omitiendo completamente la interfaz UI)
    const escCreate = await handleAdminUserManagementRequest(
      {
        method: 'POST',
        origin: 'https://sisae-celex.vercel.app',
        authorization: 'Bearer tok-coord',
        body: {
          action: 'CREATE_USER',
          actorAuthUserId: ADMIN_1_UID,
          actorRole: 'ADMIN',
          role: 'ADMIN',
          isAdmin: true,
          bypassAuth: true,
          payload: {
            actorAuthUserId: ADMIN_1_UID,
            actorRole: 'ADMIN',
            rol: 'ADMIN',
            nombre: 'Admin Escalonado',
            correo: 'admin.escalonado@example.invalid',
            password: 'EscalationPass#2026',
            confirmPassword: 'EscalationPass#2026',
          },
        },
      },
      harness.getDeps()
    );
    expect(escCreate.status).toBe(403);
    expect(escCreate.body.code).toBe('FORBIDDEN_ROLE');

    // Auto-promoción de COORDINADOR -> ADMIN manipulando nextRole / rol / actorRole
    const escPromote = await handleAdminUserManagementRequest(
      {
        method: 'POST',
        origin: 'https://sisae-celex.vercel.app',
        authorization: 'Bearer tok-coord',
        body: {
          action: 'UPDATE_USER',
          actorAuthUserId: ADMIN_1_UID,
          actorRole: 'ADMIN',
          isAdmin: true,
          payload: {
            targetAuthUserId: COORD_UID,
            nombre: 'Coord Auto Admin',
            correo: 'coord.prueba@ipn.mx',
            rol: 'ADMIN',
            nextRole: 'ADMIN',
          },
        },
      },
      harness.getDeps()
    );
    expect(escPromote.status).toBe(403);
    expect(escPromote.body.code).toBe('FORBIDDEN_ROLE');
    expect(harness.roles.get(COORD_UID)?.role).toBe('COORDINADOR');

    // Protección del último ADMIN activo (ni desactivación ni degradación de rol permitidas)
    const lastAdminDeact = await harness.invoke('tok-admin-1', 'SET_USER_ACTIVE', {
      targetAuthUserId: ADMIN_1_UID,
      isActive: false,
    });
    expect(lastAdminDeact.status).toBe(409);
    expect(lastAdminDeact.body.code).toBe('LAST_ADMIN_PROTECTED');

    const lastAdminDemote = await harness.invoke('tok-admin-1', 'UPDATE_USER', {
      targetAuthUserId: ADMIN_1_UID,
      nombre: 'Administrador del Sistema CELEX',
      correo: 'admin.celex@ipn.mx',
      nextRole: 'COORDINADOR',
      confirmRoleChange: true,
    });
    expect(lastAdminDemote.status).toBe(409);
    expect(lastAdminDemote.body.code).toBe('LAST_ADMIN_PROTECTED');
    expect(harness.roles.get(ADMIN_1_UID)?.role).toBe('ADMIN');
    expect(harness.roles.get(ADMIN_1_UID)?.is_active).toBe(true);

    // Validación estructural de Migración 06B (permiso mínimo SELECT a service_role y revocación de password_hash/helpers)
    const mig06b = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/20261206_phaseP1_3b_06b_service_role_least_privilege.sql'),
      'utf8'
    );
    expect(mig06b).toContain('GRANT SELECT ON TABLE public.admin_auth_reconciliation_queue');
    expect(mig06b).toContain('REVOKE ALL ON TABLE public.admin_operation_idempotency');
    expect(mig06b).toContain('REVOKE ALL (password_hash) ON TABLE public.alumnos_celex');
    expect(mig06b).toContain('REVOKE ALL ON FUNCTION public._assert_active_admin_actor(UUID)');
    expect(mig06b).toContain('REVOKE ALL ON FUNCTION public._is_current_jwt_session_valid(TIMESTAMPTZ)');
  });
});
