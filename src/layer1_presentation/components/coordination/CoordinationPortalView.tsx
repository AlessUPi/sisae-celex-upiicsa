// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: ORQUESTADOR UNIFICADO DEL PORTAL DE COORDINACIÓN (FASE E)
// ============================================================================

import React, { useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { isDemoIsolatedMode, isSupabaseAuthMode } from '../../../layer2_business/authModeConfig';
import { coordinationService } from '../../../layer2_business/coordinationService';
import type { AuthSession } from '../../../types';
import { EmptyState, InlineNotice } from '../teacher/teacherUi';
import { RemoteAdminPendingViews } from './RemoteAdminPendingViews';
import { RemoteCareersCatalogView } from './RemoteCareersCatalogView';
import { RemoteCoordinationAcademicViews } from './RemoteCoordinationAcademicViews';
import { RemoteAcademicSupervisionViews } from './RemoteAcademicSupervisionViews';
import { RemoteSupervisionAndAuditViews } from './RemoteSupervisionAndAuditViews';
import { RemoteAnnouncementsManagementView } from './RemoteAnnouncementsManagementView';
import { RemoteLanguagesCatalogView } from './RemoteLanguagesCatalogView';
import { RemoteUserManagementView } from './RemoteUserManagementView';
import { CoordinationAssignmentsView } from './CoordinationAssignmentsView';
import { CoordinationGroupsView } from './CoordinationGroupsView';
import { CoordinationLanguagesView } from './CoordinationLanguagesView';
import {
  CoordinationHomeView,
  CoordinationProfileView,
} from './CoordinationHomeAndProfileViews';
import {
  CoordinationNotificationsView,
  CoordinationSupportView,
} from './CoordinationNotificationsAndSupportViews';
import { CoordinationReportsView } from './CoordinationReportsView';
import {
  CoordinationConflictsView,
  CoordinationScheduleView,
} from './CoordinationScheduleViews';
import {
  CoordinationAttendanceSupervisionView,
  CoordinationEvaluationsSupervisionView,
  CoordinationStudentsView,
} from './CoordinationSupervisionViews';
import { CoordinationTeachersView } from './CoordinationTeachersView';
import { CoordinationUserManagementView } from './CoordinationUserManagementView';
import { CoordinationInstitutionalCatalogsView } from './CoordinationInstitutionalCatalogsView';
import {
  createCoordinationNoticeController,
  type CoordinationNoticeState,
} from './coordinationNoticeLifecycle';
import type { CoordinationPortalTab } from './coordinationTabs';

interface CoordinationPortalViewProps {
  session: AuthSession;
  activeTab: CoordinationPortalTab;
  onNavigate: (tab: CoordinationPortalTab) => void;
  onRefreshData: () => void;
}

export const CoordinationPortalView: React.FC<CoordinationPortalViewProps> = ({
  session,
  activeTab,
  onNavigate,
  onRefreshData,
}) => {
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState<CoordinationNoticeState | null>(null);
  const noticeControllerRef = useRef(createCoordinationNoticeController());

  useEffect(() => {
    const controller = noticeControllerRef.current;
    const unsubscribe = controller.subscribe(setNotice);
    return () => {
      unsubscribe();
      controller.dispose();
    };
  }, []);

  useEffect(() => {
    noticeControllerRef.current.onModuleChange(activeTab);
  }, [activeTab]);

  const hasAuthorizedRole =
    session.isAuthenticated &&
    session.user !== null &&
    (session.user.rol === 'COORDINADOR' || session.user.rol === 'ADMIN');

  const isAuthorizedDemoCoordinator = isDemoIsolatedMode() && hasAuthorizedRole;
  const isAuthorizedRemoteCoordinator =
    isSupabaseAuthMode() && session.authMode === 'SUPABASE_AUTH' && hasAuthorizedRole;

  const onRefreshRef = useRef(onRefreshData);
  onRefreshRef.current = onRefreshData;

  useEffect(() => {
    if (!isAuthorizedDemoCoordinator) return;
    const res = coordinationService.ensureFixtures();
    if (res.ok && res.data.inserted.length > 0) {
      setVersion((v) => v + 1);
      onRefreshRef.current();
    }
  }, [isAuthorizedDemoCoordinator, session.user?.id]);

  if (isAuthorizedRemoteCoordinator) {
    const isRemoteAdminUsersTab =
      activeTab === 'usuarios' && session.user?.rol === 'ADMIN';
    const isRemoteAdminCareersTab =
      activeTab === 'catalogos' && session.user?.rol === 'ADMIN';
    const isRemoteLanguagesTab = activeTab === 'idiomas';
    const isRemoteAcademicTab =
      activeTab === 'grupos' ||
      activeTab === 'docentes' ||
      activeTab === 'asignaciones' ||
      activeTab === 'horarios' ||
      activeTab === 'empalmes';
    const isRemoteSupervisionStudentsTab = activeTab === 'alumnos';
    const isRemoteSupervisionAcademicTab =
      activeTab === 'asistencias' || activeTab === 'evaluaciones';
    const isRemoteAnnouncementsTab = activeTab === 'anuncios';
    const isRemoteAdminAuditTab = activeTab === 'reportes' && session.user?.rol === 'ADMIN';
    return (
      <div
        className="coordination-portal"
        style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}
      >
        {notice && (
          <InlineNotice
            type={notice.type}
            text={notice.text}
            onDismiss={() => noticeControllerRef.current.dismiss()}
          />
        )}
        {isRemoteAdminUsersTab ? (
          <RemoteUserManagementView
            session={session}
            onSuccess={(msg) => noticeControllerRef.current.show('success', msg)}
            onError={(msg) => noticeControllerRef.current.show('error', msg)}
          />
        ) : isRemoteAdminCareersTab ? (
          <RemoteCareersCatalogView
            session={session}
            onSuccess={(msg) => noticeControllerRef.current.show('success', msg)}
            onError={(msg) => noticeControllerRef.current.show('error', msg)}
          />
        ) : isRemoteLanguagesTab ? (
          <RemoteLanguagesCatalogView
            session={session}
            onSuccess={(msg) => noticeControllerRef.current.show('success', msg)}
            onError={(msg) => noticeControllerRef.current.show('error', msg)}
          />
        ) : isRemoteAcademicTab ? (
          <RemoteCoordinationAcademicViews
            session={session}
            mode={activeTab}
            onNavigate={(tab) => {
              noticeControllerRef.current.dismiss();
              onNavigate(tab);
            }}
            onSuccess={(msg) => noticeControllerRef.current.show('success', msg)}
            onError={(msg) => noticeControllerRef.current.show('error', msg)}
          />
        ) : isRemoteSupervisionStudentsTab ? (
          <RemoteSupervisionAndAuditViews session={session} mode="alumnos" />
        ) : isRemoteSupervisionAcademicTab ? (
          <RemoteAcademicSupervisionViews session={session} mode={activeTab} />
        ) : isRemoteAnnouncementsTab ? (
          <RemoteAnnouncementsManagementView
            session={session}
            onSuccess={(msg) => noticeControllerRef.current.show('success', msg)}
            onError={(msg) => noticeControllerRef.current.show('error', msg)}
          />
        ) : isRemoteAdminAuditTab ? (
          <RemoteSupervisionAndAuditViews session={session} mode="reportes" />
        ) : (
          <RemoteAdminPendingViews
            session={session}
            activeTab={activeTab}
            onNavigate={(tab) => {
              noticeControllerRef.current.dismiss();
              onNavigate(tab);
            }}
          />
        )}
      </div>
    );
  }

  if (!isAuthorizedDemoCoordinator) {
    const isRemoteMode = isSupabaseAuthMode();
    return (
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '2rem',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          gap: '0.75rem',
        }}
      >
        <ShieldCheck size={32} color="var(--portal-icon-color)" />
        <h3 style={{ margin: 0, color: 'var(--header-title-color)' }}>
          Acceso restringido al personal de coordinación y administración
        </h3>
        <p
          style={{
            margin: 0,
            color: 'var(--text-secondary)',
            fontSize: '0.88rem',
            maxWidth: '520px',
          }}
        >
          {isRemoteMode
            ? 'Inicia sesión con una cuenta institucional verificada mediante Supabase Auth con rol de Coordinación o Administración CELEX para acceder a este panel.'
            : 'Inicia sesión con una cuenta de Coordinación CELEX en modo demostrativo para gestionar docentes, grupos, horarios, empalmes, supervisión académica y reportes.'}
        </p>
      </div>
    );
  }

  const currentRole = session.user?.rol;
  const isAdminSession = currentRole === 'ADMIN';
  void version;
  const dashRes = coordinationService.getDashboard();
  const profileRes = coordinationService.getProfile();
  const notifRes = coordinationService.getNotifications();

  if (!dashRes.ok) {
    return (
      <EmptyState
        title={
          isAdminSession
            ? 'No fue posible cargar el Panel de Administración SISAE CELEX'
            : 'No fue posible cargar el Portal de Coordinación'
        }
        description={dashRes.error}
      />
    );
  }

  const handleSuccess = (text: string) => {
    noticeControllerRef.current.show('success', text);
    setVersion((v) => v + 1);
    onRefreshData();
  };

  const handleError = (text: string) => {
    noticeControllerRef.current.show('error', text);
  };

  const unreadNotifications = notifRes.ok ? notifRes.data.unreadCount : 0;
  const notificationsList = notifRes.ok ? notifRes.data.notifications : [];

  return (
    <div
      className="coordination-portal"
      style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}
    >
      {notice && (
        <InlineNotice
          type={notice.type}
          text={notice.text}
          onDismiss={() => noticeControllerRef.current.dismiss()}
        />
      )}

      {activeTab === 'inicio' && (
        <CoordinationHomeView
          dashboard={dashRes.data}
          unreadNotifications={unreadNotifications}
          userRole={currentRole}
          onNavigate={(tab) => {
            noticeControllerRef.current.dismiss();
            onNavigate(tab);
          }}
        />
      )}

      {activeTab === 'perfil' && profileRes.ok && (
        <CoordinationProfileView
          profile={profileRes.data}
          onSaved={handleSuccess}
          onError={handleError}
        />
      )}

      {activeTab === 'usuarios' && (
        <CoordinationUserManagementView
          session={session}
          version={version}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}

      {activeTab === 'catalogos' && (
        <CoordinationInstitutionalCatalogsView
          session={session}
          version={version}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}

      {activeTab === 'idiomas' && (
        <CoordinationLanguagesView
          version={version}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}

      {activeTab === 'docentes' && (
        <CoordinationTeachersView
          version={version}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}

      {activeTab === 'grupos' && (
        <CoordinationGroupsView
          version={version}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}

      {activeTab === 'asignaciones' && (
        <CoordinationAssignmentsView
          version={version}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}

      {activeTab === 'horarios' && (
        <CoordinationScheduleView
          version={version}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}

      {activeTab === 'empalmes' && (
        <CoordinationConflictsView
          version={version}
          onNavigate={(tab) => {
            noticeControllerRef.current.dismiss();
            onNavigate(tab);
          }}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}

      {activeTab === 'alumnos' && <CoordinationStudentsView version={version} />}

      {activeTab === 'asistencias' && (
        <CoordinationAttendanceSupervisionView version={version} />
      )}

      {activeTab === 'evaluaciones' && (
        <CoordinationEvaluationsSupervisionView version={version} />
      )}

      {activeTab === 'anuncios' && (
        <EmptyState
          title="Gestión remota de anuncios y comunicados"
          description="El módulo de publicación y administración de anuncios institucionales opera con persistencia remota en modo SUPABASE_AUTH."
        />
      )}

      {activeTab === 'reportes' && (
        <CoordinationReportsView
          version={version}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}

      {activeTab === 'notificaciones' && (
        <CoordinationNotificationsView
          notifications={notificationsList}
          unreadCount={unreadNotifications}
          userRole={currentRole}
          onRefresh={() => {
            setVersion((v) => v + 1);
            onRefreshData();
          }}
        />
      )}

      {activeTab === 'ayuda' && <CoordinationSupportView userRole={currentRole} />}
    </div>
  );
};
