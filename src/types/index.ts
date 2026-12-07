// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// DEFINICIÓN DE MODELOS Y TIPOS DE DATOS (DATA CONTRACTS)
// ============================================================================

export type UserRole = 'ALUMNO' | 'DOCENTE' | 'ADMINISTRATIVO' | 'COORDINADOR' | 'ADMIN';

export type TipoAspirante = 'INTERNO_IPN' | 'EXTERNO';

export type KnownCareerUPIICSA =
  | 'Licenciatura en Ciencias de la Informática'
  | 'Ingeniería en Informática'
  | 'Ingeniería en Inteligencia Artificial'
  | 'Ingeniería en Transporte'
  | 'Ingeniería Industrial'
  | 'Licenciatura en Administración Industrial'
  | 'Público Externo / Otra Institución';

export type CareerUPIICSA = KnownCareerUPIICSA | (string & {});

export type AcademicProgramType =
  | 'Licenciatura'
  | 'Ingeniería'
  | 'Posgrado'
  | 'Técnico Superior'
  | 'Otro programa';

export interface AcademicCareer {
  id: string;                 // Identificador interno inmutable (ej. "car-lci")
  clave: string;              // Clave única en mayúsculas dentro de la unidad académica (ej. "LCI")
  nombre: string;             // Nombre completo único dentro de la unidad académica
  tipoPrograma: AcademicProgramType;
  unidadAcademica: string;    // Ej. "UPIICSA"
  activo: boolean;            // Estado activo o inactivo
  fechaCreacion: string;      // ISO 8601
  fechaActualizacion: string; // ISO 8601
}

export type KnownLanguageCategory =
  | 'Inglés'
  | 'Francés'
  | 'Alemán'
  | 'Italiano'
  | 'Portugués'
  | 'Japonés';

export type LanguageCategory = KnownLanguageCategory | (string & {});

export interface AcademicLanguage {
  id: string;                 // Identificador único e inmutable (ej. "lang-en", "lang-chi")
  nombre: string;             // Nombre único normalizado (sin distinción de mayúsculas/espacios)
  codigo: string;             // Código único en mayúsculas (2-10 caracteres, inmutable)
  descripcion?: string;       // Descripción opcional
  flagAssetId?: string;       // Recurso visual local representativo opcional (bandera / genérico)
  activo: boolean;            // Estado administrativo/académico en catálogo
  fechaCreacion: string;      // ISO 8601
  fechaActualizacion: string; // ISO 8601
}

// Alias para compatibilidad con código existente
export type WorkshopCategory = LanguageCategory;

export type CourseLevel = 'Básico' | 'Intermedio' | 'Avanzado' | 'Certificación';

export type CourseSubLevel =
  | 'BAS-01' | 'BAS-02' | 'BAS-03' | 'BAS-04' | 'BAS-05'
  | 'INT-01' | 'INT-02' | 'INT-03' | 'INT-04' | 'INT-05'
  | 'AVZ-01' | 'AVZ-02' | 'AVZ-03' | 'AVZ-04' | 'AVZ-05'
  | 'B1' | 'B2' | 'B3' | 'B4' | 'B5'
  | 'I1' | 'I2' | 'I3' | 'I4' | 'I5'
  | 'A1' | 'A2' | 'A3' | 'A4' | 'A5'
  | 'TOEFL' | 'DELF' | 'Goethe' | 'CILS'
  | string;

export type CourseModality = 'Regular' | 'Intensivo' | 'Sabatino';

export type TurnoType = 'Matutino' | 'Vespertino' | 'Sabatino' | 'Mixto' | 'No aplica';

export type PreRegistrationStatus =
  | 'REGISTRADA'
  | 'EN_REVISION'
  | 'REQUIERE_CORRECCION'
  | 'APROBADA'
  | 'INSCRITA'
  | 'RECHAZADA'
  | 'CANCELADA';

export interface CorrectionHistoryEntry {
  id: string;
  correlationId?: string;
  fechaReenvio: string;
  camposCorregidos: string[];
  observacionAtendida?: string;
  estadoAnterior: PreRegistrationStatus;
  estadoPosterior: PreRegistrationStatus;
}

export type EnrollmentStatus = 'INSCRITO' | 'EN_CURSO' | 'ACREDITADO' | 'CANCELADO';

export type StudentAdministrativeStatus =
  | 'ACTIVO'
  | 'BAJA_TEMPORAL'
  | 'BAJA_DEFINITIVA'
  | 'EGRESADO'
  | 'SUSPENDIDO';

export type StudentAccessAccountStatus = 'SIN_CUENTA_AUTH' | 'CUENTA_DEMO_LOCAL';

export interface StudentAdminStatusHistoryEntry {
  id: string;
  correlationId?: string;
  fecha: string;
  accion: string;
  estadoAnterior: StudentAdministrativeStatus | null;
  estadoPosterior: StudentAdministrativeStatus;
  actorId: string;
  actorNombre: string;
  actorRol: UserRole;
  motivo: string;
  observaciones?: string;
}

export type AnnouncementPriority = 'URGENTE' | 'CONVOCATORIA' | 'EVENTO' | 'GENERAL';

// ---------------------------------------------------------------------------
// Modelos de Entidades (Base de Datos Relacional)
// ---------------------------------------------------------------------------

export interface Student {
  id: string;             // UUID o Boleta / RFC
  boleta: string;         // 10 dígitos (Internos) o "EXT-" + RFC (Externos)
  rfc?: string;           // RFC oficial con homoclave (12-13 caracteres)
  curp?: string;          // Opcional para retrocompatibilidad
  nombreCompleto: string;
  correo: string;         // institucional @ipn.mx o correo personal
  telefono: string;
  tipoAspirante: TipoAspirante;
  carrera: CareerUPIICSA;
  unidadAcademica?: string;  // Unidad académica IPN (ej. "UPIICSA") o institución externa
  semestre?: number;      // 1 al 10 si es interno
  turno: TurnoType;
  nivelesAcreditados?: string[]; // ej. ["Inglés B1", "Inglés B2"]
  creditosAcumulados: number;    // Para acreditación de titulación IPN
  password?: string;
  fechaRegistro: string;
  // Fase F.4 — Ciclo de vida administrativo (compatible con registros previos sin estos campos)
  estadoAdministrativo?: StudentAdministrativeStatus;
  institucionProcedencia?: string;
  motivoBaja?: string;
  observacionesEstado?: string;
  fechaCambioEstado?: string;
  actualizadoEn?: string;
  actualizadoPorId?: string;
  cuentaAccesoEstado?: StudentAccessAccountStatus;
  historialEstadosAdmin?: StudentAdminStatusHistoryEntry[];
}

export interface Teacher {
  id: string;
  nombreCompleto: string;
  especialidad: string;          // Ej: "Docente Certificado de Inglés / Exámenes TOEFL"
  idiomas: LanguageCategory[];
  certificaciones: string;       // Ej: "CELTA, CAE C2 Cambridge, TOEFL ITP 660"
  correo: string;
  telefono: string;
  semblanza: string;
  activo: boolean;
  avatarUrl?: string;
  password?: string;
}

export interface CelexCourse {
  id: string;
  nombre: string;                // Ej: "Inglés Básico 2 (Regular)", "Francés Intermedio 1"
  idioma: LanguageCategory;
  categoria: LanguageCategory;   // compatibilidad
  nivel: CourseLevel;
  subnivel: string;              // BAS-01, BAS-02, INT-01, etc.
  codigoGrupo?: string;          // Código de grupo no confuso con MCER
  reservasActivas?: number;      // Reservas temporales en proceso de validación
  modalidad: CourseModality;
  profesorId: string;
  profesorNombre?: string;
  cupoMaximo: number;
  cupoOcupado: number;
  salonOEspacio: string;         // Ej: "Edificio CELEX - Aula 102", "Lab Multimedia de Idiomas 1"
  dias: string[];                // Ej: ["Lunes", "Martes", "Miércoles", "Jueves"] o ["Sábado"]
  horaInicio: string;            // "07:00"
  horaFin: string;               // "09:00"
  turno: TurnoType;
  creditosElectiva: number;      // Validez curricular o electiva
  costoInterno: number;          // $850.00 MXN
  costoExterno: number;          // $1,450.00 MXN
  descripcion: string;
  requisitos: string;
  imagenUrl: string;
  activa: boolean;
  semestrePeriodo: string;       // Ej: "2026-2"
  planEstudios?: string;         // Plan de estudios opcional (ej. "CELEX_GENERAL_2026")
  fechaInicio?: string;
  fechaFin?: string;
  fechaExamenDiagnostico?: string;
}

// Alias para compatibilidad con componentes que usan CulturalActivity
export type CulturalActivity = CelexCourse;

export interface PreRegistrationRequest {
  id: string;
  folio: string;                 // Ej: "SISAE-CELEX-2026-0842"
  aspiranteNombre: string;
  tipoAspirante: TipoAspirante;
  identificador: string;         // Boleta si es Interno, RFC si es Externo
  boleta?: string;               // Boleta opcional si es interno
  rfc: string;                   // RFC oficial obligatorio
  curp?: string;                 // Opcional para retrocompatibilidad
  correo: string;
  telefono: string;
  carrera: CareerUPIICSA;
  cursoId: string;
  cursoNombre: string;
  idioma: LanguageCategory;
  nivel: string;
  modalidad: CourseModality;
  horarioDeseado: string;
  numeroReferenciaPago: string;  // Folio de depósito bancario BBVA
  montoPago: number;             // $850.00 o $1,450.00
  bancoConvenio: string;         // "BBVA Convenio CIE IPN 1849201"
  comprobantePagoUrl: string;    // Voucher digital
  identificacionUrl?: string;    // INE / Credencial IPN
  fechaRegistro: string;
  fechaReenvio?: string;         // Última fecha de reenvío tras corrección
  estado: PreRegistrationStatus;
  observacionesAdmin?: string;   // Observaciones emitidas por el personal CELEX
  historialCorrecciones?: CorrectionHistoryEntry[];
  grupoAsignado?: string;        // Ej: "ING-B2-03"
  salonAsignado?: string;        // Ej: "Edificio CELEX A-201"
  profesorAsignado?: string;
  horarioAsignado?: string;
  diasAsignados?: string[];
  alumnoId?: string;
  profesorIdAsignado?: string;
  motivoRechazo?: string;
  motivoCancelacion?: string;
  aprobadoEn?: string;
  aprobadoPorId?: string;
  regularizadoEn?: string;
  regularizadoPorId?: string;
  confirmadoEn?: string;
  confirmadoPorId?: string;
  confirmacionOperationId?: string;
  inscripcionId?: string;
  canceladoEn?: string;
  canceladoPorId?: string;
  validacionDocumentalDemo?: {
    metadatosRevisados: boolean;
    referenciaRevisada: boolean;
    nota?: string;
    revisadoEn?: string;
    revisadoPorId?: string;
    alcance: 'DEMO_METADATOS_LOCALES_NO_CONCILIACION_BANCARIA';
  };
  revisionDocumentalDemo?: {
    estado: 'PENDIENTE' | 'REVISION_DEMO_REGISTRADA' | 'CORRECCION_REQUERIDA';
    revisadoEn?: string;
    revisadoPorId?: string;
    nota?: string;
    reviewedDocumentSnapshot?: string;
    alcance: 'DEMO_METADATOS_LOCALES_SIN_INSPECCION_FISICA';
  };
  revisionComprobanteDemo?: {
    estado: 'PENDIENTE' | 'REVISION_DEMO_REGISTRADA' | 'CORRECCION_REQUERIDA';
    revisadoEn?: string;
    revisadoPorId?: string;
    nota?: string;
    reviewedDocumentSnapshot?: string;
    alcance: 'DEMO_VALIDACION_NO_CONCILIACION_BANCARIA';
  };
  historialEstados?: Array<{
    id: string;
    correlationId?: string;
    fecha: string;
    accion: string;
    estadoAnterior: PreRegistrationStatus | null;
    estadoPosterior: PreRegistrationStatus;
    actorId: string;
    actorNombre: string;
    actorRol: UserRole;
    motivo?: string;
  }>;
  notificacionEnviada?: {
    correo: boolean;
    whatsApp: boolean;
    fechaEnvio?: string;
  };
}

export interface EvaluationRecord {
  schemaId?: string;             // Ej: "CELEX_EVAL_2026_V1"
  schemaVersion?: string;        // Ej: "1.0.0"
  scaleMax?: number;             // Escala explícita verificable (ej. 100)
  primerOrdinario?: number;      // 0 - 100 (Evaluación de medio curso MT)
  segundoOrdinario?: number;     // 0 - 100 (Evaluación de fin de curso FN)
  tareasActividades?: number;    // 0 - 100 (Evaluación Continua / Tareas / Asistencia)
  calificacionFinal?: number;    // 0 - 100 (Calificación Total)
  acreditado?: boolean;          // Total >= 80 (RF-27, RN-05)
  publicada: boolean;            // Si fue liberada para consulta del alumno (DD-15)
  mtPublished?: boolean;         // Publicación independiente de MT
  fnPublished?: boolean;         // Publicación independiente de FN
  mtPublishedAt?: string;        // Fecha de publicación MT (solo si existe registro)
  fnPublishedAt?: string;        // Fecha de publicación FN (solo si existe registro)
  mtCriteria?: Record<string, number | null>;
  fnCriteria?: Record<string, number | null>;
  oportunidad: number;           // 1, 2 o 3 (RN-06: 3 oportunidades antes de examen ubicación)
  observacionesDocente?: string; // Comentarios / retroalimentación del profesor
  fechaEvaluacion?: string;      // Fecha de registro
  docenteNombre?: string;        // Nombre del profesor que asentó
}

export interface AcademicProgressInfo {
  nivelActual: string;
  siguienteNivel: string;
  puedeAvanzar: boolean;
  motivoBloqueo?: string;
  oportunidadesUsadas: number;   // 1, 2 o 3
  maxOportunidades: number;      // 3
  requiereExamenUbicacion: boolean; // Si llegó al 3er intento no acreditado
  elegibleBajaTemporal: boolean; // RN-07: solo a partir de Intermedio 1 aprobado
  bajaTemporalDetalle: string;
  constanciaBasicoElegible: boolean; // RN-09: 5 módulos básicos
  constanciaBasicoProgreso: number;  // Ej: 3 de 5 módulos
  requisitoTitulacionCumplido: boolean;
  creditosTotales: number;
}

export interface Enrollment {
  id: string;
  folio: string;                 // Ej: "SISAE-CELEX-2026-0842"
  alumnoId: string;
  alumnoBoleta: string;
  alumnoRfc?: string;
  alumnoCurp?: string;
  alumnoNombre: string;
  alumnoTipo: TipoAspirante;
  alumnoCarrera: CareerUPIICSA;
  actividadId: string;
  actividadNombre: string;
  actividadCategoria: LanguageCategory;
  idioma: LanguageCategory;
  nivel: string;
  grupo: string;                 // Ej: "1CE01", "ING-B2-03"
  profesorId?: string;
  profesorNombre: string;
  horarioTexto: string;
  salon: string;
  fechaInscripcion: string;
  estado: EnrollmentStatus;
  porcentajeAsistencia: number;  // 0 - 100 (compatibilidad histórica; usar asistenciaEstado para distinguir ausencia de captura)
  asistenciaEstado?: 'SIN_REGISTRO' | 'CON_REGISTRO' | 'HISTORICA';
  solicitudOrigenId?: string;
  confirmadoEn?: string;
  confirmadoPorId?: string;
  confirmacionOperationId?: string;
  motivoCancelacion?: string;
  canceladoEn?: string;
  canceladoPorId?: string;
  canceladoPorRol?: UserRole;
  cupoContabilizado?: boolean;
  cupoLiberado?: boolean;
  cupoLiberadoEn?: string;
  calificacionOConstancia?: string;
  evaluacion?: EvaluationRecord;  // Calificaciones por ordinarios
  referenciaBancariaValidada: string;
  montoPagado: number;
  qrCodeUrl?: string;
  historicalSnapshot?: {
    cursoNombre?: string;
    idioma?: LanguageCategory;
    nivel?: string;
    subnivel?: string;
    modalidad?: CourseModality;
    periodo?: string;
    fechaInicio?: string;
    fechaFin?: string;
    planEstudios?: string;
    grupo?: string;
    docente?: string;
  };
}

export type SupportCategory =
  | 'PROBLEMAS_ACCESO'
  | 'INSCRIPCIONES_PRERREGISTRO'
  | 'PAGOS_DOCUMENTOS'
  | 'CURSOS_HORARIOS'
  | 'CALIFICACIONES_HISTORIAL'
  | 'PROBLEMAS_TECNICOS'
  | 'OTROS';

export type SupportTicketStatus =
  | 'REGISTRADA'
  | 'EN_ATENCION'
  | 'REQUIERE_INFORMACION'
  | 'RESUELTA'
  | 'CERRADA';

export interface SupportMessage {
  id: string;
  authorRole: 'ALUMNO' | 'PERSONAL';
  authorLabel: string;
  content: string;
  createdAt: string;
}

export interface SupportStatusHistoryEntry {
  id: string;
  fromStatus: SupportTicketStatus | null;
  toStatus: SupportTicketStatus;
  changedAt: string;
  note?: string;
}

export interface SupportTicket {
  id: string;
  folio: string; // SISAE-SOP-AAAA-XXXXXX
  studentId: string;
  studentIdentifier: string;
  studentName: string;
  studentEmail: string;
  category: SupportCategory;
  subject: string;
  description: string;
  relatedRequestId?: string;
  relatedRequestFolio?: string;
  relatedEnrollmentId?: string;
  relatedCourseName?: string;
  status: SupportTicketStatus;
  createdAt: string;
  updatedAt: string;
  messages: SupportMessage[];
  statusHistory: SupportStatusHistoryEntry[];
}

export interface Announcement {
  id: string;
  titulo: string;
  resumen: string;
  contenido: string;
  prioridad: AnnouncementPriority;
  categoria?: 'CONVOCATORIA' | 'DIAGNOSTICO' | 'REINSCRIPCION' | 'TITULACION' | 'GENERAL';
  autor: string;                 // Ej: "Coordinación CELEX - UPIICSA"
  fechaPublicacion: string;
  imagenUrl?: string;
  activa: boolean;
  fijado: boolean;
}

// ---------------------------------------------------------------------------
// Auditoría de Seguridad UDI & Transacciones de 3 Capas
// ---------------------------------------------------------------------------

export type LayerType = 'CAPA_1_PRESENTACION' | 'CAPA_2_NEGOCIO' | 'CAPA_3_DATOS';

export interface LayerTransactionLog {
  id: string;
  timestamp: string;
  capa: LayerType;
  accion: string;
  detalles: string;
  payload?: any;
  estado: 'SUCCESS' | 'WARNING' | 'ERROR';
  tiempoEjecucionMs: number;
}

export interface LayerMetrics {
  totalPeticionesCapa1: number;
  totalValidacionesCapa2: number;
  totalConsultasCapa3: number;
  tiempoPromedioMs: number;
}

export interface AuditSecurityLog {
  id: string;
  timestamp: string;
  usuario: string;
  rol: UserRole;
  accion: string;                // Ej: "LOGIN_SUCCESS", "VALIDAR_PAGO", "OBSERVACION_EXPEDIENTE", "ASIGNAR_GRUPO"
  ipOrigen: string;
  detalles: string;
  modulo: 'CELEX' | 'SEMINARIOS' | 'DIPLOMADOS' | 'UDI_SEGURIDAD';
  nivelSeguridad: 'INFO' | 'SUCCESS' | 'WARNING' | 'CRITICAL';
  actorId?: string;
  entidad?: string;
  entidadId?: string;
  correlationId?: string;
  operationId?: string;
  estadoAnterior?: string;
  estadoPosterior?: string;
  motivo?: string;
  resultado?: 'PERMITIDO' | 'RECHAZADO' | 'DENEGADO' | 'ERROR';
  origenEntorno?: 'DEMO_ISOLATED_LOCAL';
}

// ---------------------------------------------------------------------------
// Sesión y Auth
// ---------------------------------------------------------------------------

export type AuthExecutionMode = 'DEMO_ISOLATED' | 'SUPABASE_AUTH';

export type AuthAccountLifecycleStatus =
  | 'REGISTRATION_REQUESTED'
  | 'PENDING_EMAIL_VERIFICATION'
  | 'PENDING_PROFILE_LINK'
  | 'LINKED_ACTIVE'
  | 'DISABLED';

export interface AuthSession {
  user: {
    authUserId?: string;         // UUID de Supabase Auth (distinto al ID interno del expediente)
    id: string;                  // ID interno estable del expediente (ej. alu-01, prof-01)
    identificador: string;       // Identificador académico (Boleta IPN o RFC), no sustituido por correo
    boleta?: string;             // Boleta IPN cuando corresponde
    rfc?: string;
    curp?: string;
    nombre: string;
    correoAuth?: string;         // Correo de inicio de sesión en Supabase Auth
    correo: string;              // Correo de contacto del expediente
    telefono?: string;
    rol: UserRole;
    tipoAspirante?: TipoAspirante;
    carrera?: CareerUPIICSA;
    unidadAcademica?: string;
    semestre?: number;
    turno?: TurnoType;
    teacherId?: string;
    especialidad?: string;
    certificaciones?: string;
    cargo?: string;
    area?: string;
    extension?: string;
    horarioAtencion?: string;
    avatarUrl?: string;
  } | null;
  token?: string;                // Token de sesión vigente (gestionado por Supabase en SUPABASE_AUTH)
  authMode?: AuthExecutionMode;
  accountStatus?: AuthAccountLifecycleStatus;
  isAuthenticated: boolean;
}

export interface PersistedSessionData {
  session: AuthSession;
  lastActivity: number;          // Unix timestamp de última interacción
  createdAt: number;             // Unix timestamp de inicio de sesión
  timeoutMs: number;             // Duración de inactividad configurada (ej. 10 min)
  authEnvironment: 'ACADEMIC_DEMO_MOCK'; // Indicador explícito de persistencia de entorno académico
}

export interface NavigationState {
  tab: string;                   // Pestaña principal ('inicio', 'portales', 'alumno', etc.)
  subTab?: string;               // Subpestaña de alumno ('perfil', 'calificaciones', etc.)
  docenteSubTab?: string;        // Subpestaña de docente ('grupos', 'evaluaciones', etc.)
  adminSubTab?: string;          // Subpestaña de administrativo ('solicitudes', 'inscripciones', etc.)
  coordSubTab?: string;          // Subpestaña de coordinación ('oferta', 'docentes', etc.)
  studentDashboardTab?: string;  // Pestaña en StudentDashboard ('PERFIL', 'CALIFICACIONES', etc.)
  role?: UserRole;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// Notificaciones del Portal del Alumno
// ---------------------------------------------------------------------------

export type NotificationCategory =
  | 'Prerregistro e inscripciones'
  | 'Pagos y comprobantes'
  | 'Documentación'
  | 'Servicios académicos'
  | 'Comunicados institucionales'
  | 'Seguridad y cuenta';

export type NotificationPriority = 'ALTA' | 'MEDIA' | 'BAJA';

export type NotificationFilterStatus = 'TODAS' | 'SIN_LEER' | 'LEIDAS';

export type StudentPortalFunctionalTab =
  | 'inicio'
  | 'perfil'
  | 'oferta'
  | 'prerregistro'
  | 'solicitudes'
  | 'comprobantes'
  | 'cursos'
  | 'horarios'
  | 'calificaciones'
  | 'historial'
  | 'constancias'
  | 'notificaciones'
  | 'ayuda';

export interface StudentNotification {
  id: string;
  recipientId: string;           // Identificador único del usuario destinatario (boleta, RFC o ID)
  title: string;
  description: string;
  detail: string;
  category: NotificationCategory;
  createdAt: string;             // ISO 8601 para ordenamiento cronológico exacto
  priority: NotificationPriority;
  requiresAttention?: boolean;   // Indica si requiere acción del alumno mientras no esté leída
  isRead: boolean;
  relatedReference?: string;     // Folio o referencia del trámite relacionado
  targetTab?: StudentPortalFunctionalTab; // Ruta funcional existente en el portal del alumno
  targetLabel?: string;
}

// ---------------------------------------------------------------------------
// Portal Docente (Fase D)
// ---------------------------------------------------------------------------

export type AttendanceStatus = 'ASISTENCIA' | 'RETARDO' | 'FALTA';

export interface AttendanceRecord {
  id: string;            // `${groupId}|${enrollmentId}|${fecha}`
  groupId: string;       // course.id o id de grupo huérfano
  enrollmentId: string;
  alumnoId: string;
  teacherId: string;
  fecha: string;         // 'YYYY-MM-DD'
  estado: AttendanceStatus;
  registradoEn: string;  // ISO 8601
}

export type TeacherNotificationType = 'ASIGNACION' | 'PUBLICACION' | 'ASISTENCIA' | 'REASIGNACION' | 'HORARIO';

export interface TeacherNotification {
  id: string;
  teacherId: string;
  tipo: TeacherNotificationType;
  titulo: string;
  detalle: string;
  createdAt: string;
  isRead: boolean;
  relatedGroupId?: string;
  relatedEnrollmentId?: string;
}

// ---------------------------------------------------------------------------
// Portal de Coordinación (Fase E)
// ---------------------------------------------------------------------------

export interface CoordinatorProfileOverrides {
  telefono: string;
  extension: string;
  horarioAtencion: string;
  actualizadoEn?: string;
}

export type CoordinationNotificationType =
  | 'ASIGNACION'
  | 'REASIGNACION'
  | 'HORARIO'
  | 'CONFLICTO'
  | 'PUBLICACION'
  | 'EVENTO';

export interface CoordinationNotification {
  id: string;
  coordinatorId: string;
  tipo: CoordinationNotificationType;
  titulo: string;
  detalle: string;
  createdAt: string;
  isRead: boolean;
  relatedGroupId?: string;
  relatedTeacherId?: string;
}
