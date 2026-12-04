// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: GESTIÓN INTERNA DE USUARIOS Y MATRIZ DE PERMISOS (P0 — TRAMO A.1)
// ============================================================================
// ADVERTENCIA DE ALCANCE:
//   Opera exclusivamente en DEMO_ISOLATED con persistencia local y cuentas
//   ficticias. En producción se sustituye por Supabase Auth (Admin API vía
//   Edge Function verificada) + tabla celex_user_roles + políticas RLS.
// ============================================================================

import { isDemoIsolatedMode } from './authModeConfig';
import { authService, validateNewLocalPassword } from './authService';
import {
  findManagedAccountById,
  findManagedAccountByIdentifier,
  isLocalAccountDisabled,
  readLocalManagedAccounts,
  setLocalAccountDisabled,
  upsertLocalManagedAccount,
  writeLocalManagedAccounts,
  type LocalManagedAccount,
  type ManagedStaffRole,
} from './localManagedAccountsStore';
import { dbRepository } from '../layer3_data/dbRepository';
import type {
  AuditSecurityLog,
  CareerUPIICSA,
  LanguageCategory,
  Teacher,
  TipoAspirante,
  TurnoType,
  UserRole,
} from '../types';

export type ProvisionableRole = 'ADMIN' | 'COORDINADOR' | 'ADMINISTRATIVO' | 'DOCENTE';

export interface ManagedUserDirectoryItem {
  accountKey: string;
  rol: UserRole;
  nombre: string;
  correo: string;
  identificadorPrincipal: string;
  activo: boolean;
  hasConfiguredPassword: boolean;
  origen: string;
  creadoEn?: string;
  actualizadoEn?: string;
  isLastActiveAdmin: boolean;
  // Datos de perfil precargables para edición controlada por ADMIN
  telefono?: string;
  rfc?: string;
  cargo?: string;
  area?: string;
  especialidad?: string;
  certificaciones?: string;
  idiomas?: LanguageCategory[];
  semblanza?: string;
  boleta?: string;
  tipoAspirante?: TipoAspirante;
  carrera?: CareerUPIICSA;
  unidadAcademica?: string;
  semestre?: number;
  turno?: TurnoType;
}

export interface UpdateUserAccountInput {
  nombre: string;
  correo: string;
  telefono?: string;
  rfc?: string;
  // Campos institucionales para ADMIN / COORDINADOR / ADMINISTRATIVO
  cargo?: string;
  area?: string;
  // Campos académicos para DOCENTE
  especialidad?: string;
  certificaciones?: string;
  idiomas?: LanguageCategory[];
  semblanza?: string;
  // Campos académicos para ALUMNO
  carrera?: CareerUPIICSA;
  unidadAcademica?: string;
  semestre?: number;
  turno?: TurnoType;
}

export interface CreateUserAccountInput {
  rol: ProvisionableRole;
  nombre: string;
  correo: string;
  identificador?: string;
  password: string;
  confirmPassword: string;
  // Campos académicos opcionales cuando rol === 'DOCENTE'
  especialidad?: string;
  idiomas?: LanguageCategory[];
  certificaciones?: string;
  telefono?: string;
  semblanza?: string;
}

export type UserManagementResult<T> =
  | { ok: true; data: T; message: string }
  | { ok: false; error: string };

const USER_MANAGEMENT_AUDIT_ACTIONS: ReadonlySet<string> = new Set([
  'BOOTSTRAP_CUENTA_INICIAL',
  'USER_ACCOUNT_CREATED',
  'USER_ACCOUNT_UPDATED',
  'USER_ACCOUNT_ACTIVATED',
  'USER_ACCOUNT_INACTIVATED',
  'USER_CREDENTIAL_RESET',
  'USER_LAST_ADMIN_PROTECTED',
  'USER_PRIVILEGE_ACTION_DENIED',
  'LOGIN_CUENTA_INACTIVA_BLOQUEADO',
  'REGISTRO_NUEVO_ASPIRANTE',
]);

/**
 * Matriz de permisos de gestión interna de usuarios (Capa 2):
 * - ADMIN: acceso total a Gestión de usuarios; alta de ADMIN, COORDINADOR,
 *   ADMINISTRATIVO y DOCENTE; consulta, activación/inactivación y restablecimiento.
 * - COORDINADOR: únicamente alta de DOCENTE; prohibido crear ADMIN, COORDINADOR
 *   o ADMINISTRATIVO y prohibido acceder a la consola global de Gestión de usuarios.
 * - ADMINISTRATIVO / DOCENTE / ALUMNO: sin permisos de creación ni gestión de cuentas privilegiadas.
 */
export function canRoleAccessUserManagement(role: UserRole | undefined): boolean {
  return role === 'ADMIN';
}

export function getCreatableRolesForActor(actorRole: UserRole | undefined): ProvisionableRole[] {
  if (actorRole === 'ADMIN') {
    return ['COORDINADOR', 'ADMINISTRATIVO', 'ADMIN', 'DOCENTE'];
  }
  if (actorRole === 'COORDINADOR') {
    return ['DOCENTE'];
  }
  return [];
}

export function canActorCreateRole(
  actorRole: UserRole | undefined,
  targetRole: ProvisionableRole
): boolean {
  return getCreatableRolesForActor(actorRole).includes(targetRole);
}

class UserManagementService {
  private requireDemoSession():
    | { ok: true; actorId: string; actorNombre: string; actorRol: UserRole; actorIdentificador: string }
    | { ok: false; error: string } {
    if (!isDemoIsolatedMode()) {
      return {
        ok: false,
        error: 'La gestión local de usuarios está bloqueada fuera del entorno DEMO_ISOLATED.',
      };
    }
    const session = authService.getSession();
    if (!session.isAuthenticated || !session.user) {
      return {
        ok: false,
        error: 'Se requiere iniciar sesión para realizar operaciones de gestión de usuarios.',
      };
    }
    return {
      ok: true,
      actorId: session.user.id,
      actorNombre: session.user.nombre,
      actorRol: session.user.rol,
      actorIdentificador: session.user.identificador,
    };
  }

  private logEvent(
    actorNombre: string,
    actorRol: UserRole,
    accion: string,
    detalles: string,
    nivelSeguridad: AuditSecurityLog['nivelSeguridad'] = 'INFO'
  ): void {
    dbRepository.addAuditLog({
      usuario: actorNombre,
      rol: actorRol,
      accion,
      ipOrigen: 'LOCAL_DEMO_SIN_IP',
      detalles,
      modulo: 'CELEX',
      nivelSeguridad,
    });
  }

  private isLastActiveAdminKey(accountKey: string): boolean {
    const managed = readLocalManagedAccounts();
    const target = managed.find((a) => a.id === accountKey);
    if (!target || target.rol !== 'ADMIN' || !target.activo) {
      return false;
    }
    const otherActiveAdmins = managed.filter(
      (a) => a.rol === 'ADMIN' && a.activo && a.id !== accountKey
    );
    if (otherActiveAdmins.length === 0) {
      return true;
    }
    // Si la cuenta objetivo tiene contraseña configurada, exigir que exista otro ADMIN activo con credencial configurada
    if (authService.hasConfiguredCredentialForKey(accountKey)) {
      const otherConfiguredActiveAdmins = otherActiveAdmins.filter((a) =>
        authService.hasConfiguredCredentialForKey(a.id)
      );
      if (otherConfiguredActiveAdmins.length === 0) {
        return true;
      }
    }
    return false;
  }

  public listAccounts(filters?: {
    role?: UserRole | 'TODOS';
    status?: 'TODOS' | 'ACTIVO' | 'INACTIVO';
    search?: string;
  }): UserManagementResult<ManagedUserDirectoryItem[]> {
    const auth = this.requireDemoSession();
    if (!auth.ok) return auth;

    if (!canRoleAccessUserManagement(auth.actorRol)) {
      this.logEvent(
        auth.actorNombre,
        auth.actorRol,
        'USER_PRIVILEGE_ACTION_DENIED',
        `Intento no autorizado de consultar el directorio completo de Gestión de usuarios por rol ${auth.actorRol}.`,
        'WARNING'
      );
      return {
        ok: false,
        error: 'Acceso restringido: únicamente el rol ADMIN puede acceder a Gestión de usuarios.',
      };
    }

    const items: ManagedUserDirectoryItem[] = [];

    for (const acc of readLocalManagedAccounts()) {
      items.push({
        accountKey: acc.id,
        rol: acc.rol,
        nombre: acc.nombre,
        correo: acc.correo,
        identificadorPrincipal: acc.correo,
        activo: acc.activo,
        hasConfiguredPassword: authService.hasConfiguredCredentialForKey(acc.id),
        origen: acc.origen,
        creadoEn: acc.creadoEn,
        actualizadoEn: acc.actualizadoEn,
        isLastActiveAdmin: this.isLastActiveAdminKey(acc.id),
        telefono: acc.telefono,
        rfc: acc.rfc,
        cargo: acc.cargo,
        area: acc.area,
      });
    }

    for (const t of dbRepository.getTeachers()) {
      const active = t.activo !== false && !isLocalAccountDisabled(t.id);
      items.push({
        accountKey: t.id,
        rol: 'DOCENTE',
        nombre: t.nombreCompleto,
        correo: t.correo,
        identificadorPrincipal: t.correo,
        activo: active,
        hasConfiguredPassword: authService.hasConfiguredCredentialForKey(t.id),
        origen: 'DIRECTORIO_DOCENTE',
        isLastActiveAdmin: false,
        telefono: t.telefono,
        especialidad: t.especialidad,
        certificaciones: t.certificaciones,
        idiomas: [...t.idiomas],
        semblanza: t.semblanza,
      });
    }

    for (const s of dbRepository.getStudents()) {
      items.push({
        accountKey: s.id,
        rol: 'ALUMNO',
        nombre: s.nombreCompleto,
        correo: s.correo,
        identificadorPrincipal: s.boleta,
        activo: !isLocalAccountDisabled(s.id),
        hasConfiguredPassword: authService.hasConfiguredCredentialForKey(s.id),
        origen: s.tipoAspirante === 'INTERNO_IPN' ? 'ALUMNO_INTERNO' : 'ASPIRANTE_EXTERNO',
        creadoEn: s.fechaRegistro,
        isLastActiveAdmin: false,
        telefono: s.telefono,
        rfc: s.rfc,
        boleta: s.boleta,
        tipoAspirante: s.tipoAspirante,
        carrera: s.carrera,
        unidadAcademica: s.unidadAcademica,
        semestre: s.semestre,
        turno: s.turno,
      });
    }

    const roleFilter = filters?.role && filters.role !== 'TODOS' ? filters.role : null;
    const statusFilter = filters?.status && filters.status !== 'TODOS' ? filters.status : null;
    const searchNorm = (filters?.search || '').trim().toLowerCase();

    const filtered = items.filter((item) => {
      if (roleFilter && item.rol !== roleFilter) return false;
      if (statusFilter === 'ACTIVO' && !item.activo) return false;
      if (statusFilter === 'INACTIVO' && item.activo) return false;
      if (searchNorm) {
        const hay = `${item.nombre} ${item.correo} ${item.identificadorPrincipal} ${item.rol}`.toLowerCase();
        if (!hay.includes(searchNorm)) return false;
      }
      return true;
    });

    return {
      ok: true,
      data: filtered,
      message: `${filtered.length} cuenta(s) consultadas.`,
    };
  }

  public createUserAccount(
    input: CreateUserAccountInput
  ): UserManagementResult<ManagedUserDirectoryItem> {
    const auth = this.requireDemoSession();
    if (!auth.ok) return auth;

    if (!canActorCreateRole(auth.actorRol, input.rol)) {
      this.logEvent(
        auth.actorNombre,
        auth.actorRol,
        'USER_PRIVILEGE_ACTION_DENIED',
        `El rol ${auth.actorRol} intentó crear una cuenta de rol ${input.rol} sin autorización.`,
        'WARNING'
      );
      return {
        ok: false,
        error:
          auth.actorRol === 'COORDINADOR'
            ? 'El rol COORDINADOR únicamente puede dar de alta cuentas de tipo DOCENTE; no puede crear administradores, coordinadores ni personal administrativo.'
            : 'No cuentas con permisos para crear cuentas privilegiadas.',
      };
    }

    const cleanNombre = (input.nombre || '').trim();
    if (cleanNombre.length < 3) {
      return { ok: false, error: 'Ingresa el nombre completo (mínimo 3 caracteres).' };
    }

    const cleanCorreo = (input.correo || '').trim().toLowerCase();
    if (!cleanCorreo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanCorreo)) {
      return { ok: false, error: 'Ingresa un correo electrónico válido.' };
    }

    const cleanIdentificador = (input.identificador || cleanCorreo).trim().toLowerCase();

    const pwCheck = validateNewLocalPassword(input.password, input.confirmPassword);
    if (!pwCheck.valid) {
      return { ok: false, error: pwCheck.error! };
    }

    // Verificar unicidad global de correo / identificador
    const existingManaged =
      findManagedAccountByIdentifier(cleanCorreo) ||
      findManagedAccountByIdentifier(cleanIdentificador);
    const existingTeacher = dbRepository
      .getTeachers()
      .find(
        (t) =>
          t.correo.toLowerCase() === cleanCorreo ||
          t.id.toLowerCase() === cleanIdentificador
      );
    const existingStudent = dbRepository
      .getStudents()
      .find(
        (s) =>
          s.correo.toLowerCase() === cleanCorreo ||
          s.boleta.toLowerCase() === cleanIdentificador ||
          (s.rfc && s.rfc.toLowerCase() === cleanIdentificador)
      );

    if (existingManaged || existingTeacher || existingStudent) {
      return {
        ok: false,
        error: 'Ya existe una cuenta registrada con ese correo o identificador.',
      };
    }

    const nowIso = new Date().toISOString();

    if (input.rol === 'DOCENTE') {
      const teacherId = `prof-usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const idiomasValidos: LanguageCategory[] =
        input.idiomas && input.idiomas.length > 0 ? [...input.idiomas] : ['Inglés'];

      const newTeacher: Teacher = {
        id: teacherId,
        nombreCompleto: cleanNombre,
        especialidad: (input.especialidad || '').trim() || 'Docente de Lenguas Extranjeras CELEX',
        idiomas: idiomasValidos,
        certificaciones: (input.certificaciones || '').trim() || 'Certificación docente CELEX IPN',
        correo: cleanCorreo,
        telefono: (input.telefono || '').trim() || '5556242000',
        semblanza:
          (input.semblanza || '').trim() ||
          'Docente incorporado mediante aprovisionamiento controlado en DEMO_ISOLATED.',
        activo: true,
      };

      dbRepository.saveTeacher(newTeacher);
      const credRes = authService.configureLocalCredential(
        newTeacher.correo,
        input.password,
        input.confirmPassword
      );
      if (!credRes.success) {
        dbRepository.deleteTeacher(newTeacher.id);
        return { ok: false, error: credRes.message };
      }

      this.logEvent(
        auth.actorNombre,
        auth.actorRol,
        'USER_ACCOUNT_CREATED',
        `Alta controlada de cuenta DOCENTE: ${newTeacher.nombreCompleto} (${newTeacher.correo}) creada por ${auth.actorRol}.`,
        'SUCCESS'
      );

      return {
        ok: true,
        message: `Cuenta DOCENTE creada correctamente para ${newTeacher.nombreCompleto} (${newTeacher.correo}).`,
        data: {
          accountKey: newTeacher.id,
          rol: 'DOCENTE',
          nombre: newTeacher.nombreCompleto,
          correo: newTeacher.correo,
          identificadorPrincipal: newTeacher.correo,
          activo: true,
          hasConfiguredPassword: true,
          origen: 'DIRECTORIO_DOCENTE',
          creadoEn: nowIso,
          actualizadoEn: nowIso,
          isLastActiveAdmin: false,
        },
      };
    }

    // Roles de personal institucional: ADMIN, COORDINADOR, ADMINISTRATIVO
    const staffRole: ManagedStaffRole = input.rol;
    const newId = `${staffRole.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newManaged: LocalManagedAccount = {
      id: newId,
      rol: staffRole,
      nombre: cleanNombre,
      correo: cleanCorreo,
      identificador: cleanIdentificador,
      aliases: cleanIdentificador !== cleanCorreo ? [cleanIdentificador, cleanCorreo] : [cleanCorreo],
      activo: true,
      origen: 'GESTION_USUARIOS',
      creadoEn: nowIso,
      actualizadoEn: nowIso,
      creadoPor: `${auth.actorNombre} (${auth.actorRol})`,
    };

    const prevManaged = readLocalManagedAccounts();
    upsertLocalManagedAccount(newManaged);

    const credRes = authService.configureLocalCredential(
      newManaged.correo,
      input.password,
      input.confirmPassword
    );
    if (!credRes.success) {
      writeLocalManagedAccounts(prevManaged);
      return { ok: false, error: credRes.message };
    }

    this.logEvent(
      auth.actorNombre,
      auth.actorRol,
      'USER_ACCOUNT_CREATED',
      `Alta controlada de cuenta ${staffRole}: ${newManaged.nombre} (${newManaged.correo}) creada por ${auth.actorRol}.`,
      'SUCCESS'
    );

    return {
      ok: true,
      message: `Cuenta ${staffRole} creada correctamente para ${newManaged.nombre} (${newManaged.correo}).`,
      data: {
        accountKey: newManaged.id,
        rol: newManaged.rol,
        nombre: newManaged.nombre,
        correo: newManaged.correo,
        identificadorPrincipal: newManaged.correo,
        activo: true,
        hasConfiguredPassword: true,
        origen: newManaged.origen,
        creadoEn: newManaged.creadoEn,
        actualizadoEn: newManaged.actualizadoEn,
        isLastActiveAdmin: this.isLastActiveAdminKey(newManaged.id),
      },
    };
  }

  public updateUserAccount(
    accountKey: string,
    input: UpdateUserAccountInput
  ): UserManagementResult<ManagedUserDirectoryItem> {
    const auth = this.requireDemoSession();
    if (!auth.ok) return auth;

    if (!canRoleAccessUserManagement(auth.actorRol)) {
      this.logEvent(
        auth.actorNombre,
        auth.actorRol,
        'USER_PRIVILEGE_ACTION_DENIED',
        `Intento no autorizado de editar la cuenta ${accountKey} por rol ${auth.actorRol}.`,
        'WARNING'
      );
      return {
        ok: false,
        error: 'Únicamente el rol ADMIN puede editar cuentas desde Gestión de usuarios.',
      };
    }

    const cleanKey = (accountKey || '').trim();
    const managed = findManagedAccountById(cleanKey);
    const teacher = managed ? undefined : dbRepository.getTeacherById(cleanKey);
    const student = managed || teacher ? undefined : dbRepository.getStudentById(cleanKey);

    if (!managed && !teacher && !student) {
      return { ok: false, error: 'No se encontró la cuenta solicitada para editar.' };
    }

    // Validaciones comunes obligatorias
    const cleanNombre = (input.nombre || '').trim();
    if (cleanNombre.length < 3) {
      return { ok: false, error: 'Ingresa un nombre completo válido (mínimo 3 caracteres).' };
    }

    const cleanCorreo = (input.correo || '').trim().toLowerCase();
    if (!cleanCorreo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanCorreo)) {
      return { ok: false, error: 'Ingresa un correo electrónico válido.' };
    }

    const cleanTelefono = (input.telefono || '').trim();
    const phoneDigits = cleanTelefono.replace(/\D/g, '');
    if (teacher || student) {
      if (!cleanTelefono || phoneDigits.length < 10) {
        return { ok: false, error: 'El teléfono debe contener al menos 10 dígitos numéricos.' };
      }
    } else if (cleanTelefono && phoneDigits.length < 10) {
      return { ok: false, error: 'Si capturas teléfono, debe contener al menos 10 dígitos numéricos.' };
    }

    const cleanRfc = (input.rfc || '').trim().toUpperCase();
    if (student) {
      const rfcCheck = authService.validateRfc(cleanRfc);
      if (!rfcCheck.valid) {
        return { ok: false, error: rfcCheck.error! };
      }
    } else if (cleanRfc) {
      const rfcCheck = authService.validateRfc(cleanRfc);
      if (!rfcCheck.valid) {
        return { ok: false, error: rfcCheck.error! };
      }
    }

    // Verificar duplicidad global de correo e identificadores excluyendo la propia cuenta
    const dupManagedEmail = readLocalManagedAccounts().some(
      (acc) =>
        acc.id !== cleanKey &&
        (acc.correo.toLowerCase() === cleanCorreo ||
          acc.identificador.toLowerCase() === cleanCorreo ||
          Boolean(acc.aliases?.some((a) => a.toLowerCase() === cleanCorreo)))
    );
    const dupTeacherEmail = dbRepository
      .getTeachers()
      .some((t) => t.id !== cleanKey && t.correo.toLowerCase() === cleanCorreo);
    const dupStudentEmail = dbRepository
      .getStudents()
      .some(
        (s) =>
          s.id !== cleanKey &&
          (s.correo.toLowerCase() === cleanCorreo ||
            s.boleta.toLowerCase() === cleanCorreo ||
            (s.rfc && s.rfc.toLowerCase() === cleanCorreo))
      );

    if (dupManagedEmail || dupTeacherEmail || dupStudentEmail) {
      return {
        ok: false,
        error: 'El correo electrónico ya está registrado en otra cuenta del sistema.',
      };
    }

    if (cleanRfc) {
      const dupStudentRfc = dbRepository
        .getStudents()
        .some((s) => s.id !== cleanKey && s.rfc && s.rfc.toUpperCase() === cleanRfc);
      const dupManagedRfc = readLocalManagedAccounts().some(
        (acc) => acc.id !== cleanKey && acc.rfc && acc.rfc.toUpperCase() === cleanRfc
      );
      if (dupStudentRfc || dupManagedRfc) {
        return {
          ok: false,
          error: 'El RFC ingresado ya pertenece a otra cuenta registrada.',
        };
      }
    }

    const nowIso = new Date().toISOString();

    // 1. Edición de cuenta gestionada de personal (ADMIN / COORDINADOR / ADMINISTRATIVO)
    if (managed) {
      const cleanCargo = (input.cargo || '').trim() || undefined;
      const cleanArea = (input.area || '').trim() || undefined;
      const nextTelefono = cleanTelefono || undefined;
      const nextRfc = cleanRfc || undefined;

      const changedFields: string[] = [];
      if (managed.nombre !== cleanNombre) changedFields.push('nombre');
      if (managed.correo.toLowerCase() !== cleanCorreo) changedFields.push('correo');
      if ((managed.telefono || undefined) !== nextTelefono) changedFields.push('telefono');
      if ((managed.rfc || undefined) !== nextRfc) changedFields.push('rfc');
      if ((managed.cargo || undefined) !== cleanCargo) changedFields.push('cargo');
      if ((managed.area || undefined) !== cleanArea) changedFields.push('area');

      if (changedFields.length === 0) {
        return { ok: false, error: 'No se detectaron cambios respecto a los datos actuales.' };
      }

      const oldCorreoLower = managed.correo.toLowerCase();
      const emailChanged = oldCorreoLower !== cleanCorreo;
      const nextIdentificador =
        emailChanged && managed.identificador.toLowerCase() === oldCorreoLower
          ? cleanCorreo
          : managed.identificador;

      const prevAliases = managed.aliases || [];
      const cleanedAliases = prevAliases.filter((a) =>
        emailChanged ? a.toLowerCase() !== oldCorreoLower : true
      );
      if (!cleanedAliases.some((a) => a.toLowerCase() === cleanCorreo)) {
        cleanedAliases.push(cleanCorreo);
      }

      const updated: LocalManagedAccount = {
        ...managed,
        id: managed.id,
        rol: managed.rol,
        activo: managed.activo,
        origen: managed.origen,
        creadoEn: managed.creadoEn,
        nombre: cleanNombre,
        correo: cleanCorreo,
        identificador: nextIdentificador,
        telefono: nextTelefono,
        rfc: nextRfc,
        cargo: cleanCargo,
        area: cleanArea,
        aliases: cleanedAliases,
        actualizadoEn: nowIso,
      };

      upsertLocalManagedAccount(updated);
      authService.syncActiveSessionUserProfile(updated.id, {
        nombre: updated.nombre,
        correo: updated.correo,
        telefono: updated.telefono,
        rfc: updated.rfc,
        identificador: updated.identificador,
      });

      this.logEvent(
        auth.actorNombre,
        auth.actorRol,
        'USER_ACCOUNT_UPDATED',
        `Edición controlada de cuenta ${updated.rol} (${updated.id}): campos modificados [${changedFields.join(', ')}].`,
        'SUCCESS'
      );

      return {
        ok: true,
        message: emailChanged
          ? `Datos actualizados para ${updated.nombre}. La credencial existente permanece vinculada al nuevo correo (${updated.correo}).`
          : `Datos actualizados correctamente para ${updated.nombre}.`,
        data: {
          accountKey: updated.id,
          rol: updated.rol,
          nombre: updated.nombre,
          correo: updated.correo,
          identificadorPrincipal: updated.correo,
          activo: updated.activo,
          hasConfiguredPassword: authService.hasConfiguredCredentialForKey(updated.id),
          origen: updated.origen,
          creadoEn: updated.creadoEn,
          actualizadoEn: updated.actualizadoEn,
          isLastActiveAdmin: this.isLastActiveAdminKey(updated.id),
          telefono: updated.telefono,
          rfc: updated.rfc,
          cargo: updated.cargo,
          area: updated.area,
        },
      };
    }

    // 2. Edición de cuenta DOCENTE (preservando id, activo, credencial e historial académico)
    if (teacher) {
      const cleanEspecialidad = (input.especialidad ?? teacher.especialidad).trim();
      if (cleanEspecialidad.length < 3) {
        return { ok: false, error: 'La especialidad docente es obligatoria (mínimo 3 caracteres).' };
      }
      const cleanCertificaciones = (input.certificaciones ?? teacher.certificaciones).trim();
      const cleanSemblanza = (input.semblanza ?? teacher.semblanza).trim();
      const nextIdiomas: LanguageCategory[] =
        input.idiomas && input.idiomas.length > 0 ? [...input.idiomas] : [...teacher.idiomas];

      if (nextIdiomas.length === 0) {
        return { ok: false, error: 'El docente debe conservar al menos un idioma asignado.' };
      }

      // Proteger relaciones académicas activas: no retirar idiomas de grupos vigentes asignados al docente
      const activeTeacherCourses = dbRepository
        .getActivities()
        .filter((c) => c.activa && c.profesorId === teacher.id);
      for (const course of activeTeacherCourses) {
        if (!nextIdiomas.includes(course.categoria)) {
          return {
            ok: false,
            error: `No puedes retirar el idioma ${course.categoria} mientras el docente imparta el grupo vigente ${course.codigoGrupo || course.nombre}.`,
          };
        }
      }

      const changedFields: string[] = [];
      if (teacher.nombreCompleto !== cleanNombre) changedFields.push('nombre');
      if (teacher.correo.toLowerCase() !== cleanCorreo) changedFields.push('correo');
      if (teacher.telefono !== cleanTelefono) changedFields.push('telefono');
      if (teacher.especialidad !== cleanEspecialidad) changedFields.push('especialidad');
      if (teacher.certificaciones !== cleanCertificaciones) changedFields.push('certificaciones');
      if (teacher.semblanza !== cleanSemblanza) changedFields.push('semblanza');
      if (JSON.stringify(teacher.idiomas) !== JSON.stringify(nextIdiomas)) {
        changedFields.push('idiomas');
      }

      if (changedFields.length === 0) {
        return { ok: false, error: 'No se detectaron cambios respecto a los datos actuales.' };
      }

      const emailChanged = teacher.correo.toLowerCase() !== cleanCorreo;
      const updatedTeacher: Teacher = {
        ...teacher,
        id: teacher.id,
        activo: teacher.activo,
        nombreCompleto: cleanNombre,
        correo: cleanCorreo,
        telefono: cleanTelefono,
        especialidad: cleanEspecialidad,
        certificaciones: cleanCertificaciones,
        idiomas: nextIdiomas,
        semblanza: cleanSemblanza,
      };

      const saved = dbRepository.saveTeacher(updatedTeacher);

      // Sincronizar nombre docente en cursos e inscripciones vigentes sin alterar snapshots históricos
      if (teacher.nombreCompleto !== saved.nombreCompleto) {
        for (const course of dbRepository.getActivities()) {
          if (course.profesorId === saved.id && course.profesorNombre !== saved.nombreCompleto) {
            dbRepository.saveActivity({ ...course, profesorNombre: saved.nombreCompleto });
          }
        }
        for (const enr of dbRepository.getEnrollments()) {
          if (
            enr.profesorId === saved.id &&
            (enr.estado === 'INSCRITO' || enr.estado === 'EN_CURSO') &&
            enr.profesorNombre !== saved.nombreCompleto
          ) {
            dbRepository.saveEnrollment({ ...enr, profesorNombre: saved.nombreCompleto });
          }
        }
      }

      this.logEvent(
        auth.actorNombre,
        auth.actorRol,
        'USER_ACCOUNT_UPDATED',
        `Edición controlada de cuenta DOCENTE (${saved.id}): campos modificados [${changedFields.join(', ')}].`,
        'SUCCESS'
      );

      return {
        ok: true,
        message: emailChanged
          ? `Datos del docente ${saved.nombreCompleto} actualizados. La credencial existente permanece vinculada al nuevo correo (${saved.correo}).`
          : `Datos del docente ${saved.nombreCompleto} actualizados correctamente.`,
        data: {
          accountKey: saved.id,
          rol: 'DOCENTE',
          nombre: saved.nombreCompleto,
          correo: saved.correo,
          identificadorPrincipal: saved.correo,
          activo: saved.activo !== false && !isLocalAccountDisabled(saved.id),
          hasConfiguredPassword: authService.hasConfiguredCredentialForKey(saved.id),
          origen: 'DIRECTORIO_DOCENTE',
          actualizadoEn: nowIso,
          isLastActiveAdmin: false,
          telefono: saved.telefono,
          especialidad: saved.especialidad,
          certificaciones: saved.certificaciones,
          idiomas: [...saved.idiomas],
          semblanza: saved.semblanza,
        },
      };
    }

    // 3. Edición de cuenta ALUMNO (preservando id, boleta, tipoAspirante, estadoAdministrativo e historial)
    const targetStudent = student!;
    const nextCarrera: CareerUPIICSA = input.carrera || targetStudent.carrera;
    const nextUnidad =
      (input.unidadAcademica ?? targetStudent.unidadAcademica ?? '').trim() ||
      (targetStudent.tipoAspirante === 'INTERNO_IPN' ? 'UPIICSA' : 'CELEX UPIICSA');
    const nextTurno: TurnoType = input.turno || targetStudent.turno;
    const nextSemestre =
      input.semestre !== undefined && Number.isFinite(input.semestre)
        ? Math.min(12, Math.max(1, Math.trunc(input.semestre)))
        : targetStudent.semestre;

    const changedFields: string[] = [];
    if (targetStudent.nombreCompleto !== cleanNombre) changedFields.push('nombre');
    if (targetStudent.correo.toLowerCase() !== cleanCorreo) changedFields.push('correo');
    if (targetStudent.telefono !== cleanTelefono) changedFields.push('telefono');
    if ((targetStudent.rfc || '').toUpperCase() !== cleanRfc) changedFields.push('rfc');
    if (targetStudent.carrera !== nextCarrera) changedFields.push('carrera');
    if ((targetStudent.unidadAcademica || '') !== nextUnidad) changedFields.push('unidadAcademica');
    if (targetStudent.turno !== nextTurno) changedFields.push('turno');
    if (targetStudent.semestre !== nextSemestre) changedFields.push('semestre');

    if (changedFields.length === 0) {
      return { ok: false, error: 'No se detectaron cambios respecto a los datos actuales.' };
    }

    const emailChanged = targetStudent.correo.toLowerCase() !== cleanCorreo;
    const updatedStudent = {
      ...targetStudent,
      id: targetStudent.id,
      boleta: targetStudent.boleta,
      tipoAspirante: targetStudent.tipoAspirante,
      fechaRegistro: targetStudent.fechaRegistro,
      nivelesAcreditados: targetStudent.nivelesAcreditados,
      creditosAcumulados: targetStudent.creditosAcumulados,
      estadoAdministrativo: targetStudent.estadoAdministrativo,
      nombreCompleto: cleanNombre,
      correo: cleanCorreo,
      telefono: cleanTelefono,
      rfc: cleanRfc,
      carrera: nextCarrera,
      unidadAcademica: nextUnidad,
      semestre: nextSemestre,
      turno: nextTurno,
    };

    const savedStudent = dbRepository.updateStudent(updatedStudent);

    // Sincronizar nombre en inscripciones vigentes sin alterar snapshots históricos finalizados
    if (targetStudent.nombreCompleto !== savedStudent.nombreCompleto) {
      for (const enr of dbRepository.getEnrollments()) {
        if (
          (enr.alumnoId === savedStudent.id || enr.alumnoBoleta === savedStudent.boleta) &&
          (enr.estado === 'INSCRITO' || enr.estado === 'EN_CURSO') &&
          enr.alumnoNombre !== savedStudent.nombreCompleto
        ) {
          dbRepository.saveEnrollment({ ...enr, alumnoNombre: savedStudent.nombreCompleto });
        }
      }
    }

    this.logEvent(
      auth.actorNombre,
      auth.actorRol,
      'USER_ACCOUNT_UPDATED',
      `Edición controlada de cuenta ALUMNO (${savedStudent.id}): campos modificados [${changedFields.join(', ')}].`,
      'SUCCESS'
    );

    return {
      ok: true,
      message: emailChanged
        ? `Datos del alumno ${savedStudent.nombreCompleto} actualizados. La credencial existente permanece vinculada al nuevo correo (${savedStudent.correo}).`
        : `Datos del alumno ${savedStudent.nombreCompleto} actualizados correctamente.`,
      data: {
        accountKey: savedStudent.id,
        rol: 'ALUMNO',
        nombre: savedStudent.nombreCompleto,
        correo: savedStudent.correo,
        identificadorPrincipal: savedStudent.boleta,
        activo: !isLocalAccountDisabled(savedStudent.id),
        hasConfiguredPassword: authService.hasConfiguredCredentialForKey(savedStudent.id),
        origen: savedStudent.tipoAspirante === 'INTERNO_IPN' ? 'ALUMNO_INTERNO' : 'ASPIRANTE_EXTERNO',
        creadoEn: savedStudent.fechaRegistro,
        actualizadoEn: nowIso,
        isLastActiveAdmin: false,
        telefono: savedStudent.telefono,
        rfc: savedStudent.rfc,
        boleta: savedStudent.boleta,
        tipoAspirante: savedStudent.tipoAspirante,
        carrera: savedStudent.carrera,
        unidadAcademica: savedStudent.unidadAcademica,
        semestre: savedStudent.semestre,
        turno: savedStudent.turno,
      },
    };
  }

  public setAccountActive(
    accountKey: string,
    active: boolean
  ): UserManagementResult<{ accountKey: string; activo: boolean; rol: UserRole }> {
    const auth = this.requireDemoSession();
    if (!auth.ok) return auth;

    if (!canRoleAccessUserManagement(auth.actorRol)) {
      this.logEvent(
        auth.actorNombre,
        auth.actorRol,
        'USER_PRIVILEGE_ACTION_DENIED',
        `Intento no autorizado de cambiar estado de la cuenta ${accountKey} por rol ${auth.actorRol}.`,
        'WARNING'
      );
      return {
        ok: false,
        error: 'Únicamente el rol ADMIN puede activar o inactivar cuentas desde Gestión de usuarios.',
      };
    }

    // 1. Cuenta gestionada de personal (ADMIN / COORDINADOR / ADMINISTRATIVO)
    const managed = findManagedAccountById(accountKey);
    if (managed) {
      if (!active && managed.rol === 'ADMIN' && this.isLastActiveAdminKey(managed.id)) {
        this.logEvent(
          auth.actorNombre,
          auth.actorRol,
          'USER_LAST_ADMIN_PROTECTED',
          `Bloqueo de seguridad: intento de inactivar al último administrador activo (${managed.correo}).`,
          'WARNING'
        );
        return {
          ok: false,
          error: 'No es posible inactivar al último administrador activo con credencial operativa del sistema.',
        };
      }

      const updated: LocalManagedAccount = {
        ...managed,
        activo: active,
        actualizadoEn: new Date().toISOString(),
      };
      upsertLocalManagedAccount(updated);

      this.logEvent(
        auth.actorNombre,
        auth.actorRol,
        active ? 'USER_ACCOUNT_ACTIVATED' : 'USER_ACCOUNT_INACTIVATED',
        `Cuenta ${updated.rol} (${updated.correo}) marcada como ${active ? 'ACTIVA' : 'INACTIVA'}.`,
        active ? 'SUCCESS' : 'WARNING'
      );

      return {
        ok: true,
        message: `Cuenta ${updated.correo} (${updated.rol}) ${active ? 'activada' : 'inactivada'} correctamente.`,
        data: { accountKey: updated.id, activo: updated.activo, rol: updated.rol },
      };
    }

    // 2. Docente
    const teacher = dbRepository.getTeacherById(accountKey);
    if (teacher) {
      setLocalAccountDisabled(teacher.id, !active, auth.actorNombre);
      if (active && teacher.activo === false) {
        dbRepository.saveTeacher({ ...teacher, activo: true });
      }
      this.logEvent(
        auth.actorNombre,
        auth.actorRol,
        active ? 'USER_ACCOUNT_ACTIVATED' : 'USER_ACCOUNT_INACTIVATED',
        `Acceso de cuenta DOCENTE ${teacher.nombreCompleto} (${teacher.correo}) marcado como ${active ? 'ACTIVO' : 'INACTIVO'} sin alterar su historial académico.`,
        active ? 'SUCCESS' : 'WARNING'
      );
      return {
        ok: true,
        message: `Cuenta docente ${teacher.correo} ${active ? 'activada' : 'inactivada'} correctamente.`,
        data: { accountKey: teacher.id, activo: active, rol: 'DOCENTE' },
      };
    }

    // 3. Alumno (control únicamente de acceso local sin alterar estadoAdministrativo)
    const student = dbRepository.getStudentById(accountKey);
    if (student) {
      setLocalAccountDisabled(student.id, !active, auth.actorNombre);
      this.logEvent(
        auth.actorNombre,
        auth.actorRol,
        active ? 'USER_ACCOUNT_ACTIVATED' : 'USER_ACCOUNT_INACTIVATED',
        `Acceso local de cuenta ALUMNO ${student.nombreCompleto} (${student.boleta}) marcado como ${active ? 'ACTIVO' : 'INACTIVO'}.`,
        active ? 'SUCCESS' : 'WARNING'
      );
      return {
        ok: true,
        message: `Acceso de cuenta alumno ${student.boleta} ${active ? 'activado' : 'inactivado'} correctamente.`,
        data: { accountKey: student.id, activo: active, rol: 'ALUMNO' },
      };
    }

    return { ok: false, error: 'No se encontró la cuenta solicitada.' };
  }

  public resetAccountCredential(
    accountKey: string,
    newPassword: string,
    confirmPassword: string
  ): UserManagementResult<{ accountKey: string; identificador: string; rol: UserRole }> {
    const auth = this.requireDemoSession();
    if (!auth.ok) return auth;

    if (!canRoleAccessUserManagement(auth.actorRol)) {
      this.logEvent(
        auth.actorNombre,
        auth.actorRol,
        'USER_PRIVILEGE_ACTION_DENIED',
        `Intento no autorizado de restablecer credencial para ${accountKey} por rol ${auth.actorRol}.`,
        'WARNING'
      );
      return {
        ok: false,
        error: 'Únicamente el rol ADMIN puede restablecer credenciales desde Gestión de usuarios.',
      };
    }

    const managed = findManagedAccountById(accountKey);
    const teacher = managed ? undefined : dbRepository.getTeacherById(accountKey);
    const student = managed || teacher ? undefined : dbRepository.getStudentById(accountKey);

    let targetIdentificador = '';
    let targetRol: UserRole | null = null;

    if (managed) {
      targetIdentificador = managed.correo;
      targetRol = managed.rol;
    } else if (teacher) {
      targetIdentificador = teacher.correo;
      targetRol = 'DOCENTE';
    } else if (student) {
      targetIdentificador = student.boleta;
      targetRol = 'ALUMNO';
    }

    if (!targetIdentificador || !targetRol) {
      return { ok: false, error: 'No se encontró la cuenta para restablecer credenciales.' };
    }

    const res = authService.configureLocalCredential(
      targetIdentificador,
      newPassword,
      confirmPassword
    );
    if (!res.success) {
      return { ok: false, error: res.message };
    }

    if (managed) {
      upsertLocalManagedAccount({
        ...managed,
        actualizadoEn: new Date().toISOString(),
      });
    }

    this.logEvent(
      auth.actorNombre,
      auth.actorRol,
      'USER_CREDENTIAL_RESET',
      `Restablecimiento controlado de credencial local para ${targetIdentificador} (${targetRol}) ejecutado por ${auth.actorRol}.`,
      'INFO'
    );

    return {
      ok: true,
      message: `Credencial local restablecida correctamente para ${targetIdentificador} (${targetRol}).`,
      data: {
        accountKey,
        identificador: targetIdentificador,
        rol: targetRol,
      },
    };
  }

  public listUserManagementEvents(limit: number = 40): UserManagementResult<AuditSecurityLog[]> {
    const auth = this.requireDemoSession();
    if (!auth.ok) return auth;

    if (!canRoleAccessUserManagement(auth.actorRol)) {
      return {
        ok: false,
        error: 'Únicamente el rol ADMIN puede consultar la bitácora de Gestión de usuarios.',
      };
    }

    const events = dbRepository
      .getAuditLogs()
      .filter((log) => USER_MANAGEMENT_AUDIT_ACTIONS.has(log.accion))
      .slice(0, Math.max(1, limit));

    return {
      ok: true,
      data: events,
      message: `${events.length} evento(s) de administración de usuarios.`,
    };
  }
}

export const userManagementService = new UserManagementService();
