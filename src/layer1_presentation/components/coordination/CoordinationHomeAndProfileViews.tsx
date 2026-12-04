// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: E.1 INICIO Y E.2 MI PERFIL DEL PORTAL DE COORDINACIÓN
// ============================================================================

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle2,
  ClipboardList,
  FileBarChart,
  ShieldCheck,
  UserCheck,
  UserCog,
  Users,
} from 'lucide-react';
import type { UserRole } from '../../../types';
import { formatAttendancePercentage } from '../../../layer2_business/coordinationRules';
import {
  coordinationService,
  type CoordinationDashboardData,
  type CoordinatorProfileData,
} from '../../../layer2_business/coordinationService';
import {
  EmptyState,
  SectionHeader,
  StatCard,
  StatusBadge,
} from '../teacher/teacherUi';
import type { CoordinationPortalTab } from './coordinationTabs';

export const CoordinationHomeView: React.FC<{
  dashboard: CoordinationDashboardData;
  unreadNotifications: number;
  userRole?: UserRole;
  onNavigate: (tab: CoordinationPortalTab) => void;
}> = ({ dashboard, unreadNotifications, userRole = 'COORDINADOR', onNavigate }) => {
  const isAdmin = userRole === 'ADMIN';
  const attendanceValue =
    dashboard.asistenciaRegistradaPct !== null
      ? formatAttendancePercentage(dashboard.asistenciaRegistradaPct)
      : 'Sin datos';

  const attendanceCoverageHint =
    dashboard.gruposElegiblesAsistencia === 0
      ? 'Cobertura de captura: Sin grupos elegibles'
      : `Cobertura de captura: ${formatAttendancePercentage(
          dashboard.coberturaCapturaPct ?? 0
        )} (${dashboard.gruposConAsistencia}/${dashboard.gruposElegiblesAsistencia} grupos elegibles)`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}>
      <SectionHeader
        title={isAdmin ? 'Panel de Administración SISAE CELEX' : 'Panel de Coordinación CELEX'}
        subtitle={
          isAdmin
            ? 'Administración del sistema, gestión controlada de usuarios, indicadores operativos y supervisión integral CELEX'
            : 'Indicadores dinámicos en tiempo real sobre planta docente, programación, cupos y seguimiento académico'
        }
        action={
          <StatusBadge
            label={`${unreadNotifications} notificación(es) sin leer`}
            tone={unreadNotifications > 0 ? 'warning' : 'success'}
          />
        }
      />

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: '0.85rem',
        }}
      >
        <StatCard
          label="Docentes activos"
          value={dashboard.docentesActivos}
          hint={`${dashboard.docentesInactivos} inactivo(s)`}
          tone="guinda"
        />
        <StatCard
          label="Grupos vigentes"
          value={dashboard.gruposVigentes}
          hint={`${dashboard.gruposTotales} grupo(s) en registro`}
          tone="oro"
        />
        <StatCard
          label="Alumnos inscritos"
          value={dashboard.alumnosInscritos}
          hint={`${dashboard.inscripcionesActivas} inscripción(es) activa(s)`}
          tone="info"
        />
        <StatCard
          label="Grupos sin docente"
          value={dashboard.gruposSinDocente}
          hint="Requieren asignación o docente activo"
          tone={dashboard.gruposSinDocente > 0 ? 'guinda' : 'success'}
        />
        <StatCard
          label="Empalmes detectados"
          value={dashboard.empalmesDocente + dashboard.empalmesSalon}
          hint={`${dashboard.empalmesDocente} docente · ${dashboard.empalmesSalon} salón`}
          tone={dashboard.empalmesDocente + dashboard.empalmesSalon > 0 ? 'guinda' : 'success'}
        />
        <StatCard
          label="Evaluaciones pendientes"
          value={dashboard.evaluacionesPendientes}
          hint={`Bloques MT/FN · ${dashboard.borradores} borrador(es)`}
          tone="oro"
        />
        <StatCard
          label="Evaluaciones publicadas"
          value={dashboard.evaluacionesPublicadas}
          hint="Bloques MT y FN liberados"
          tone="success"
        />
        <StatCard
          label="Asistencia registrada"
          value={attendanceValue}
          hint={attendanceCoverageHint}
          tone="info"
        />
      </div>

      {/* Accesos rápidos */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1.15rem',
        }}
      >
        <h3 style={{ margin: '0 0 0.75rem 0', fontSize: '0.98rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
          {isAdmin ? 'Accesos rápidos de administración' : 'Accesos rápidos de coordinación'}
        </h3>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
            gap: '0.65rem',
          }}
        >
          {[
            ...(isAdmin
              ? [
                  { tab: 'usuarios' as const, label: 'Gestión de usuarios', icon: UserCog },
                  { tab: 'catalogos' as const, label: 'Catálogos institucionales', icon: Building2 },
                ]
              : []),
            { tab: 'docentes' as const, label: 'Gestionar docentes', icon: Users },
            { tab: 'grupos' as const, label: 'Grupos y cupos', icon: ClipboardList },
            { tab: 'asignaciones' as const, label: 'Asignar docentes', icon: UserCheck },
            { tab: 'horarios' as const, label: 'Planeación semanal', icon: Calendar },
            { tab: 'empalmes' as const, label: 'Resolver empalmes', icon: AlertTriangle },
            { tab: 'evaluaciones' as const, label: 'Supervisar MT/FN', icon: CheckCircle2 },
            { tab: 'reportes' as const, label: 'Reportes y CSV', icon: FileBarChart },
          ].map((item) => (
            <button
              key={item.tab}
              type="button"
              onClick={() => onNavigate(item.tab)}
              className="btn btn-secondary"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.5rem',
                padding: '0.6rem 0.85rem',
                fontSize: '0.84rem',
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                <item.icon size={15} />
                {item.label}
              </span>
              <ArrowRight size={14} />
            </button>
          ))}
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
          gap: '1rem',
        }}
      >
        {/* Alertas académicas */}
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1.15rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
            <h3 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
              Alertas académicas vigentes
            </h3>
            <StatusBadge
              label={`${dashboard.alerts.length} alerta(s)`}
              tone={dashboard.alerts.length > 0 ? 'warning' : 'success'}
            />
          </div>
          {dashboard.alerts.length === 0 ? (
            <EmptyState
              title="Sin alertas operativas"
              description="Todos los grupos activos tienen docente asignado, horarios libres de conflicto y seguimiento al día."
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
              {dashboard.alerts.slice(0, 8).map((alert) => (
                <div
                  key={alert.id}
                  style={{
                    padding: '0.65rem 0.8rem',
                    borderRadius: '6px',
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.75rem',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', marginBottom: '2px', flexWrap: 'wrap' }}>
                      <StatusBadge
                        label={alert.severity === 'danger' ? 'Conflicto' : alert.severity === 'warning' ? 'Atención' : 'Seguimiento'}
                        tone={alert.severity === 'danger' ? 'danger' : alert.severity === 'warning' ? 'warning' : 'info'}
                      />
                      <strong style={{ fontSize: '0.84rem', color: 'var(--text-main)' }}>{alert.title}</strong>
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{alert.detail}</div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onNavigate(alert.targetTab)}
                  >
                    Revisar
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Actividades recientes */}
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1.15rem',
          }}
        >
          <h3 style={{ margin: '0 0 0.75rem 0', fontSize: '0.98rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
            Actividad académica reciente
          </h3>
          {dashboard.recentActivity.length === 0 ? (
            <EmptyState
              title="Sin movimientos recientes"
              description={
                isAdmin
                  ? 'Los movimientos operativos y académicos del sistema aparecerán aquí conforme se registren.'
                  : 'Los movimientos académicos de Coordinación y Docencia aparecerán aquí conforme se registren.'
              }
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {dashboard.recentActivity.map((log) => (
                <div
                  key={log.id}
                  style={{
                    padding: '0.6rem 0.75rem',
                    borderRadius: '6px',
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <StatusBadge label={log.accion} tone="info" />
                    <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                      {new Date(log.timestamp).toLocaleString('es-MX')}
                    </span>
                  </div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-main)', marginTop: '0.3rem' }}>
                    {log.detalles}
                  </div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                    {log.usuario}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const CoordinationProfileView: React.FC<{
  profile: CoordinatorProfileData;
  onSaved: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ profile, onSaved, onError }) => {
  const isAdmin = profile.rol === 'ADMIN';
  const [telefono, setTelefono] = useState(profile.telefono);
  const [extension, setExtension] = useState(profile.extension);
  const [horarioAtencion, setHorarioAtencion] = useState(profile.horarioAtencion);

  useEffect(() => {
    setTelefono(profile.telefono);
    setExtension(profile.extension);
    setHorarioAtencion(profile.horarioAtencion);
  }, [profile.telefono, profile.extension, profile.horarioAtencion]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = coordinationService.updateProfile({
      telefono,
      extension,
      horarioAtencion,
    });
    if (!res.ok) {
      onError(res.error);
      return;
    }
    onSaved(
      isAdmin
        ? 'Datos de contacto del perfil de administrador actualizados.'
        : 'Datos de contacto del perfil de coordinación actualizados.'
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}>
      <SectionHeader
        title={isAdmin ? 'Mi perfil de administrador' : 'Mi perfil de coordinación'}
        subtitle={
          isAdmin
            ? 'Identidad administrativa de solo lectura y actualización exclusiva de datos de contacto autorizados'
            : 'Identidad institucional de solo lectura y actualización exclusiva de datos de contacto autorizados'
        }
        action={<StatusBadge label={`Rol: ${profile.rol}`} tone="info" />}
      />

      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1.25rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.85rem' }}>
          <ShieldCheck size={18} color="var(--portal-icon-color)" />
          <strong style={{ color: 'var(--header-title-color)', fontSize: '0.95rem' }}>
            Identidad institucional (campos protegidos, no editables)
          </strong>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '0.75rem',
            marginBottom: '1.25rem',
          }}
        >
          {[
            { label: 'Nombre completo', value: profile.nombre?.trim() || 'No registrado' },
            { label: 'Identificador interno', value: profile.id || 'No registrado' },
            {
              label: isAdmin ? 'Cargo institucional' : 'Cargo',
              value: profile.cargo?.trim() || 'No registrado',
            },
            { label: 'Área responsable', value: profile.area?.trim() || 'No registrado' },
            {
              label: isAdmin ? 'Correo administrativo' : 'Correo institucional',
              value: profile.correo?.trim() || 'No registrado',
            },
            { label: 'Privilegio activo', value: profile.rol },
          ].map((f) => (
            <div
              key={f.label}
              style={{
                padding: '0.65rem 0.85rem',
                backgroundColor: 'var(--bg-alt)',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
              }}
            >
              <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                {f.label}
              </div>
              <div style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--text-main)', marginTop: '2px' }}>
                {f.value}
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          <h4 style={{ margin: 0, fontSize: '0.92rem', color: 'var(--header-title-color)' }}>
            {isAdmin ? 'Contacto administrativo autorizado' : 'Contacto operativo autorizado'}
          </h4>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: '0.85rem',
            }}
          >
            <div>
              <label
                htmlFor="coord-prof-phone"
                style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, marginBottom: '0.3rem', color: 'var(--text-secondary)' }}
              >
                Teléfono directo (10 dígitos u omitir)
              </label>
              <input
                id="coord-prof-phone"
                type="text"
                value={telefono}
                placeholder="No registrado"
                onChange={(e) => setTelefono(e.target.value)}
                style={{
                  width: '100%',
                  padding: '0.5rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-alt)',
                  color: 'var(--text-main)',
                  fontSize: '0.85rem',
                }}
              />
            </div>

            <div>
              <label
                htmlFor="coord-prof-ext"
                style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, marginBottom: '0.3rem', color: 'var(--text-secondary)' }}
              >
                Extensión IPN (1–6 dígitos u omitir)
              </label>
              <input
                id="coord-prof-ext"
                type="text"
                value={extension}
                placeholder="No registrado"
                onChange={(e) => setExtension(e.target.value)}
                style={{
                  width: '100%',
                  padding: '0.5rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-alt)',
                  color: 'var(--text-main)',
                  fontSize: '0.85rem',
                }}
              />
            </div>

            <div>
              <label
                htmlFor="coord-prof-sched"
                style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, marginBottom: '0.3rem', color: 'var(--text-secondary)' }}
              >
                {isAdmin ? 'Horario de atención administrativa' : 'Horario de atención en coordinación'}
              </label>
              <input
                id="coord-prof-sched"
                type="text"
                value={horarioAtencion}
                placeholder="No registrado"
                onChange={(e) => setHorarioAtencion(e.target.value)}
                style={{
                  width: '100%',
                  padding: '0.5rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-alt)',
                  color: 'var(--text-main)',
                  fontSize: '0.85rem',
                }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
              {profile.actualizadoEn
                ? `Última actualización local: ${new Date(profile.actualizadoEn).toLocaleString('es-MX')}`
                : 'Campos de contacto aún sin personalizar en DEMO_ISOLATED.'}
            </span>
            <button type="submit" className="btn btn-primary btn-sm">
              Guardar datos de contacto
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
