// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 3: REPOSITORIO REMOTO DE SOPORTE PREPARADO PARA FASE 17.4.3
// ============================================================================
// Resuelve: Bloque C (H-17.4.2-08..15), Sección 7 (Persistencia remota,
//           idempotencia, caché aislada por usuario y validación de importación).
// Permanece inactivo mientras getConfiguredAuthMode() === 'DEMO_ISOLATED'.
// ============================================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AuthSession,
  SupportCategory,
  SupportMessage,
  SupportStatusHistoryEntry,
  SupportTicket,
  SupportTicketStatus
} from '../types';
import { getLazySupabaseClient } from './supabaseClient';
import { getConfiguredAuthMode } from '../layer2_business/authModeConfig';
import { canExecuteRemoteProtectedOperation } from '../layer2_business/supabaseAuthAdapter';

export interface RemoteSupportResult<T> {
  ok: boolean;
  data?: T;
  errorKind?: 'UNAUTHORIZED' | 'NETWORK' | 'CONFLICT' | 'PERSISTENCE' | 'MODE_DISABLED';
  error?: string;
}

export interface RemoteCreateTicketPayload {
  category: SupportCategory;
  subject: string;
  description: string;
  relatedRequestId?: string;
  relatedEnrollmentId?: string;
  idempotencyKey: string;
}

export interface LocalTicketImportValidation {
  valid: boolean;
  errors: string[];
  sanitized?: {
    id: string;
    folio: string;
    category: SupportCategory;
    subject: string;
    description: string;
    createdAt: string;
    updatedAt: string;
    forcedStatus: 'REGISTRADA';
    strippedUnverifiedPersonalMessages: number;
    originalStatusWasNonInitial: boolean;
  };
}

interface MinimalRemoteClient {
  auth: {
    getSession: SupabaseClient['auth']['getSession'];
  };
  from: SupabaseClient['from'];
  rpc: SupabaseClient['rpc'];
}

const FOLIO_REGEX = /^SISAE-SOP-[0-9]{4}-[0-9]{6}$/;
const VALID_CATEGORIES: ReadonlySet<SupportCategory> = new Set([
  'PROBLEMAS_ACCESO',
  'INSCRIPCIONES_PRERREGISTRO',
  'PAGOS_DOCUMENTOS',
  'CURSOS_HORARIOS',
  'CALIFICACIONES_HISTORIAL',
  'PROBLEMAS_TECNICOS',
  'OTROS'
]);

const CACHE_PREFIX = 'sisae_celex_support_cache_';

export function generateSupportIdempotencyKey(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return `idem_${globalThis.crypto.randomUUID()}`;
  }
  return `idem_${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
}

/**
 * Caché local estrictamente aislada por usuario; nunca sustituye registros remotos más recientes.
 */
export function mergeRemoteWithUserCache(
  studentId: string,
  remoteTickets: SupportTicket[]
): SupportTicket[] {
  if (getConfiguredAuthMode() !== 'SUPABASE_AUTH') {
    return [];
  }
  const key = `${CACHE_PREFIX}${studentId}`;
  const sortedRemote = [...remoteTickets].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, JSON.stringify({
        studentId,
        syncedAt: new Date().toISOString(),
        tickets: sortedRemote
      }));
    }
  } catch {
    // Ignorar cuota de almacenamiento
  }

  return sortedRemote;
}

export function readUserSupportCache(studentId: string): SupportTicket[] | null {
  if (getConfiguredAuthMode() !== 'SUPABASE_AUTH') {
    return null;
  }
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(`${CACHE_PREFIX}${studentId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { studentId?: string; tickets?: SupportTicket[] };
    if (!parsed || parsed.studentId !== studentId || !Array.isArray(parsed.tickets)) {
      return null;
    }
    return parsed.tickets;
  } catch {
    return null;
  }
}

/**
 * Validación de reporte local (ej. SISAE-SOP-2026-491373) previo a importación autorizada (H-17.4.2-09, 14).
 * - Valida folio, categoría, longitudes y coherencia temporal (no fechas futuras, updatedAt >= createdAt).
 * - Nunca confía en estados administrativos ni mensajes con autoría PERSONAL del localStorage.
 * - NO elimina el registro local.
 */
export function validateLocalTicketForAuthorizedImport(
  ticket: SupportTicket,
  nowMs: number = Date.now()
): LocalTicketImportValidation {
  const errors: string[] = [];

  const cleanId = String(ticket.id || '').trim();
  const cleanFolio = String(ticket.folio || '').trim();
  const cleanSubject = String(ticket.subject || '').trim();
  const cleanDesc = String(ticket.description || '').trim();

  if (!cleanId) errors.push('El identificador del reporte es obligatorio.');
  if (!FOLIO_REGEX.test(cleanFolio)) errors.push('El folio no cumple el formato SISAE-SOP-AAAA-XXXXXX.');
  if (!VALID_CATEGORIES.has(ticket.category)) errors.push('La categoría del reporte no es válida.');
  if (cleanSubject.length < 5 || cleanSubject.length > 120) errors.push('El asunto está fuera de rango (5 a 120 caracteres).');
  if (cleanDesc.length < 20 || cleanDesc.length > 2000) errors.push('La descripción está fuera de rango (20 a 2000 caracteres).');

  const createdMs = Date.parse(ticket.createdAt);
  const updatedMs = Date.parse(ticket.updatedAt);
  const minEpoch = Date.parse('2025-01-01T00:00:00Z');
  const maxAllowedFutureMs = nowMs + 5 * 60 * 1000;

  if (Number.isNaN(createdMs)) {
    errors.push('La fecha de creación no es válida.');
  } else if (createdMs < minEpoch || createdMs > maxAllowedFutureMs) {
    errors.push('La fecha de creación está fuera del rango permitido o es futura.');
  }

  if (Number.isNaN(updatedMs)) {
    errors.push('La fecha de actualización no es válida.');
  } else {
    if (!Number.isNaN(createdMs) && updatedMs < createdMs) {
      errors.push('La fecha de actualización no puede ser anterior a la fecha de creación.');
    }
    if (updatedMs > maxAllowedFutureMs) {
      errors.push('La fecha de actualización no puede ser futura.');
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const personalMessagesCount = Array.isArray(ticket.messages)
    ? ticket.messages.filter((m) => m.authorRole === 'PERSONAL').length
    : 0;

  return {
    valid: true,
    errors: [],
    sanitized: {
      id: cleanId,
      folio: cleanFolio,
      category: ticket.category,
      subject: cleanSubject,
      description: cleanDesc,
      createdAt: new Date(createdMs).toISOString(),
      updatedAt: new Date(updatedMs).toISOString(),
      forcedStatus: 'REGISTRADA',
      strippedUnverifiedPersonalMessages: personalMessagesCount,
      originalStatusWasNonInitial: ticket.status !== 'REGISTRADA'
    }
  };
}

export const supportRemoteRepository = {
  async fetchStudentTicketsRemote(
    session: AuthSession | null,
    client?: MinimalRemoteClient | null
  ): Promise<RemoteSupportResult<SupportTicket[]>> {
    const mode = getConfiguredAuthMode();
    if (mode !== 'SUPABASE_AUTH') {
      return {
        ok: false,
        errorKind: 'MODE_DISABLED',
        error: 'La persistencia remota de soporte permanece desactivada fuera de modalidad SUPABASE_AUTH válida.'
      };
    }

    const activeClient = client ?? (getLazySupabaseClient() as unknown as MinimalRemoteClient | null);
    if (!activeClient) {
      return {
        ok: false,
        errorKind: 'MODE_DISABLED',
        error: 'Cliente Supabase no disponible bajo la configuración actual.'
      };
    }

    const allowed = await canExecuteRemoteProtectedOperation(session, activeClient, mode);
    if (!allowed || !session?.user || session.user.rol !== 'ALUMNO') {
      return {
        ok: false,
        errorKind: 'UNAUTHORIZED',
        error: 'Sesión remota no autorizada para consultar reportes.'
      };
    }

    try {
      const { data: ticketRows, error: ticketErr } = await activeClient
        .from('support_tickets')
        .select('id, folio, student_id, category, subject, description, status, related_request_id, related_enrollment_id, created_at, updated_at')
        .order('updated_at', { ascending: false });

      if (ticketErr) {
        return { ok: false, errorKind: 'PERSISTENCE', error: ticketErr.message };
      }

      const rows = (ticketRows || []) as Array<Record<string, unknown>>;
      const ids = rows.map((r) => String(r.id));

      const messagesByTicket = new Map<string, SupportMessage[]>();
      const historyByTicket = new Map<string, SupportStatusHistoryEntry[]>();

      if (ids.length > 0) {
        const [{ data: msgRows }, { data: histRows }] = await Promise.all([
          activeClient.from('support_messages').select('id, ticket_id, author_role, author_label, content, created_at').in('ticket_id', ids).order('created_at', { ascending: true }),
          activeClient.from('support_status_history').select('id, ticket_id, from_status, to_status, changed_at, note').in('ticket_id', ids).order('changed_at', { ascending: true })
        ]);

        for (const m of (msgRows || []) as Array<Record<string, unknown>>) {
          const tid = String(m.ticket_id);
          const list = messagesByTicket.get(tid) || [];
          list.push({
            id: String(m.id),
            authorRole: m.author_role === 'PERSONAL' ? 'PERSONAL' : 'ALUMNO',
            authorLabel: String(m.author_label || ''),
            content: String(m.content || ''),
            createdAt: String(m.created_at || '')
          });
          messagesByTicket.set(tid, list);
        }

        for (const h of (histRows || []) as Array<Record<string, unknown>>) {
          const tid = String(h.ticket_id);
          const list = historyByTicket.get(tid) || [];
          list.push({
            id: String(h.id),
            fromStatus: (h.from_status as SupportTicketStatus | null) ?? null,
            toStatus: h.to_status as SupportTicketStatus,
            changedAt: String(h.changed_at || ''),
            note: h.note ? String(h.note) : undefined
          });
          historyByTicket.set(tid, list);
        }
      }

      const mapped: SupportTicket[] = rows.map((r) => {
        const id = String(r.id);
        return {
          id,
          folio: String(r.folio),
          studentId: String(r.student_id),
          studentIdentifier: session.user!.identificador,
          studentName: session.user!.nombre,
          studentEmail: session.user!.correo,
          category: r.category as SupportCategory,
          subject: String(r.subject),
          description: String(r.description),
          relatedRequestId: r.related_request_id ? String(r.related_request_id) : undefined,
          relatedEnrollmentId: r.related_enrollment_id ? String(r.related_enrollment_id) : undefined,
          status: r.status as SupportTicketStatus,
          createdAt: String(r.created_at),
          updatedAt: String(r.updated_at),
          messages: messagesByTicket.get(id) || [],
          statusHistory: historyByTicket.get(id) || []
        };
      });

      const merged = mergeRemoteWithUserCache(session.user.id, mapped);
      return { ok: true, data: merged };
    } catch {
      return {
        ok: false,
        errorKind: 'NETWORK',
        error: 'Error de conexión al sincronizar tus reportes desde Supabase.'
      };
    }
  },

  async createSupportTicketRemote(
    session: AuthSession | null,
    payload: RemoteCreateTicketPayload,
    client?: MinimalRemoteClient | null
  ): Promise<RemoteSupportResult<SupportTicket>> {
    const mode = getConfiguredAuthMode();
    if (mode !== 'SUPABASE_AUTH') {
      return {
        ok: false,
        errorKind: 'MODE_DISABLED',
        error: 'La creación remota está desactivada fuera de modalidad SUPABASE_AUTH válida.'
      };
    }

    const activeClient = client ?? (getLazySupabaseClient() as unknown as MinimalRemoteClient | null);
    if (!activeClient) {
      return { ok: false, errorKind: 'MODE_DISABLED', error: 'Cliente Supabase no disponible.' };
    }

    const allowed = await canExecuteRemoteProtectedOperation(session, activeClient, mode);
    if (!allowed || !session?.user || session.user.rol !== 'ALUMNO') {
      return { ok: false, errorKind: 'UNAUTHORIZED', error: 'Sesión no autorizada para crear reportes.' };
    }

    if (!payload.idempotencyKey || payload.idempotencyKey.trim().length < 8) {
      return { ok: false, errorKind: 'PERSISTENCE', error: 'Clave de idempotencia obligatoria.' };
    }

    try {
      const { data, error } = await activeClient.rpc('create_support_ticket_atomic', {
        p_category: payload.category,
        p_subject: payload.subject.trim(),
        p_description: payload.description.trim(),
        p_idempotency_key: payload.idempotencyKey.trim(),
        p_related_request_id: payload.relatedRequestId || null,
        p_related_enrollment_id: payload.relatedEnrollmentId || null
      });

      if (error) {
        const isConflict = error.code === '23505' || String(error.message || '').toLowerCase().includes('conflicto');
        return {
          ok: false,
          errorKind: isConflict ? 'CONFLICT' : 'PERSISTENCE',
          error: error.message
        };
      }

      const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
      if (!row?.id || !row?.folio) {
        return {
          ok: false,
          errorKind: 'PERSISTENCE',
          error: 'No se recibió confirmación completa del reporte guardado.'
        };
      }

      return {
        ok: true,
        data: {
          id: String(row.id),
          folio: String(row.folio),
          studentId: String(row.student_id),
          studentIdentifier: session.user.identificador,
          studentName: session.user.nombre,
          studentEmail: session.user.correo,
          category: row.category as SupportCategory,
          subject: String(row.subject),
          description: String(row.description),
          relatedRequestId: row.related_request_id ? String(row.related_request_id) : undefined,
          relatedEnrollmentId: row.related_enrollment_id ? String(row.related_enrollment_id) : undefined,
          status: row.status as SupportTicketStatus,
          createdAt: String(row.created_at),
          updatedAt: String(row.updated_at),
          messages: [],
          statusHistory: []
        }
      };
    } catch {
      return {
        ok: false,
        errorKind: 'NETWORK',
        error: 'Error de conexión al registrar tu reporte. Conservamos el formulario para que puedas reintentar sin duplicar.'
      };
    }
  },

  async replySupportTicketRemote(
    session: AuthSession | null,
    ticketId: string,
    content: string,
    idempotencyKey: string,
    client?: MinimalRemoteClient | null
  ): Promise<RemoteSupportResult<{ id: string; status: SupportTicketStatus; updatedAt: string }>> {
    const mode = getConfiguredAuthMode();
    if (mode !== 'SUPABASE_AUTH') {
      return {
        ok: false,
        errorKind: 'MODE_DISABLED',
        error: 'La respuesta remota está desactivada fuera de modalidad SUPABASE_AUTH válida.'
      };
    }

    const activeClient = client ?? (getLazySupabaseClient() as unknown as MinimalRemoteClient | null);
    if (!activeClient) {
      return { ok: false, errorKind: 'MODE_DISABLED', error: 'Cliente Supabase no disponible.' };
    }

    const allowed = await canExecuteRemoteProtectedOperation(session, activeClient, mode);
    if (!allowed || !session?.user || session.user.rol !== 'ALUMNO') {
      return { ok: false, errorKind: 'UNAUTHORIZED', error: 'Sesión no autorizada para responder.' };
    }

    try {
      const { data, error } = await activeClient.rpc('reply_support_ticket_atomic', {
        p_ticket_id: ticketId,
        p_content: content.trim(),
        p_idempotency_key: idempotencyKey.trim()
      });

      if (error) {
        const isConflict = error.code === '23505';
        return { ok: false, errorKind: isConflict ? 'CONFLICT' : 'PERSISTENCE', error: error.message };
      }

      const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
      if (!row?.id) {
        return { ok: false, errorKind: 'PERSISTENCE', error: 'Sin confirmación remota de la respuesta.' };
      }

      return {
        ok: true,
        data: {
          id: String(row.id),
          status: row.status as SupportTicketStatus,
          updatedAt: String(row.updated_at)
        }
      };
    } catch {
      return { ok: false, errorKind: 'NETWORK', error: 'Error de conexión al enviar tu respuesta.' };
    }
  }
};
