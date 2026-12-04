
// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 3: ACCESO A DATOS Y PERSISTENCIA (DATA ACCESS LAYER / REPOSITORY)
// ============================================================================

import type {
  Student,
  Teacher,
  CelexCourse,
  Enrollment,
  Announcement,
  PreRegistrationRequest,
  AuditSecurityLog,
  EvaluationRecord,
  SupportTicket
} from '../types';

import {
  SEED_STUDENTS,
  SEED_TEACHERS,
  SEED_ACTIVITIES,
  SEED_REQUESTS,
  SEED_ENROLLMENTS,
  SEED_ANNOUNCEMENTS,
  SEED_AUDIT_LOGS
} from '../data/dbSeed';
import { getConfiguredAuthMode, isDemoIsolatedMode } from '../layer2_business/authModeConfig';
import { toCanonicalIsoTimestamp } from '../utils/mexicoDateTime';
import { languageCatalogRepository } from './languageCatalogRepository';
import {
  InactiveCourseRequestError,
  InactiveLanguageRequestError,
  ModeBlockedRepositoryError,
} from './repositoryErrors';

export {
  InactiveCourseRequestError,
  InactiveLanguageRequestError,
  ModeBlockedRepositoryError,
};

const STORAGE_KEYS = {
  STUDENTS: 'sisae_celex_alumnos_v3',
  TEACHERS: 'sisae_celex_profesores_v3',
  ACTIVITIES: 'sisae_celex_cursos_v3',
  REQUESTS: 'sisae_celex_solicitudes_v3',
  ENROLLMENTS: 'sisae_celex_inscripciones_v3',
  ANNOUNCEMENTS: 'sisae_celex_anuncios_v3',
  AUDIT_LOGS: 'sisae_celex_auditoria_v3',
  SUPPORT_TICKETS: 'sisae_celex_soporte_v1',
  INITIALIZED: 'sisae_celex_initialized_v3'
};

const WATCHED_STORAGE_KEYS = new Set<string>(Object.values(STORAGE_KEYS));

class DataRepository {
  private listeners: (() => void)[] = [];
  private storageListener: ((event: StorageEvent) => void) | null = null;

  constructor() {
    // Fase B.3.3: jamás sembrar datos demo ni consultar Supabase automáticamente
    // fuera de DEMO_ISOLATED.
    if (isDemoIsolatedMode()) {
      this.initDatabase();
    }
  }

  private assertDemoWriteAllowed(operation: string): void {
    if (!isDemoIsolatedMode()) {
      throw new ModeBlockedRepositoryError(operation, getConfiguredAuthMode());
    }
  }

  /**
   * Sincronización heredada explícitamente deshabilitada (B.3.3):
   * - En DEMO_ISOLATED: retorna sin red (0 consultas Supabase).
   * - En SUPABASE_AUTH / CONFIG_ERROR: bloqueada fail-closed porque las consultas
   *   directas `select('*')` son incompatibles con la Migración 03 (Bloques C/D).
   */
  public async syncFromSupabase(): Promise<void> {
    if (isDemoIsolatedMode()) {
      return;
    }
    throw new ModeBlockedRepositoryError('syncFromSupabase', getConfiguredAuthMode());
  }

  // Inicializa la base de datos con los seeds institucionales SOLO en DEMO_ISOLATED
  public initDatabase(forceReset: boolean = false) {
    if (!isDemoIsolatedMode()) {
      return;
    }
    if (typeof localStorage === 'undefined') {
      return;
    }
    if (forceReset || !localStorage.getItem(STORAGE_KEYS.INITIALIZED)) {
      localStorage.setItem(STORAGE_KEYS.STUDENTS, JSON.stringify(SEED_STUDENTS));
      localStorage.setItem(STORAGE_KEYS.TEACHERS, JSON.stringify(SEED_TEACHERS));
      localStorage.setItem(STORAGE_KEYS.ACTIVITIES, JSON.stringify(SEED_ACTIVITIES));
      localStorage.setItem(STORAGE_KEYS.REQUESTS, JSON.stringify(SEED_REQUESTS));
      localStorage.setItem(STORAGE_KEYS.ENROLLMENTS, JSON.stringify(SEED_ENROLLMENTS));
      localStorage.setItem(STORAGE_KEYS.ANNOUNCEMENTS, JSON.stringify(SEED_ANNOUNCEMENTS));
      localStorage.setItem(STORAGE_KEYS.AUDIT_LOGS, JSON.stringify(SEED_AUDIT_LOGS));
      localStorage.setItem(STORAGE_KEYS.INITIALIZED, 'true');
      this.notifyListeners();
    }
  }

  private attachStorageListenerIfNeeded(): void {
    if (this.storageListener !== null) return;
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;

    this.storageListener = (event: StorageEvent) => {
      if (event.key === null || WATCHED_STORAGE_KEYS.has(event.key)) {
        this.notifyListeners();
      }
    };
    window.addEventListener('storage', this.storageListener);
  }

  private detachStorageListenerIfUnused(): void {
    if (this.listeners.length > 0 || this.storageListener === null) return;
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('storage', this.storageListener);
    }
    this.storageListener = null;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.push(listener);
    this.attachStorageListenerIfNeeded();
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
      this.detachStorageListenerIfUnused();
    };
  }

  private notifyListeners() {
    [...this.listeners].forEach(l => l());
  }

  // -------------------------------------------------------------------------
  // TABLA: ALUMNOS / ASPIRANTES (INTERNOS Y EXTERNOS)
  // -------------------------------------------------------------------------
  public getStudents(): Student[] {
    if (!isDemoIsolatedMode()) {
      return [];
    }
    try {
      const data = localStorage.getItem(STORAGE_KEYS.STUDENTS);
      return data ? JSON.parse(data) : SEED_STUDENTS;
    } catch {
      return SEED_STUDENTS;
    }
  }

  public getStudentByBoleta(boleta: string): Student | undefined {
    return this.getStudents().find(
      s => s.boleta.trim().toLowerCase() === boleta.trim().toLowerCase() ||
        (s.rfc && s.rfc.trim().toLowerCase() === boleta.trim().toLowerCase()) ||
        (s.curp && s.curp.trim().toLowerCase() === boleta.trim().toLowerCase())
    );
  }

  public getStudentById(id: string): Student | undefined {
    return this.getStudents().find(s => s.id === id);
  }

  public saveStudent(student: Student): Student {
    this.assertDemoWriteAllowed('saveStudent');
    const students = this.getStudents();
    const index = students.findIndex(s => s.id === student.id || s.boleta === student.boleta);
    if (index >= 0) {
      students[index] = student;
    } else {
      students.unshift(student);
    }
    localStorage.setItem(STORAGE_KEYS.STUDENTS, JSON.stringify(students));
    this.notifyListeners();
    return student;
  }

  /**
   * Crea un nuevo expediente de alumno verificando colisión por ID interno.
   * Nunca sobrescribe registros existentes.
   */
  public createStudent(student: Student): Student {
    this.assertDemoWriteAllowed('createStudent');
    const students = this.getStudents();
    if (students.some((s) => s.id === student.id)) {
      throw new Error(`Colisión de identificador interno de alumno: ${student.id}`);
    }
    students.unshift(student);
    localStorage.setItem(STORAGE_KEYS.STUDENTS, JSON.stringify(students));
    this.notifyListeners();
    return student;
  }

  /**
   * Actualiza un expediente de alumno exclusivamente por su ID interno estable.
   * Nunca localiza ni sobrescribe registros por coincidencia de nombre o boleta.
   */
  public updateStudent(student: Student): Student {
    this.assertDemoWriteAllowed('updateStudent');
    const students = this.getStudents();
    const index = students.findIndex((s) => s.id === student.id);
    if (index < 0) {
      throw new Error(`No se encontró el alumno con ID ${student.id} para actualizar.`);
    }
    students[index] = student;
    localStorage.setItem(STORAGE_KEYS.STUDENTS, JSON.stringify(students));
    this.notifyListeners();
    return student;
  }

  // -------------------------------------------------------------------------
  // TABLA: PROFESORES / DOCENTES DE LENGUAS EXTRANJERAS
  // -------------------------------------------------------------------------
  public getTeachers(): Teacher[] {
    if (!isDemoIsolatedMode()) {
      return [];
    }
    try {
      const data = localStorage.getItem(STORAGE_KEYS.TEACHERS);
      return data ? JSON.parse(data) : SEED_TEACHERS;
    } catch {
      return SEED_TEACHERS;
    }
  }

  public getTeacherById(id: string): Teacher | undefined {
    return this.getTeachers().find(t => t.id === id);
  }

  public saveTeacher(teacher: Teacher): Teacher {
    this.assertDemoWriteAllowed('saveTeacher');
    const teachers = this.getTeachers();
    const index = teachers.findIndex(t => t.id === teacher.id);
    if (index >= 0) {
      teachers[index] = teacher;
    } else {
      teachers.unshift(teacher);
    }
    localStorage.setItem(STORAGE_KEYS.TEACHERS, JSON.stringify(teachers));
    this.notifyListeners();
    return teacher;
  }

  public deleteTeacher(id: string): boolean {
    this.assertDemoWriteAllowed('deleteTeacher');
    const teachers = this.getTeachers().filter(t => t.id !== id);
    localStorage.setItem(STORAGE_KEYS.TEACHERS, JSON.stringify(teachers));
    this.notifyListeners();
    return true;
  }

  // -------------------------------------------------------------------------
  // TABLA: CURSOS DE IDIOMAS (OFERTA ACADÉMICA CELEX)
  // -------------------------------------------------------------------------
  public getActivities(): CelexCourse[] {
    if (!isDemoIsolatedMode()) {
      return [];
    }
    try {
      const data = localStorage.getItem(STORAGE_KEYS.ACTIVITIES);
      return data ? JSON.parse(data) : SEED_ACTIVITIES;
    } catch {
      return SEED_ACTIVITIES;
    }
  }

  public getActivityById(id: string): CelexCourse | undefined {
    return this.getActivities().find(a => a.id === id);
  }

  public saveActivity(activity: CelexCourse): CelexCourse {
    this.assertDemoWriteAllowed('saveActivity');
    const activities = this.getActivities();
    const index = activities.findIndex(a => a.id === activity.id);
    if (index >= 0) {
      activities[index] = activity;
    } else {
      activities.unshift(activity);
    }
    localStorage.setItem(STORAGE_KEYS.ACTIVITIES, JSON.stringify(activities));
    this.notifyListeners();
    return activity;
  }

  public deleteActivity(id: string): boolean {
    this.assertDemoWriteAllowed('deleteActivity');
    const activities = this.getActivities().filter(a => a.id !== id);
    localStorage.setItem(STORAGE_KEYS.ACTIVITIES, JSON.stringify(activities));
    this.notifyListeners();
    return true;
  }

  /**
   * Escritura coherente por lote en localStorage (DEMO_ISOLATED):
   * - Pre-serializa todos los documentos antes de escribir.
   * - Si ocurre un fallo de almacenamiento (p. ej. QuotaExceededError o error inyectado),
   *   intenta restaurar el snapshot previo de todas las claves tocadas en el lote
   *   y propaga la excepción sin emitir notificaciones ni reportar éxito ficticio.
   * Nota: No constituye una transacción ACID ni garantiza atomicidad entre pestañas.
   */
  public commitCoherentBatch(batch: {
    students?: Student[];
    activities?: CelexCourse[];
    requests?: PreRegistrationRequest[];
    enrollments?: Enrollment[];
    announcements?: Announcement[];
    auditLogs?: AuditSecurityLog[];
    extraStorageEntries?: Array<{ key: string; serialized: string }>;
  }): void {
    this.assertDemoWriteAllowed('commitCoherentBatch');

    const entries: Array<[string, string]> = [];
    if (batch.students !== undefined) {
      entries.push([STORAGE_KEYS.STUDENTS, JSON.stringify(batch.students)]);
    }
    if (batch.activities !== undefined) {
      entries.push([STORAGE_KEYS.ACTIVITIES, JSON.stringify(batch.activities)]);
    }
    if (batch.requests !== undefined) {
      entries.push([STORAGE_KEYS.REQUESTS, JSON.stringify(batch.requests)]);
    }
    if (batch.enrollments !== undefined) {
      entries.push([STORAGE_KEYS.ENROLLMENTS, JSON.stringify(batch.enrollments)]);
    }
    if (batch.announcements !== undefined) {
      entries.push([STORAGE_KEYS.ANNOUNCEMENTS, JSON.stringify(batch.announcements)]);
    }
    if (batch.auditLogs !== undefined) {
      entries.push([STORAGE_KEYS.AUDIT_LOGS, JSON.stringify(batch.auditLogs.slice(0, 100))]);
    }
    if (batch.extraStorageEntries && batch.extraStorageEntries.length > 0) {
      for (const extra of batch.extraStorageEntries) {
        entries.push([extra.key, extra.serialized]);
      }
    }

    if (entries.length === 0) {
      return;
    }

    const rollbackSnapshot: Array<[string, string | null]> = entries.map(([key]) => [
      key,
      localStorage.getItem(key),
    ]);

    const writtenKeys: string[] = [];
    try {
      for (const [key, serialized] of entries) {
        localStorage.setItem(key, serialized);
        writtenKeys.push(key);
      }
    } catch (error) {
      for (let i = writtenKeys.length - 1; i >= 0; i--) {
        const key = writtenKeys[i];
        const prev = rollbackSnapshot.find(([k]) => k === key)?.[1] ?? null;
        try {
          if (prev === null) {
            localStorage.removeItem(key);
          } else {
            localStorage.setItem(key, prev);
          }
        } catch {
          // Best-effort rollback en entorno local
        }
      }
      throw error;
    }

    this.notifyListeners();
  }

  // -------------------------------------------------------------------------
  // TABLA: SOLICITUDES DE PRE-REGISTRO CELEX (BANDEJA CENTRALIZADA UDI)
  // -------------------------------------------------------------------------
  public getRequests(): PreRegistrationRequest[] {
    if (!isDemoIsolatedMode()) {
      return [];
    }
    try {
      const data = localStorage.getItem(STORAGE_KEYS.REQUESTS);
      return data ? JSON.parse(data) : SEED_REQUESTS;
    } catch {
      return SEED_REQUESTS;
    }
  }

  public getRequestById(id: string): PreRegistrationRequest | undefined {
    return this.getRequests().find(r => r.id === id);
  }

  public getRequestByFolio(folio: string): PreRegistrationRequest | undefined {
    return this.getRequests().find(r => r.folio.trim().toLowerCase() === folio.trim().toLowerCase());
  }

  public getRequestsForApplicant(identificador: string): PreRegistrationRequest[] {
    const cleanId = identificador.trim().toLowerCase();
    return this.getRequests().filter(
      r => r.identificador.toLowerCase() === cleanId ||
        (r.rfc && r.rfc.toLowerCase() === cleanId) ||
        (r.curp && r.curp.toLowerCase() === cleanId) ||
        (r.boleta && r.boleta.toLowerCase() === cleanId) ||
        r.correo.toLowerCase() === cleanId
    );
  }

  /**
   * Crea una nueva solicitud verificando explícitamente que:
   * - Ni el ID interno ni el folio visible existan previamente.
   * - El idioma vigente en el catálogo local permanezca activo (protección defensiva
   *   INC-IDM-001 en Capa 3; sin bypass para flujos operativos).
   * - Para solicitudes iniciales nuevas (`REGISTRADA` / `EN_REVISION`), si existe
   *   curso asociado, este se encuentre activo.
   */
  public createRequest(request: PreRegistrationRequest): PreRegistrationRequest {
    this.assertDemoWriteAllowed('createRequest');

    // Revalidación defensiva del estado vigente del idioma en Capa 3 (INC-IDM-001)
    const targetCourse = request.cursoId ? this.getActivityById(request.cursoId) : undefined;
    const targetLanguage = (targetCourse?.idioma || request.idioma || '').trim();
    const catalogLanguage = targetLanguage
      ? languageCatalogRepository.getByName(targetLanguage)
      : undefined;

    if (!catalogLanguage || !catalogLanguage.activo) {
      throw new InactiveLanguageRequestError(targetLanguage || 'desconocido');
    }

    if (
      (request.estado === 'REGISTRADA' || request.estado === 'EN_REVISION') &&
      targetCourse &&
      !targetCourse.activa
    ) {
      throw new InactiveCourseRequestError(targetCourse.nombre);
    }

    const requests = this.getRequests();
    const normalizedFolio = request.folio.trim().toLowerCase();

    if (requests.some(r => r.id === request.id)) {
      throw new Error(`Colisión de identificador interno de solicitud: ${request.id}`);
    }
    if (requests.some(r => r.folio.trim().toLowerCase() === normalizedFolio)) {
      throw new Error(`Colisión de folio de solicitud: ${request.folio}`);
    }

    requests.unshift(request);
    localStorage.setItem(STORAGE_KEYS.REQUESTS, JSON.stringify(requests));
    this.notifyListeners();
    return request;
  }

  /**
   * Actualiza una solicitud existente localizándola exclusivamente por su ID interno.
   * Nunca localiza ni sobrescribe registros por coincidencia de folio.
   */
  public updateRequest(request: PreRegistrationRequest): PreRegistrationRequest {
    this.assertDemoWriteAllowed('updateRequest');
    const requests = this.getRequests();
    const index = requests.findIndex(r => r.id === request.id);
    if (index < 0) {
      throw new Error(`No se encontró la solicitud con ID ${request.id} para actualizar.`);
    }

    requests[index] = request;
    localStorage.setItem(STORAGE_KEYS.REQUESTS, JSON.stringify(requests));
    this.notifyListeners();
    return request;
  }

  /**
   * Compatibilidad con llamadas existentes: delega a updateRequest si el ID existe,
   * o a createRequest en caso contrario (nunca sobrescribe por folio).
   */
  public saveRequest(request: PreRegistrationRequest): PreRegistrationRequest {
    this.assertDemoWriteAllowed('saveRequest');
    const requests = this.getRequests();
    const existsById = requests.some(r => r.id === request.id);
    return existsById ? this.updateRequest(request) : this.createRequest(request);
  }

  public deleteRequest(id: string): boolean {
    this.assertDemoWriteAllowed('deleteRequest');
    const requests = this.getRequests().filter(r => r.id !== id);
    localStorage.setItem(STORAGE_KEYS.REQUESTS, JSON.stringify(requests));
    this.notifyListeners();
    return true;
  }

  // -------------------------------------------------------------------------
  // TABLA: INSCRIPCIONES ACREDITADAS (CÉDULAS OFICIALES)
  // -------------------------------------------------------------------------
  public getEnrollments(): Enrollment[] {
    if (!isDemoIsolatedMode()) {
      return [];
    }
    try {
      const data = localStorage.getItem(STORAGE_KEYS.ENROLLMENTS);
      return data ? JSON.parse(data) : SEED_ENROLLMENTS;
    } catch {
      return SEED_ENROLLMENTS;
    }
  }

  public getEnrollmentsByStudent(studentBoletaOrRfc: string): Enrollment[] {
    const clean = studentBoletaOrRfc.trim().toLowerCase();
    return this.getEnrollments().filter(
      e => e.alumnoBoleta.toLowerCase() === clean ||
        (e.alumnoRfc && e.alumnoRfc.toLowerCase() === clean) ||
        (e.alumnoCurp && e.alumnoCurp.toLowerCase() === clean) ||
        e.alumnoId.toLowerCase() === clean
    );
  }

  public getEnrollmentById(id: string): Enrollment | undefined {
    return this.getEnrollments().find(e => e.id === id);
  }

  public getEnrollmentByFolio(folio: string): Enrollment | undefined {
    return this.getEnrollments().find(e => e.folio.trim().toLowerCase() === folio.trim().toLowerCase());
  }

  public saveEnrollment(enrollment: Enrollment): Enrollment {
    this.assertDemoWriteAllowed('saveEnrollment');
    const enrollments = this.getEnrollments();
    const index = enrollments.findIndex(e => e.id === enrollment.id || e.folio === enrollment.folio);
    if (index >= 0) {
      enrollments[index] = enrollment;
    } else {
      enrollments.unshift(enrollment);
    }
    localStorage.setItem(STORAGE_KEYS.ENROLLMENTS, JSON.stringify(enrollments));
    this.notifyListeners();
    return enrollment;
  }

  public updateEnrollmentEvaluation(enrollmentId: string, evaluacion: EvaluationRecord): Enrollment | undefined {
    this.assertDemoWriteAllowed('updateEnrollmentEvaluation');
    const enrollments = this.getEnrollments();
    const index = enrollments.findIndex(e => e.id === enrollmentId);
    if (index >= 0) {
      enrollments[index].evaluacion = evaluacion;
      if (evaluacion.calificacionFinal !== undefined) {
        enrollments[index].calificacionOConstancia = evaluacion.acreditado
          ? `${evaluacion.calificacionFinal}/100 - Acreditado`
          : `${evaluacion.calificacionFinal}/100 - No Acreditado`;
        if (evaluacion.acreditado) {
          enrollments[index].estado = 'ACREDITADO';
        }
      }
      localStorage.setItem(STORAGE_KEYS.ENROLLMENTS, JSON.stringify(enrollments));
      this.notifyListeners();
      return enrollments[index];
    }
    return undefined;
  }

  public publishEnrollmentsByGroup(grupo: string, publicada: boolean): number {
    this.assertDemoWriteAllowed('publishEnrollmentsByGroup');
    const enrollments = this.getEnrollments();
    let updated = 0;
    enrollments.forEach(e => {
      if (e.grupo === grupo) {
        if (e.evaluacion) {
          e.evaluacion.publicada = publicada;
        } else {
          e.evaluacion = {
            publicada,
            oportunidad: 1,
            fechaEvaluacion: new Date().toLocaleDateString('es-MX')
          };
        }
        updated++;
      }
    });
    if (updated > 0) {
      localStorage.setItem(STORAGE_KEYS.ENROLLMENTS, JSON.stringify(enrollments));
      this.notifyListeners();
    }
    return updated;
  }

  public deleteEnrollment(id: string): boolean {
    this.assertDemoWriteAllowed('deleteEnrollment');
    const enrollments = this.getEnrollments().filter(e => e.id !== id);
    localStorage.setItem(STORAGE_KEYS.ENROLLMENTS, JSON.stringify(enrollments));
    this.notifyListeners();
    return true;
  }

  // -------------------------------------------------------------------------
  // TABLA: AVISOS Y CONVOCATORIAS OFICIALES CELEX
  // -------------------------------------------------------------------------
  public getAnnouncements(): Announcement[] {
    if (!isDemoIsolatedMode()) {
      return [];
    }
    try {
      const data = localStorage.getItem(STORAGE_KEYS.ANNOUNCEMENTS);
      return data ? JSON.parse(data) : SEED_ANNOUNCEMENTS;
    } catch {
      return SEED_ANNOUNCEMENTS;
    }
  }

  public saveAnnouncement(announcement: Announcement): Announcement {
    this.assertDemoWriteAllowed('saveAnnouncement');
    const announcements = this.getAnnouncements();
    const index = announcements.findIndex(a => a.id === announcement.id);
    if (index >= 0) {
      announcements[index] = announcement;
    } else {
      announcements.unshift(announcement);
    }
    localStorage.setItem(STORAGE_KEYS.ANNOUNCEMENTS, JSON.stringify(announcements));
    this.notifyListeners();
    return announcement;
  }

  public deleteAnnouncement(id: string): boolean {
    this.assertDemoWriteAllowed('deleteAnnouncement');
    const announcements = this.getAnnouncements().filter(a => a.id !== id);
    localStorage.setItem(STORAGE_KEYS.ANNOUNCEMENTS, JSON.stringify(announcements));
    this.notifyListeners();
    return true;
  }

  // -------------------------------------------------------------------------
  // TABLA: BITÁCORA DE AUDITORÍA Y SEGURIDAD UDI
  // -------------------------------------------------------------------------
  public getAuditLogs(): AuditSecurityLog[] {
    if (!isDemoIsolatedMode()) {
      return [];
    }
    try {
      const data = localStorage.getItem(STORAGE_KEYS.AUDIT_LOGS);
      return data ? JSON.parse(data) : SEED_AUDIT_LOGS;
    } catch {
      return SEED_AUDIT_LOGS;
    }
  }

  public addAuditLog(log: Omit<AuditSecurityLog, 'id' | 'timestamp'>): AuditSecurityLog {
    this.assertDemoWriteAllowed('addAuditLog');
    const logs = this.getAuditLogs();
    const newLog: AuditSecurityLog = {
      ...log,
      id: `aud-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      timestamp: toCanonicalIsoTimestamp()
    };
    logs.unshift(newLog);
    // Limitar a los 100 eventos más recientes
    const trimmed = logs.slice(0, 100);
    localStorage.setItem(STORAGE_KEYS.AUDIT_LOGS, JSON.stringify(trimmed));
    this.notifyListeners();
    return newLog;
  }

  // -------------------------------------------------------------------------
  // SOLICITUDES DE SOPORTE TÉCNICO Y ACADÉMICO (PERSISTENCIA LOCAL)
  // Preserva sisae_celex_soporte_v1 intacto; reservado a Bloque D en modo real.
  // -------------------------------------------------------------------------
  public getSupportTickets(): SupportTicket[] {
    if (!isDemoIsolatedMode()) {
      return [];
    }
    try {
      const data = localStorage.getItem(STORAGE_KEYS.SUPPORT_TICKETS);
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  }

  public getSupportTicketById(id: string): SupportTicket | undefined {
    return this.getSupportTickets().find((t) => t.id === id);
  }

  public getSupportTicketByFolio(folio: string): SupportTicket | undefined {
    const clean = folio.trim().toLowerCase();
    return this.getSupportTickets().find((t) => t.folio.trim().toLowerCase() === clean);
  }

  public createSupportTicket(ticket: SupportTicket): SupportTicket {
    this.assertDemoWriteAllowed('createSupportTicket');
    const tickets = this.getSupportTickets();
    if (tickets.some((t) => t.id === ticket.id)) {
      throw new Error(`El identificador de soporte "${ticket.id}" ya existe.`);
    }
    if (tickets.some((t) => t.folio.trim().toLowerCase() === ticket.folio.trim().toLowerCase())) {
      throw new Error(`El folio de soporte "${ticket.folio}" ya existe.`);
    }
    const next = [ticket, ...tickets];
    localStorage.setItem(STORAGE_KEYS.SUPPORT_TICKETS, JSON.stringify(next));
    this.notifyListeners();
    return ticket;
  }

  public updateSupportTicket(ticket: SupportTicket): SupportTicket {
    this.assertDemoWriteAllowed('updateSupportTicket');
    const tickets = this.getSupportTickets();
    const index = tickets.findIndex((t) => t.id === ticket.id);
    if (index === -1) {
      throw new Error(`No existe el reporte de soporte con ID "${ticket.id}".`);
    }
    tickets[index] = ticket;
    localStorage.setItem(STORAGE_KEYS.SUPPORT_TICKETS, JSON.stringify(tickets));
    this.notifyListeners();
    return ticket;
  }
}

export const dbRepository = new DataRepository();
