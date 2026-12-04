// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// PRUEBAS DE ACEPTACIÓN — E-R2-MVP (CATÁLOGO DINÁMICO DE IDIOMAS E INTEGRACIÓN)
// ============================================================================
// Verifica en almacenamiento aislado en memoria (DEMO_ISOLATED, 0 llamadas remotas)
// los 17 criterios de la prueba de aceptación principal usando el caso hipotético:
// - Idioma: Chino mandarín (código CHI) — registrado dinámicamente (NO hardcodeado)
// - Curso: Chino mandarín Básico 1 (nivel Básico, capacidad 25, fechas válidas)
// - Integración transversal: Coordinación -> Alumno -> Administrativo -> Docente
// ============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { authService } from '../../layer2_business/authService';
import { loginWithIndividualTestCredential } from '../helpers/testAuthHelper';
import { academicCatalogReader } from '../../layer2_business/catalogReadContracts';
import {
  buildLanguageDeactivationWarning,
  coordinationService,
} from '../../layer2_business/coordinationService';
import { activityService } from '../../layer2_business/activityService';
import {
  enrollmentService,
  LANGUAGE_INACTIVE_PREREG_MESSAGE,
  validateCourseOpenForPreRegistration,
} from '../../layer2_business/enrollmentService';
import { adminPortalService } from '../../layer2_business/adminPortalService';
import { adminStudentLifecycleService } from '../../layer2_business/adminStudentLifecycleService';
import { teacherPortalService } from '../../layer2_business/teacherPortalService';
import {
  dbRepository,
  InactiveCourseRequestError,
  InactiveLanguageRequestError,
} from '../../layer3_data/dbRepository';
import {
  languageCatalogRepository,
  LANGUAGES_STORAGE_KEY,
} from '../../layer3_data/languageCatalogRepository';
import type { AuthSession, PreRegistrationRequest, Student } from '../../types';

class IsolatedMemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

const DEMO_INPUT: NonNullable<Parameters<typeof setAuthConfigInputOverrideForTests>[0]> = {
  rawMode: 'DEMO_ISOLATED',
  rawSupabaseUrl: undefined,
  rawSupabaseKey: undefined,
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
};

let sessionSpy: ReturnType<typeof vi.spyOn> | null = null;
function clearSessionSpy(): void {
  if (sessionSpy) {
    sessionSpy.mockRestore();
    sessionSpy = null;
  }
}

function loginCoordinator(): void {
  clearSessionSpy();
  expect(loginWithIndividualTestCredential('coordinador').success).toBe(true);
}

function loginAdministrative(): void {
  clearSessionSpy();
  expect(loginWithIndividualTestCredential('ventanilla.celex@ipn.mx').success).toBe(true);
}

function loginTeacherByEmail(correo: string): void {
  clearSessionSpy();
  expect(loginWithIndividualTestCredential(correo).success).toBe(true);
}

function loginAsSyntheticStudent(stu: Student): void {
  clearSessionSpy();
  const session: AuthSession = {
    isAuthenticated: true,
    authMode: 'DEMO_ISOLATED',
    user: {
      id: stu.id,
      identificador: stu.boleta,
      boleta: stu.boleta,
      rfc: stu.rfc,
      nombre: stu.nombreCompleto,
      correo: stu.correo,
      rol: 'ALUMNO',
      tipoAspirante: stu.tipoAspirante,
      carrera: stu.carrera,
    },
  };
  sessionSpy = vi.spyOn(authService, 'getSession').mockReturnValue(session);
}

describe('E-R2-MVP — Catálogo dinámico de idiomas e integración académica (17 criterios)', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    setAuthConfigInputOverrideForTests(DEMO_INPUT);
    Object.defineProperty(globalThis, 'localStorage', {
      value: new IsolatedMemoryStorage(),
      configurable: true,
      writable: true,
    });
    dbRepository.initDatabase(true);
    languageCatalogRepository.ensureInitialized();
    fetchSpy = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    clearSessionSpy();
    authService.logout('MANUAL');
    setAuthConfigInputOverrideForTests(null);
    vi.restoreAllMocks();
  });

  it('[ER2-MVP-01..17] Flujo completo de Chino mandarín (CHI): alta, persistencia, duplicados, docente, grupo con fechas, oferta, prerregistro, confirmación, cupo, docente/asistencia/MT-FN, desactivación y conservación histórica', () => {
    // 17. Inicialización idempotente con los 6 idiomas base (Chino mandarín NO hardcodeado)
    const initialLangs = academicCatalogReader.getLanguages();
    expect(initialLangs.map((l) => l.codigo)).toEqual(['EN', 'FR', 'DE', 'IT', 'PT', 'JA']);
    expect(academicCatalogReader.getLanguageByName('Chino mandarín')).toBeUndefined();

    // 16. Rechazo de alta de idioma por roles no autorizados (ADMINISTRATIVO y sin sesión)
    authService.logout('MANUAL');
    expect(
      coordinationService.createLanguage({ nombre: 'Chino mandarín', codigo: 'CHI' }).ok
    ).toBe(false);
    loginAdministrative();
    expect(
      coordinationService.createLanguage({ nombre: 'Chino mandarín', codigo: 'CHI' }).ok
    ).toBe(false);

    // 1. Registro del idioma desde Coordinación
    loginCoordinator();
    const createLangRes = coordinationService.createLanguage({
      nombre: 'Chino mandarín',
      codigo: 'CHI',
      descripcion: 'Programa CELEX de chino mandarín nivel básico HSK 1.',
    });
    expect(createLangRes.ok).toBe(true);
    if (!createLangRes.ok) return;
    const chineseLang = createLangRes.data;
    expect(chineseLang.id).toBe('lang-chi');
    expect(chineseLang.codigo).toBe('CHI');
    expect(chineseLang.activo).toBe(true);

    // 2. Persistencia después de recargar (relectura idempotente de localStorage)
    const reloadedLangs = languageCatalogRepository.ensureInitialized();
    expect(reloadedLangs.some((l) => l.id === 'lang-chi' && l.nombre === 'Chino mandarín')).toBe(
      true
    );

    // 3. Prevención de duplicados por nombre (mayúsculas/minúsculas/espacios/acentos) y por código
    expect(
      coordinationService.createLanguage({ nombre: '  CHINO   MANDARIN ', codigo: 'CMN' }).ok
    ).toBe(false);
    expect(
      coordinationService.createLanguage({ nombre: 'Mandarín Estándar', codigo: 'chi' }).ok
    ).toBe(false);

    // 4. Asignación del idioma recién registrado a un docente ficticio activo
    const teacherRes = coordinationService.createTeacher({
      nombreCompleto: 'Mtra. Mei Lin Zhou',
      especialidad: 'Docente certificada HSK 6 y enseñanza de Chino mandarín',
      idiomas: ['Chino mandarín'],
      certificaciones: 'HSK 6, CTCSOL',
      correo: 'mzhou.celex@ipn.mx',
      telefono: '5512349876',
      semblanza: 'Especialista ficticia en enseñanza de chino mandarín para ingeniería.',
    });
    expect(teacherRes.ok).toBe(true);
    if (!teacherRes.ok) return;
    const teacher = teacherRes.data;
    expect(teacher.idiomas).toContain('Chino mandarín');

    // Validación obligatoria de fechas al crear grupo (no debilita INVALID_COURSE_DATES)
    const missingDatesRes = coordinationService.createGroup({
      nombre: 'Chino mandarín Básico 1',
      idioma: 'Chino mandarín',
      nivel: 'Básico',
      codigoGrupo: 'CHI-B1-01',
      modalidad: 'Regular',
      turno: 'Matutino',
      semestrePeriodo: '2026-2',
      cupoMaximo: 25,
      salonOEspacio: 'Edificio CELEX - Aula 305',
      dias: ['Lunes', 'Miércoles'],
      horaInicio: '11:00',
      horaFin: '13:00',
      profesorId: teacher.id,
      requireDates: true,
    });
    expect(missingDatesRes.ok).toBe(false);

    const invertedDatesRes = coordinationService.createGroup({
      nombre: 'Chino mandarín Básico 1',
      idioma: 'Chino mandarín',
      nivel: 'Básico',
      codigoGrupo: 'CHI-B1-01',
      modalidad: 'Regular',
      turno: 'Matutino',
      semestrePeriodo: '2026-2',
      cupoMaximo: 25,
      salonOEspacio: 'Edificio CELEX - Aula 305',
      dias: ['Lunes', 'Miércoles'],
      horaInicio: '11:00',
      horaFin: '13:00',
      fechaInicio: '2026-12-20',
      fechaFin: '2026-11-01',
      profesorId: teacher.id,
      requireDates: true,
    });
    expect(invertedDatesRes.ok).toBe(false);

    // 5 y 6. Creación del grupo y persistencia de fechas válidas
    const groupRes = coordinationService.createGroup({
      nombre: 'Chino mandarín Básico 1',
      idioma: 'Chino mandarín',
      nivel: 'Básico',
      codigoGrupo: 'CHI-B1-01',
      modalidad: 'Regular',
      turno: 'Matutino',
      semestrePeriodo: '2026-2',
      cupoMaximo: 25,
      salonOEspacio: 'Edificio CELEX - Aula 305',
      dias: ['Lunes', 'Miércoles'],
      horaInicio: '11:00',
      horaFin: '13:00',
      fechaInicio: '2026-11-01',
      fechaFin: '2026-12-20',
      profesorId: teacher.id,
      requireDates: true,
    });
    expect(groupRes.ok).toBe(true);
    if (!groupRes.ok) return;
    const createdGroup = groupRes.data;
    const persistedCourse = dbRepository.getActivityById(createdGroup.groupId)!;
    expect(persistedCourse.idioma).toBe('Chino mandarín');
    expect(persistedCourse.cupoMaximo).toBe(25);
    expect(persistedCourse.cupoOcupado).toBe(0);
    expect(persistedCourse.fechaInicio).toBe('2026-11-01');
    expect(persistedCourse.fechaFin).toBe('2026-12-20');

    // 7 y 8. Aparición del idioma en los filtros dinámicos del Alumno y del curso en Oferta Académica
    expect(
      academicCatalogReader.getActiveLanguages().some((l) => l.nombre === 'Chino mandarín')
    ).toBe(true);
    const offerChinese = activityService.filterActivities({ language: 'Chino mandarín' });
    expect(offerChinese.some((c) => c.id === persistedCourse.id)).toBe(true);

    // Crear alumno sintético desde Administrativo para ejecutar el flujo completo
    loginAdministrative();
    const stuRes = adminStudentLifecycleService.createStudent({
      nombreCompleto: 'Elena Sintética Mandarín',
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026770101',
      rfc: 'ELSM030405AA1',
      correo: 'elena.chi@alumno.ipn.mx',
      telefono: '5510203040',
      carrera: 'Ingeniería en Inteligencia Artificial',
      unidadAcademica: 'UPIICSA',
      semestre: 5,
      turno: 'Matutino',
    });
    expect(stuRes.success).toBe(true);
    const student = stuRes.student!;

    // 9. Prerregistro exitoso desde Portal Alumno
    loginAsSyntheticStudent(student);
    const shaId = 'c'.repeat(64);
    const shaPay = 'd'.repeat(64);
    const preRegRes = enrollmentService.submitPreRegistration({
      aspiranteNombre: student.nombreCompleto,
      tipoAspirante: 'INTERNO_IPN',
      identificador: student.boleta,
      rfc: student.rfc!,
      correo: student.correo,
      telefono: student.telefono,
      carrera: student.carrera,
      cursoId: persistedCourse.id,
      numeroReferenciaPago: 'BBVA-CHI-0001',
      identificacionUrl: `archivo-local://id_elena.pdf (110 KB)#sha256:${shaId}`,
      comprobantePagoUrl: `archivo-local://pay_elena.pdf (180 KB)#sha256:${shaPay}`,
    });
    expect(preRegRes.success).toBe(true);
    const request = preRegRes.request!;
    expect(request.idioma).toBe('Chino mandarín');

    // 10 y 11. Revisión, validación documental/comprobante, aprobación y confirmación administrativa + actualización de cupos
    loginAdministrative();
    if (request.estado === 'REGISTRADA') {
      expect(adminPortalService.startReview(request.id).success).toBe(true);
    } else {
      expect(request.estado).toBe('EN_REVISION');
    }
    expect(
      adminPortalService.recordDocumentReviewDemo(
        request.id,
        'Documento validado en flujo E-R2-MVP'
      ).success
    ).toBe(true);
    expect(
      adminPortalService.recordPaymentReviewDemo(
        request.id,
        'Comprobante validado en flujo E-R2-MVP'
      ).success
    ).toBe(true);
    expect(adminPortalService.approveRequest(request.id).success).toBe(true);

    const confirmRes = adminPortalService.confirmEnrollment(request.id, {
      courseId: persistedCourse.id,
      preserveApprovedRequestStatus: true,
      referenceDate: new Date('2026-12-03T18:00:00.000Z'),
    });
    expect(confirmRes.success).toBe(true);
    const enrollment = confirmRes.enrollment!;
    expect(enrollment.idioma).toBe('Chino mandarín');
    expect(dbRepository.getActivityById(persistedCourse.id)!.cupoOcupado).toBe(1);

    // 12 y 13. Visualización del grupo y alumno desde Docente + asistencia y evaluaciones MT/FN
    loginTeacherByEmail(teacher.correo);
    const tGroups = teacherPortalService.getGroups();
    expect(tGroups.ok).toBe(true);
    if (tGroups.ok) {
      const chiGroup = tGroups.data.find((g) => g.groupId === persistedCourse.id);
      expect(chiGroup).toBeDefined();
      expect(chiGroup!.enrollments.some((e) => e.id === enrollment.id)).toBe(true);
    }

    const attSave = teacherPortalService.saveAttendance(persistedCourse.id, '2026-12-02', [
      { enrollmentId: enrollment.id, estado: 'ASISTENCIA' },
    ]);
    expect(attSave.ok).toBe(true);

    expect(
      teacherPortalService.saveEvaluationDraft(enrollment.id, 'MT', {
        mt_uso_idioma: 36,
        mt_recepcion_auditiva: 18,
        mt_recepcion_escrita: 18,
        mt_ti_actividades: 10,
        mt_writing: 9,
      }).ok
    ).toBe(true);
    expect(teacherPortalService.publishEvaluation(enrollment.id, 'MT').ok).toBe(true);
    expect(dbRepository.getEnrollmentById(enrollment.id)?.evaluacion?.primerOrdinario).toBe(91);

    // 14 y 15. Desactivación controlada del idioma: conserva grupo, docente e inscripción histórica,
    // pero bloquea nuevos grupos, nuevas asignaciones docentes, oferta y nuevas solicitudes
    loginCoordinator();
    const deactivateRes = coordinationService.setLanguageActive(chineseLang.id, false);
    expect(deactivateRes.ok).toBe(true);
    expect(academicCatalogReader.isLanguageActive('Chino mandarín')).toBe(false);

    // No aparece en oferta académica activa ni en idiomas activos del filtro
    expect(
      academicCatalogReader.getActiveLanguages().some((l) => l.nombre === 'Chino mandarín')
    ).toBe(false);
    expect(activityService.filterActivities({ language: 'Chino mandarín' })).toHaveLength(0);

    // Bloquea nuevos grupos y nuevas asignaciones docentes para el idioma inactivo
    expect(
      coordinationService.createGroup({
        nombre: 'Chino mandarín Básico 2',
        idioma: 'Chino mandarín',
        nivel: 'Básico',
        codigoGrupo: 'CHI-B2-01',
        modalidad: 'Regular',
        turno: 'Vespertino',
        semestrePeriodo: '2026-2',
        cupoMaximo: 20,
        salonOEspacio: 'Edificio CELEX - Aula 306',
        dias: ['Martes', 'Jueves'],
        horaInicio: '17:00',
        horaFin: '19:00',
        fechaInicio: '2026-11-01',
        fechaFin: '2026-12-20',
        requireDates: true,
      }).ok
    ).toBe(false);

    expect(
      coordinationService.createTeacher({
        nombreCompleto: 'Mtro. Li Wei Chen',
        especialidad: 'Chino mandarín',
        idiomas: ['Chino mandarín'],
        certificaciones: 'HSK 6',
        correo: 'lchen.celex@ipn.mx',
        telefono: '5511229988',
        semblanza: 'Docente de prueba para idioma inactivo.',
      }).ok
    ).toBe(false);

    // Bloquea renombrar idioma con referencias históricas
    expect(
      coordinationService.updateLanguage(chineseLang.id, { nombre: 'Chino Clásico' }).ok
    ).toBe(false);

    // Permite editar descripción conservando id y código
    const descUpdate = coordinationService.updateLanguage(chineseLang.id, {
      descripcion: 'Descripción actualizada preservando histórico.',
    });
    expect(descUpdate.ok).toBe(true);
    if (descUpdate.ok) {
      expect(descUpdate.data.id).toBe('lang-chi');
      expect(descUpdate.data.codigo).toBe('CHI');
    }

    // Conservación intacta de docente, grupo e inscripción existentes
    expect(dbRepository.getTeacherById(teacher.id)?.idiomas).toContain('Chino mandarín');
    expect(dbRepository.getActivityById(persistedCourse.id)?.cupoOcupado).toBe(1);
    expect(dbRepository.getEnrollmentById(enrollment.id)?.evaluacion?.primerOrdinario).toBe(91);

    // Bloquea nueva solicitud de prerregistro para idioma inactivo desde Alumno
    loginAsSyntheticStudent(student);
    const blockedPreReg = enrollmentService.submitPreRegistration({
      aspiranteNombre: student.nombreCompleto,
      tipoAspirante: 'INTERNO_IPN',
      identificador: student.boleta,
      rfc: student.rfc!,
      correo: student.correo,
      telefono: student.telefono,
      carrera: student.carrera,
      cursoId: persistedCourse.id,
      numeroReferenciaPago: 'BBVA-CHI-BLOCK',
    });
    expect(blockedPreReg.success).toBe(false);

    // 17. Los 6 idiomas base siguen activos y operativos sin regresiones
    const activeAfter = academicCatalogReader.getActiveLanguages().map((l) => l.codigo);
    expect(activeAfter).toEqual(['EN', 'FR', 'DE', 'IT', 'PT', 'JA']);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

// ============================================================================
// INC-IDM-001 / FASE 2 — PREVENCIÓN INTEGRAL DE PRERREGISTROS EN IDIOMAS INACTIVOS
// ============================================================================

describe('INC-IDM-001 — Prevención de prerregistros en idiomas inactivos (15 criterios)', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  function setupChineseScenario() {
    loginCoordinator();
    const langRes = coordinationService.createLanguage({
      nombre: 'Chino mandarín',
      codigo: 'CHI',
      descripcion: 'Programa CELEX de chino mandarín nivel básico.',
    });
    expect(langRes.ok).toBe(true);
    const chineseLang = (langRes as { ok: true; data: ReturnType<typeof languageCatalogRepository.getAll>[number] }).data;

    const teacherRes = coordinationService.createTeacher({
      nombreCompleto: 'Mtra. Mei Lin Zhou',
      especialidad: 'Chino mandarín HSK 6',
      idiomas: ['Chino mandarín'],
      certificaciones: 'HSK 6',
      correo: 'mzhou.idm@ipn.mx',
      telefono: '5512349876',
      semblanza: 'Docente ficticia para pruebas INC-IDM-001.',
    });
    expect(teacherRes.ok).toBe(true);
    const teacher = (teacherRes as { ok: true; data: ReturnType<typeof dbRepository.getTeachers>[number] }).data;

    const groupRes = coordinationService.createGroup({
      nombre: 'Chino mandarín Básico 1',
      idioma: 'Chino mandarín',
      nivel: 'Básico',
      codigoGrupo: 'CHI-B1-01',
      modalidad: 'Regular',
      turno: 'Matutino',
      semestrePeriodo: '2026-2',
      cupoMaximo: 25,
      salonOEspacio: 'Edificio CELEX - Aula 305',
      dias: ['Lunes', 'Miércoles'],
      horaInicio: '11:00',
      horaFin: '13:00',
      fechaInicio: '2026-11-01',
      fechaFin: '2026-12-20',
      profesorId: teacher.id,
      requireDates: true,
    });
    expect(groupRes.ok).toBe(true);
    const groupId = (groupRes as { ok: true; data: { groupId: string } }).data.groupId;
    const course = dbRepository.getActivityById(groupId)!;

    loginAdministrative();
    const s1Res = adminStudentLifecycleService.createStudent({
      nombreCompleto: 'Alumno Chino Inscrito Uno',
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026880101',
      rfc: 'ACIU010101AA1',
      correo: 'chino.uno@alumno.ipn.mx',
      telefono: '5511001101',
      carrera: 'Ingeniería en Informática',
      unidadAcademica: 'UPIICSA',
      semestre: 4,
      turno: 'Matutino',
    });
    const s2Res = adminStudentLifecycleService.createStudent({
      nombreCompleto: 'Alumno Chino Segundo Intento',
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026880102',
      rfc: 'ACSI020202BB2',
      correo: 'chino.dos@alumno.ipn.mx',
      telefono: '5511001102',
      carrera: 'Ingeniería Industrial',
      unidadAcademica: 'UPIICSA',
      semestre: 3,
      turno: 'Matutino',
    });
    const s3Res = adminStudentLifecycleService.createStudent({
      nombreCompleto: 'Alumna Chino Subsanación',
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026880103',
      rfc: 'ACSU030303CC3',
      correo: 'chino.tres@alumno.ipn.mx',
      telefono: '5511001103',
      carrera: 'Licenciatura en Ciencias de la Informática',
      unidadAcademica: 'UPIICSA',
      semestre: 6,
      turno: 'Matutino',
    });
    expect(s1Res.success && s2Res.success && s3Res.success).toBe(true);

    const shaA = 'a'.repeat(64);
    const shaB = 'b'.repeat(64);

    // Alumno 1: prerregistro, aprobación y confirmación
    loginAsSyntheticStudent(s1Res.student!);
    const req1Res = enrollmentService.submitPreRegistration({
      aspiranteNombre: s1Res.student!.nombreCompleto,
      tipoAspirante: 'INTERNO_IPN',
      identificador: s1Res.student!.boleta,
      rfc: s1Res.student!.rfc!,
      correo: s1Res.student!.correo,
      telefono: s1Res.student!.telefono,
      carrera: s1Res.student!.carrera,
      cursoId: course.id,
      numeroReferenciaPago: 'BBVA-CHI-1001',
      identificacionUrl: `archivo-local://id_u1.pdf (90 KB)#sha256:${shaA}`,
      comprobantePagoUrl: `archivo-local://pay_u1.pdf (140 KB)#sha256:${shaB}`,
    });
    expect(req1Res.success).toBe(true);

    // Alumna 3: prerregistro previo que pasa a REQUIERE_CORRECCION antes de desactivar el idioma
    loginAsSyntheticStudent(s3Res.student!);
    const req3Res = enrollmentService.submitPreRegistration({
      aspiranteNombre: s3Res.student!.nombreCompleto,
      tipoAspirante: 'INTERNO_IPN',
      identificador: s3Res.student!.boleta,
      rfc: s3Res.student!.rfc!,
      correo: s3Res.student!.correo,
      telefono: s3Res.student!.telefono,
      carrera: s3Res.student!.carrera,
      cursoId: course.id,
      numeroReferenciaPago: 'BBVA-CHI-1003',
      identificacionUrl: `archivo-local://id_u3.pdf (95 KB)#sha256:${shaA}`,
      comprobantePagoUrl: `archivo-local://pay_u3.pdf (145 KB)#sha256:${shaB}`,
    });
    expect(req3Res.success).toBe(true);

    loginAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo(req1Res.request!.id, 'OK').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo(req1Res.request!.id, 'OK').success).toBe(true);
    expect(adminPortalService.approveRequest(req1Res.request!.id).success).toBe(true);
    const confirm1 = adminPortalService.confirmEnrollment(req1Res.request!.id, {
      courseId: course.id,
      preserveApprovedRequestStatus: true,
      referenceDate: new Date('2026-12-03T18:00:00.000Z'),
    });
    expect(confirm1.success).toBe(true);

    // Poner solicitud 3 en REQUIERE_CORRECCION
    expect(
      adminPortalService.requestCorrection(
        req3Res.request!.id,
        'Adjuntar comprobante legible de pago.'
      ).success
    ).toBe(true);

    return {
      chineseLang,
      teacher,
      course: dbRepository.getActivityById(course.id)!,
      studentEnrolled: s1Res.student!,
      studentBlocked: s2Res.student!,
      studentCorrection: s3Res.student!,
      requestEnrolled: dbRepository.getRequestById(req1Res.request!.id)!,
      requestCorrection: dbRepository.getRequestById(req3Res.request!.id)!,
      enrollment: confirm1.enrollment!,
    };
  }

  beforeEach(() => {
    setAuthConfigInputOverrideForTests(DEMO_INPUT);
    Object.defineProperty(globalThis, 'localStorage', {
      value: new IsolatedMemoryStorage(),
      configurable: true,
      writable: true,
    });
    dbRepository.initDatabase(true);
    languageCatalogRepository.ensureInitialized();
    fetchSpy = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    clearSessionSpy();
    authService.logout('MANUAL');
    setAuthConfigInputOverrideForTests(null);
    vi.restoreAllMocks();
  });

  it('[INC-IDM-001-01..05] Excluye idiomas inactivos del formulario, bloquea preseleccionados, rechaza llamadas directas al servicio con auditoría sin PII, endurece dbRepository.createRequest y detecta desactivación con formulario abierto', () => {
    const ctx = setupChineseScenario();

    // Antes de desactivar: curso elegible en fuente única del formulario
    expect(
      enrollmentService.getAvailablePreRegistrationCourses().some((c) => c.id === ctx.course.id)
    ).toBe(true);
    expect(validateCourseOpenForPreRegistration(ctx.course).allowed).toBe(true);

    // Simular formulario abierto (curso activo seleccionado) y desactivación por Coordinación
    const selectedWhileOpen = ctx.course.id;
    loginCoordinator();
    expect(coordinationService.setLanguageActive(ctx.chineseLang.id, false).ok).toBe(true);

    // 1. Exclusión de idiomas inactivos de la fuente consistente del formulario y oferta
    expect(
      enrollmentService.getAvailablePreRegistrationCourses().some((c) => c.id === ctx.course.id)
    ).toBe(false);
    expect(activityService.getActiveActivities().some((c) => c.id === ctx.course.id)).toBe(false);

    // 2 y 5. Bloqueo de curso preseleccionado / desactivación con formulario abierto
    const preSelectedCheck = validateCourseOpenForPreRegistration(ctx.course);
    expect(preSelectedCheck.allowed).toBe(false);
    expect(preSelectedCheck.code).toBe('LANGUAGE_INACTIVE');
    expect(preSelectedCheck.message).toBe(LANGUAGE_INACTIVE_PREREG_MESSAGE);

    const liveOpenCheck = enrollmentService.validateCourseIdOpenForPreRegistration(selectedWhileOpen);
    expect(liveOpenCheck.allowed).toBe(false);
    expect(liveOpenCheck.code).toBe('LANGUAGE_INACTIVE');

    // 3. Bloqueo de llamada directa al servicio + auditoría WARNING/DENEGADO sin PII innecesaria
    const requestsBefore = dbRepository.getRequests().length;
    const auditBefore = dbRepository.getAuditLogs().length;

    loginAsSyntheticStudent(ctx.studentBlocked);
    const blockedRes = enrollmentService.submitPreRegistration({
      aspiranteNombre: ctx.studentBlocked.nombreCompleto,
      tipoAspirante: 'INTERNO_IPN',
      identificador: ctx.studentBlocked.boleta,
      rfc: ctx.studentBlocked.rfc!,
      correo: ctx.studentBlocked.correo,
      telefono: ctx.studentBlocked.telefono,
      carrera: ctx.studentBlocked.carrera,
      cursoId: ctx.course.id,
      numeroReferenciaPago: 'BBVA-CHI-BYPASS',
      identificacionUrl: `archivo-local://id_u2.pdf (90 KB)#sha256:${'e'.repeat(64)}`,
      comprobantePagoUrl: `archivo-local://pay_u2.pdf (140 KB)#sha256:${'f'.repeat(64)}`,
    });

    expect(blockedRes.success).toBe(false);
    expect(blockedRes.code).toBe('LANGUAGE_INACTIVE');
    expect(blockedRes.message).toBe(LANGUAGE_INACTIVE_PREREG_MESSAGE);
    expect(blockedRes.request).toBeUndefined();
    expect(dbRepository.getRequests().length).toBe(requestsBefore);

    const newAuditLogs = dbRepository.getAuditLogs().slice(0, dbRepository.getAuditLogs().length - auditBefore);
    const blockedAudit = newAuditLogs.find(
      (log) => log.accion === 'PREREGISTRO_BLOQUEADO_IDIOMA_INACTIVO'
    );
    expect(blockedAudit).toBeDefined();
    expect(blockedAudit!.nivelSeguridad).toBe('WARNING');
    expect(blockedAudit!.resultado).toBe('DENEGADO');
    // Sin datos personales innecesarios en el registro de auditoría
    const serializedAudit = `${blockedAudit!.usuario} ${blockedAudit!.detalles}`;
    expect(serializedAudit).not.toContain(ctx.studentBlocked.rfc!);
    expect(serializedAudit).not.toContain(ctx.studentBlocked.correo);
    expect(serializedAudit).not.toContain(ctx.studentBlocked.telefono);
    expect(serializedAudit).not.toContain(ctx.studentBlocked.nombreCompleto);

    // 4. Protección defensiva del repositorio local (dbRepository.createRequest rechaza bypass directo)
    const bypassPayload: PreRegistrationRequest = {
      id: 'req-direct-bypass-chi',
      folio: 'SISAE-CELEX-2026-BYPCHI',
      aspiranteNombre: ctx.studentBlocked.nombreCompleto,
      tipoAspirante: 'INTERNO_IPN',
      identificador: ctx.studentBlocked.boleta,
      rfc: ctx.studentBlocked.rfc!,
      correo: ctx.studentBlocked.correo,
      telefono: ctx.studentBlocked.telefono,
      carrera: ctx.studentBlocked.carrera,
      cursoId: ctx.course.id,
      cursoNombre: ctx.course.nombre,
      idioma: 'Chino mandarín',
      nivel: 'Básico',
      modalidad: 'Regular',
      horarioDeseado: 'Lunes, Miércoles 11:00 - 13:00',
      numeroReferenciaPago: 'BBVA-DIRECT-01',
      montoPago: 850,
      bancoConvenio: 'BBVA',
      comprobantePagoUrl: '',
      identificacionUrl: '',
      fechaRegistro: '2026-12-04T06:00:00.000Z',
      estado: 'EN_REVISION',
      notificacionEnviada: { correo: false, whatsApp: false },
    };

    expect(() => dbRepository.createRequest(bypassPayload)).toThrow(InactiveLanguageRequestError);
    expect(dbRepository.getRequestById('req-direct-bypass-chi')).toBeUndefined();
    expect(dbRepository.getRequests().length).toBe(requestsBefore);

    // También bloquea nueva solicitud inicial si el curso está inactivo aunque el idioma esté activo
    const baseEnglish = dbRepository.getActivityById('celex-ing-01')!;
    dbRepository.saveActivity({ ...baseEnglish, id: 'celex-ing-inact-test', activa: false });
    expect(() =>
      dbRepository.createRequest({
        ...bypassPayload,
        id: 'req-direct-bypass-course',
        folio: 'SISAE-CELEX-2026-BYPCUR',
        cursoId: 'celex-ing-inact-test',
        cursoNombre: 'Inglés Inactivo',
        idioma: 'Inglés',
      })
    ).toThrow(InactiveCourseRequestError);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('[INC-IDM-001-06] Sincroniza cambios de catálogo entre pestañas mediante evento storage y limpia listeners al desuscribir', () => {
    const storageHandlers = new Set<(event: StorageEvent) => void>();
    const fakeWindow = {
      addEventListener: vi.fn((type: string, fn: (e: StorageEvent) => void) => {
        if (type === 'storage') storageHandlers.add(fn);
      }),
      removeEventListener: vi.fn((type: string, fn: (e: StorageEvent) => void) => {
        if (type === 'storage') storageHandlers.delete(fn);
      }),
    };
    vi.stubGlobal('window', fakeWindow);

    try {
      const listener = vi.fn();
      const unsub = enrollmentService.subscribeToPreRegistrationCatalogChanges(listener);

      expect(fakeWindow.addEventListener).toHaveBeenCalledWith('storage', expect.any(Function));
      expect(storageHandlers.size).toBeGreaterThan(0);

      // Evento storage de otra clave NO relevante no dispara falsos positivos del catálogo de idiomas
      for (const handler of storageHandlers) {
        handler({ key: 'unrelated_key' } as StorageEvent);
      }
      expect(listener).not.toHaveBeenCalled();

      // Evento storage sobre LANGUAGES_STORAGE_KEY dispara notificación reactiva
      for (const handler of storageHandlers) {
        handler({ key: LANGUAGES_STORAGE_KEY } as StorageEvent);
      }
      expect(listener).toHaveBeenCalledTimes(1);

      // Al desuscribir se remueven los listeners sin fugas
      unsub();
      expect(fakeWindow.removeEventListener).toHaveBeenCalledWith('storage', expect.any(Function));
      expect(storageHandlers.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('[INC-IDM-001-07..15] Advertencia dinámica de desactivación, conservación integral (solicitudes, inscripciones, docente, coordinador, subsanación), reactivación y cero duplicidades', () => {
    const ctx = setupChineseScenario();

    // 14. Advertencia de desactivación con cantidades dinámicas reales y sin impedir desactivación
    loginCoordinator();
    const listBeforeRes = coordinationService.listLanguages();
    expect(listBeforeRes.ok).toBe(true);
    if (!listBeforeRes.ok) return;

    const chiRow = listBeforeRes.data.find((r) => r.language.id === ctx.chineseLang.id)!;
    expect(chiRow.groupsCount).toBe(1);
    expect(chiRow.teachersCount).toBe(1);
    expect(chiRow.enrollmentsCount).toBe(1);
    expect(chiRow.activeEnrollmentsCount).toBe(1);
    expect(chiRow.requestsCount).toBe(2);
    expect(chiRow.activeRequestsCount).toBe(2);

    const warning = buildLanguageDeactivationWarning(chiRow);
    expect(warning.title).toBe('Desactivar idioma: Chino mandarín');
    expect(warning.hasAssociatedRecords).toBe(true);
    expect(warning.counts.groupsCount).toBe(1);
    expect(warning.counts.activeEnrollmentsCount).toBe(1);
    expect(warning.counts.requestsCount).toBe(2);
    expect(warning.effects).toHaveLength(5);
    expect(warning.cancelLabel).toBe('Cancelar');
    expect(warning.confirmLabel).toBe('Desactivar idioma');
    expect(warning.question).toBe('¿Deseas continuar con la desactivación?');

    // No impide la desactivación aunque existan alumnos inscritos
    expect(coordinationService.setLanguageActive(ctx.chineseLang.id, false).ok).toBe(true);

    // 7 y 8. Conservación de solicitudes existentes e inscripciones
    expect(dbRepository.getRequestById(ctx.requestEnrolled.id)?.folio).toBe(ctx.requestEnrolled.folio);
    expect(dbRepository.getRequestById(ctx.requestCorrection.id)?.estado).toBe('REQUIERE_CORRECCION');
    expect(dbRepository.getEnrollmentById(ctx.enrollment.id)?.estado).toBe(ctx.enrollment.estado);

    // 9. Continuidad académica del docente (lista, asistencia y calificación con idioma inactivo)
    loginTeacherByEmail(ctx.teacher.correo);
    const teacherGroups = teacherPortalService.getGroups();
    expect(teacherGroups.ok).toBe(true);
    if (teacherGroups.ok) {
      expect(teacherGroups.data.some((g) => g.groupId === ctx.course.id)).toBe(true);
    }
    expect(
      teacherPortalService.saveAttendance(ctx.course.id, '2026-12-02', [
        { enrollmentId: ctx.enrollment.id, estado: 'ASISTENCIA' },
      ]).ok
    ).toBe(true);
    expect(
      teacherPortalService.saveEvaluationDraft(ctx.enrollment.id, 'MT', {
        mt_uso_idioma: 35,
        mt_recepcion_auditiva: 18,
        mt_recepcion_escrita: 17,
        mt_ti_actividades: 10,
        mt_writing: 9,
      }).ok
    ).toBe(true);

    // 10. Continuidad administrativa del coordinador (grupo existente visible y gestionable)
    loginCoordinator();
    const coordGroups = coordinationService.listGroups();
    expect(coordGroups.ok).toBe(true);
    if (coordGroups.ok) {
      expect(coordGroups.data.some((g) => g.groupId === ctx.course.id)).toBe(true);
    }

    // 11. Subsanación de solicitud existente en REQUIERE_CORRECCION sigue permitida
    loginAsSyntheticStudent(ctx.studentCorrection);
    const resubRes = enrollmentService.resubmitCorrection(
      ctx.requestCorrection.id,
      `archivo-local://pay_u3_corregido.pdf (150 KB)#sha256:${'9'.repeat(64)}`,
      'BBVA-CHI-1003-CORR'
    );
    expect(resubRes.success).toBe(true);
    expect(dbRepository.getRequestById(ctx.requestCorrection.id)?.estado).toBe('EN_REVISION');

    // 12 y 13. Reactivación del idioma: reaparece en formulario y permite nuevo prerregistro sin duplicidades
    loginCoordinator();
    expect(coordinationService.setLanguageActive(ctx.chineseLang.id, true).ok).toBe(true);
    expect(
      enrollmentService.getAvailablePreRegistrationCourses().some((c) => c.id === ctx.course.id)
    ).toBe(true);

    loginAsSyntheticStudent(ctx.studentBlocked);
    const allowedAfterReactivation = enrollmentService.submitPreRegistration({
      aspiranteNombre: ctx.studentBlocked.nombreCompleto,
      tipoAspirante: 'INTERNO_IPN',
      identificador: ctx.studentBlocked.boleta,
      rfc: ctx.studentBlocked.rfc!,
      correo: ctx.studentBlocked.correo,
      telefono: ctx.studentBlocked.telefono,
      carrera: ctx.studentBlocked.carrera,
      cursoId: ctx.course.id,
      numeroReferenciaPago: 'BBVA-CHI-REACT-01',
      identificacionUrl: `archivo-local://id_u2.pdf (90 KB)#sha256:${'e'.repeat(64)}`,
      comprobantePagoUrl: `archivo-local://pay_u2.pdf (140 KB)#sha256:${'f'.repeat(64)}`,
    });
    expect(allowedAfterReactivation.success).toBe(true);
    expect(allowedAfterReactivation.request?.folio).toBeTruthy();

    // Prevención de duplicidad tras reactivación (2o intento del mismo alumno bloqueado)
    const duplicateAttempt = enrollmentService.submitPreRegistration({
      aspiranteNombre: ctx.studentBlocked.nombreCompleto,
      tipoAspirante: 'INTERNO_IPN',
      identificador: ctx.studentBlocked.boleta,
      rfc: ctx.studentBlocked.rfc!,
      correo: ctx.studentBlocked.correo,
      telefono: ctx.studentBlocked.telefono,
      carrera: ctx.studentBlocked.carrera,
      cursoId: ctx.course.id,
      numeroReferenciaPago: 'BBVA-CHI-REACT-02',
      identificacionUrl: `archivo-local://id_u2.pdf (90 KB)#sha256:${'e'.repeat(64)}`,
      comprobantePagoUrl: `archivo-local://pay_u2.pdf (140 KB)#sha256:${'f'.repeat(64)}`,
    });
    expect(duplicateAttempt.success).toBe(false);

    // Folios únicos sin colisión
    const allFolios = dbRepository.getRequests().map((r) => r.folio);
    expect(new Set(allFolios).size).toBe(allFolios.length);

    // 15. Flujo de prerregistro en idioma base (Inglés) conservado sin regresión
    const englishAttempt = enrollmentService.submitPreRegistration({
      aspiranteNombre: ctx.studentBlocked.nombreCompleto,
      tipoAspirante: 'INTERNO_IPN',
      identificador: ctx.studentBlocked.boleta,
      rfc: ctx.studentBlocked.rfc!,
      correo: ctx.studentBlocked.correo,
      telefono: ctx.studentBlocked.telefono,
      carrera: ctx.studentBlocked.carrera,
      cursoId: 'celex-ing-01',
      numeroReferenciaPago: 'BBVA-ING-OK-01',
      identificacionUrl: `archivo-local://id_u2.pdf (90 KB)#sha256:${'e'.repeat(64)}`,
      comprobantePagoUrl: `archivo-local://pay_u2.pdf (140 KB)#sha256:${'f'.repeat(64)}`,
    });
    expect(englishAttempt.success).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
