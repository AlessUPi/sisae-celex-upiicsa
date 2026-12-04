// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 3: FIXTURES SINTÉTICOS DE DEMOSTRACIÓN PARA PORTAL DOCENTE (MODO DEMO_ISOLATED)
// ============================================================================

import type { CelexCourse, Enrollment, Student } from '../types';
import { isDemoIsolatedMode } from '../layer2_business/authModeConfig';
import { dbRepository } from './dbRepository';

const FIXTURES_FLAG_KEY = 'sisae_celex_docente_fixtures_v1';

interface FixtureSpec {
  student: Student;
  enrollmentId: string;
  folio: string;
  ref: string;
  activityId: string;
  estado: 'EN_CURSO' | 'INSCRITO';
}

function buildHorarioTexto(course: CelexCourse): string {
  const days = course.dias.join(', ');
  return `${days} ${course.horaInicio} - ${course.horaFin}`;
}

/**
 * Inserta de forma idempotente 6 alumnos sintéticos (`alu-fx-01..06`) y 6 inscripciones
 * de prueba (`enr-fx-01..06`) en DEMO_ISOLATED sin alterar cupos, solicitudes ni registros previos.
 */
export function ensureTeacherDemoFixtures(): { inserted: string[] } {
  if (!isDemoIsolatedMode()) {
    return { inserted: [] };
  }

  const activities = dbRepository.getActivities();
  const findCourse = (id: string) => activities.find((c) => c.id === id);

  const specs: FixtureSpec[] = [
    {
      student: {
        id: 'alu-fx-01',
        boleta: '2099500001',
        nombreCompleto: 'Sofía Mendoza Paredes (ficticio)',
        correo: 'alumno.fx01@demo.invalid',
        telefono: '5500000001',
        tipoAspirante: 'INTERNO_IPN',
        carrera: 'Ingeniería Industrial',
        unidadAcademica: 'UPIICSA',
        semestre: 4,
        turno: 'Matutino',
        nivelesAcreditados: [],
        creditosAcumulados: 0,
        fechaRegistro: '15/01/2026',
      },
      enrollmentId: 'enr-fx-01',
      folio: 'SISAE-CELEX-FX-0001',
      ref: 'FX-DEMO-REF-0001',
      activityId: 'celex-ing-03',
      estado: 'EN_CURSO',
    },
    {
      student: {
        id: 'alu-fx-02',
        boleta: '2099500002',
        nombreCompleto: 'Diego Ramírez Solís (ficticio)',
        correo: 'alumno.fx02@demo.invalid',
        telefono: '5500000002',
        tipoAspirante: 'INTERNO_IPN',
        carrera: 'Ingeniería en Informática',
        unidadAcademica: 'UPIICSA',
        semestre: 5,
        turno: 'Vespertino',
        nivelesAcreditados: [],
        creditosAcumulados: 0,
        fechaRegistro: '15/01/2026',
      },
      enrollmentId: 'enr-fx-02',
      folio: 'SISAE-CELEX-FX-0002',
      ref: 'FX-DEMO-REF-0002',
      activityId: 'celex-ing-03',
      estado: 'EN_CURSO',
    },
    {
      student: {
        id: 'alu-fx-03',
        boleta: '2099500003',
        nombreCompleto: 'Valeria Cruz Navarro (ficticio)',
        correo: 'alumno.fx03@demo.invalid',
        telefono: '5500000003',
        tipoAspirante: 'INTERNO_IPN',
        carrera: 'Licenciatura en Administración Industrial',
        unidadAcademica: 'UPIICSA',
        semestre: 6,
        turno: 'Vespertino',
        nivelesAcreditados: [],
        creditosAcumulados: 0,
        fechaRegistro: '15/01/2026',
      },
      enrollmentId: 'enr-fx-03',
      folio: 'SISAE-CELEX-FX-0003',
      ref: 'FX-DEMO-REF-0003',
      activityId: 'celex-ing-03',
      estado: 'EN_CURSO',
    },
    {
      student: {
        id: 'alu-fx-04',
        boleta: '2099500004',
        nombreCompleto: 'Mateo Ortega Salinas (ficticio)',
        correo: 'alumno.fx04@demo.invalid',
        telefono: '5500000004',
        tipoAspirante: 'INTERNO_IPN',
        carrera: 'Ingeniería en Transporte',
        unidadAcademica: 'UPIICSA',
        semestre: 3,
        turno: 'Matutino',
        nivelesAcreditados: [],
        creditosAcumulados: 0,
        fechaRegistro: '15/01/2026',
      },
      enrollmentId: 'enr-fx-04',
      folio: 'SISAE-CELEX-FX-0004',
      ref: 'FX-DEMO-REF-0004',
      activityId: 'celex-ing-03',
      estado: 'INSCRITO',
    },
    {
      student: {
        id: 'alu-fx-05',
        boleta: '2099500005',
        nombreCompleto: 'Camila Vázquez Luna (ficticio)',
        correo: 'alumno.fx05@demo.invalid',
        telefono: '5500000005',
        tipoAspirante: 'INTERNO_IPN',
        carrera: 'Ingeniería en Inteligencia Artificial',
        unidadAcademica: 'UPIICSA',
        semestre: 7,
        turno: 'Sabatino',
        nivelesAcreditados: [],
        creditosAcumulados: 0,
        fechaRegistro: '15/01/2026',
      },
      enrollmentId: 'enr-fx-05',
      folio: 'SISAE-CELEX-FX-0005',
      ref: 'FX-DEMO-REF-0005',
      activityId: 'celex-toe-01',
      estado: 'EN_CURSO',
    },
    {
      student: {
        id: 'alu-fx-06',
        boleta: '2099500006',
        nombreCompleto: 'Emiliano Torres Rangel (ficticio)',
        correo: 'alumno.fx06@demo.invalid',
        telefono: '5500000006',
        tipoAspirante: 'INTERNO_IPN',
        carrera: 'Licenciatura en Ciencias de la Informática',
        unidadAcademica: 'UPIICSA',
        semestre: 2,
        turno: 'Matutino',
        nivelesAcreditados: [],
        creditosAcumulados: 0,
        fechaRegistro: '15/01/2026',
      },
      enrollmentId: 'enr-fx-06',
      folio: 'SISAE-CELEX-FX-0006',
      ref: 'FX-DEMO-REF-0006',
      activityId: 'celex-ing-01',
      estado: 'EN_CURSO',
    },
  ];

  const inserted: string[] = [];

  for (const spec of specs) {
    if (!dbRepository.getStudentById(spec.student.id)) {
      dbRepository.saveStudent(spec.student);
      inserted.push(spec.student.id);
    }

    if (!dbRepository.getEnrollmentById(spec.enrollmentId)) {
      const course = findCourse(spec.activityId);
      if (!course) continue;

      const enrollment: Enrollment = {
        id: spec.enrollmentId,
        folio: spec.folio,
        alumnoId: spec.student.id,
        alumnoBoleta: spec.student.boleta,
        alumnoNombre: spec.student.nombreCompleto,
        alumnoTipo: spec.student.tipoAspirante,
        alumnoCarrera: spec.student.carrera,
        actividadId: course.id,
        actividadNombre: course.nombre,
        actividadCategoria: course.categoria,
        idioma: course.idioma,
        nivel: `${course.nivel} (${course.subnivel})`,
        grupo: course.codigoGrupo ?? course.id,
        profesorId: course.profesorId,
        profesorNombre: course.profesorNombre || 'Docente CELEX',
        horarioTexto: buildHorarioTexto(course),
        salon: course.salonOEspacio,
        fechaInscripcion: '27/01/2026',
        estado: spec.estado,
        porcentajeAsistencia: 0,
        referenciaBancariaValidada: spec.ref,
        montoPagado: 850,
      };
      dbRepository.saveEnrollment(enrollment);
      inserted.push(spec.enrollmentId);
    }
  }

  try {
    if (typeof localStorage !== 'undefined') {
      const allIds = specs.flatMap((s) => [s.student.id, s.enrollmentId]);
      localStorage.setItem(FIXTURES_FLAG_KEY, JSON.stringify({ version: 1, ids: allIds }));
    }
  } catch {
    // Ignorar restricciones de almacenamiento en sandbox
  }

  return { inserted };
}
