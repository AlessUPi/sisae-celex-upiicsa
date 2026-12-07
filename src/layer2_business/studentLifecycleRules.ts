// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: REGLAS PURAS DE CICLO DE VIDA DE ALUMNOS Y BAJAS ACADÉMICAS (FASE F.4)
// ============================================================================
// - Sin dependencias de UI ni localStorage; 100% reutilizable al migrar a Supabase.
// - Diferencia estrictamente:
//   * Estado administrativo del alumno (ACTIVO | BAJA_TEMPORAL | BAJA_DEFINITIVA)
//   * Estado de cuenta de acceso (SIN_CUENTA_AUTH | CUENTA_DEMO_LOCAL)
//   * Estado administrativo de solicitud (PreRegistrationStatus)
//   * Estado académico de inscripción (EnrollmentStatus)
//   * Situación temporal de curso (CourseTemporalStatus)
// ============================================================================

import { careerCatalogRepository } from '../layer3_data/careerCatalogRepository';
import type {
  CareerUPIICSA,
  CelexCourse,
  Enrollment,
  EnrollmentStatus,
  PreRegistrationRequest,
  Student,
  StudentAdministrativeStatus,
  TipoAspirante,
  TurnoType,
} from '../types';

export const STUDENT_ACTIVE_ENROLLMENT_STATUSES: ReadonlySet<EnrollmentStatus> = new Set([
  'INSCRITO',
  'EN_CURSO',
]);

export const STUDENT_ACTIVE_REQUEST_STATUSES: ReadonlySet<PreRegistrationRequest['estado']> =
  new Set(['REGISTRADA', 'EN_REVISION', 'REQUIERE_CORRECCION', 'APROBADA']);

export const VALID_CAREERS_UPIICSA: readonly CareerUPIICSA[] = [
  'Licenciatura en Ciencias de la Informática',
  'Ingeniería en Informática',
  'Ingeniería en Inteligencia Artificial',
  'Ingeniería en Transporte',
  'Ingeniería Industrial',
  'Licenciatura en Administración Industrial',
  'Público Externo / Otra Institución',
];

export function isValidCareerOption(carrera: string | undefined): boolean {
  if (!carrera || !carrera.trim()) return false;
  if (VALID_CAREERS_UPIICSA.includes(carrera as CareerUPIICSA)) return true;
  return Boolean(careerCatalogRepository.getByName(carrera));
}

export const VALID_TURNOS: readonly TurnoType[] = [
  'Matutino',
  'Vespertino',
  'Sabatino',
  'Mixto',
  'No aplica',
];

export const MIN_LIFECYCLE_REASON_LENGTH = 5;

export function normalizeSearchText(value: string | undefined | null): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function normalizeIdentifierKey(value: string | undefined | null): string {
  return (value || '').trim().toUpperCase();
}

export function normalizeEmailKey(value: string | undefined | null): string {
  return (value || '').trim().toLowerCase();
}

/**
 * Resuelve el estado administrativo de un alumno manteniendo retrocompatibilidad
 * con registros previos que no tienen la propiedad `estadoAdministrativo`.
 */
export function resolveStudentAdminStatus(
  student: Pick<Student, 'estadoAdministrativo'> | null | undefined
): StudentAdministrativeStatus {
  const raw = student?.estadoAdministrativo;
  if (
    raw === 'BAJA_TEMPORAL' ||
    raw === 'BAJA_DEFINITIVA' ||
    raw === 'EGRESADO' ||
    raw === 'SUSPENDIDO' ||
    raw === 'ACTIVO'
  ) {
    return raw;
  }
  return 'ACTIVO';
}

export function getStudentAdminStatusLabel(status: StudentAdministrativeStatus): string {
  switch (status) {
    case 'EGRESADO':
      return 'Egresado';
    case 'BAJA_TEMPORAL':
      return 'Baja temporal';
    case 'BAJA_DEFINITIVA':
      return 'Baja definitiva';
    case 'SUSPENDIDO':
      return 'Suspendido';
    case 'ACTIVO':
    default:
      return 'Activo';
  }
}

export function isStudentActiveForNewOperations(
  student: Pick<Student, 'estadoAdministrativo'> | null | undefined
): boolean {
  return resolveStudentAdminStatus(student) === 'ACTIVO';
}

/**
 * Construye el conjunto de identificadores fuertes de un alumno (nunca usa nombre).
 */
export function getStudentStrongIdentifiers(
  student: Pick<Student, 'id' | 'boleta' | 'rfc' | 'curp'>
): Set<string> {
  const keys = new Set<string>();
  const add = (val?: string) => {
    const clean = (val || '').trim().toLowerCase();
    if (clean) keys.add(clean);
  };
  add(student.id);
  add(student.boleta);
  add(student.rfc);
  add(student.curp);
  if (student.boleta && student.boleta.toUpperCase().startsWith('EXT-')) {
    add(student.boleta.slice(4));
  }
  return keys;
}

/**
 * Comprueba pertenencia de una inscripción a un alumno exclusivamente por
 * identificadores fuertes (`alumnoId`, `alumnoBoleta`, `alumnoRfc`, `alumnoCurp`).
 * Jamás vincula por coincidencia de nombre.
 */
export function isEnrollmentBelongingToStudent(
  enrollment: Enrollment,
  student: Pick<Student, 'id' | 'boleta' | 'rfc' | 'curp'>
): boolean {
  const ids = getStudentStrongIdentifiers(student);
  const check = (val?: string) => Boolean(val && ids.has(val.trim().toLowerCase()));
  return (
    check(enrollment.alumnoId) ||
    check(enrollment.alumnoBoleta) ||
    check(enrollment.alumnoRfc) ||
    check(enrollment.alumnoCurp)
  );
}

/**
 * Comprueba pertenencia de una solicitud a un alumno exclusivamente por
 * identificadores fuertes (`alumnoId`, `identificador`, `boleta`, `rfc`, `curp`).
 * Jamás vincula por coincidencia de nombre.
 */
export function isRequestBelongingToStudent(
  request: PreRegistrationRequest,
  student: Pick<Student, 'id' | 'boleta' | 'rfc' | 'curp'>
): boolean {
  const ids = getStudentStrongIdentifiers(student);
  const check = (val?: string) => Boolean(val && ids.has(val.trim().toLowerCase()));
  return (
    check(request.alumnoId) ||
    check(request.identificador) ||
    check(request.boleta) ||
    check(request.rfc) ||
    check(request.curp)
  );
}

export interface CreateStudentInput {
  nombreCompleto: string;
  tipoAspirante: TipoAspirante;
  boleta?: string;
  identificadorExterno?: string;
  rfc?: string;
  curp?: string;
  correo: string;
  telefono: string;
  carrera?: CareerUPIICSA;
  unidadAcademica?: string;
  institucionProcedencia?: string;
  semestre?: number;
  turno?: TurnoType;
}

export interface StudentValidationError {
  code:
    | 'INVALID_STUDENT_DATA'
    | 'STUDENT_DUPLICATE_IDENTIFIER'
    | 'STUDENT_DUPLICATE_EMAIL';
  field?: string;
  message: string;
}

export type CreateStudentValidationResult =
  | {
      ok: true;
      normalized: {
        nombreCompleto: string;
        tipoAspirante: TipoAspirante;
        boleta: string;
        rfc?: string;
        curp?: string;
        correo: string;
        telefono: string;
        carrera: CareerUPIICSA;
        unidadAcademica: string;
        institucionProcedencia?: string;
        semestre?: number;
        turno: TurnoType;
      };
    }
  | { ok: false; error: StudentValidationError };

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const BOLETA_IPN_REGEX = /^\d{10}$/;
const RFC_REGEX = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{2,3}$/;
const EXT_ID_REGEX = /^EXT-[A-Z0-9Ñ&-]{4,24}$/;
const CURP_REGEX = /^[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d$/;

export function validateStudentCreateInput(
  input: CreateStudentInput,
  existingStudents: readonly Student[]
): CreateStudentValidationResult {
  const nombreCompleto = (input.nombreCompleto || '').replace(/\s+/g, ' ').trim();
  if (nombreCompleto.length < 3) {
    return {
      ok: false,
      error: {
        code: 'INVALID_STUDENT_DATA',
        field: 'nombreCompleto',
        message: 'El nombre completo del alumno es obligatorio (mínimo 3 caracteres).',
      },
    };
  }

  const tipoAspirante = input.tipoAspirante;
  if (tipoAspirante !== 'INTERNO_IPN' && tipoAspirante !== 'EXTERNO') {
    return {
      ok: false,
      error: {
        code: 'INVALID_STUDENT_DATA',
        field: 'tipoAspirante',
        message: 'El tipo de alumno debe ser Comunidad IPN (INTERNO_IPN) o Público externo (EXTERNO).',
      },
    };
  }

  const correo = normalizeEmailKey(input.correo);
  if (!EMAIL_REGEX.test(correo)) {
    return {
      ok: false,
      error: {
        code: 'INVALID_STUDENT_DATA',
        field: 'correo',
        message: 'Debes capturar un correo electrónico con formato válido.',
      },
    };
  }

  const cleanPhone = (input.telefono || '').replace(/\D/g, '');
  if (cleanPhone.length !== 10) {
    return {
      ok: false,
      error: {
        code: 'INVALID_STUDENT_DATA',
        field: 'telefono',
        message: 'El teléfono de contacto debe contener exactamente 10 dígitos numéricos.',
      },
    };
  }

  let boleta = '';
  let rfc = normalizeIdentifierKey(input.rfc) || undefined;
  const curp = normalizeIdentifierKey(input.curp) || undefined;

  if (tipoAspirante === 'INTERNO_IPN') {
    const rawBoleta = (input.boleta || '').trim();
    if (!BOLETA_IPN_REGEX.test(rawBoleta)) {
      return {
        ok: false,
        error: {
          code: 'INVALID_STUDENT_DATA',
          field: 'boleta',
          message: 'La boleta IPN debe contener exactamente 10 dígitos numéricos.',
        },
      };
    }
    boleta = rawBoleta;
    if (rfc && !RFC_REGEX.test(rfc)) {
      return {
        ok: false,
        error: {
          code: 'INVALID_STUDENT_DATA',
          field: 'rfc',
          message: 'El RFC proporcionado no tiene un formato válido (12 o 13 caracteres).',
        },
      };
    }
  } else {
    const rawExt = normalizeIdentifierKey(input.identificadorExterno || input.boleta || rfc);
    if (!rawExt) {
      return {
        ok: false,
        error: {
          code: 'INVALID_STUDENT_DATA',
          field: 'identificadorExterno',
          message: 'Debes proporcionar un identificador externo (EXT-...) o RFC válido para público externo.',
        },
      };
    }
    if (rawExt.startsWith('EXT-')) {
      if (!EXT_ID_REGEX.test(rawExt)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_STUDENT_DATA',
            field: 'identificadorExterno',
            message: 'El identificador externo debe tener el formato EXT- seguido de 4 a 24 caracteres alfanuméricos.',
          },
        };
      }
      boleta = rawExt;
      const suffix = rawExt.slice(4);
      if (!rfc && RFC_REGEX.test(suffix)) {
        rfc = suffix;
      }
    } else if (RFC_REGEX.test(rawExt)) {
      rfc = rawExt;
      boleta = `EXT-${rawExt}`;
    } else {
      return {
        ok: false,
        error: {
          code: 'INVALID_STUDENT_DATA',
          field: 'identificadorExterno',
          message: 'El identificador externo debe ser un RFC válido (12-13 caracteres) o un código con prefijo EXT-.',
        },
      };
    }
    if (rfc && !RFC_REGEX.test(rfc)) {
      return {
        ok: false,
        error: {
          code: 'INVALID_STUDENT_DATA',
          field: 'rfc',
          message: 'El RFC proporcionado no tiene un formato válido (12 o 13 caracteres).',
        },
      };
    }
  }

  if (curp && !CURP_REGEX.test(curp)) {
    return {
      ok: false,
      error: {
        code: 'INVALID_STUDENT_DATA',
        field: 'curp',
        message: 'La CURP proporcionada no cumple con el formato oficial de 18 caracteres.',
      },
    };
  }

  const carrera: CareerUPIICSA =
    tipoAspirante === 'EXTERNO'
      ? 'Público Externo / Otra Institución'
      : input.carrera && isValidCareerOption(input.carrera)
      ? input.carrera
      : 'Licenciatura en Ciencias de la Informática';

  if (
    tipoAspirante === 'INTERNO_IPN' &&
    (!input.carrera ||
      !isValidCareerOption(input.carrera) ||
      input.carrera === 'Público Externo / Otra Institución')
  ) {
    return {
      ok: false,
      error: {
        code: 'INVALID_STUDENT_DATA',
        field: 'carrera',
        message: 'Selecciona un programa académico IPN válido para el alumno de Comunidad IPN.',
      },
    };
  }

  const institucionProcedencia =
    (input.institucionProcedencia || input.unidadAcademica || '').trim() ||
    (tipoAspirante === 'INTERNO_IPN' ? 'UPIICSA - IPN' : '');

  if (tipoAspirante === 'EXTERNO' && institucionProcedencia.length < 2) {
    return {
      ok: false,
      error: {
        code: 'INVALID_STUDENT_DATA',
        field: 'institucionProcedencia',
        message: 'La institución de procedencia es obligatoria para alumnos de público externo.',
      },
    };
  }

  let semestre: number | undefined;
  if (tipoAspirante === 'INTERNO_IPN' && input.semestre !== undefined && input.semestre !== null) {
    const parsedSem = Number(input.semestre);
    if (!Number.isInteger(parsedSem) || parsedSem < 1 || parsedSem > 12) {
      return {
        ok: false,
        error: {
          code: 'INVALID_STUDENT_DATA',
          field: 'semestre',
          message: 'El semestre debe ser un número entero entre 1 y 12.',
        },
      };
    }
    semestre = parsedSem;
  }

  const turno: TurnoType =
    input.turno && VALID_TURNOS.includes(input.turno) ? input.turno : 'Matutino';

  // Prevención estricta de duplicados por identificadores y correo normalizado (sin fusionar)
  const candidateIds = new Set<string>();
  candidateIds.add(boleta.toLowerCase());
  if (boleta.startsWith('EXT-')) candidateIds.add(boleta.slice(4).toLowerCase());
  if (rfc) {
    candidateIds.add(rfc.toLowerCase());
    candidateIds.add(`ext-${rfc.toLowerCase()}`);
  }
  if (curp) candidateIds.add(curp.toLowerCase());

  for (const existing of existingStudents) {
    const existingIds = getStudentStrongIdentifiers(existing);
    for (const cid of candidateIds) {
      if (existingIds.has(cid)) {
        return {
          ok: false,
          error: {
            code: 'STUDENT_DUPLICATE_IDENTIFIER',
            field: tipoAspirante === 'INTERNO_IPN' ? 'boleta' : 'identificadorExterno',
            message: `Ya existe un expediente registrado con ese identificador (${existing.boleta}). No se fusionan registros automáticamente.`,
          },
        };
      }
    }
    if (normalizeEmailKey(existing.correo) === correo) {
      return {
        ok: false,
        error: {
          code: 'STUDENT_DUPLICATE_EMAIL',
          field: 'correo',
          message: `Ya existe un expediente registrado con el correo electrónico ${correo}.`,
        },
      };
    }
  }

  return {
    ok: true,
    normalized: {
      nombreCompleto,
      tipoAspirante,
      boleta,
      rfc,
      curp,
      correo,
      telefono: cleanPhone,
      carrera,
      unidadAcademica:
        tipoAspirante === 'INTERNO_IPN'
          ? (input.unidadAcademica || 'UPIICSA').trim() || 'UPIICSA'
          : institucionProcedencia,
      institucionProcedencia,
      semestre,
      turno,
    },
  };
}

export interface UpdateStudentInput {
  nombreCompleto?: string;
  telefono?: string;
  carrera?: CareerUPIICSA;
  unidadAcademica?: string;
  institucionProcedencia?: string;
  semestre?: number;
  turno?: TurnoType;
  // Campos protegidos que se rechazan explícitamente si alguien intenta modificarlos
  id?: string;
  boleta?: string;
  rfc?: string;
  curp?: string;
  correo?: string;
  fechaRegistro?: string;
  tipoAspirante?: TipoAspirante;
  creditosAcumulados?: number;
  nivelesAcreditados?: string[];
  password?: string;
  estadoAdministrativo?: StudentAdministrativeStatus;
}

export type UpdateStudentValidationResult =
  | {
      ok: true;
      changes: Partial<Student>;
      changedFields: string[];
    }
  | {
      ok: false;
      code: 'PROTECTED_FIELD_MODIFICATION' | 'INVALID_STUDENT_DATA';
      message: string;
    };

export function validateStudentUpdateInput(
  current: Student,
  patch: UpdateStudentInput
): UpdateStudentValidationResult {
  const protectedViolations: string[] = [];

  if (patch.id !== undefined && patch.id !== current.id) {
    protectedViolations.push('identificador interno (id)');
  }
  if (
    patch.boleta !== undefined &&
    normalizeIdentifierKey(patch.boleta) !== normalizeIdentifierKey(current.boleta)
  ) {
    protectedViolations.push('boleta / identificador institucional');
  }
  if (
    patch.rfc !== undefined &&
    normalizeIdentifierKey(patch.rfc) !== normalizeIdentifierKey(current.rfc)
  ) {
    protectedViolations.push('RFC');
  }
  if (
    patch.curp !== undefined &&
    normalizeIdentifierKey(patch.curp) !== normalizeIdentifierKey(current.curp)
  ) {
    protectedViolations.push('CURP');
  }
  if (
    patch.correo !== undefined &&
    normalizeEmailKey(patch.correo) !== normalizeEmailKey(current.correo)
  ) {
    protectedViolations.push('correo electrónico asociado a identidad');
  }
  if (patch.fechaRegistro !== undefined && patch.fechaRegistro !== current.fechaRegistro) {
    protectedViolations.push('fecha original de registro');
  }
  if (patch.tipoAspirante !== undefined && patch.tipoAspirante !== current.tipoAspirante) {
    protectedViolations.push('tipo de alumno');
  }
  if (
    patch.creditosAcumulados !== undefined &&
    patch.creditosAcumulados !== current.creditosAcumulados
  ) {
    protectedViolations.push('créditos históricos acumulados');
  }
  if (patch.nivelesAcreditados !== undefined) {
    protectedViolations.push('niveles históricos acreditados');
  }
  if (patch.password !== undefined) {
    protectedViolations.push('credenciales de acceso');
  }
  if (
    patch.estadoAdministrativo !== undefined &&
    patch.estadoAdministrativo !== resolveStudentAdminStatus(current)
  ) {
    protectedViolations.push('estado administrativo (requiere operación de ciclo de vida)');
  }

  if (protectedViolations.length > 0) {
    return {
      ok: false,
      code: 'PROTECTED_FIELD_MODIFICATION',
      message: `Modificación bloqueada: los siguientes campos están protegidos y no pueden editarse directamente: ${protectedViolations.join(', ')}.`,
    };
  }

  const changes: Partial<Student> = {};
  const changedFields: string[] = [];

  if (patch.nombreCompleto !== undefined) {
    const cleanName = patch.nombreCompleto.replace(/\s+/g, ' ').trim();
    if (cleanName.length < 3) {
      return {
        ok: false,
        code: 'INVALID_STUDENT_DATA',
        message: 'El nombre completo debe contener al menos 3 caracteres.',
      };
    }
    if (cleanName !== current.nombreCompleto) {
      changes.nombreCompleto = cleanName;
      changedFields.push('nombreCompleto');
    }
  }

  if (patch.telefono !== undefined) {
    const cleanPhone = patch.telefono.replace(/\D/g, '');
    if (cleanPhone.length !== 10) {
      return {
        ok: false,
        code: 'INVALID_STUDENT_DATA',
        message: 'El teléfono debe contener exactamente 10 dígitos numéricos.',
      };
    }
    if (cleanPhone !== current.telefono) {
      changes.telefono = cleanPhone;
      changedFields.push('telefono');
    }
  }

  if (patch.carrera !== undefined) {
    if (!isValidCareerOption(patch.carrera)) {
      return {
        ok: false,
        code: 'INVALID_STUDENT_DATA',
        message: 'El programa académico indicado no es válido.',
      };
    }
    if (
      current.tipoAspirante === 'INTERNO_IPN' &&
      patch.carrera === 'Público Externo / Otra Institución'
    ) {
      return {
        ok: false,
        code: 'INVALID_STUDENT_DATA',
        message: 'Un alumno de Comunidad IPN debe conservar un programa académico IPN válido.',
      };
    }
    if (patch.carrera !== current.carrera) {
      changes.carrera = patch.carrera;
      changedFields.push('carrera');
    }
  }

  if (patch.unidadAcademica !== undefined) {
    const cleanUnit = patch.unidadAcademica.trim();
    if (cleanUnit.length < 2) {
      return {
        ok: false,
        code: 'INVALID_STUDENT_DATA',
        message: 'La unidad académica o institución de procedencia debe tener al menos 2 caracteres.',
      };
    }
    if (cleanUnit !== (current.unidadAcademica || '')) {
      changes.unidadAcademica = cleanUnit;
      changedFields.push('unidadAcademica');
    }
  }

  if (patch.institucionProcedencia !== undefined) {
    const cleanInst = patch.institucionProcedencia.trim();
    if (cleanInst.length < 2) {
      return {
        ok: false,
        code: 'INVALID_STUDENT_DATA',
        message: 'La institución de procedencia debe tener al menos 2 caracteres.',
      };
    }
    if (cleanInst !== (current.institucionProcedencia || '')) {
      changes.institucionProcedencia = cleanInst;
      if (!changes.unidadAcademica && current.tipoAspirante === 'EXTERNO') {
        changes.unidadAcademica = cleanInst;
      }
      changedFields.push('institucionProcedencia');
    }
  }

  if (patch.semestre !== undefined && current.tipoAspirante === 'INTERNO_IPN') {
    const parsedSem = Number(patch.semestre);
    if (!Number.isInteger(parsedSem) || parsedSem < 1 || parsedSem > 12) {
      return {
        ok: false,
        code: 'INVALID_STUDENT_DATA',
        message: 'El semestre debe ser un número entero entre 1 y 12.',
      };
    }
    if (parsedSem !== current.semestre) {
      changes.semestre = parsedSem;
      changedFields.push('semestre');
    }
  }

  if (patch.turno !== undefined) {
    if (!VALID_TURNOS.includes(patch.turno)) {
      return {
        ok: false,
        code: 'INVALID_STUDENT_DATA',
        message: 'El turno seleccionado no es válido.',
      };
    }
    if (patch.turno !== current.turno) {
      changes.turno = patch.turno;
      changedFields.push('turno');
    }
  }

  if (changedFields.length === 0) {
    return {
      ok: false,
      code: 'INVALID_STUDENT_DATA',
      message: 'No se detectaron cambios en los campos editables autorizados.',
    };
  }

  return { ok: true, changes, changedFields };
}

export interface StudentWithdrawalDependencies {
  canWithdraw: boolean;
  activeEnrollments: Enrollment[];
  activeRequests: PreRegistrationRequest[];
  blockingReasons: string[];
}

/**
 * Evalúa si existen inscripciones activas o solicitudes en trámite incompatibles
 * que impiden ejecutar una baja administrativa sin resolución explícita previa.
 */
export function evaluateStudentWithdrawalDependencies(
  student: Student,
  allRequests: readonly PreRegistrationRequest[],
  allEnrollments: readonly Enrollment[]
): StudentWithdrawalDependencies {
  const studentEnrollments = allEnrollments.filter((e) =>
    isEnrollmentBelongingToStudent(e, student)
  );
  const activeEnrollments = studentEnrollments.filter((e) =>
    STUDENT_ACTIVE_ENROLLMENT_STATUSES.has(e.estado)
  );

  // Una solicitud APROBADA cuya inscripción vinculada ya está CANCELADO o ACREDITADO
  // no constituye un trámite activo pendiente de resolución.
  const enrollmentsByFolio = new Map<string, Enrollment[]>();
  const enrollmentsById = new Map<string, Enrollment>();
  for (const enr of studentEnrollments) {
    enrollmentsById.set(enr.id, enr);
    const key = normalizeIdentifierKey(enr.folio);
    const list = enrollmentsByFolio.get(key) || [];
    list.push(enr);
    enrollmentsByFolio.set(key, list);
  }

  const studentRequests = allRequests.filter((r) => isRequestBelongingToStudent(r, student));
  const activeRequests = studentRequests.filter((req) => {
    if (!STUDENT_ACTIVE_REQUEST_STATUSES.has(req.estado)) return false;
    if (req.estado === 'APROBADA') {
      const linked =
        (req.inscripcionId ? enrollmentsById.get(req.inscripcionId) : undefined) ||
        (enrollmentsByFolio.get(normalizeIdentifierKey(req.folio)) || [])[0];
      if (linked && (linked.estado === 'CANCELADO' || linked.estado === 'ACREDITADO')) {
        return false;
      }
    }
    return true;
  });

  const blockingReasons: string[] = [];
  if (activeEnrollments.length > 0) {
    blockingReasons.push(
      `El alumno tiene ${activeEnrollments.length} inscripción(es) académica(s) activa(s) (${activeEnrollments
        .map((e) => `${e.grupo} · ${e.estado}`)
        .join(', ')}). Debes dar de baja explícitamente las inscripciones activas antes de aplicar la baja administrativa.`
    );
  }
  if (activeRequests.length > 0) {
    blockingReasons.push(
      `El alumno tiene ${activeRequests.length} solicitud(es) de prerregistro activa(s) o pendiente(s) (${activeRequests
        .map((r) => `${r.folio} · ${r.estado}`)
        .join(', ')}). Resuelve o cancela primero las solicitudes pendientes.`
    );
  }

  return {
    canWithdraw: blockingReasons.length === 0,
    activeEnrollments,
    activeRequests,
    blockingReasons,
  };
}

export interface StudentTransitionCheck {
  allowed: boolean;
  code?: 'INVALID_TRANSITION' | 'PERMANENT_WITHDRAWAL_REACTIVATION_BLOCKED';
  reason?: string;
}

export function evaluateStudentLifecycleTransition(
  currentStatus: StudentAdministrativeStatus,
  targetStatus: StudentAdministrativeStatus
): StudentTransitionCheck {
  if (currentStatus === targetStatus) {
    return {
      allowed: false,
      code: 'INVALID_TRANSITION',
      reason: `El alumno ya se encuentra en estado administrativo ${getStudentAdminStatusLabel(currentStatus)}.`,
    };
  }

  if (currentStatus === 'BAJA_DEFINITIVA') {
    return {
      allowed: false,
      code: 'PERMANENT_WITHDRAWAL_REACTIVATION_BLOCKED',
      reason:
        'Operación bloqueada: la reactivación o cambio desde BAJA_DEFINITIVA no está autorizada sin una política institucional expresamente aprobada.',
    };
  }

  if (currentStatus === 'ACTIVO') {
    if (targetStatus === 'BAJA_TEMPORAL' || targetStatus === 'BAJA_DEFINITIVA') {
      return { allowed: true };
    }
  }

  if (currentStatus === 'BAJA_TEMPORAL') {
    if (targetStatus === 'ACTIVO' || targetStatus === 'BAJA_DEFINITIVA') {
      return { allowed: true };
    }
  }

  return {
    allowed: false,
    code: 'INVALID_TRANSITION',
    reason: `Transición administrativa no permitida: ${currentStatus} -> ${targetStatus}.`,
  };
}

export interface EnrollmentWithdrawalEvaluation {
  allowed: boolean;
  code?:
    | 'ALREADY_CANCELLED'
    | 'PROTECTED_HISTORICAL_RECORD'
    | 'INVALID_TRANSITION'
    | 'DUPLICATE_CAPACITY_RELEASE'
    | 'UNKNOWN_CAPACITY_ORIGIN';
  reason?: string;
  shouldReleaseSlot: boolean;
  previousOccupancy: number;
  nextOccupancy: number;
}

/**
 * Evalúa la baja académica individual de una inscripción y el control estricto de cupo (F.4.8).
 * - Impide doble liberación (`cupoLiberado === true` o `estado === 'CANCELADO'`).
 * - Protege inscripciones históricas (`ACREDITADO`).
 * - Bloquea si no existe evidencia suficiente de procedencia de cupo (`cupoContabilizado === false`,
 *   curso ausente o `cupoOcupado <= 0`).
 * - Nunca produce ocupaciones negativas ni altera `cupoMaximo`.
 */
export function evaluateEnrollmentWithdrawal(
  enrollment: Enrollment,
  course: CelexCourse | undefined,
  allEnrollments: readonly Enrollment[]
): EnrollmentWithdrawalEvaluation {
  if (enrollment.estado === 'CANCELADO') {
    return {
      allowed: false,
      code: 'ALREADY_CANCELLED',
      reason: `La inscripción ${enrollment.id} ya fue dada de baja previamente; no se permiten liberaciones duplicadas.`,
      shouldReleaseSlot: false,
      previousOccupancy: course?.cupoOcupado ?? 0,
      nextOccupancy: course?.cupoOcupado ?? 0,
    };
  }

  if (enrollment.cupoLiberado === true) {
    return {
      allowed: false,
      code: 'DUPLICATE_CAPACITY_RELEASE',
      reason: `La inscripción ${enrollment.id} ya registra una liberación previa de cupo; operación bloqueada para evitar doble liberación.`,
      shouldReleaseSlot: false,
      previousOccupancy: course?.cupoOcupado ?? 0,
      nextOccupancy: course?.cupoOcupado ?? 0,
    };
  }

  if (enrollment.estado === 'ACREDITADO') {
    return {
      allowed: false,
      code: 'PROTECTED_HISTORICAL_RECORD',
      reason:
        'Operación bloqueada: las inscripciones acreditadas o históricas están protegidas y no pueden darse de baja.',
      shouldReleaseSlot: false,
      previousOccupancy: course?.cupoOcupado ?? 0,
      nextOccupancy: course?.cupoOcupado ?? 0,
    };
  }

  if (!STUDENT_ACTIVE_ENROLLMENT_STATUSES.has(enrollment.estado)) {
    return {
      allowed: false,
      code: 'INVALID_TRANSITION',
      reason: `El estado académico actual (${enrollment.estado}) no es elegible para baja académica.`,
      shouldReleaseSlot: false,
      previousOccupancy: course?.cupoOcupado ?? 0,
      nextOccupancy: course?.cupoOcupado ?? 0,
    };
  }

  // Verificar evidencia suficiente de que la inscripción contabilizó un cupo en un grupo real
  if (enrollment.cupoContabilizado === false) {
    return {
      allowed: false,
      code: 'UNKNOWN_CAPACITY_ORIGIN',
      reason:
        'Operación bloqueada: no existe evidencia verificable de que esta inscripción haya contabilizado un cupo en el grupo asociado.',
      shouldReleaseSlot: false,
      previousOccupancy: course?.cupoOcupado ?? 0,
      nextOccupancy: course?.cupoOcupado ?? 0,
    };
  }

  if (!course) {
    return {
      allowed: false,
      code: 'UNKNOWN_CAPACITY_ORIGIN',
      reason: `Operación bloqueada: el grupo asociado (${enrollment.actividadId}) no existe en el catálogo actual; no es posible verificar la procedencia del cupo.`,
      shouldReleaseSlot: false,
      previousOccupancy: 0,
      nextOccupancy: 0,
    };
  }

  const storedOccupancy = Number(course.cupoOcupado);
  if (!Number.isFinite(storedOccupancy) || storedOccupancy <= 0) {
    return {
      allowed: false,
      code: 'UNKNOWN_CAPACITY_ORIGIN',
      reason: `Operación bloqueada: el grupo ${course.nombre} registra ocupación ${course.cupoOcupado}; no se puede liberar cupo sin provocar inconsistencia u ocupación negativa.`,
      shouldReleaseSlot: false,
      previousOccupancy: Math.max(0, Number.isFinite(storedOccupancy) ? storedOccupancy : 0),
      nextOccupancy: Math.max(0, Number.isFinite(storedOccupancy) ? storedOccupancy : 0),
    };
  }

  const remainingActiveCount = allEnrollments.filter(
    (e) =>
      e.id !== enrollment.id &&
      e.actividadId === course.id &&
      STUDENT_ACTIVE_ENROLLMENT_STATUSES.has(e.estado)
  ).length;

  // Liberación exacta de 1 cupo garantizando piso >= remainingActiveCount y >= 0
  const nextOccupancy = Math.max(remainingActiveCount, Math.max(0, storedOccupancy - 1));
  const shouldReleaseSlot = nextOccupancy < storedOccupancy;

  return {
    allowed: true,
    shouldReleaseSlot,
    previousOccupancy: storedOccupancy,
    nextOccupancy,
  };
}
