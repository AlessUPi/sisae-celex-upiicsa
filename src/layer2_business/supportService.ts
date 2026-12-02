// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: SERVICIO DE AYUDA Y SOPORTE (FASE 17)
// ============================================================================

import type {
  SupportCategory,
  SupportTicketStatus,
  SupportMessage,
  SupportTicket,
  PreRegistrationRequest,
  Enrollment
} from '../types';
import { dbRepository } from '../layer3_data/dbRepository';
import { authService } from './authService';
import { enrollmentService } from './enrollmentService';
import { CELEX_DEFAULT_EVALUATION_SCHEMA } from './gradeService';

export interface FaqItem {
  id: string;
  category: SupportCategory;
  question: string;
  answer: string;
  relatedTab?: string;
  relatedTabLabel?: string;
}

export interface UserGuideStep {
  order: number;
  text: string;
}

export interface UserGuideItem {
  id: string;
  title: string;
  summary: string;
  targetTab: string;
  targetTabLabel: string;
  steps: UserGuideStep[];
}

export interface InstitutionalContactConfig {
  dependencia: string;
  correoOficial: string | null;
  telefonoOficial: string | null;
  horarioAtencion: string | null;
  ubicacionVentanilla: string | null;
  avisoDisponibilidad: string;
}

export interface SupportIndicators {
  total: number;
  pending: number;
  inAttention: number;
  resolved: number;
}

export interface CreateSupportTicketInput {
  category: SupportCategory;
  subject: string;
  description: string;
  relatedRequestId?: string;
  relatedEnrollmentId?: string;
}

export interface SupportActionResult {
  success: boolean;
  ticket?: SupportTicket;
  error?: string;
}

export interface SupportDetailResult {
  authorized: boolean;
  ticket?: SupportTicket;
  error?: string;
}

export const SUPPORT_CATEGORY_LABELS: Record<SupportCategory, string> = {
  PROBLEMAS_ACCESO: 'Cuenta y acceso',
  INSCRIPCIONES_PRERREGISTRO: 'Inscripciones y prerregistro',
  PAGOS_DOCUMENTOS: 'Pagos y documentos',
  CURSOS_HORARIOS: 'Cursos y horarios',
  CALIFICACIONES_HISTORIAL: 'Evaluación académica',
  PROBLEMAS_TECNICOS: 'Problemas técnicos',
  OTROS: 'Otros'
};

export const SUPPORT_STATUS_LABELS: Record<SupportTicketStatus, string> = {
  REGISTRADA: 'Registrada',
  EN_ATENCION: 'En atención',
  REQUIERE_INFORMACION: 'Requiere información',
  RESUELTA: 'Resuelta',
  CERRADA: 'Cerrada'
};

export const INSTITUTIONAL_CONTACT_CONFIG: InstitutionalContactConfig = {
  dependencia: 'CELEX UPIICSA – Instituto Politécnico Nacional',
  correoOficial: null,
  telefonoOficial: null,
  horarioAtencion: null,
  ubicacionVentanilla: null,
  avisoDisponibilidad:
    'Los canales de contacto directo (correo institucional, teléfono, horario de ventanilla y ubicación física) se mostrarán aquí una vez confirmados por la coordinación CELEX UPIICSA. Por ahora, utiliza el formulario "Solicitar soporte" de este portal.'
};

const PASSING_SCORE = CELEX_DEFAULT_EVALUATION_SCHEMA.passingScore;
const MT_PERCENT = Math.round(CELEX_DEFAULT_EVALUATION_SCHEMA.mtWeight * 100);
const FN_PERCENT = Math.round(CELEX_DEFAULT_EVALUATION_SCHEMA.fnWeight * 100);

export const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'faq-cuenta-1',
    category: 'PROBLEMAS_ACCESO',
    question: '¿Cómo actualizo mis datos personales o de contacto en el portal?',
    answer:
      'Ingresa al apartado "Mi perfil" desde el menú del portal del alumno. Ahí podrás revisar tu información académica registrada y actualizar los campos de contacto habilitados en el prototipo.',
    relatedTab: 'perfil',
    relatedTabLabel: 'Ir a Mi perfil'
  },
  {
    id: 'faq-cuenta-2',
    category: 'PROBLEMAS_ACCESO',
    question: '¿Por qué no puedo ver los expedientes o solicitudes de otro alumno?',
    answer:
      'El portal protege tu información mediante control de sesión y verificación de propiedad por alumno. Cada usuario autenticado solo puede consultar sus propios cursos, calificaciones, historial y reportes de soporte.'
  },
  {
    id: 'faq-inscripcion-1',
    category: 'INSCRIPCIONES_PRERREGISTRO',
    question: '¿Cómo realizo mi prerregistro a un curso de idiomas?',
    answer:
      'Primero consulta los grupos disponibles en "Oferta académica". Después entra a "Prerregistro", selecciona el curso y grupo de tu interés y envía tu solicitud. Podrás dar seguimiento desde "Mis solicitudes".',
    relatedTab: 'prerregistro',
    relatedTabLabel: 'Ir a Prerregistro'
  },
  {
    id: 'faq-inscripcion-2',
    category: 'INSCRIPCIONES_PRERREGISTRO',
    question: '¿Una solicitud de prerregistro ya cuenta como inscripción confirmada?',
    answer:
      'No. El prerregistro es una solicitud sujeta a validación de requisitos y comprobante de pago. Solo cuando tu solicitud es aprobada e inscrita aparecerá en "Mis cursos" y en tu "Horario".',
    relatedTab: 'solicitudes',
    relatedTabLabel: 'Ver Mis solicitudes'
  },
  {
    id: 'faq-pagos-1',
    category: 'PAGOS_DOCUMENTOS',
    question: '¿Cómo subo o corrijo mi comprobante de pago?',
    answer:
      'Accede al módulo "Seguimiento de comprobantes" desde el menú lateral o desde el detalle de tu solicitud en "Mis solicitudes". Si tu comprobante fue observado, podrás cargar una corrección en el registro correspondiente.',
    relatedTab: 'comprobantes',
    relatedTabLabel: 'Ir a Comprobantes'
  },
  {
    id: 'faq-pagos-2',
    category: 'PAGOS_DOCUMENTOS',
    question: '¿Dónde consulto el estado de validación de mis documentos?',
    answer:
      'En "Mis solicitudes" y en "Seguimiento de comprobantes" puedes visualizar el estado actual de cada trámite y las observaciones registradas dentro del prototipo.',
    relatedTab: 'solicitudes',
    relatedTabLabel: 'Ir a Mis solicitudes'
  },
  {
    id: 'faq-cursos-1',
    category: 'CURSOS_HORARIOS',
    question: '¿Dónde consulto los días, horas y modalidad de mis cursos inscritos?',
    answer:
      'En el módulo "Mis horarios" puedes consultar tu agenda semanal y detalles de sesión, y en "Mis cursos" tienes el listado completo de tus inscripciones vigentes y concluidas.',
    relatedTab: 'horarios',
    relatedTabLabel: 'Ir a Mis horarios'
  },
  {
    id: 'faq-evaluacion-1',
    category: 'CALIFICACIONES_HISTORIAL',
    question: '¿Cómo se calcula mi calificación final y cuál es la mínima aprobatoria en el esquema del prototipo?',
    answer: `De acuerdo con el esquema académico configurado en el prototipo CELEX UPIICSA, la calificación final se integra por Medio curso (MT) con ${MT_PERCENT}% y Fin de curso (FN) con ${FN_PERCENT}%. La calificación mínima aprobatoria configurada es ${PASSING_SCORE}/100.`,
    relatedTab: 'calificaciones',
    relatedTabLabel: 'Ir a Calificaciones'
  },
  {
    id: 'faq-evaluacion-2',
    category: 'CALIFICACIONES_HISTORIAL',
    question: '¿Por qué un curso aparece como pendiente de evaluación en Calificaciones o Historial?',
    answer:
      'Un curso se muestra como pendiente cuando aún no se han publicado todas las evaluaciones requeridas (MT y FN) para emitir un resultado final válido.',
    relatedTab: 'historial',
    relatedTabLabel: 'Ir a Historial académico'
  },
  {
    id: 'faq-tecnico-1',
    category: 'PROBLEMAS_TECNICOS',
    question: '¿Qué hago si detecto un dato incorrecto o un problema visual en el portal?',
    answer:
      'Puedes levantar un reporte en la sección "Solicitar soporte" de este mismo módulo, seleccionando la categoría "Problemas técnicos" y describiendo el comportamiento observado para darle seguimiento en "Mis reportes".'
  }
];

export const USER_GUIDES: UserGuideItem[] = [
  {
    id: 'guide-perfil',
    title: 'Actualización de datos personales',
    summary: 'Consulta tu expediente básico de alumno y actualiza tu información de contacto.',
    targetTab: 'perfil',
    targetTabLabel: 'Abrir Mi perfil',
    steps: [
      { order: 1, text: 'Selecciona "Mi perfil" en el menú lateral del portal del alumno.' },
      { order: 2, text: 'Verifica tu boleta, nombre completo y programa académico.' },
      { order: 3, text: 'Edita los campos habilitados y guarda los cambios.' }
    ]
  },
  {
    id: 'guide-oferta',
    title: 'Consulta de la oferta académica',
    summary: 'Explora idiomas, niveles, horarios, modalidades y cupos disponibles.',
    targetTab: 'oferta',
    targetTabLabel: 'Abrir Oferta académica',
    steps: [
      { order: 1, text: 'Ingresa a "Oferta académica" en el menú principal.' },
      { order: 2, text: 'Filtra por idioma, nivel o modalidad según tu preferencia.' },
      { order: 3, text: 'Revisa los horarios y fechas de cada grupo antes de prerregistrarte.' }
    ]
  },
  {
    id: 'guide-prerregistro',
    title: 'Realización del prerregistro',
    summary: 'Registra una solicitud para integrarte a un grupo disponible.',
    targetTab: 'prerregistro',
    targetTabLabel: 'Abrir Prerregistro',
    steps: [
      { order: 1, text: 'Accede al módulo "Prerregistro".' },
      { order: 2, text: 'Elige el curso y grupo que deseas cursar.' },
      { order: 3, text: 'Completa los datos solicitados y envía tu solicitud para obtener tu folio.' }
    ]
  },
  {
    id: 'guide-solicitudes',
    title: 'Consulta de solicitudes',
    summary: 'Da seguimiento al estado de tus trámites de prerregistro.',
    targetTab: 'solicitudes',
    targetTabLabel: 'Abrir Mis solicitudes',
    steps: [
      { order: 1, text: 'Entra a "Mis solicitudes" desde el menú del alumno.' },
      { order: 2, text: 'Ubica tu solicitud por folio, idioma o estado.' },
      { order: 3, text: 'Abre el detalle para revisar observaciones o pasos pendientes.' }
    ]
  },
  {
    id: 'guide-pagos',
    title: 'Carga y corrección de documentos',
    summary: 'Adjunta tu comprobante de pago o corrige documentos observados.',
    targetTab: 'comprobantes',
    targetTabLabel: 'Abrir Comprobantes',
    steps: [
      { order: 1, text: 'Dirígete a "Seguimiento de comprobantes".' },
      { order: 2, text: 'Selecciona la solicitud correspondiente.' },
      { order: 3, text: 'Carga o reemplaza el comprobante siguiendo las indicaciones mostradas.' }
    ]
  },
  {
    id: 'guide-cursos-horarios',
    title: 'Consulta de cursos y horarios',
    summary: 'Revisa tus grupos inscritos y organiza tus horarios semanales.',
    targetTab: 'cursos',
    targetTabLabel: 'Abrir Mis cursos',
    steps: [
      { order: 1, text: 'Abre "Mis cursos" para ver tus inscripciones activas y pasadas.' },
      { order: 2, text: 'Consulta el detalle de cada curso para ver docente y modalidad.' },
      { order: 3, text: 'Visita "Mis horarios" para visualizar tus sesiones organizadas por día.' }
    ]
  },
  {
    id: 'guide-calificaciones',
    title: 'Consulta de calificaciones',
    summary: 'Revisa tus evaluaciones parciales (MT/FN) y resultados publicados.',
    targetTab: 'calificaciones',
    targetTabLabel: 'Abrir Calificaciones',
    steps: [
      { order: 1, text: 'Selecciona "Calificaciones" en el menú lateral.' },
      { order: 2, text: 'Consulta tus indicadores de promedio y cursos evaluados.' },
      { order: 3, text: 'Despliega los criterios de evaluación para conocer cómo se integra tu nota.' }
    ]
  },
  {
    id: 'guide-historial',
    title: 'Consulta del historial académico',
    summary: 'Visualiza tu trayectoria por idioma, niveles acreditados y cursos concluidos.',
    targetTab: 'historial',
    targetTabLabel: 'Abrir Historial académico',
    steps: [
      { order: 1, text: 'Ingresa a "Historial académico".' },
      { order: 2, text: 'Revisa tu resumen histórico y trayectoria de niveles por idioma.' },
      { order: 3, text: 'Usa los filtros o abre el detalle de cualquier curso concluido.' }
    ]
  },
  {
    id: 'guide-soporte',
    title: 'Creación de solicitudes de soporte',
    summary: 'Genera un reporte con folio único y consulta su seguimiento en el portal.',
    targetTab: 'ayuda',
    targetTabLabel: 'Ir a Solicitar soporte',
    steps: [
      { order: 1, text: 'Dentro de "Ayuda y soporte", selecciona la pestaña "Solicitar soporte".' },
      { order: 2, text: 'Elige una categoría, escribe un asunto claro y describe tu situación.' },
      { order: 3, text: 'Opcionalmente vincula una solicitud o inscripción tuya y envía el reporte para recibir tu folio.' }
    ]
  }
];

export function normalizeSearchText(input: string): string {
  return String(input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function searchFaqs(query: string, category: SupportCategory | 'ALL' = 'ALL'): FaqItem[] {
  const normalizedQuery = normalizeSearchText(query);
  return FAQ_ITEMS.filter((item) => {
    if (category !== 'ALL' && item.category !== category) {
      return false;
    }
    if (!normalizedQuery) return true;
    const categoryLabel = SUPPORT_CATEGORY_LABELS[item.category] || '';
    const searchable = normalizeSearchText(`${item.question} ${item.answer} ${categoryLabel}`);
    return searchable.includes(normalizedQuery);
  });
}

let ticketSubmitLock = false;

function generateRandomSixDigits(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    globalThis.crypto.getRandomValues(arr);
    const num = arr[0] % 1000000;
    return String(num).padStart(6, '0');
  }
  const num = Math.floor(Math.random() * 1000000);
  return String(num).padStart(6, '0');
}

function generateUniqueSupportFolio(existingFolios: Set<string>): string {
  const year = new Date().getFullYear();
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const folio = `SISAE-SOP-${year}-${generateRandomSixDigits()}`;
    if (!existingFolios.has(folio)) {
      return folio;
    }
  }
  const fallbackSuffix = String(Date.now()).slice(-6);
  return `SISAE-SOP-${year}-${fallbackSuffix}`;
}

function generateId(prefix: string): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${generateRandomSixDigits()}`;
}

function getAuthenticatedStudentUser() {
  const session = authService.getSession();
  if (!session?.isAuthenticated || !session.user || session.user.rol !== 'ALUMNO') {
    return null;
  }
  return session.user;
}

function ticketBelongsToStudent(ticket: SupportTicket, studentId: string, identifier?: string): boolean {
  if (ticket.studentId && studentId) {
    return ticket.studentId === studentId;
  }
  if (!ticket.studentId && ticket.studentIdentifier && identifier) {
    return ticket.studentIdentifier === identifier;
  }
  return false;
}

export const supportService = {
  getFaqs(query = '', category: SupportCategory | 'ALL' = 'ALL'): FaqItem[] {
    return searchFaqs(query, category);
  },

  getUserGuides(): UserGuideItem[] {
    return USER_GUIDES;
  },

  getInstitutionalContact(): InstitutionalContactConfig {
    return INSTITUTIONAL_CONTACT_CONFIG;
  },

  getTicketsForAuthenticatedStudent(): SupportTicket[] {
    const user = getAuthenticatedStudentUser();
    if (!user) return [];

    const allTickets = dbRepository.getSupportTickets();
    return allTickets
      .filter((t) => ticketBelongsToStudent(t, user.id, user.identificador))
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  },

  getStudentTicketDetail(ticketId: string): SupportDetailResult {
    const user = getAuthenticatedStudentUser();
    if (!user) {
      return { authorized: false, error: 'Sesión de alumno no válida o expirada.' };
    }

    const ticket = dbRepository.getSupportTicketById(ticketId);
    if (!ticket) {
      return { authorized: false, error: 'No se encontró el reporte solicitado.' };
    }

    if (!ticketBelongsToStudent(ticket, user.id, user.identificador)) {
      return { authorized: false, error: 'No tienes autorización para consultar este reporte.' };
    }

    return { authorized: true, ticket };
  },

  getOwnLinkableRecords(): {
    requests: PreRegistrationRequest[];
    enrollments: Enrollment[];
  } {
    const user = getAuthenticatedStudentUser();
    if (!user) {
      return { requests: [], enrollments: [] };
    }
    return {
      requests: enrollmentService.getRequestsForAuthenticatedStudent(),
      enrollments: enrollmentService.getEnrollmentsForAuthenticatedStudent()
    };
  },

  computeIndicators(tickets: SupportTicket[]): SupportIndicators {
    let pending = 0;
    let inAttention = 0;
    let resolved = 0;

    for (const t of tickets) {
      if (t.status === 'REGISTRADA' || t.status === 'REQUIERE_INFORMACION') {
        pending += 1;
      } else if (t.status === 'EN_ATENCION') {
        inAttention += 1;
      } else if (t.status === 'RESUELTA' || t.status === 'CERRADA') {
        resolved += 1;
      }
    }

    return {
      total: tickets.length,
      pending,
      inAttention,
      resolved
    };
  },

  createSupportTicket(input: CreateSupportTicketInput): SupportActionResult {
    if (ticketSubmitLock) {
      return { success: false, error: 'Ya se está procesando una solicitud de soporte. Espera un momento.' };
    }

    ticketSubmitLock = true;
    try {
      const user = getAuthenticatedStudentUser();
      if (!user) {
        return { success: false, error: 'Debes iniciar sesión con rol ALUMNO para crear una solicitud de soporte.' };
      }

      if (!Object.prototype.hasOwnProperty.call(SUPPORT_CATEGORY_LABELS, input.category)) {
        return { success: false, error: 'La categoría seleccionada no es válida.' };
      }

      const subject = String(input.subject || '').trim();
      if (subject.length < 5 || subject.length > 120) {
        return { success: false, error: 'El asunto debe tener entre 5 y 120 caracteres.' };
      }

      const description = String(input.description || '').trim();
      if (description.length < 20 || description.length > 2000) {
        return { success: false, error: 'La descripción debe tener entre 20 y 2000 caracteres.' };
      }

      let relatedRequestId: string | undefined;
      let relatedRequestFolio: string | undefined;
      if (input.relatedRequestId && input.relatedRequestId.trim()) {
        const reqCheck = enrollmentService.getStudentRequestDetail(input.relatedRequestId.trim());
        if (!reqCheck.authorized || !reqCheck.request) {
          return { success: false, error: 'La solicitud vinculada no existe o no pertenece a tu cuenta.' };
        }
        relatedRequestId = reqCheck.request.id;
        relatedRequestFolio = reqCheck.request.folio;
      }

      let relatedEnrollmentId: string | undefined;
      let relatedCourseName: string | undefined;
      if (input.relatedEnrollmentId && input.relatedEnrollmentId.trim()) {
        const enrCheck = enrollmentService.getStudentEnrollmentDetail(input.relatedEnrollmentId.trim());
        if (!enrCheck.authorized || !enrCheck.detail) {
          return { success: false, error: 'La inscripción vinculada no existe o no pertenece a tu cuenta.' };
        }
        relatedEnrollmentId = enrCheck.detail.enrollment.id;
        relatedCourseName = enrCheck.detail.enrollment.actividadNombre;
      }

      const studentProfile = dbRepository.getStudents().find((s) => s.id === user.id);
      const studentName = studentProfile?.nombreCompleto || user.nombre || 'Alumno CELEX';
      const studentIdentifier = studentProfile?.boleta || user.identificador || 'N/A';
      const studentEmail = studentProfile?.correo || user.correo || '';

      const existingFolios = new Set(dbRepository.getSupportTickets().map((t) => t.folio));
      const folio = generateUniqueSupportFolio(existingFolios);
      const now = new Date().toISOString();

      const initialMessage: SupportMessage = {
        id: generateId('msg'),
        authorRole: 'ALUMNO',
        authorLabel: studentName,
        content: description,
        createdAt: now
      };

      const newTicket: SupportTicket = {
        id: generateId('sop'),
        folio,
        studentId: user.id,
        studentIdentifier,
        studentName,
        studentEmail,
        category: input.category,
        subject,
        description,
        relatedRequestId,
        relatedRequestFolio,
        relatedEnrollmentId,
        relatedCourseName,
        status: 'REGISTRADA',
        createdAt: now,
        updatedAt: now,
        messages: [initialMessage],
        statusHistory: [
          {
            id: generateId('hist'),
            fromStatus: null,
            toStatus: 'REGISTRADA',
            changedAt: now,
            note: 'Solicitud registrada por el alumno en el portal.'
          }
        ]
      };

      dbRepository.createSupportTicket(newTicket);
      return { success: true, ticket: newTicket };
    } finally {
      ticketSubmitLock = false;
    }
  },

  replyToSupportTicket(ticketId: string, messageText: string): SupportActionResult {
    const user = getAuthenticatedStudentUser();
    if (!user) {
      return { success: false, error: 'Sesión de alumno no válida o expirada.' };
    }

    const detail = this.getStudentTicketDetail(ticketId);
    if (!detail.authorized || !detail.ticket) {
      return { success: false, error: detail.error || 'No tienes autorización para responder este reporte.' };
    }

    const ticket = detail.ticket;
    if (ticket.status !== 'REQUIERE_INFORMACION') {
      return {
        success: false,
        error: 'Solo puedes enviar información adicional cuando el reporte está en estado "Requiere información".'
      };
    }

    const cleanMessage = String(messageText || '').trim();
    if (cleanMessage.length < 5 || cleanMessage.length > 2000) {
      return { success: false, error: 'La respuesta debe tener entre 5 y 2000 caracteres.' };
    }

    const studentProfile = dbRepository.getStudents().find((s) => s.id === user.id);
    const authorLabel = studentProfile?.nombreCompleto || user.nombre || ticket.studentName;
    const now = new Date().toISOString();

    const newMsg: SupportMessage = {
      id: generateId('msg'),
      authorRole: 'ALUMNO',
      authorLabel,
      content: cleanMessage,
      createdAt: now
    };

    const updatedTicket: SupportTicket = {
      ...ticket,
      status: 'EN_ATENCION',
      updatedAt: now,
      messages: [...ticket.messages, newMsg],
      statusHistory: [
        ...ticket.statusHistory,
        {
          id: generateId('hist'),
          fromStatus: 'REQUIERE_INFORMACION',
          toStatus: 'EN_ATENCION',
          changedAt: now,
          note: 'El alumno proporcionó información adicional.'
        }
      ]
    };

    dbRepository.updateSupportTicket(updatedTicket);
    return { success: true, ticket: updatedTicket };
  }
};
