// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 2: SERVICIO REMOTO DE PRERREGISTROS, STORAGE PRIVADO, VENTANILLA
// E INSCRIPCIONES ATÓMICAS (FASE P1.4B — SUPABASE_AUTH)
// ============================================================================
// - Exclusivo para `SUPABASE_AUTH` (sin fallback hacia `DEMO_ISOLATED`).
// - Separa explícitamente:
//   * Validación en cliente (`validateSelectedDocument` + `computeDocumentFingerprint`,
//     incluyendo huella `*_sha256_cliente` declarada por navegador).
//   * Validación autoritativa en servidor (`storage.objects` + RPCs de Migración 10).
// - Aplica separación estricta de roles en Capa 2 (respaldada por RLS/RPC en BD):
//   * ALUMNO: prerregistro, reenvío de correcciones, cancelación propia y seguimiento.
//   * ADMINISTRATIVO: Ventanilla operativa (documentos, acreditación administrativa
//     de comprobantes, aprobación, confirmación y cancelación de inscripciones).
//   * ADMIN: consulta de supervisión, diagnóstico de ocupación y bitácora general
//     (SIN acciones operativas de Ventanilla).
//   * COORDINADOR: consulta de grupos, inscritos y reservas (SIN acceso documental
//     de Storage ni bitácora general).
//   * DOCENTE: lista nominal de sus propios grupos (`get_teacher_course_students`),
//     sin RFC, CURP, comprobantes ni Storage.
// ============================================================================

import type { AuditSecurityLog, AuthSession, UserRole } from '../types';
import {
  computeDocumentFingerprint,
  validateSelectedDocument,
} from '../utils/documentUpload';
import {
  generateDraftUuid,
  PREREG_SIGNED_URL_TTL_SECONDS,
  remotePreregistrationRepository,
  type RemoteCourseOccupancyDiagnostic,
  type RemoteDocumentReviewState,
  type RemoteEnrollmentRecord,
  type RemotePaymentReviewState,
  type RemotePreregErrorCode,
  type RemotePreregistrationRecord,
  type RemotePreregistrationRepository,
  type RemoteStudentDirectoryRecord,
  type RemoteTeacherCourseStudent,
} from '../layer3_data/remotePreregistrationRepository';

export const REMOTE_PAYMENT_ACCREDITATION_DISCLAIMER =
  'Acreditación administrativa realizada en Ventanilla CELEX sobre el comprobante adjunto. No constituye conciliación bancaria automática ni conexión con pasarela de pagos.';

export const REMOTE_CLIENT_HASH_DISCLAIMER =
  'Huella SHA-256 calculada en el navegador como metadato informativo; la verificación de existencia, propietario, tipo MIME y tamaño se ejecuta en el servidor (PostgreSQL + Supabase Storage).';

export type RemotePreregServiceResult<T> =
  | { readonly ok: true; readonly data: T; readonly message?: string }
  | { readonly ok: false; readonly code: RemotePreregErrorCode; readonly error: string };

export interface RemoteStudentPortalData {
  readonly requests: RemotePreregistrationRecord[];
  readonly enrollments: RemoteEnrollmentRecord[];
  readonly activeRequestsCount: number;
  readonly actionRequiredCount: number;
  readonly activeEnrollmentsCount: number;
}

export interface RemoteVentanillaSnapshot {
  readonly requests: RemotePreregistrationRecord[];
  readonly enrollments: RemoteEnrollmentRecord[];
  readonly diagnostics: RemoteCourseOccupancyDiagnostic[];
  readonly students: RemoteStudentDirectoryRecord[];
  readonly auditHistory: AuditSecurityLog[];
  readonly counts: {
    readonly totalRequests: number;
    readonly pendingReview: number;
    readonly requiresCorrection: number;
    readonly approvedWaitingConfirm: number;
    readonly enrolled: number;
    readonly legacyNonOperable: number;
    readonly activeEnrollments: number;
  };
}

export interface RemoteRequestHistoryEntry {
  readonly id: string;
  readonly fecha: string | null;
  readonly accion: string;
  readonly estadoAnterior: string | null;
  readonly estadoPosterior: string | null;
  readonly detalle: string | null;
  readonly actorRol: string | null;
  readonly actorResponsable: string | null;
  readonly source: 'EVENTO_SOLICITUD' | 'CORRECCION_DOCUMENTAL' | 'AUDITORIA_VENTANILLA';
  readonly camposCorregidos?: readonly string[];
}

export interface RemoteRequestHistoryView {
  readonly request: RemotePreregistrationRecord;
  readonly entries: readonly RemoteRequestHistoryEntry[];
  readonly scopedAuditAvailable: boolean;
}

export interface RemotePreparedDocument {
  readonly file: File;
  readonly ext: 'pdf' | 'jpg' | 'jpeg' | 'png';
  readonly mimeType: string;
  readonly sha256Cliente: string | null;
}

export function canRoleOperateVentanilla(role: UserRole | undefined | null): boolean {
  return role === 'ADMINISTRATIVO';
}

export function canRoleSupervisePreregistrations(role: UserRole | undefined | null): boolean {
  return role === 'ADMINISTRATIVO' || role === 'ADMIN' || role === 'COORDINADOR';
}

export function canRoleViewPrivateDocuments(role: UserRole | undefined | null): boolean {
  return role === 'ALUMNO' || role === 'ADMINISTRATIVO' || role === 'ADMIN';
}

export function generateIdempotentKey(prefix: string = 'op'): string {
  return `${prefix}-${generateDraftUuid()}`;
}

export function computeAvailableSlotsWithReservations(params: {
  readonly cupoMaximo: number;
  readonly cupoOcupado: number;
  readonly reservasActivas?: number;
}): number {
  const cap = Math.max(0, Number(params.cupoMaximo) || 0);
  const occ = Math.max(0, Number(params.cupoOcupado) || 0);
  const res = Math.max(0, Number(params.reservasActivas ?? 0) || 0);
  return Math.max(0, cap - occ - res);
}

/**
 * Validación de archivo en cliente (extensión, tamaño <= 5 MB, MIME y magic bytes + SHA-256 cliente).
 * El servidor revalida existencia, propietario, bucket, MIME y límite de 5 MB en PostgreSQL.
 */
export async function preparePrivateDocumentForUpload(
  file: File
): Promise<RemotePreregServiceResult<RemotePreparedDocument>> {
  const basic = validateSelectedDocument(file);
  if (!basic.valid) {
    return { ok: false, code: 'VALIDATION_ERROR', error: basic.error };
  }

  const fp = await computeDocumentFingerprint(file, basic.typeLabel);
  if (!fp.valid) {
    return { ok: false, code: 'VALIDATION_ERROR', error: fp.error };
  }

  const extLower = (file.name.split('.').pop() || '').toLowerCase();
  const ext: 'pdf' | 'jpg' | 'jpeg' | 'png' =
    extLower === 'pdf'
      ? 'pdf'
      : extLower === 'png'
      ? 'png'
      : extLower === 'jpeg'
      ? 'jpeg'
      : 'jpg';

  return {
    ok: true,
    data: {
      file,
      ext,
      mimeType: basic.mimeType,
      sha256Cliente: fp.sha256 ?? null,
    },
  };
}

export class RemotePreregistrationService {
  private readonly repo: RemotePreregistrationRepository;
  private readonly listeners = new Set<() => void>();

  constructor(repo: RemotePreregistrationRepository = remotePreregistrationRepository) {
    this.repo = repo;
  }

  public subscribeChanges(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public notifyChanges(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Ignorar errores de suscriptores individuales
      }
    }
  }

  private assertSessionRole(
    session: AuthSession,
    allowedRoles: readonly UserRole[],
    deniedMessage: string
  ): RemotePreregServiceResult<NonNullable<AuthSession['user']>> {
    if (!session.isAuthenticated || session.authMode !== 'SUPABASE_AUTH' || !session.user) {
      return {
        ok: false,
        code: 'NO_ACTIVE_REMOTE_SESSION',
        error: 'Se requiere una sesión remota verificada mediante Supabase Auth.',
      };
    }
    if (!allowedRoles.includes(session.user.rol)) {
      return {
        ok: false,
        code: 'ACCESS_DENIED',
        error: deniedMessage,
      };
    }
    return { ok: true, data: session.user };
  }

  // -------------------------------------------------------------------------
  // 1. PORTAL DEL ALUMNO: CARGA, PRERREGISTRO, REENVÍO Y CANCELACIÓN
  // -------------------------------------------------------------------------
  public async loadStudentPortalData(
    session: AuthSession
  ): Promise<RemotePreregServiceResult<RemoteStudentPortalData>> {
    const authCheck = this.assertSessionRole(
      session,
      ['ALUMNO'],
      'Acceso denegado: el seguimiento estudiantil está reservado al rol ALUMNO.'
    );
    if (!authCheck.ok) return authCheck;

    const [reqRes, enrRes] = await Promise.all([
      this.repo.listPreregistrations(),
      this.repo.listEnrollments(),
    ]);

    if (!reqRes.ok) return reqRes;
    if (!enrRes.ok) return enrRes;

    const requests = reqRes.data;
    const enrollments = enrRes.data;
    const activeRequestsCount = requests.filter((r) =>
      ['REGISTRADA', 'EN_REVISION', 'REQUIERE_CORRECCION', 'APROBADA'].includes(r.estado)
    ).length;
    const actionRequiredCount = requests.filter((r) => r.estado === 'REQUIERE_CORRECCION').length;
    const activeEnrollmentsCount = enrollments.filter(
      (e) => e.estado === 'INSCRITO' || e.estado === 'EN_CURSO'
    ).length;

    return {
      ok: true,
      data: {
        requests,
        enrollments,
        activeRequestsCount,
        actionRequiredCount,
        activeEnrollmentsCount,
      },
    };
  }

  public async submitStudentPreregistration(
    session: AuthSession,
    input: {
      readonly cursoId: string;
      readonly horarioDeseado: string;
      readonly numeroReferenciaPago: string;
      readonly identificacionFile: File;
      readonly comprobanteFile: File;
      readonly telefonoContacto?: string | null;
      readonly idempotencyKey?: string;
    }
  ): Promise<
    RemotePreregServiceResult<{
      readonly id: string;
      readonly folio: string;
      readonly estado: string;
      readonly montoPago: number;
      readonly fechaRegistro: string;
    }>
  > {
    const authCheck = this.assertSessionRole(
      session,
      ['ALUMNO'],
      'Únicamente estudiantes autenticados con rol ALUMNO pueden registrar prerregistros.'
    );
    if (!authCheck.ok) return authCheck;

    const authUserId = authCheck.data.authUserId?.trim();
    if (!authUserId) {
      return {
        ok: false,
        code: 'NO_ACTIVE_REMOTE_SESSION',
        error: 'No se identificó el UID autenticado en Supabase Auth para cargar documentos.',
      };
    }

    const cleanRef = (input.numeroReferenciaPago || '').trim();
    if (cleanRef.length < 4 || cleanRef.length > 50 || !/^[A-Za-z0-9\-_.\s]{4,50}$/.test(cleanRef)) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'La referencia de pago debe contener entre 4 y 50 caracteres alfanuméricos válidos.',
      };
    }

    const [prepId, prepPay] = await Promise.all([
      preparePrivateDocumentForUpload(input.identificacionFile),
      preparePrivateDocumentForUpload(input.comprobanteFile),
    ]);
    if (!prepId.ok) return prepId;
    if (!prepPay.ok) return prepPay;

    const draftId = generateDraftUuid();
    const [upId, upPay] = await Promise.all([
      this.repo.uploadPrivateDocument({
        file: prepId.data.file,
        authUserId,
        draftId,
        docType: 'identificacion',
        versionNumber: 1,
        ext: prepId.data.ext,
        mimeType: prepId.data.mimeType,
      }),
      this.repo.uploadPrivateDocument({
        file: prepPay.data.file,
        authUserId,
        draftId,
        docType: 'comprobante',
        versionNumber: 1,
        ext: prepPay.data.ext,
        mimeType: prepPay.data.mimeType,
      }),
    ]);

    if (!upId.ok) return upId;
    if (!upPay.ok) return upPay;

    const idempotencyKey = (input.idempotencyKey || '').trim() || generateIdempotentKey('prereg');

    const rpcRes = await this.repo.submitPreregistrationAtomic({
      cursoId: input.cursoId.trim(),
      horarioDeseado: input.horarioDeseado.trim(),
      numeroReferenciaPago: cleanRef,
      comprobantePagoPath: upPay.data.storagePath,
      identificacionPath: upId.data.storagePath,
      idempotencyKey,
      comprobanteSha256Cliente: prepPay.data.sha256Cliente,
      identificacionSha256Cliente: prepId.data.sha256Cliente,
      telefonoContacto: input.telefonoContacto?.trim() || null,
    });

    if (!rpcRes.ok) return rpcRes;
    this.notifyChanges();
    return {
      ok: true,
      data: rpcRes.data,
      message: `Prerregistro registrado en Supabase con folio ${rpcRes.data.folio}.`,
    };
  }

  public async resubmitStudentCorrection(
    session: AuthSession,
    input: {
      readonly request: RemotePreregistrationRecord;
      readonly numeroReferenciaPago?: string | null;
      readonly nuevoComprobanteFile?: File | null;
      readonly nuevaIdentificacionFile?: File | null;
    }
  ): Promise<RemotePreregServiceResult<{ readonly id: string; readonly folio: string; readonly estado: string }>> {
    const authCheck = this.assertSessionRole(
      session,
      ['ALUMNO'],
      'Únicamente el alumno titular puede reenviar correcciones de su solicitud.'
    );
    if (!authCheck.ok) return authCheck;

    const authUserId = authCheck.data.authUserId?.trim();
    if (!authUserId) {
      return {
        ok: false,
        code: 'NO_ACTIVE_REMOTE_SESSION',
        error: 'Sesión remota incompleta: falta authUserId.',
      };
    }

    if (input.request.isLegacyNonOperable) {
      return {
        ok: false,
        code: 'ACCESS_DENIED',
        error: 'Este registro histórico requiere regularización en ventanilla antes de operar en línea.',
      };
    }

    if (input.request.estado !== 'REQUIERE_CORRECCION') {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'Solo solicitudes en estado REQUIERE_CORRECCION admiten reenvío.',
      };
    }

    const nextVer = (input.request.historialCorrecciones?.length ?? 0) + 2;
    const draftId = generateDraftUuid();
    let comprobantePath: string | null = null;
    let comprobanteSha: string | null = null;
    let identificacionPath: string | null = null;
    let identificacionSha: string | null = null;

    if (input.nuevoComprobanteFile) {
      const prep = await preparePrivateDocumentForUpload(input.nuevoComprobanteFile);
      if (!prep.ok) return prep;
      const up = await this.repo.uploadPrivateDocument({
        file: prep.data.file,
        authUserId,
        draftId,
        docType: 'comprobante',
        versionNumber: nextVer,
        ext: prep.data.ext,
        mimeType: prep.data.mimeType,
      });
      if (!up.ok) return up;
      comprobantePath = up.data.storagePath;
      comprobanteSha = prep.data.sha256Cliente;
    }

    if (input.nuevaIdentificacionFile) {
      const prep = await preparePrivateDocumentForUpload(input.nuevaIdentificacionFile);
      if (!prep.ok) return prep;
      const up = await this.repo.uploadPrivateDocument({
        file: prep.data.file,
        authUserId,
        draftId,
        docType: 'identificacion',
        versionNumber: nextVer,
        ext: prep.data.ext,
        mimeType: prep.data.mimeType,
      });
      if (!up.ok) return up;
      identificacionPath = up.data.storagePath;
      identificacionSha = prep.data.sha256Cliente;
    }

    const cleanRef = input.numeroReferenciaPago?.trim() || null;
    if (!cleanRef && !comprobantePath && !identificacionPath) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'Debes actualizar la referencia de pago o adjuntar al menos un archivo corregido.',
      };
    }

    const res = await this.repo.resubmitOwnPreregistrationVoucher({
      requestId: input.request.id,
      numeroReferenciaPago: cleanRef,
      comprobantePagoPath: comprobantePath,
      identificacionPath,
      comprobanteSha256Cliente: comprobanteSha,
      identificacionSha256Cliente: identificacionSha,
    });
    if (!res.ok) return res;
    this.notifyChanges();
    return {
      ok: true,
      data: res.data,
      message: `Corrección reenviada correctamente para el folio ${res.data.folio}.`,
    };
  }

  public async cancelStudentOwnRequest(
    session: AuthSession,
    requestId: string,
    reason: string
  ): Promise<RemotePreregServiceResult<{ readonly id: string; readonly folio: string }>> {
    const authCheck = this.assertSessionRole(
      session,
      ['ALUMNO'],
      'Únicamente el alumno titular puede cancelar su propia solicitud.'
    );
    if (!authCheck.ok) return authCheck;

    const cleanReason = (reason || '').trim();
    if (cleanReason.length < 5 || cleanReason.length > 500) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'Indica un motivo de cancelación entre 5 y 500 caracteres.',
      };
    }

    const res = await this.repo.cancelOwnPreregistrationAtomic(requestId, cleanReason);
    if (!res.ok) return res;
    this.notifyChanges();
    return {
      ok: true,
      data: { id: res.data.id, folio: res.data.folio },
      message: `Solicitud ${res.data.folio} cancelada conservando su historial.`,
    };
  }

  // -------------------------------------------------------------------------
  // 2. VISUALIZACIÓN SEGURA DE DOCUMENTOS PRIVADOS (URLS FIRMADAS CORTAS)
  // -------------------------------------------------------------------------
  public async getSignedDocumentPreviewUrl(
    session: AuthSession,
    storagePath: string
  ): Promise<RemotePreregServiceResult<{ readonly signedUrl: string; readonly expiresInSeconds: number }>> {
    const authCheck = this.assertSessionRole(
      session,
      ['ALUMNO', 'ADMINISTRATIVO', 'ADMIN'],
      'Acceso denegado: tu perfil no cuenta con autorización para consultar expedientes documentales privados.'
    );
    if (!authCheck.ok) return authCheck;

    return this.repo.createSignedDocumentUrl(storagePath, PREREG_SIGNED_URL_TTL_SECONDS);
  }

  // -------------------------------------------------------------------------
  // 3. VENTANILLA ADMINISTRATIVA (`ADMINISTRATIVO`) Y CONSULTA SUPERVISIÓN
  // -------------------------------------------------------------------------
  public async loadVentanillaSnapshot(
    session: AuthSession
  ): Promise<RemotePreregServiceResult<RemoteVentanillaSnapshot>> {
    const authCheck = this.assertSessionRole(
      session,
      ['ADMINISTRATIVO', 'ADMIN', 'COORDINADOR'],
      'Acceso denegado: la consulta de solicitudes e inscripciones requiere perfil institucional autorizado.'
    );
    if (!authCheck.ok) return authCheck;

    const isAdmin = authCheck.data.rol === 'ADMIN';
    const isStaff = authCheck.data.rol === 'ADMINISTRATIVO';

    const [reqRes, enrRes, diagRes, studRes, auditRes] = await Promise.all([
      this.repo.listPreregistrations(),
      this.repo.listEnrollments(),
      this.repo.listOccupancyDiagnostics(),
      this.repo.listStudentDirectory(),
      isAdmin
        ? this.repo.listGeneralAuditLogs(50)
        : isStaff
        ? this.repo.listScopedAuditHistory('VENTANILLA', 30)
        : this.repo.listScopedAuditHistory('GROUPS', 30),
    ]);

    if (!reqRes.ok) return reqRes;
    if (!enrRes.ok) return enrRes;

    const requests = reqRes.data;
    const enrollments = enrRes.data;
    const diagnostics = diagRes.ok ? diagRes.data : [];
    const students = studRes.ok ? studRes.data : [];
    const auditHistory = auditRes.ok ? auditRes.data : [];

    return {
      ok: true,
      data: {
        requests,
        enrollments,
        diagnostics,
        students,
        auditHistory,
        counts: {
          totalRequests: requests.length,
          pendingReview: requests.filter(
            (r) => !r.isLegacyNonOperable && (r.estado === 'REGISTRADA' || r.estado === 'EN_REVISION')
          ).length,
          requiresCorrection: requests.filter((r) => r.estado === 'REQUIERE_CORRECCION').length,
          approvedWaitingConfirm: requests.filter(
            (r) => !r.isLegacyNonOperable && r.estado === 'APROBADA' && !r.inscripcionId
          ).length,
          enrolled: requests.filter((r) => r.estado === 'INSCRITA').length,
          legacyNonOperable: requests.filter((r) => r.isLegacyNonOperable).length,
          activeEnrollments: enrollments.filter(
            (e) => e.estado === 'INSCRITO' || e.estado === 'EN_CURSO'
          ).length,
        },
      },
    };
  }

  public async reviewDocument(
    session: AuthSession,
    input: {
      readonly request: RemotePreregistrationRecord;
      readonly decision: 'VALIDADO' | 'OBSERVADO' | 'RECHAZADO';
      readonly observation?: string;
    }
  ): Promise<RemotePreregServiceResult<{ readonly id: string; readonly folio: string; readonly documentoEstado: RemoteDocumentReviewState }>> {
    const authCheck = this.assertSessionRole(
      session,
      ['ADMINISTRATIVO'],
      'Operación exclusiva del perfil operativo ADMINISTRATIVO (Ventanilla). El perfil ADMIN es de supervisión.'
    );
    if (!authCheck.ok) return authCheck;

    if (input.request.isLegacyNonOperable) {
      return {
        ok: false,
        code: 'ACCESS_DENIED',
        error: 'Registro histórico sin alumno_id verificado o con ruta local: no es operable.',
      };
    }

    const expectedVersion = (input.request.documentoVersion || '').trim();
    if (!expectedVersion) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'La solicitud no cuenta con una versión vigente de documento para dictaminar. Recarga la bandeja.',
      };
    }

    const res = await this.repo.adminReviewDocumentAtomic({
      requestId: input.request.id,
      decision: input.decision,
      observation: input.observation?.trim() || null,
      expectedVersion,
    });
    if (!res.ok) return res;
    this.notifyChanges();
    return {
      ok: true,
      data: res.data,
      message: `Identificación del folio ${res.data.folio} marcada como ${res.data.documentoEstado}.`,
    };
  }

  public async reviewPayment(
    session: AuthSession,
    input: {
      readonly request: RemotePreregistrationRecord;
      readonly decision: 'ACREDITADO' | 'OBSERVADO' | 'RECHAZADO';
      readonly observation?: string;
    }
  ): Promise<RemotePreregServiceResult<{ readonly id: string; readonly folio: string; readonly pagoEstado: RemotePaymentReviewState }>> {
    const authCheck = this.assertSessionRole(
      session,
      ['ADMINISTRATIVO'],
      'Operación exclusiva del perfil operativo ADMINISTRATIVO (Ventanilla). El perfil ADMIN es de supervisión.'
    );
    if (!authCheck.ok) return authCheck;

    if (input.request.isLegacyNonOperable) {
      return {
        ok: false,
        code: 'ACCESS_DENIED',
        error: 'Registro histórico sin alumno_id verificado o con ruta local: no es operable.',
      };
    }

    const expectedVersion = (input.request.pagoVersion || '').trim();
    if (!expectedVersion) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'La solicitud no cuenta con una versión vigente de comprobante para dictaminar. Recarga la bandeja.',
      };
    }

    const res = await this.repo.adminReviewPaymentAtomic({
      requestId: input.request.id,
      decision: input.decision,
      observation: input.observation?.trim() || null,
      expectedVersion,
    });
    if (!res.ok) return res;
    this.notifyChanges();
    return {
      ok: true,
      data: res.data,
      message: `Comprobante de pago del folio ${res.data.folio} marcado como ${res.data.pagoEstado}.`,
    };
  }

  public async updateRequestStatus(
    session: AuthSession,
    input: {
      readonly request: RemotePreregistrationRecord;
      readonly nextStatus: 'EN_REVISION' | 'REQUIERE_CORRECCION' | 'APROBADA' | 'RECHAZADA' | 'CANCELADA';
      readonly observation?: string;
    }
  ): Promise<RemotePreregServiceResult<{ readonly id: string; readonly folio: string; readonly estado: string }>> {
    const authCheck = this.assertSessionRole(
      session,
      ['ADMINISTRATIVO'],
      'Operación exclusiva del perfil operativo ADMINISTRATIVO (Ventanilla).'
    );
    if (!authCheck.ok) return authCheck;

    if (input.request.isLegacyNonOperable) {
      return {
        ok: false,
        code: 'ACCESS_DENIED',
        error: 'Registro histórico no operable mediante Ventanilla remota.',
      };
    }

    const res = await this.repo.adminUpdateStatusAtomic({
      requestId: input.request.id,
      nextStatus: input.nextStatus,
      observation: input.observation?.trim() || null,
    });
    if (!res.ok) return res;
    this.notifyChanges();
    return {
      ok: true,
      data: res.data,
      message: `Solicitud ${res.data.folio} actualizada a estado ${res.data.estado}.`,
    };
  }

  public async confirmEnrollment(
    session: AuthSession,
    input: {
      readonly request: RemotePreregistrationRecord;
      readonly operationId?: string;
    }
  ): Promise<
    RemotePreregServiceResult<{
      readonly enrollmentId: string;
      readonly requestId: string;
      readonly folio: string;
      readonly cursoId: string;
      readonly cupoOcupadoNuevo: number;
      readonly idempotentReplay: boolean;
    }>
  > {
    const authCheck = this.assertSessionRole(
      session,
      ['ADMINISTRATIVO'],
      'La confirmación de inscripciones es exclusiva del perfil operativo ADMINISTRATIVO (Ventanilla).'
    );
    if (!authCheck.ok) return authCheck;

    if (input.request.isLegacyNonOperable) {
      return {
        ok: false,
        code: 'ACCESS_DENIED',
        error: 'Registro histórico no operable para inscripción automática sin regularización.',
      };
    }

    const operationId = (input.operationId || '').trim() || generateIdempotentKey('confirm');
    const res = await this.repo.adminConfirmEnrollmentAtomic({
      requestId: input.request.id,
      operationId,
    });
    if (!res.ok) return res;
    this.notifyChanges();
    return {
      ok: true,
      data: res.data,
      message: res.data.idempotentReplay
        ? `Inscripción ${res.data.enrollmentId} ya había sido confirmada para esta operación (idempotencia).`
        : `Inscripción ${res.data.enrollmentId} confirmada atómicamente para el folio ${res.data.folio}.`,
    };
  }

  public async cancelEnrollment(
    session: AuthSession,
    enrollmentId: string,
    reason: string
  ): Promise<
    RemotePreregServiceResult<{
      readonly enrollmentId: string;
      readonly cursoId: string;
      readonly cupoOcupadoNuevo: number;
    }>
  > {
    const authCheck = this.assertSessionRole(
      session,
      ['ADMINISTRATIVO'],
      'La cancelación administrativa de inscripciones es exclusiva del perfil ADMINISTRATIVO.'
    );
    if (!authCheck.ok) return authCheck;

    const cleanReason = (reason || '').trim();
    if (cleanReason.length < 5 || cleanReason.length > 500) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'Debes indicar un motivo de cancelación entre 5 y 500 caracteres.',
      };
    }

    const res = await this.repo.adminCancelEnrollmentAtomic({
      enrollmentId,
      reason: cleanReason,
    });
    if (!res.ok) return res;
    this.notifyChanges();
    return {
      ok: true,
      data: {
        enrollmentId: res.data.enrollmentId,
        cursoId: res.data.cursoId,
        cupoOcupadoNuevo: res.data.cupoOcupadoNuevo,
      },
      message: `Inscripción ${res.data.enrollmentId} cancelada conservando el historial (ocupación actualizada: ${res.data.cupoOcupadoNuevo}).`,
    };
  }

  // -------------------------------------------------------------------------
  // 4. PORTAL DOCENTE: LISTA NOMINAL DE ALUMNOS INSCRITOS (SIN PII SENSIBLE)
  // -------------------------------------------------------------------------
  public async loadTeacherCourseRoster(
    session: AuthSession,
    cursoId: string
  ): Promise<RemotePreregServiceResult<RemoteTeacherCourseStudent[]>> {
    const authCheck = this.assertSessionRole(
      session,
      ['DOCENTE'],
      'Acceso denegado: la consulta nominal de grupo docente está reservada al titular DOCENTE.'
    );
    if (!authCheck.ok) return authCheck;

    return this.repo.getTeacherCourseStudents(cursoId);
  }

  // -------------------------------------------------------------------------
  // 5. HISTORIAL INDIVIDUAL DE SOLICITUD EN VENTANILLA (OBS-P1.4B-006)
  // -------------------------------------------------------------------------
  // Reutiliza exclusivamente contratos persistidos y autorizados:
  //   - `public.solicitudes_preregistro` (RLS `p_solicitudes_select_own`)
  //   - RPC `get_scoped_academic_audit_history('VENTANILLA', 100)` (sin acceso
  //     general a `bitacora_auditoria_udi` y filtrado estrictamente al folio).
  // Jamás inventa eventos, fechas ni responsables inexistentes.
  public async loadRequestHistory(
    session: AuthSession,
    requestId: string
  ): Promise<RemotePreregServiceResult<RemoteRequestHistoryView>> {
    const authCheck = this.assertSessionRole(
      session,
      ['ADMINISTRATIVO'],
      'Acceso denegado: la consulta del historial individual de solicitudes en Ventanilla está reservada al perfil ADMINISTRATIVO.'
    );
    if (!authCheck.ok) return authCheck;

    const cleanId = (requestId || '').trim();
    if (!cleanId) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'Selecciona una solicitud válida para consultar su historial.',
      };
    }

    const [reqRes, auditRes] = await Promise.all([
      this.repo.getPreregistrationById(cleanId),
      this.repo.listScopedAuditHistory('VENTANILLA', 100),
    ]);

    if (!reqRes.ok) return reqRes;

    const request = reqRes.data;
    const scopedAuditAvailable = auditRes.ok;

    const escapeRegex = (raw: string) => raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const folioPattern = request.folio.trim()
      ? new RegExp(`(^|[^A-Za-z0-9_-])${escapeRegex(request.folio.trim())}($|[^A-Za-z0-9_-])`, 'i')
      : null;
    const enrPattern = request.inscripcionId?.trim()
      ? new RegExp(`(^|[^A-Za-z0-9_-])${escapeRegex(request.inscripcionId.trim())}($|[^A-Za-z0-9_-])`, 'i')
      : null;

    const matchingAuditLogs = scopedAuditAvailable
      ? auditRes.data.filter((log) => {
          const text = String(log.detalles ?? '');
          return (folioPattern && folioPattern.test(text)) || (enrPattern && enrPattern.test(text));
        })
      : [];

    const parseEpoch = (iso: string | null | undefined): number | null => {
      if (!iso) return null;
      const ms = Date.parse(iso);
      return Number.isFinite(ms) ? ms : null;
    };

    const actionFamilyMatches = (eventAccion: string, auditAccion: string): boolean => {
      const ev = eventAccion.trim().toUpperCase();
      const au = auditAccion.trim().toUpperCase();
      if (ev === 'SOLICITUD_REGISTRADA') return au === 'PREREGISTRATION_SUBMITTED';
      if (ev === 'CORRECCION_REENVIADA') return au === 'PREREGISTRATION_VOUCHER_RESUBMITTED';
      if (ev === 'SOLICITUD_CANCELADA_POR_ALUMNO') return au === 'PREREGISTRATION_CANCELLED_BY_STUDENT';
      if (ev.startsWith('REVISION_DOCUMENTO_')) return au === 'PREREGISTRATION_DOCUMENT_REVIEWED';
      if (ev.startsWith('REVISION_PAGO_')) return au === 'PREREGISTRATION_PAYMENT_REVIEWED';
      if (ev === 'INSCRIPCION_CONFIRMADA') return au === 'ENROLLMENT_CONFIRMED';
      if (ev.startsWith('SOLICITUD_')) {
        return (
          au === 'PREREGISTRATION_STATUS_UPDATED' ||
          au === 'PREREGISTRATION_APPROVED' ||
          au === 'PREREGISTRATION_REJECTED' ||
          au === 'PREREGISTRATION_CANCELLED' ||
          au === 'PREREGISTRATION_CORRECTION_REQUESTED'
        );
      }
      return false;
    };

    const usedAuditIds = new Set<string>();
    const usedCorrectionIndexes = new Set<number>();

    const entries: RemoteRequestHistoryEntry[] = [];

    // 1) Eventos persistidos en `solicitudes_preregistro.eventos_historial`
    request.eventosHistorial.forEach((ev, idx) => {
      const evEpoch = parseEpoch(ev.fecha);
      let matchedResponsible: string | null = null;

      if (evEpoch !== null && matchingAuditLogs.length > 0) {
        let bestLog: AuditSecurityLog | null = null;
        let bestDiff = Number.POSITIVE_INFINITY;
        for (const log of matchingAuditLogs) {
          if (usedAuditIds.has(log.id)) continue;
          if (!actionFamilyMatches(ev.accion, log.accion)) continue;
          const logEpoch = parseEpoch(log.timestamp);
          if (logEpoch === null) continue;
          const diff = Math.abs(logEpoch - evEpoch);
          if (diff <= 120_000 && diff < bestDiff) {
            bestDiff = diff;
            bestLog = log;
          }
        }
        if (bestLog) {
          usedAuditIds.add(bestLog.id);
          const cleanActor = (bestLog.usuario || '').trim();
          if (cleanActor) matchedResponsible = cleanActor;
        }
      }

      // Asociar campos corregidos si corresponde a un evento de reenvío documental
      let camposCorregidos: readonly string[] | undefined;
      if (ev.accion.trim().toUpperCase() === 'CORRECCION_REENVIADA') {
        const corrIdx = request.historialCorrecciones.findIndex((c, ci) => {
          if (usedCorrectionIndexes.has(ci)) return false;
          const cEpoch = parseEpoch(c.fechaReenvio);
          if (evEpoch !== null && cEpoch !== null) {
            return Math.abs(cEpoch - evEpoch) <= 120_000;
          }
          return false;
        });
        if (corrIdx >= 0) {
          usedCorrectionIndexes.add(corrIdx);
          const corr = request.historialCorrecciones[corrIdx];
          if (Array.isArray(corr.camposCorregidos) && corr.camposCorregidos.length > 0) {
            camposCorregidos = corr.camposCorregidos;
          }
        }
      }

      entries.push({
        id: (ev.id || `evt-${idx}`).trim(),
        fecha: ev.fecha?.trim() || null,
        accion: (ev.accion || '').trim(),
        estadoAnterior: ev.estadoAnterior?.trim() || null,
        estadoPosterior: ev.estadoPosterior?.trim() || null,
        detalle: ev.detalle?.trim() || null,
        actorRol: ev.actorRol?.trim() || null,
        actorResponsable: matchedResponsible,
        source: 'EVENTO_SOLICITUD',
        ...(camposCorregidos ? { camposCorregidos } : {}),
      });
    });

    // 2) Entradas de `historial_correcciones` aún no representadas en `eventos_historial`
    request.historialCorrecciones.forEach((corr, ci) => {
      if (usedCorrectionIndexes.has(ci)) return;
      entries.push({
        id: (corr.id || `corr-${ci}`).trim(),
        fecha: corr.fechaReenvio?.trim() || null,
        accion: 'CORRECCION_REENVIADA',
        estadoAnterior: corr.estadoAnterior?.trim() || null,
        estadoPosterior: corr.estadoPosterior?.trim() || null,
        detalle: corr.observacionAtendida?.trim() || null,
        actorRol: 'ALUMNO',
        actorResponsable: null,
        source: 'CORRECCION_DOCUMENTAL',
        ...(Array.isArray(corr.camposCorregidos) && corr.camposCorregidos.length > 0
          ? { camposCorregidos: corr.camposCorregidos }
          : {}),
      });
    });

    // 3) Eventos adicionales de auditoría VENTANILLA vinculados al mismo folio/inscripción (p.ej. ENROLLMENT_CANCELLED)
    for (const log of matchingAuditLogs) {
      if (usedAuditIds.has(log.id)) continue;
      if (log.accion.trim().toUpperCase() === 'ENROLLMENT_CANCELLED' || entries.length === 0) {
        entries.push({
          id: `aud-${log.id}`,
          fecha: log.timestamp?.trim() || null,
          accion: (log.accion || '').trim(),
          estadoAnterior: log.accion.trim().toUpperCase() === 'ENROLLMENT_CANCELLED' ? 'INSCRITO' : null,
          estadoPosterior: log.accion.trim().toUpperCase() === 'ENROLLMENT_CANCELLED' ? 'CANCELADO' : null,
          detalle: (log.detalles || '').trim() || null,
          actorRol: (log.rol || '').trim() || null,
          actorResponsable: (log.usuario || '').trim() || null,
          source: 'AUDITORIA_VENTANILLA',
        });
      }
    }

    // Orden cronológico ascendente determinista (los registros sin fecha válida se ubican al final preservando orden original)
    const sorted = entries
      .map((entry, originalIndex) => ({ entry, originalIndex, epoch: parseEpoch(entry.fecha) }))
      .sort((a, b) => {
        if (a.epoch !== null && b.epoch !== null && a.epoch !== b.epoch) {
          return a.epoch - b.epoch;
        }
        if (a.epoch !== null && b.epoch === null) return -1;
        if (a.epoch === null && b.epoch !== null) return 1;
        return a.originalIndex - b.originalIndex;
      })
      .map((item) => item.entry);

    return {
      ok: true,
      data: {
        request,
        entries: sorted,
        scopedAuditAvailable,
      },
    };
  }
}

export const remotePreregistrationService = new RemotePreregistrationService();
