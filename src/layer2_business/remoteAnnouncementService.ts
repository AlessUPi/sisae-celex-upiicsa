// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 2: SERVICIO REMOTO DE ANUNCIOS Y COMUNICADOS (FASE P1.5A)
// ============================================================================
// - Administra anuncios exclusivamente para `COORDINADOR` y `ADMIN`.
// - Expone cartelera pública (sin autenticación, preservando INC-PROD-001) y
//   cartelera interna segmentada por rol para los 5 roles activos.
// - Valida fechas (America/Mexico_City), rangos de vigencia, audiencias y
//   longitudes antes de invocar las RPCs atómicas de Migración 12.
// - Sin `localStorage`, sin cachés compartidos entre cuentas y sin fallback
//   hacia `DEMO_ISOLATED`.
// ============================================================================

import type { Announcement, AnnouncementPriority, AuditSecurityLog, AuthSession, UserRole } from '../types';
import {
  remoteAnnouncementRepository,
  toPublicAnnouncement,
  type AnnouncementAudienceToken,
  type AnnouncementEffectiveStatus,
  type PublicAnnouncementQueryOptions,
  type RemoteAnnouncementErrorCode,
  type RemoteAnnouncementRecord,
  type RemoteAnnouncementRepository,
} from '../layer3_data/remoteAnnouncementRepository';

export type {
  AnnouncementAudienceToken,
  AnnouncementEffectiveStatus,
  PublicAnnouncementQueryOptions,
  RemoteAnnouncementErrorCode,
  RemoteAnnouncementRecord,
};

export type RemoteAnnouncementServiceResult<T> =
  | { readonly ok: true; readonly data: T; readonly message?: string }
  | { readonly ok: false; readonly code: RemoteAnnouncementErrorCode; readonly error: string };

export interface RemoteAnnouncementsAdminSnapshot {
  readonly announcements: RemoteAnnouncementRecord[];
  readonly auditEvents: AuditSecurityLog[];
  readonly serverDateMx: string;
  readonly counts: {
    readonly total: number;
    readonly published: number;
    readonly scheduled: number;
    readonly drafts: number;
    readonly expired: number;
    readonly inactive: number;
  };
}

export interface SaveRemoteAnnouncementInput {
  readonly id?: string | null;
  readonly expectedVersion?: number | null;
  readonly titulo: string;
  readonly resumen: string;
  readonly contenido: string;
  readonly categoria: AnnouncementPriority;
  readonly audienciaRoles: AnnouncementAudienceToken[];
  readonly estado: 'BORRADOR' | 'PUBLICADO';
  readonly vigenteDesde?: string | null;
  readonly vigenteHasta?: string | null;
  readonly fijado?: boolean;
  readonly fechaPublicacion?: string | null;
  readonly idempotencyKey?: string | null;
}

export const ANNOUNCEMENT_AUDIENCE_OPTIONS: ReadonlyArray<{
  readonly token: AnnouncementAudienceToken;
  readonly label: string;
  readonly shortLabel: string;
}> = [
  { token: 'PUBLICO', label: 'Público general (cartelera pública)', shortLabel: 'Público' },
  { token: 'ALUMNO', label: 'Alumnos CELEX', shortLabel: 'Alumnos' },
  { token: 'DOCENTE', label: 'Planta docente', shortLabel: 'Docentes' },
  { token: 'COORDINADOR', label: 'Coordinación CELEX', shortLabel: 'Coordinación' },
  { token: 'ADMINISTRATIVO', label: 'Ventanilla / Administrativo', shortLabel: 'Administrativo' },
  { token: 'ADMIN', label: 'Administración del sistema', shortLabel: 'Admin' },
] as const;

export const ANNOUNCEMENT_CATEGORY_OPTIONS: ReadonlyArray<{
  readonly value: AnnouncementPriority;
  readonly label: string;
}> = [
  { value: 'CONVOCATORIA', label: 'Convocatoria' },
  { value: 'URGENTE', label: 'Urgente' },
  { value: 'EVENTO', label: 'Evento' },
  { value: 'GENERAL', label: 'General' },
] as const;

const VALID_AUDIENCE_SET = new Set<string>(ANNOUNCEMENT_AUDIENCE_OPTIONS.map((o) => o.token));
const VALID_CATEGORY_SET = new Set<string>(['URGENTE', 'CONVOCATORIA', 'EVENTO', 'GENERAL']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function formatMexicoCityIsoDate(now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Mexico_City',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value ?? '';
    const m = parts.find((p) => p.type === 'month')?.value ?? '';
    const d = parts.find((p) => p.type === 'day')?.value ?? '';
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback ISO UTC-6 aproximado solo si Intl falla
  }
  return now.toISOString().slice(0, 10);
}

export function isValidIsoCalendarDate(value: string | null | undefined): boolean {
  if (!value) return false;
  const clean = value.trim();
  if (!ISO_DATE_RE.test(clean)) return false;
  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function computeEffectiveAnnouncementStatus(
  record: Pick<RemoteAnnouncementRecord, 'estado' | 'activo' | 'vigenteDesde' | 'vigenteHasta'>,
  todayMx: string = formatMexicoCityIsoDate()
): AnnouncementEffectiveStatus {
  if (record.estado === 'BORRADOR') return 'BORRADOR';
  if (record.estado === 'INACTIVO' || !record.activo) return 'INACTIVO';
  if (record.vigenteDesde && record.vigenteDesde > todayMx) return 'PROGRAMADO';
  if (record.vigenteHasta && record.vigenteHasta < todayMx) return 'VENCIDO';
  return 'PUBLICADO';
}

export function sortAnnouncementsDeterministically<
  T extends Pick<RemoteAnnouncementRecord, 'fijado' | 'fechaPublicacion' | 'id'>,
>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    if (a.fijado !== b.fijado) return a.fijado ? -1 : 1;
    const dateCmp = (b.fechaPublicacion || '').localeCompare(a.fechaPublicacion || '');
    if (dateCmp !== 0) return dateCmp;
    return (a.id || '').localeCompare(b.id || '');
  });
}

export interface AnnouncementAllowedActions {
  readonly canEdit: boolean;
  readonly canTogglePin: boolean;
  readonly canDeactivate: boolean;
  readonly canReactivate: boolean;
}

/**
 * Matriz autoritativa de acciones por estado efectivo del anuncio (OBS-ANU-002):
 * - BORRADOR: solo Editar (publicación o programación desde el editor; jamás Reactivar).
 * - PROGRAMADO: Editar, Fijar/Desfijar, Desactivar.
 * - PUBLICADO: Editar, Fijar/Desfijar, Desactivar.
 * - INACTIVO: Editar, Reactivar (exclusivo de anuncios previamente desactivados).
 * - VENCIDO: Editar (p. ej. ampliar vigencia), Desactivar (archivar lógicamente); no fijar ni reactivar.
 */
export function getAnnouncementAllowedActions(
  item: Pick<RemoteAnnouncementRecord, 'estado' | 'activo' | 'estadoEfectivo'>
): AnnouncementAllowedActions {
  const isInactive = item.estado === 'INACTIVO' || item.estadoEfectivo === 'INACTIVO';
  const isDraft = item.estado === 'BORRADOR' || item.estadoEfectivo === 'BORRADOR';
  const isExpired = item.estadoEfectivo === 'VENCIDO';
  const isPublishedOrScheduled =
    item.estado === 'PUBLICADO' &&
    item.activo &&
    (item.estadoEfectivo === 'PUBLICADO' || item.estadoEfectivo === 'PROGRAMADO');

  return {
    canEdit: true,
    canTogglePin: isPublishedOrScheduled,
    canDeactivate: !isDraft && !isInactive && item.activo && (isPublishedOrScheduled || isExpired),
    canReactivate: isInactive && !item.activo,
  };
}

export function generateAnnouncementIdempotencyKey(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return `ann_idem_${globalThis.crypto.randomUUID()}`;
  }
  return `ann_idem_${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
}

export function getAudienceLabel(token: AnnouncementAudienceToken): string {
  return ANNOUNCEMENT_AUDIENCE_OPTIONS.find((o) => o.token === token)?.shortLabel ?? token;
}

export function canRoleManageRemoteAnnouncements(role: UserRole | undefined | null): boolean {
  return role === 'COORDINADOR' || role === 'ADMIN';
}

export function validateAnnouncementInput(
  input: SaveRemoteAnnouncementInput,
  todayMx: string = formatMexicoCityIsoDate()
): { readonly ok: true } | { readonly ok: false; readonly error: string } {
  const titulo = String(input.titulo ?? '').trim();
  const resumen = String(input.resumen ?? '').trim();
  const contenido = String(input.contenido ?? '').trim();

  if (titulo.length < 3 || titulo.length > 180) {
    return { ok: false, error: 'El título del anuncio debe tener entre 3 y 180 caracteres.' };
  }
  if (resumen.length < 3 || resumen.length > 500) {
    return { ok: false, error: 'El resumen del anuncio debe tener entre 3 y 500 caracteres.' };
  }
  if (contenido.length < 10 || contenido.length > 6000) {
    return { ok: false, error: 'El contenido del anuncio debe tener entre 10 y 6000 caracteres.' };
  }
  if (!VALID_CATEGORY_SET.has(String(input.categoria ?? '').toUpperCase())) {
    return { ok: false, error: 'Selecciona una categoría de anuncio válida.' };
  }
  if (input.estado !== 'BORRADOR' && input.estado !== 'PUBLICADO') {
    return { ok: false, error: 'Estado de guardado no válido.' };
  }

  const audiences = Array.isArray(input.audienciaRoles) ? input.audienciaRoles : [];
  if (audiences.length === 0 || audiences.some((a) => !VALID_AUDIENCE_SET.has(a))) {
    return { ok: false, error: 'Selecciona al menos una audiencia válida para el anuncio.' };
  }

  const desde = input.vigenteDesde ? input.vigenteDesde.trim() : null;
  const hasta = input.vigenteHasta ? input.vigenteHasta.trim() : null;
  const fechaPub = input.fechaPublicacion ? input.fechaPublicacion.trim() : null;

  if (desde && !isValidIsoCalendarDate(desde)) {
    return { ok: false, error: 'La fecha de inicio de vigencia no es válida (formato AAAA-MM-DD).' };
  }
  if (hasta && !isValidIsoCalendarDate(hasta)) {
    return { ok: false, error: 'La fecha de fin de vigencia no es válida (formato AAAA-MM-DD).' };
  }
  if (fechaPub && !isValidIsoCalendarDate(fechaPub)) {
    return { ok: false, error: 'La fecha de publicación no es válida (formato AAAA-MM-DD).' };
  }
  if (desde && hasta && hasta < desde) {
    return { ok: false, error: 'Rango de vigencia inválido: la fecha de fin no puede ser anterior al inicio.' };
  }
  if (input.estado === 'PUBLICADO' && hasta && hasta < todayMx) {
    return {
      ok: false,
      error: `No puedes publicar un anuncio cuya vigencia venció el ${hasta}. Ajusta la fecha de fin o guárdalo como borrador.`,
    };
  }
  if (input.id && (!Number.isInteger(input.expectedVersion) || (input.expectedVersion ?? 0) < 1)) {
    return { ok: false, error: 'Se requiere la versión vigente del anuncio para editarlo con seguridad.' };
  }

  return { ok: true };
}

export class RemoteAnnouncementService {
  private readonly repo: RemoteAnnouncementRepository;
  private readonly listeners = new Set<() => void>();

  constructor(repo: RemoteAnnouncementRepository = remoteAnnouncementRepository) {
    this.repo = repo;
  }

  public subscribeAnnouncementChanges(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitAnnouncementChange(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Un observador defectuoso no debe interrumpir al resto
      }
    }
  }

  private assertRemoteSession(
    session: AuthSession | null | undefined,
    allowedRoles?: readonly UserRole[],
    deniedMsg = 'No cuentas con autorización para esta operación de anuncios.'
  ): RemoteAnnouncementServiceResult<true> {
    if (!session || !session.isAuthenticated || session.authMode !== 'SUPABASE_AUTH' || !session.user) {
      return {
        ok: false,
        code: 'NO_ACTIVE_REMOTE_SESSION',
        error: 'Se requiere una sesión activa en Supabase Auth.',
      };
    }
    if (allowedRoles && !allowedRoles.includes(session.user.rol)) {
      return {
        ok: false,
        code: 'ACCESS_DENIED',
        error: deniedMsg,
      };
    }
    return { ok: true, data: true };
  }

  // Cartelera pública sin autenticación (preserva INC-PROD-001)
  public async listPublicAnnouncements(
    options?: PublicAnnouncementQueryOptions
  ): Promise<RemoteAnnouncementServiceResult<Announcement[]>> {
    const res = await this.repo.listPublicAnnouncements(options);
    if (!res.ok) return res;
    const ordered = sortAnnouncementsDeterministically(res.data).map(toPublicAnnouncement);
    return { ok: true, data: ordered };
  }

  // Cartelera interna segmentada por rol del usuario autenticado (5 roles)
  public async listMySegmentedAnnouncements(
    session: AuthSession
  ): Promise<RemoteAnnouncementServiceResult<RemoteAnnouncementRecord[]>> {
    const auth = this.assertRemoteSession(session);
    if (!auth.ok) return auth;

    const res = await this.repo.listMySegmentedAnnouncements();
    if (!res.ok) return res;
    return { ok: true, data: sortAnnouncementsDeterministically(res.data) };
  }

  // Panel administrativo completo (COORDINADOR / ADMIN)
  public async loadAdminSnapshot(
    session: AuthSession
  ): Promise<RemoteAnnouncementServiceResult<RemoteAnnouncementsAdminSnapshot>> {
    const auth = this.assertRemoteSession(
      session,
      ['COORDINADOR', 'ADMIN'],
      'Acceso denegado: la administración de anuncios está reservada a COORDINADOR y ADMIN.'
    );
    if (!auth.ok) return auth;

    const [listRes, auditRes] = await Promise.all([
      this.repo.listAdminAnnouncements(),
      this.repo.listAnnouncementAuditHistory(40),
    ]);

    if (!listRes.ok) return listRes;

    const items = listRes.data;
    const serverDateMx = items[0]?.serverDateMx || formatMexicoCityIsoDate();
    const counts = {
      total: items.length,
      published: items.filter((a) => a.estadoEfectivo === 'PUBLICADO').length,
      scheduled: items.filter((a) => a.estadoEfectivo === 'PROGRAMADO').length,
      drafts: items.filter((a) => a.estadoEfectivo === 'BORRADOR').length,
      expired: items.filter((a) => a.estadoEfectivo === 'VENCIDO').length,
      inactive: items.filter((a) => a.estadoEfectivo === 'INACTIVO').length,
    };

    return {
      ok: true,
      data: {
        announcements: items,
        auditEvents: auditRes.ok ? auditRes.data : [],
        serverDateMx,
        counts,
      },
    };
  }

  public async saveAnnouncement(
    session: AuthSession,
    input: SaveRemoteAnnouncementInput
  ): Promise<RemoteAnnouncementServiceResult<RemoteAnnouncementRecord>> {
    const auth = this.assertRemoteSession(
      session,
      ['COORDINADOR', 'ADMIN'],
      'Acceso denegado: solo COORDINADOR y ADMIN pueden crear o editar anuncios.'
    );
    if (!auth.ok) return auth;

    const check = validateAnnouncementInput(input);
    if (!check.ok) {
      return { ok: false, code: 'VALIDATION_ERROR', error: check.error };
    }

    const res = await this.repo.saveAnnouncementAtomic({
      id: input.id ?? null,
      expectedVersion: input.id ? (input.expectedVersion ?? null) : 0,
      titulo: input.titulo.trim(),
      resumen: input.resumen.trim(),
      contenido: input.contenido.trim(),
      categoria: input.categoria,
      audienciaRoles: input.audienciaRoles,
      estado: input.estado,
      vigenteDesde: input.vigenteDesde ? input.vigenteDesde.trim() : null,
      vigenteHasta: input.vigenteHasta ? input.vigenteHasta.trim() : null,
      fijado: input.estado === 'PUBLICADO' ? input.fijado === true : false,
      fechaPublicacion: input.fechaPublicacion ? input.fechaPublicacion.trim() : null,
      idempotencyKey: input.id ? null : (input.idempotencyKey ?? generateAnnouncementIdempotencyKey()),
    });

    if (!res.ok) return res;
    this.emitAnnouncementChange();

    const eff = res.data.estadoEfectivo;
    const message =
      eff === 'BORRADOR'
        ? 'Borrador guardado en Supabase.'
        : eff === 'PROGRAMADO'
          ? `Anuncio programado para iniciar el ${res.data.vigenteDesde}.`
          : input.id
            ? 'Anuncio actualizado correctamente.'
            : 'Anuncio publicado correctamente.';

    return { ok: true, data: res.data, message };
  }

  public async togglePinAnnouncement(
    session: AuthSession,
    announcement: RemoteAnnouncementRecord,
    nextPinned: boolean
  ): Promise<RemoteAnnouncementServiceResult<RemoteAnnouncementRecord>> {
    if (announcement.estado !== 'PUBLICADO' || !announcement.activo) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'Solo es posible fijar anuncios publicados o programados activos.',
      };
    }
    return this.saveAnnouncement(session, {
      id: announcement.id,
      expectedVersion: announcement.version,
      titulo: announcement.titulo,
      resumen: announcement.resumen,
      contenido: announcement.contenido,
      categoria: announcement.categoria,
      audienciaRoles: announcement.audienciaRoles,
      estado: 'PUBLICADO',
      vigenteDesde: announcement.vigenteDesde,
      vigenteHasta: announcement.vigenteHasta,
      fijado: nextPinned,
      fechaPublicacion: announcement.fechaPublicacion,
    });
  }

  public async setAnnouncementActive(
    session: AuthSession,
    announcement: RemoteAnnouncementRecord,
    active: boolean,
    reason?: string
  ): Promise<RemoteAnnouncementServiceResult<RemoteAnnouncementRecord>> {
    const auth = this.assertRemoteSession(
      session,
      ['COORDINADOR', 'ADMIN'],
      'Acceso denegado: solo COORDINADOR y ADMIN pueden desactivar o reactivar anuncios.'
    );
    if (!auth.ok) return auth;

    const actions = getAnnouncementAllowedActions(announcement);
    if (active && !actions.canReactivate) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error:
          announcement.estado === 'BORRADOR'
            ? 'Un borrador no puede reactivarse; edítalo y selecciona Publicar o Programar.'
            : 'Solo es posible reactivar anuncios previamente desactivados (estado Inactivo).',
      };
    }
    if (!active && !actions.canDeactivate) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error:
          announcement.estado === 'BORRADOR'
            ? 'Un borrador no está activo y no requiere desactivación.'
            : 'El anuncio ya se encuentra desactivado.',
      };
    }

    const res = await this.repo.setAnnouncementActiveAtomic({
      id: announcement.id,
      active,
      expectedVersion: announcement.version,
      reason: reason?.trim() || null,
    });

    if (!res.ok) return res;
    this.emitAnnouncementChange();
    return {
      ok: true,
      data: res.data,
      message: active
        ? res.data.estadoEfectivo === 'PROGRAMADO'
          ? `Anuncio reactivado en modalidad programada (${res.data.vigenteDesde}).`
          : 'Anuncio reactivado y visible en cartelera.'
        : 'Anuncio desactivado lógicamente (conservado en historial).',
    };
  }
}

export const remoteAnnouncementService = new RemoteAnnouncementService();
