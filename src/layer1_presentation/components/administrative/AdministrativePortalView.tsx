// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: ORQUESTADOR MODULAR DEL PORTAL ADMINISTRATIVO (FASES F.3 + F.4)
// ============================================================================

import React, { useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { isSupabaseAuthMode } from '../../../layer2_business/authModeConfig';
import { authorizeLocalOperation } from '../../../layer2_business/adminAuthorizationPolicy';
import { adminPortalService } from '../../../layer2_business/adminPortalService';
import type { AdminDashboardBucket } from '../../../layer2_business/adminDocumentAndPaymentRules';
import type { AuthSession } from '../../../types';
import { EmptyState, InlineNotice } from '../teacher/teacherUi';
import { RemoteAdministrativePendingViews } from './RemoteAdministrativePendingViews';
import {
  createAdministrativeNoticeController,
  type AdministrativeNoticeState,
} from './administrativeNoticeLifecycle';
import {
  getAdministrativeModuleMeta,
  type AdministrativePortalTab,
} from './administrativeTabs';
import {
  AdministrativeHomeView,
  AdministrativeProfileView,
} from './AdministrativeHomeAndProfileViews';
import { AdministrativeRequestsView } from './AdministrativeRequestsView';
import { AdministrativeDocumentsView } from './AdministrativeDocumentsView';
import { AdministrativePaymentsView } from './AdministrativePaymentsView';
import { AdministrativeEnrollmentsView } from './AdministrativeEnrollmentsView';
import { AdministrativeStudentsView } from './AdministrativeStudentsView';
import { AdministrativeRequestDetailModal } from './AdministrativeRequestDetailModal';
import { PendingModuleNotice } from './administrativeUi';

interface AdministrativePortalViewProps {
  session: AuthSession;
  activeTab: AdministrativePortalTab;
  onNavigate: (tab: AdministrativePortalTab) => void;
  onRefreshData: () => void;
}

export const AdministrativePortalView: React.FC<AdministrativePortalViewProps> = ({
  session,
  activeTab,
  onNavigate,
  onRefreshData,
}) => {
  const [version, setVersion] = useState(0);
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [requestsBucketFilter, setRequestsBucketFilter] = useState<AdminDashboardBucket | 'TODOS'>('TODOS');
  const [notice, setNotice] = useState<AdministrativeNoticeState | null>(null);
  const noticeControllerRef = useRef(createAdministrativeNoticeController());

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

  // En SUPABASE_AUTH: usar la sesión verificada por servidor sin consultar dbRepository ni authorizeLocalOperation
  const isAuthorizedRemoteAdministrative =
    isSupabaseAuthMode() &&
    session.authMode === 'SUPABASE_AUTH' &&
    session.isAuthenticated &&
    session.user !== null &&
    session.user.rol === 'ADMINISTRATIVO';

  if (isAuthorizedRemoteAdministrative) {
    return (
      <div
        className="administrative-portal"
        style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0, width: '100%' }}
      >
        <RemoteAdministrativePendingViews
          session={session}
          activeTab={activeTab}
          onNavigate={(tab) => {
            noticeControllerRef.current.dismiss();
            onNavigate(tab);
          }}
          onRefreshData={onRefreshData}
        />
      </div>
    );
  }

  // Validación estricta fail-closed vía política centralizada de Capa 2 (F.2 / F.3.2 — exclusivo DEMO_ISOLATED)
  // No confía únicamente en props visuales ni en parámetros manipulables.
  const authCheck = authorizeLocalOperation('REQUESTS_READ_ALL');
  if (!authCheck.ok) {
    return (
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '2rem 1.5rem',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          gap: '0.75rem',
        }}
      >
        <ShieldCheck size={32} color="var(--portal-icon-color)" />
        <h3 style={{ margin: 0, color: 'var(--header-title-color)' }}>
          Acceso restringido al personal administrativo
        </h3>
        <p
          style={{
            margin: 0,
            color: 'var(--text-secondary)',
            fontSize: '0.88rem',
            maxWidth: '540px',
          }}
        >
          {authCheck.error}
        </p>
      </div>
    );
  }

  void version;
  const dashRes = adminPortalService.getDashboard();
  const profileRes = adminPortalService.getProfile();

  if (!dashRes.success || !dashRes.data) {
    return (
      <EmptyState
        title="No fue posible cargar el Portal Administrativo"
        description={dashRes.message}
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

  const handleNavigate = (tab: AdministrativePortalTab) => {
    noticeControllerRef.current.dismiss();
    if (tab !== 'solicitudes') {
      setRequestsBucketFilter('TODOS');
    }
    onNavigate(tab);
  };

  const handleNavigateWithBucket = (bucket: AdminDashboardBucket | 'TODOS') => {
    noticeControllerRef.current.dismiss();
    setRequestsBucketFilter(bucket);
    onNavigate('solicitudes');
  };

  const moduleMeta = getAdministrativeModuleMeta(activeTab);

  return (
    <div
      className="administrative-portal"
      style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0, width: '100%' }}
    >
      {notice && (
        <InlineNotice
          type={notice.type}
          text={notice.text}
          onDismiss={() => noticeControllerRef.current.dismiss()}
        />
      )}

      {activeTab === 'inicio' && (
        <AdministrativeHomeView
          dashboard={dashRes.data}
          onNavigate={handleNavigate}
          onNavigateRequestsBucket={handleNavigateWithBucket}
          onInspectRequest={setSelectedRequestId}
        />
      )}

      {activeTab === 'perfil' && profileRes.success && profileRes.data && (
        <AdministrativeProfileView profile={profileRes.data} />
      )}

      {activeTab === 'solicitudes' && (
        <AdministrativeRequestsView
          version={version}
          initialBucketFilter={requestsBucketFilter}
          onInspectRequest={setSelectedRequestId}
        />
      )}

      {activeTab === 'documentos' && (
        <AdministrativeDocumentsView
          version={version}
          onInspectRequest={setSelectedRequestId}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}

      {activeTab === 'comprobantes' && (
        <AdministrativePaymentsView
          version={version}
          onInspectRequest={setSelectedRequestId}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}

      {activeTab === 'inscripciones' && (
        <AdministrativeEnrollmentsView
          version={version}
          onInspectRequest={setSelectedRequestId}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}

      {activeTab === 'alumnos' && (
        <AdministrativeStudentsView
          version={version}
          onInspectRequest={setSelectedRequestId}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}

      {!moduleMeta.implemented && (
        <PendingModuleNotice
          module={moduleMeta}
          onBackHome={() => handleNavigate('inicio')}
        />
      )}

      {selectedRequestId && (
        <AdministrativeRequestDetailModal
          requestId={selectedRequestId}
          version={version}
          onClose={() => setSelectedRequestId(null)}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}
    </div>
  );
};
