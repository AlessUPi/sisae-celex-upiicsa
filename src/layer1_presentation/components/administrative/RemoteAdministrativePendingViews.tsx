// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: VISTAS REMOTAS VERIFICADAS DEL PORTAL ADMINISTRATIVO EN SUPABASE_AUTH
// (FASE P1.3B — PREVENCIÓN DE INCOMPATIBILIDAD CON SUPABASE_AUTH)
// ============================================================================
// - Opera EXCLUSIVAMENTE cuando `session.isAuthenticated && session.authMode === 'SUPABASE_AUTH'`
//   y el rol verificado por `get_my_authenticated_context()` es `ADMINISTRATIVO`.
// - Nunca consume `adminPortalService`, `dbRepository`, `authService` ni
//   `authorizeLocalOperation` (exclusivos de `DEMO_ISOLATED`).
// - Muestra Inicio y Mi perfil con información institucional verificada por el
//   servidor y estados honestos de integración pendiente para los módulos
//   operativos de ventanilla aún sin repositorio remoto.
// ============================================================================

import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Clock,
  Database,
  Mail,
  Phone,
  ShieldAlert,
  ShieldCheck,
  User,
} from 'lucide-react';
import type { AuthSession } from '../../../types';
import {
  remotePreregistrationService,
  type RemoteVentanillaSnapshot,
} from '../../../layer2_business/remotePreregistrationService';
import { SectionHeader, StatusBadge } from '../teacher/teacherUi';
import { RemoteInternalAnnouncementsBanner } from '../RemoteInternalAnnouncementsBanner';
import { getAdministrativeModuleMeta, type AdministrativePortalTab } from './administrativeTabs';
import { RemoteAdministrativeWorkflowViews } from './RemoteAdministrativeWorkflowViews';

interface RemoteAdministrativePendingViewsProps {
  session: AuthSession;
  activeTab: AdministrativePortalTab;
  onNavigate: (tab: AdministrativePortalTab) => void;
  onRefreshData?: () => void;
}

export const RemoteAdministrativePendingViews: React.FC<RemoteAdministrativePendingViewsProps> = ({
  session,
  activeTab,
  onNavigate,
  onRefreshData,
}) => {
  const isAuthorized =
    session.isAuthenticated &&
    session.authMode === 'SUPABASE_AUTH' &&
    session.user !== null &&
    session.user.rol === 'ADMINISTRATIVO';

  const [homeSnapshot, setHomeSnapshot] = useState<RemoteVentanillaSnapshot | null>(null);
  const [homeLoading, setHomeLoading] = useState<boolean>(false);

  useEffect(() => {
    if (!isAuthorized || activeTab !== 'inicio') return;
    let cancelled = false;
    const loadHome = async () => {
      setHomeLoading(true);
      const res = await remotePreregistrationService.loadVentanillaSnapshot(session);
      if (!cancelled) {
        if (res.ok) setHomeSnapshot(res.data);
        setHomeLoading(false);
      }
    };
    void loadHome();
    const unsub = remotePreregistrationService.subscribeChanges(() => {
      void loadHome();
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [isAuthorized, activeTab, session]);

  if (!isAuthorized || !session.user) {
    return (
      <div
        role="alert"
        data-testid="remote-administrative-unauthorized"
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
        <ShieldAlert size={32} color="var(--portal-icon-color)" />
        <h3 style={{ margin: 0, color: 'var(--header-title-color)' }}>
          Sesión administrativa remota no autorizada
        </h3>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.88rem', maxWidth: '520px' }}>
          Se requiere una cuenta institucional activa con rol ADMINISTRATIVO verificada mediante Supabase Auth.
        </p>
      </div>
    );
  }

  const user = session.user;

  if (activeTab === 'inicio') {
    return (
      <div
        data-testid="remote-administrative-home"
        style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}
      >
        <SectionHeader
          title="Inicio administrativo"
          subtitle="Portal de ventanilla y control escolar CELEX · Sesión remota verificada mediante Supabase Auth."
          action={<StatusBadge label="ADMINISTRATIVO · REMOTO" tone="info" />}
        />

        <RemoteInternalAnnouncementsBanner session={session} />

        <div
          role="status"
          style={{
            backgroundColor: 'var(--color-info-bg)',
            border: '1px solid var(--color-info)',
            borderRadius: '8px',
            padding: '0.95rem 1.15rem',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '0.75rem',
            fontSize: '0.86rem',
            color: 'var(--text-main)',
            lineHeight: 1.55,
          }}
        >
          <ShieldCheck size={20} color="var(--portal-icon-color)" style={{ flexShrink: 0, marginTop: '2px' }} />
          <div style={{ minWidth: 0 }}>
            <strong>Ventanilla remota conectada a Supabase (P1.4B):</strong> Bienvenido(a),{' '}
            <strong>{user.nombre}</strong> ({user.correo || user.correoAuth}). Tu perfil operativo{' '}
            <strong>ADMINISTRATIVO</strong> ya cuenta con gestión remota de solicitudes, revisión
            documental sobre almacenamiento privado, acreditación administrativa de comprobantes,
            confirmación atómica de inscripciones y expedientes de alumnos.
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))',
            gap: '0.9rem',
          }}
        >
          <div
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              padding: '1rem 1.1rem',
            }}
          >
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
              Estado de autenticación
            </div>
            <div style={{ fontSize: '1.08rem', fontWeight: 800, color: 'var(--color-success)', marginTop: '0.35rem' }}>
              Activa y verificada
            </div>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
              Rol: <code>ADMINISTRATIVO</code>
            </div>
          </div>

          <div
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              padding: '1rem 1.1rem',
            }}
          >
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
              Solicitudes por revisar / aprobar
            </div>
            <div style={{ fontSize: '1.08rem', fontWeight: 800, color: 'var(--header-title-color)', marginTop: '0.35rem' }}>
              {homeLoading
                ? 'Sincronizando…'
                : `${homeSnapshot?.counts.pendingReview ?? 0} en revisión · ${homeSnapshot?.counts.approvedWaitingConfirm ?? 0} por confirmar`}
            </div>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
              {homeSnapshot?.counts.activeEnrollments ?? 0} inscripción(es) activa(s) · {homeSnapshot?.counts.legacyNonOperable ?? 0} histórico(s)
            </div>
          </div>

          <div
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              padding: '1rem 1.1rem',
            }}
          >
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
              Área asignada
            </div>
            <div style={{ fontSize: '1.08rem', fontWeight: 800, color: 'var(--header-title-color)', marginTop: '0.35rem' }}>
              {user.area || 'CELEX UPIICSA'}
            </div>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
              {user.cargo || 'Personal administrativo'}
            </div>
          </div>
        </div>

        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1.15rem',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '0.6rem',
          }}
        >
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate('solicitudes')}>
            Solicitudes de prerregistro
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('documentos')}>
            Validación documental
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('comprobantes')}>
            Comprobantes de pago
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('inscripciones')}>
            Inscripciones
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('alumnos')}>
            Expedientes de alumnos
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('perfil')}>
            <User size={14} /> Mi perfil
          </button>
        </div>
      </div>
    );
  }

  if (activeTab === 'perfil') {
    return (
      <div
        data-testid="remote-administrative-profile"
        style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}
      >
        <SectionHeader
          title="Mi perfil administrativo"
          subtitle="Datos institucionales verificados en el servidor (public.celex_staff_profiles)."
          action={<StatusBadge label="Perfil remoto verificado" tone="success" />}
        />

        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1.25rem',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))',
            gap: '0.85rem 1.25rem',
            fontSize: '0.86rem',
            color: 'var(--text-secondary)',
          }}
        >
          <div>
            <strong>Nombre completo:</strong>
            <div style={{ color: 'var(--text-main)', fontWeight: 700, marginTop: '2px' }}>{user.nombre}</div>
          </div>
          <div>
            <strong>Rol verificado:</strong>
            <div style={{ color: 'var(--text-main)', fontWeight: 700, marginTop: '2px' }}>{user.rol}</div>
          </div>
          <div style={{ wordBreak: 'break-word' }}>
            <Mail size={14} style={{ verticalAlign: 'middle', marginRight: '0.3rem' }} />
            <strong>Correo institucional:</strong>
            <div style={{ color: 'var(--text-main)', marginTop: '2px' }}>{user.correo || user.correoAuth || 'No registrado'}</div>
          </div>
          <div>
            <Phone size={14} style={{ verticalAlign: 'middle', marginRight: '0.3rem' }} />
            <strong>Teléfono / Extensión:</strong>
            <div style={{ color: 'var(--text-main)', marginTop: '2px' }}>
              {user.telefono || 'Sin registrar'}
              {user.extension ? ` · Ext. ${user.extension}` : ''}
            </div>
          </div>
          <div>
            <Building2 size={14} style={{ verticalAlign: 'middle', marginRight: '0.3rem' }} />
            <strong>Cargo y área:</strong>
            <div style={{ color: 'var(--text-main)', marginTop: '2px' }}>
              {user.cargo || 'Personal administrativo'} · {user.area || 'CELEX UPIICSA'}
            </div>
          </div>
          <div>
            <Clock size={14} style={{ verticalAlign: 'middle', marginRight: '0.3rem' }} />
            <strong>Horario de atención:</strong>
            <div style={{ color: 'var(--text-main)', marginTop: '2px' }}>
              {user.horarioAtencion || 'No registrado'}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (
    activeTab === 'solicitudes' ||
    activeTab === 'documentos' ||
    activeTab === 'comprobantes' ||
    activeTab === 'inscripciones' ||
    activeTab === 'alumnos' ||
    activeTab === 'expedientes'
  ) {
    return (
      <RemoteAdministrativeWorkflowViews
        session={session}
        mode={activeTab}
        onRefreshData={onRefreshData}
      />
    );
  }

  const meta = getAdministrativeModuleMeta(activeTab);
  return (
    <div
      data-testid={`remote-administrative-pending-${activeTab}`}
      style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}
    >
      <SectionHeader
        title={meta.label}
        subtitle={meta.description}
        action={<StatusBadge label="Integración remota pendiente" tone="warning" />}
      />

      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '10px',
          padding: '1.5rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.9rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', color: 'var(--header-title-color)', fontWeight: 700 }}>
          <Database size={18} />
          <span>Módulo operativo pendiente de conexión con repositorios remotos</span>
        </div>
        <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          Tu sesión <strong>ADMINISTRATIVO</strong> en <strong>SUPABASE_AUTH</strong> está verificada y
          autorizada, pero este módulo aún no cuenta con adaptador de persistencia remota hacia Supabase.
          Por integridad de datos, no se muestran ni modifican registros de demostración local.
        </p>
        <div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate('inicio')}>
            Volver al inicio administrativo <ArrowRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
};
