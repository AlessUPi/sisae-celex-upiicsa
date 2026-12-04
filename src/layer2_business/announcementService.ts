// ============================================================================
// CAPA 2: LÓGICA DE NEGOCIO - DIFUSIÓN Y ANUNCIOS (ANNOUNCEMENT SERVICE)
// ============================================================================
// Centraliza la difusión de convocatorias culturales, eventos y avisos urgentes
// para combatir la desinformación en la comunidad de la UPIICSA.

import { dbRepository } from '../layer3_data/dbRepository';
import { layerLogger } from './layerLogger';
import { authorizeLocalOperation, type AuthorizationOptions } from './adminAuthorizationPolicy';
import type { Announcement, AnnouncementPriority, AuditSecurityLog } from '../types';

class AnnouncementService {
  public getAllAnnouncements(): Announcement[] {
    const list = dbRepository.getAnnouncements();
    // Ordenar: primero fijados, luego urgentes/convocatorias, luego por fecha más reciente
    return [...list].sort((a, b) => {
      if (a.fijado && !b.fijado) return -1;
      if (!a.fijado && b.fijado) return 1;
      return new Date(b.fechaPublicacion).getTime() - new Date(a.fechaPublicacion).getTime();
    });
  }

  public getActiveAnnouncements(): Announcement[] {
    return this.getAllAnnouncements().filter(a => a.activa);
  }

  public getUrgentAnnouncements(): Announcement[] {
    return this.getActiveAnnouncements().filter(a => a.prioridad === 'URGENTE');
  }

  public createOrUpdateAnnouncement(
    data: Partial<Announcement>,
    options?: AuthorizationOptions
  ): {
    success: boolean;
    code?: string;
    message: string;
    announcement?: Announcement;
  } {
    const auth = authorizeLocalOperation('ANNOUNCEMENTS_WRITE', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    if (!data.titulo || data.titulo.trim().length < 5) {
      return { success: false, message: 'El título del comunicado debe tener al menos 5 caracteres.' };
    }
    if (!data.contenido || data.contenido.trim().length < 10) {
      return { success: false, message: 'El contenido del aviso debe estar redactado con mayor detalle.' };
    }

    const existingList = dbRepository.getAnnouncements();
    const existingIndex = data.id ? existingList.findIndex((a) => a.id === data.id) : -1;
    const isNew = existingIndex < 0;

    const ann: Announcement = {
      id: data.id || 'ann-' + Date.now(),
      titulo: data.titulo.trim(),
      resumen: data.resumen ? data.resumen.trim() : data.titulo.trim(),
      contenido: data.contenido.trim(),
      prioridad: (data.prioridad as AnnouncementPriority) || 'GENERAL',
      autor: data.autor ? data.autor.trim() : auth.actor.nombre,
      fechaPublicacion: data.fechaPublicacion || new Date().toISOString().split('T')[0],
      imagenUrl: data.imagenUrl || '',
      activa: data.activa !== undefined ? data.activa : true,
      fijado: data.fijado !== undefined ? data.fijado : false
    };

    const nextAnnouncements = [...existingList];
    if (isNew) {
      nextAnnouncements.unshift(ann);
    } else {
      nextAnnouncements[existingIndex] = ann;
    }

    const auditEntry: AuditSecurityLog = {
      id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString().replace('T', ' ').substring(0, 19),
      usuario: `${auth.actor.nombre} (${auth.actor.id})`,
      rol: auth.actor.rol,
      accion: isNew ? 'CREAR_ANUNCIO' : 'ACTUALIZAR_ANUNCIO',
      ipOrigen: 'LOCAL_DEMO_SIN_IP',
      detalles: `${isNew ? 'Publicado' : 'Actualizado'} comunicado "${ann.titulo}" (${ann.id}).`,
      modulo: 'CELEX',
      nivelSeguridad: 'INFO',
      actorId: auth.actor.id,
      entidad: 'Announcement',
      entidadId: ann.id,
      estadoPosterior: ann.activa ? 'ACTIVO' : 'INACTIVO',
      resultado: 'PERMITIDO',
      origenEntorno: 'DEMO_ISOLATED_LOCAL',
    };

    try {
      dbRepository.commitCoherentBatch({
        announcements: nextAnnouncements,
        auditLogs: [auditEntry, ...dbRepository.getAuditLogs()],
      });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error de persistencia local al guardar el comunicado.',
      };
    }

    layerLogger.addLog(
      'CAPA_2_NEGOCIO',
      'ANNOUNCEMENT_PUBLISHED',
      `Comunicado oficial listo para difusión en el portal: ${ann.titulo}`,
      { id: ann.id }
    );

    return {
      success: true,
      message: isNew ? '¡Comunicado oficial publicado con éxito!' : '¡Aviso actualizado correctamente!',
      announcement: ann
    };
  }

  public deleteAnnouncement(
    id: string,
    options?: AuthorizationOptions
  ): { success: boolean; code?: string; message: string } {
    const auth = authorizeLocalOperation('ANNOUNCEMENTS_DEACTIVATE', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const existingList = dbRepository.getAnnouncements();
    const index = existingList.findIndex((a) => a.id === id);
    if (index < 0) {
      return { success: false, code: 'ANNOUNCEMENT_NOT_FOUND', message: 'Comunicado no encontrado.' };
    }

    const target = existingList[index];
    const nextAnnouncements = [...existingList];
    nextAnnouncements[index] = { ...target, activa: false, fijado: false };

    const auditEntry: AuditSecurityLog = {
      id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString().replace('T', ' ').substring(0, 19),
      usuario: `${auth.actor.nombre} (${auth.actor.id})`,
      rol: auth.actor.rol,
      accion: 'DESACTIVAR_ANUNCIO',
      ipOrigen: 'LOCAL_DEMO_SIN_IP',
      detalles: `Desactivado lógicamente comunicado "${target.titulo}" (${target.id}).`,
      modulo: 'CELEX',
      nivelSeguridad: 'WARNING',
      actorId: auth.actor.id,
      entidad: 'Announcement',
      entidadId: target.id,
      estadoAnterior: target.activa ? 'ACTIVO' : 'INACTIVO',
      estadoPosterior: 'INACTIVO',
      resultado: 'PERMITIDO',
      origenEntorno: 'DEMO_ISOLATED_LOCAL',
    };

    try {
      dbRepository.commitCoherentBatch({
        announcements: nextAnnouncements,
        auditLogs: [auditEntry, ...dbRepository.getAuditLogs()],
      });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error de persistencia local al retirar el comunicado.',
      };
    }

    return { success: true, message: 'Comunicado desactivado lógicamente de la cartelera.' };
  }
}

export const announcementService = new AnnouncementService();
