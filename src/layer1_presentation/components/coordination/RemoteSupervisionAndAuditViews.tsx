// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 1: SUPERVISIÓN REMOTA DE INSCRITOS (COORDINADOR/ADMIN) Y BITÁCORA
// GENERAL DE AUDITORÍA EXCLUSIVA DE ADMIN (FASE P1.4B — SUPABASE_AUTH)
// ============================================================================
// - Estrictamente de SOLO LECTURA: JAMÁS ejecuta acciones de Ventanilla
//   (reservadas en exclusiva al rol `ADMINISTRATIVO`).
// - `COORDINADOR`: consulta inscritos por grupo y diagnóstico de ocupación;
//   JAMÁS accede a documentos privados en Storage ni a la bitácora general.
// - `ADMIN`: consulta supervisión general y bitácora completa de auditoría
//   (`public.bitacora_auditoria_udi`, política RLS `p_auditoria_select_admin_only`).
// ============================================================================

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, ShieldAlert, ShieldCheck, Users } from 'lucide-react';
import type { AuthSession } from '../../../types';
import {
  remotePreregistrationService,
  type RemotePreregistrationService,
  type RemoteVentanillaSnapshot,
} from '../../../layer2_business/remotePreregistrationService';
import { EmptyState, SectionHeader, StatCard, StatusBadge } from '../teacher/teacherUi';
import { formatEnrollmentStatusLabel } from '../../../utils/preregistrationLabels';

export interface RemoteSupervisionAndAuditViewsProps {
  session: AuthSession;
  mode: 'alumnos' | 'reportes';
  service?: RemotePreregistrationService;
}

export const RemoteSupervisionAndAuditViews: React.FC<RemoteSupervisionAndAuditViewsProps> = ({
  session,
  mode,
  service = remotePreregistrationService,
}) => {
  const role = session.user?.rol;
  const isAdmin = role === 'ADMIN';
  const isAuthorized =
    session.isAuthenticated &&
    session.authMode === 'SUPABASE_AUTH' &&
    session.user !== null &&
    (mode === 'alumnos' ? role === 'COORDINADOR' || role === 'ADMIN' : role === 'ADMIN');

  const [snapshot, setSnapshot] = useState<RemoteVentanillaSnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [groupFilter, setGroupFilter] = useState<string>('TODOS');
  const [auditSearch, setAuditSearch] = useState<string>('');

  const loadData = useCallback(async () => {
    if (!isAuthorized) return;
    setLoading(true);
    setError(null);
    const res = await service.loadVentanillaSnapshot(session);
    if (!res.ok) {
      setError(res.error);
      setLoading(false);
      return;
    }
    setSnapshot(res.data);
    setLoading(false);
  }, [isAuthorized, service, session]);

  useEffect(() => {
    if (!isAuthorized) return;
    void loadData();
    return service.subscribeChanges(() => {
      void loadData();
    });
  }, [isAuthorized, loadData, service]);

  const groupOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of snapshot?.diagnostics ?? []) {
      map.set(d.cursoId, `${d.codigoGrupo} · ${d.idioma}`);
    }
    for (const e of snapshot?.enrollments ?? []) {
      if (!map.has(e.actividadId)) {
        map.set(e.actividadId, `${e.grupo} · ${e.idioma}`);
      }
    }
    return Array.from(map.entries());
  }, [snapshot]);

  if (!isAuthorized) {
    return (
      <div
        role="alert"
        data-testid={`remote-supervision-denied-${mode}`}
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '2rem',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '0.65rem',
        }}
      >
        <ShieldAlert size={32} color="var(--ipn-guinda)" />
        <h3 style={{ margin: 0, color: 'var(--header-title-color)' }}>
          {mode === 'reportes'
            ? 'Bitácora general exclusiva del rol ADMIN'
            : 'Supervisión restringida a Coordinación / Administración'}
        </h3>
        <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)', maxWidth: '520px' }}>
          {mode === 'reportes'
            ? 'La lectura directa de public.bitacora_auditoria_udi está reservada exclusivamente al perfil ADMIN.'
            : 'Se requiere una sesión remota autorizada en Supabase Auth.'}
        </p>
      </div>
    );
  }

  if (mode === 'alumnos') {
    const enrollments = (snapshot?.enrollments ?? []).filter(
      (e) => groupFilter === 'TODOS' || e.actividadId === groupFilter
    );
    const diagnostics = snapshot?.diagnostics ?? [];

    return (
      <div data-testid="remote-coordination-students" style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
        <SectionHeader
          title="Seguimiento académico de inscritos y ocupación"
          subtitle={`Consulta de solo lectura para ${role} · Sin acciones operativas de Ventanilla ni acceso documental en Storage.`}
          action={
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadData()} disabled={loading}>
              <RefreshCw size={14} /> Actualizar
            </button>
          }
        />

        {error && <div role="alert" style={{ color: 'var(--color-danger)' }}>{error}</div>}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))', gap: '0.8rem' }}>
          <StatCard label="Inscripciones activas" value={snapshot?.counts.activeEnrollments ?? 0} tone="success" />
          <StatCard label="Reservas aprobadas" value={snapshot?.counts.approvedWaitingConfirm ?? 0} tone="oro" />
          <StatCard label="Solicitudes en revisión" value={snapshot?.counts.pendingReview ?? 0} />
        </div>

        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.85rem', display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center' }}>
          <Users size={16} color="var(--portal-icon-color)" />
          <label htmlFor="coord-students-group-filter" style={{ fontSize: '0.82rem', fontWeight: 700 }}>
            Filtrar por grupo:
          </label>
          <select
            id="coord-students-group-filter"
            className="input-field"
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            style={{ minWidth: '220px' }}
          >
            <option value="TODOS">Todos los grupos ({snapshot?.enrollments.length ?? 0} registros)</option>
            {groupOptions.map(([cid, label]) => (
              <option key={cid} value={cid}>{label}</option>
            ))}
          </select>
        </div>

        {loading ? (
          <div role="status" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
            Cargando inscritos desde Supabase…
          </div>
        ) : enrollments.length === 0 ? (
          <EmptyState title="Sin alumnos inscritos para el filtro actual" description="No existen registros en inscripciones_acreditadas para este grupo." />
        ) : (
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
                  <th style={{ padding: '0.6rem 0.75rem' }}>Folio</th>
                  <th style={{ padding: '0.6rem 0.75rem' }}>Alumno</th>
                  <th style={{ padding: '0.6rem 0.75rem' }}>Grupo</th>
                  <th style={{ padding: '0.6rem 0.75rem' }}>Idioma</th>
                  <th style={{ padding: '0.6rem 0.75rem' }}>Docente</th>
                  <th style={{ padding: '0.6rem 0.75rem' }}>Estado</th>
                </tr>
              </thead>
              <tbody>
                {enrollments.map((e) => (
                  <tr key={e.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                    <td style={{ padding: '0.6rem 0.75rem' }}><code>{e.folio}</code></td>
                    <td style={{ padding: '0.6rem 0.75rem', fontWeight: 700 }}>{e.alumnoNombre}</td>
                    <td style={{ padding: '0.6rem 0.75rem' }}>{e.grupo}</td>
                    <td style={{ padding: '0.6rem 0.75rem' }}>{e.idioma}</td>
                    <td style={{ padding: '0.6rem 0.75rem' }}>{e.profesorNombre}</td>
                    <td style={{ padding: '0.6rem 0.75rem' }}>
                      <StatusBadge label={formatEnrollmentStatusLabel(e.estado)} tone={e.estado === 'CANCELADO' ? 'danger' : 'success'} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {diagnostics.length > 0 && (
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1rem' }}>
            <h3 style={{ margin: '0 0 0.65rem 0', fontSize: '0.92rem', color: 'var(--header-title-color)' }}>
              Ocupación y reservas vigentes por grupo
            </h3>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
                    <th style={{ padding: '0.45rem' }}>Grupo</th>
                    <th style={{ padding: '0.45rem' }}>Periodo</th>
                    <th style={{ padding: '0.45rem' }}>Cupo máx.</th>
                    <th style={{ padding: '0.45rem' }}>Ocupado</th>
                    <th style={{ padding: '0.45rem' }}>Inscritos efectivos</th>
                    <th style={{ padding: '0.45rem' }}>Reservas</th>
                  </tr>
                </thead>
                <tbody>
                  {diagnostics.map((d) => (
                    <tr key={d.cursoId} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.45rem', fontWeight: 700 }}>{d.codigoGrupo} · {d.idioma}</td>
                      <td style={{ padding: '0.45rem' }}>{d.semestrePeriodo}</td>
                      <td style={{ padding: '0.45rem' }}>{d.cupoMaximo}</td>
                      <td style={{ padding: '0.45rem', fontWeight: 700 }}>{d.cupoOcupadoAlmacenado}</td>
                      <td style={{ padding: '0.45rem' }}>{d.inscripcionesEfectivas}</td>
                      <td style={{ padding: '0.45rem' }}>{d.reservasAprobadas}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  }

  // MODO: REPORTES Y BITÁCORA GENERAL (EXCLUSIVO ADMIN — SOLO LECTURA)
  const qAudit = auditSearch.trim().toLowerCase();
  const auditLogs = (snapshot?.auditHistory ?? []).filter((a) => {
    if (!qAudit) return true;
    return `${a.accion} ${a.usuario} ${a.rol} ${a.detalles}`.toLowerCase().includes(qAudit);
  });

  return (
    <div data-testid="remote-admin-audit-supervision" style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title="Supervisión institucional y bitácora general (ADMIN)"
        subtitle="Consulta de solo lectura sobre public.bitacora_auditoria_udi y trazabilidad operativa (sin botones operativos de Ventanilla)."
        action={
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <StatusBadge label={isAdmin ? 'ADMIN · SOLO LECTURA' : 'RESTRINGIDO'} tone="info" />
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadData()} disabled={loading}>
              <RefreshCw size={14} /> Actualizar
            </button>
          </div>
        }
      />

      {error && <div role="alert" style={{ color: 'var(--color-danger)' }}>{error}</div>}

      <div role="status" style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.85rem 1rem', fontSize: '0.82rem', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        <ShieldCheck size={17} color="var(--color-success)" />
        <span>
          Separación de funciones activa: el perfil <strong>ADMIN</strong> supervisa solicitudes, ocupación y auditoría general en modo lectura; la dictaminación e inscripción operativa corresponde en exclusiva a <strong>ADMINISTRATIVO</strong>.
        </span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))', gap: '0.8rem' }}>
        <StatCard label="Solicitudes totales" value={snapshot?.counts.totalRequests ?? 0} />
        <StatCard label="En revisión" value={snapshot?.counts.pendingReview ?? 0} tone="info" />
        <StatCard label="Aprobadas (reservas)" value={snapshot?.counts.approvedWaitingConfirm ?? 0} tone="oro" />
        <StatCard label="Inscripciones activas" value={snapshot?.counts.activeEnrollments ?? 0} tone="success" />
        <StatCard label="Históricas no operables" value={snapshot?.counts.legacyNonOperable ?? 0} />
      </div>

      <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem' }}>
          <h3 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--header-title-color)' }}>
            Bitácora general de auditoría ({auditLogs.length} eventos recientes)
          </h3>
          <input
            type="text"
            className="input-field"
            placeholder="Filtrar por acción, actor, rol o detalle..."
            value={auditSearch}
            onChange={(e) => setAuditSearch(e.target.value)}
            style={{ minWidth: '240px' }}
          />
        </div>

        {loading ? (
          <div role="status" style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
            Cargando bitácora general…
          </div>
        ) : auditLogs.length === 0 ? (
          <EmptyState title="Sin eventos en bitácora" description="No se encontraron registros para el criterio de búsqueda." />
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.79rem' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
                  <th style={{ padding: '0.5rem' }}>Fecha</th>
                  <th style={{ padding: '0.5rem' }}>Acción</th>
                  <th style={{ padding: '0.5rem' }}>Rol</th>
                  <th style={{ padding: '0.5rem' }}>Usuario</th>
                  <th style={{ padding: '0.5rem' }}>Detalles</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.map((log) => (
                  <tr key={log.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                    <td style={{ padding: '0.5rem', whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>{log.timestamp}</td>
                    <td style={{ padding: '0.5rem', fontWeight: 700 }}><code>{log.accion}</code></td>
                    <td style={{ padding: '0.5rem' }}>{log.rol}</td>
                    <td style={{ padding: '0.5rem' }}>{log.usuario}</td>
                    <td style={{ padding: '0.5rem', color: 'var(--text-secondary)' }}>{log.detalles}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
