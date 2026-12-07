// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: ORQUESTADOR UNIFICADO DEL PORTAL DOCENTE (FASE D)
// ============================================================================

import React, { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { isDemoIsolatedMode, isSupabaseAuthMode } from '../../../layer2_business/authModeConfig';
import { teacherPortalService } from '../../../layer2_business/teacherPortalService';
import type { AuthSession } from '../../../types';
import { RemoteTeacherPendingViews } from './RemoteTeacherPendingViews';
import { TeacherAttendanceView } from './TeacherAttendanceView';
import { TeacherEvaluationsView } from './TeacherEvaluationsView';
import { TeacherGroupsView, TeacherStudentsView } from './TeacherGroupsAndStudentsViews';
import { TeacherHomeView, TeacherProfileView } from './TeacherHomeAndProfileViews';
import {
  TeacherNotificationsView,
  TeacherSupportView,
} from './TeacherNotificationsAndSupportViews';
import { TeacherHistoryView, TeacherScheduleView } from './TeacherScheduleHistoryViews';
import {
  EmptyState,
  InlineNotice,
  type TeacherPortalTab,
} from './teacherUi';

interface TeacherPortalViewProps {
  session: AuthSession;
  activeTab: TeacherPortalTab;
  onNavigate: (tab: TeacherPortalTab) => void;
  onRefreshData: () => void;
}

export const TeacherPortalView: React.FC<TeacherPortalViewProps> = ({
  session,
  activeTab,
  onNavigate,
  onRefreshData,
}) => {
  const [version, setVersion] = useState(0);
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  const hasTeacherRole =
    session.isAuthenticated &&
    session.user !== null &&
    session.user.rol === 'DOCENTE';

  const isAuthorizedDemoTeacher = isDemoIsolatedMode() && hasTeacherRole;
  const isAuthorizedRemoteTeacher =
    isSupabaseAuthMode() && session.authMode === 'SUPABASE_AUTH' && hasTeacherRole;

  useEffect(() => {
    if (!isAuthorizedDemoTeacher) return;
    const res = teacherPortalService.ensureFixtures();
    if (res.ok && res.data.inserted.length > 0) {
      setVersion((v) => v + 1);
      onRefreshData();
    }
  }, [isAuthorizedDemoTeacher, session.user?.id]);

  if (isAuthorizedRemoteTeacher) {
    return (
      <RemoteTeacherPendingViews
        session={session}
        activeTab={activeTab}
        onNavigate={(tab) => {
          setNotice(null);
          onNavigate(tab);
        }}
      />
    );
  }

  if (!isAuthorizedDemoTeacher) {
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
        <ShieldCheck size={32} color="var(--ipn-guinda)" />
        <h3 style={{ margin: 0, color: 'var(--header-title-color)' }}>
          Acceso restringido al personal docente
        </h3>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.88rem', maxWidth: '520px' }}>
          {isRemoteMode
            ? 'Inicia sesión con una cuenta docente institucional verificada mediante Supabase Auth para acceder a tu perfil y módulos académicos.'
            : 'Inicia sesión con una cuenta docente en modo demostrativo (por ejemplo, Mtro. Robert Vance o Dr. Hans Weber) para acceder a los grupos, listas, asistencias y evaluaciones MT/FN.'}
        </p>
      </div>
    );
  }

  // Re-evaluar datos desde Capa 2 cuando cambia `version` o la sesión docente
  void version;
  const dashRes = teacherPortalService.getDashboard();
  const notifRes = teacherPortalService.getNotifications();
  const schedRes = teacherPortalService.getSchedule();
  const histRes = teacherPortalService.getHistory();

  if (!dashRes.ok) {
    return (
      <EmptyState
        title="No fue posible cargar el expediente docente"
        description={dashRes.error}
      />
    );
  }

  const dashboard = dashRes.data;
  const groups = dashboard.groups;
  const effectiveSelectedGroupId =
    groups.some((g) => g.groupId === selectedGroupId)
      ? selectedGroupId
      : groups[0]?.groupId || '';

  const unreadNotifications = notifRes.ok ? notifRes.data.unreadCount : 0;
  const notificationsList = notifRes.ok ? notifRes.data.notifications : [];

  const handleMutationSuccess = (text: string) => {
    setNotice({ type: 'success', text });
    setVersion((v) => v + 1);
    onRefreshData();
  };

  const handleMutationError = (text: string) => {
    setNotice({ type: 'error', text });
  };

  const handleNavigateWithGroup = (tab: TeacherPortalTab, groupId?: string) => {
    if (groupId) setSelectedGroupId(groupId);
    setNotice(null);
    onNavigate(tab);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
      {notice && (
        <InlineNotice
          type={notice.type}
          text={notice.text}
          onDismiss={() => setNotice(null)}
        />
      )}

      {activeTab === 'inicio' && (
        <TeacherHomeView
          data={dashboard}
          unreadNotifications={unreadNotifications}
          onNavigate={handleNavigateWithGroup}
        />
      )}

      {activeTab === 'perfil' && (
        <TeacherProfileView
          teacher={dashboard.teacher}
          onSaved={handleMutationSuccess}
          onError={handleMutationError}
        />
      )}

      {activeTab === 'grupos' && (
        <TeacherGroupsView
          groups={groups}
          selectedGroupId={effectiveSelectedGroupId}
          onSelectGroup={setSelectedGroupId}
          onNavigateWithGroup={handleNavigateWithGroup}
        />
      )}

      {activeTab === 'alumnos' && (
        <TeacherStudentsView
          groups={groups}
          selectedGroupId={effectiveSelectedGroupId}
          onSelectGroup={setSelectedGroupId}
        />
      )}

      {activeTab === 'asistencias' && (
        <TeacherAttendanceView
          groups={groups}
          selectedGroupId={effectiveSelectedGroupId}
          onSelectGroup={setSelectedGroupId}
          onSaved={handleMutationSuccess}
          onError={handleMutationError}
        />
      )}

      {activeTab === 'evaluaciones' && (
        <TeacherEvaluationsView
          groups={groups}
          selectedGroupId={effectiveSelectedGroupId}
          version={version}
          onSelectGroup={setSelectedGroupId}
          onSuccess={handleMutationSuccess}
          onError={handleMutationError}
        />
      )}

      {activeTab === 'horarios' && (
        <TeacherScheduleView
          groups={schedRes.ok ? schedRes.data.groups : []}
          overlaps={schedRes.ok ? schedRes.data.overlaps : []}
        />
      )}

      {activeTab === 'historial' && (
        <TeacherHistoryView
          summaries={histRes.ok ? histRes.data : []}
        />
      )}

      {activeTab === 'notificaciones' && (
        <TeacherNotificationsView
          notifications={notificationsList}
          unreadCount={unreadNotifications}
          onRefresh={() => {
            setVersion((v) => v + 1);
            onRefreshData();
          }}
        />
      )}

      {activeTab === 'ayuda' && <TeacherSupportView />}
    </div>
  );
};
