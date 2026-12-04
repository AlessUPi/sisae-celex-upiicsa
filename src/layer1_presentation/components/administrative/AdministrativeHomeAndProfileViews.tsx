// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: MÓDULOS 1 (INICIO) Y 2 (MI PERFIL) DEL PORTAL ADMINISTRATIVO
// ============================================================================

import React from 'react';
import { ArrowRight, CheckCircle2, FileCheck2, FileText, Receipt, ShieldCheck, User } from 'lucide-react';
import type { AdminDashboardBucket } from '../../../layer2_business/adminDocumentAndPaymentRules';
import type {
  AdminDashboardSummary,
  AdminProfileData,
} from '../../../layer2_business/adminPortalService';
import { formatMexicoCityDateTime } from '../../../utils/mexicoDateTime';
import { EmptyState, SectionHeader, StatCard, StatusBadge } from '../teacher/teacherUi';
import type { AdministrativePortalTab } from './administrativeTabs';
import {
  AcademicSituationBadge,
  DocumentAvailabilityBadge,
  PaymentValidationBadge,
  RequestStatusBadge,
  ResponsiveTableWrapper,
} from './administrativeUi';

interface AdministrativeHomeViewProps {
  dashboard: AdminDashboardSummary;
  onNavigate: (tab: AdministrativePortalTab) => void;
  onNavigateRequestsBucket?: (bucket: AdminDashboardBucket | 'TODOS') => void;
  onInspectRequest: (requestId: string) => void;
}

export const AdministrativeHomeView: React.FC<AdministrativeHomeViewProps> = ({
  dashboard,
  onNavigate,
  onNavigateRequestsBucket,
  onInspectRequest,
}) => {
  const openBucket = (bucket: AdminDashboardBucket | 'TODOS') => {
    if (onNavigateRequestsBucket) {
      onNavigateRequestsBucket(bucket);
    } else {
      onNavigate('solicitudes');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}>
      <SectionHeader
        title="Inicio administrativo"
        subtitle="Indicadores reconciliados del flujo de prerregistro, revisión documental, comprobantes e inscripciones preexistentes."
        action={
          dashboard.lastUpdatedAt ? (
            <span
              style={{
                fontSize: '0.76rem',
                color: 'var(--text-muted)',
                backgroundColor: 'var(--bg-alt)',
                border: '1px solid var(--border-color)',
                padding: '0.3rem 0.65rem',
                borderRadius: '6px',
              }}
            >
              Última actividad:{' '}
              {formatMexicoCityDateTime(dashboard.lastUpdatedAt, {
                recordId: dashboard.lastUpdatedRecordId || undefined,
              })}
            </span>
          ) : undefined
        }
      />

      {/* Aviso explícito de diferenciación Aprobación vs Inscripción */}
      <div
        style={{
          backgroundColor: 'var(--color-info-bg)',
          border: '1px solid var(--color-info)',
          borderRadius: '8px',
          padding: '0.75rem 1rem',
          fontSize: '0.83rem',
          color: 'var(--text-main)',
          lineHeight: 1.45,
        }}
      >
        <strong>Separación operativa y consistencia (F.2 / F.2-R1):</strong> Las solicitudes{' '}
        <strong>Aprobadas</strong> sin inscripción previa quedan pendientes de confirmación
        independiente y <strong>no consumen cupo</strong>. Las solicitudes con inscripción histórica
        o confirmada preexistente se clasifican por separado para evitar conteos engañosos.
      </div>

      {/* Indicadores reales reconciliados (cubetas mutuamente excluyentes que suman totalSolicitudes) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
          gap: '0.85rem',
        }}
      >
        <button
          type="button"
          onClick={() => openBucket('TODOS')}
          style={{ all: 'unset', cursor: 'pointer', display: 'block' }}
        >
          <StatCard
            label="Total de solicitudes"
            value={dashboard.totalSolicitudes}
            hint="Clic para ver bandeja completa"
            tone="guinda"
          />
        </button>
        <button
          type="button"
          onClick={() => openBucket('REGISTRADA')}
          style={{ all: 'unset', cursor: 'pointer', display: 'block' }}
        >
          <StatCard
            label="Registradas"
            value={dashboard.registradas}
            hint="Sin inscripción · pendientes de revisión"
            tone="info"
          />
        </button>
        <button
          type="button"
          onClick={() => openBucket('EN_REVISION')}
          style={{ all: 'unset', cursor: 'pointer', display: 'block' }}
        >
          <StatCard
            label="En revisión"
            value={dashboard.enRevision}
            hint="Sin inscripción · en atención administrativa"
            tone="info"
          />
        </button>
        <button
          type="button"
          onClick={() => openBucket('REQUIERE_CORRECCION')}
          style={{ all: 'unset', cursor: 'pointer', display: 'block' }}
        >
          <StatCard
            label="Requieren corrección"
            value={dashboard.requiereCorreccion}
            hint="Sin inscripción · observaciones pendientes"
            tone="oro"
          />
        </button>
        <button
          type="button"
          onClick={() => openBucket('APROBADA_PENDIENTE_INSCRIPCION')}
          style={{ all: 'unset', cursor: 'pointer', display: 'block' }}
        >
          <StatCard
            label="Aprobadas (pend. inscripción)"
            value={dashboard.aprobadasPendientesInscripcion}
            hint="Elegibles sin inscripción previa ni consumo de cupo"
            tone="success"
          />
        </button>
        <button
          type="button"
          onClick={() => openBucket('CON_INSCRIPCION_CONFIRMADA_O_PREEXISTENTE')}
          style={{ all: 'unset', cursor: 'pointer', display: 'block' }}
        >
          <StatCard
            label="Con inscripción conf. / preexistente"
            value={dashboard.conInscripcionConfirmadaOPreexistente}
            hint={`Confirmadas: ${dashboard.conInscripcionConfirmada} · Históricas: ${dashboard.conInscripcionHistorica}`}
            tone="oro"
          />
        </button>
        <button
          type="button"
          onClick={() => openBucket('RECHAZADA')}
          style={{ all: 'unset', cursor: 'pointer', display: 'block' }}
        >
          <StatCard
            label="Rechazadas"
            value={dashboard.rechazadas}
            hint="Cerradas con motivo administrativo"
            tone="guinda"
          />
        </button>
        <button
          type="button"
          onClick={() => openBucket('CANCELADA')}
          style={{ all: 'unset', cursor: 'pointer', display: 'block' }}
        >
          <StatCard
            label="Canceladas"
            value={dashboard.canceladas}
            hint="Solicitudes canceladas con historial"
            tone="guinda"
          />
        </button>
        {dashboard.inconsistentes > 0 && (
          <button
            type="button"
            onClick={() => openBucket('INCONSISTENTE')}
            style={{ all: 'unset', cursor: 'pointer', display: 'block' }}
          >
            <StatCard
              label="Relación inconsistente"
              value={dashboard.inconsistentes}
              hint="Requiere revisión de integridad"
              tone="oro"
            />
          </button>
        )}
        <StatCard
          label="Inscripciones en catálogo"
          value={dashboard.inscripcionesConfirmadas}
          hint="Registro de consulta (vigentes y acreditadas)"
          tone="success"
        />
      </div>

      {dashboard.totalConAlertaIntegridad > 0 && (
        <div
          style={{
            backgroundColor: 'var(--color-warning-bg)',
            border: '1px solid var(--color-warning)',
            borderRadius: '8px',
            padding: '0.7rem 0.95rem',
            fontSize: '0.8rem',
            color: 'var(--text-main)',
            lineHeight: 1.45,
          }}
        >
          <strong>Aviso de consistencia documental e inscripciones:</strong> Se detectaron{' '}
          <strong>{dashboard.totalConAlertaIntegridad}</strong> solicitudes con inscripción histórica
          o relación que requiere revisión de integridad. No se contabilizan como aprobadas
          pendientes de inscripción ni se alteran registros históricos existentes.
        </div>
      )}

      {/* Accesos rápidos a módulos implementados */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1rem 1.15rem',
        }}
      >
        <h3
          style={{
            margin: '0 0 0.75rem 0',
            fontSize: '0.95rem',
            fontWeight: 700,
            color: 'var(--header-title-color)',
          }}
        >
          Accesos rápidos a módulos operativos
        </h3>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: '0.75rem',
          }}
        >
          {[
            {
              tab: 'solicitudes' as AdministrativePortalTab,
              title: 'Solicitudes de prerregistro',
              desc: 'Buscar, filtrar, revisar y ejecutar transiciones autorizadas.',
              icon: FileText,
            },
            {
              tab: 'documentos' as AdministrativePortalTab,
              title: 'Validación documental',
              desc: 'Revisar metadatos locales, disponibilidad y observaciones.',
              icon: FileCheck2,
            },
            {
              tab: 'comprobantes' as AdministrativePortalTab,
              title: 'Validación de comprobantes',
              desc: 'Revisión administrativa demostrativa de pagos y referencias.',
              icon: Receipt,
            },
            {
              tab: 'inscripciones' as AdministrativePortalTab,
              title: 'Gestión de inscripciones',
              desc: 'Regularizar aprobaciones previas, confirmar inscripciones y controlar cupos.',
              icon: CheckCircle2,
            },
            {
              tab: 'perfil' as AdministrativePortalTab,
              title: 'Mi perfil administrativo',
              desc: 'Consultar identidad de sesión y rol activo.',
              icon: User,
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.tab}
                type="button"
                onClick={() => onNavigate(item.tab)}
                style={{
                  textAlign: 'left',
                  padding: '0.85rem 1rem',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-alt)',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.35rem',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    color: 'var(--header-title-color)',
                    fontWeight: 700,
                    fontSize: '0.88rem',
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
                    <Icon size={16} color="var(--portal-icon-color)" />
                    {item.title}
                  </span>
                  <ArrowRight size={15} color="var(--text-muted)" />
                </div>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                  {item.desc}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Solicitudes recientes */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.5rem',
          }}
        >
          <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
            Solicitudes recientes
          </h3>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('solicitudes')}
          >
            Ver bandeja completa
          </button>
        </div>

        {dashboard.recentRequests.length === 0 ? (
          <EmptyState
            title="Sin solicitudes registradas"
            description="Actualmente no existen solicitudes de prerregistro almacenadas en el prototipo."
          />
        ) : (
          <ResponsiveTableWrapper>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '680px', fontSize: '0.83rem' }}>
              <thead>
                <tr
                  style={{
                    borderBottom: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-alt)',
                    textAlign: 'left',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <th style={{ padding: '0.65rem 0.8rem' }}>Folio</th>
                  <th style={{ padding: '0.65rem 0.8rem' }}>Aspirante</th>
                  <th style={{ padding: '0.65rem 0.8rem' }}>Curso / Idioma</th>
                  <th style={{ padding: '0.65rem 0.8rem' }}>Estado</th>
                  <th style={{ padding: '0.65rem 0.8rem' }}>Documento</th>
                  <th style={{ padding: '0.65rem 0.8rem' }}>Comprobante</th>
                  <th style={{ padding: '0.65rem 0.8rem', textAlign: 'right' }}>Acción</th>
                </tr>
              </thead>
              <tbody>
                {dashboard.recentRequests.map(
                  ({ request, documentInfo, paymentInfo, enrollmentConsistency }) => (
                    <tr
                      key={request.id}
                      style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-main)' }}
                    >
                      <td style={{ padding: '0.65rem 0.8rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                        {request.folio}
                      </td>
                      <td style={{ padding: '0.65rem 0.8rem' }}>
                        <div style={{ fontWeight: 600 }}>{request.aspiranteNombre}</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          {request.identificador}
                        </div>
                      </td>
                      <td style={{ padding: '0.65rem 0.8rem' }}>
                        <div>{request.cursoNombre}</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          {request.idioma} · {request.modalidad}
                        </div>
                      </td>
                      <td style={{ padding: '0.65rem 0.8rem' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                          <RequestStatusBadge estado={request.estado} />
                          <AcademicSituationBadge consistency={enrollmentConsistency} />
                        </div>
                      </td>
                      <td style={{ padding: '0.65rem 0.8rem' }}>
                        <DocumentAvailabilityBadge status={documentInfo.availabilityStatus} />
                      </td>
                      <td style={{ padding: '0.65rem 0.8rem' }}>
                        <PaymentValidationBadge status={paymentInfo.validationStatus} />
                      </td>
                      <td style={{ padding: '0.65rem 0.8rem', textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onInspectRequest(request.id)}
                        >
                          Detalle
                        </button>
                      </td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </ResponsiveTableWrapper>
        )}
      </div>

      {/* Actividad administrativa reciente (solo registros existentes) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
        <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
          Actividad administrativa reciente
        </h3>
        {dashboard.recentActivity.length === 0 ? (
          <EmptyState
            title="Sin actividad administrativa registrada"
            description="Las operaciones autorizadas que ejecutes en solicitudes, documentos o comprobantes aparecerán registradas aquí."
          />
        ) : (
          <div
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              padding: '0.75rem 1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.6rem',
            }}
          >
            {dashboard.recentActivity.map((log) => (
              <div
                key={log.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  flexWrap: 'wrap',
                  gap: '0.5rem',
                  paddingBottom: '0.55rem',
                  borderBottom: '1px solid var(--border-color)',
                  fontSize: '0.82rem',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                    <StatusBadge
                      label={log.accion}
                      tone={
                        log.nivelSeguridad === 'SUCCESS'
                          ? 'success'
                          : log.nivelSeguridad === 'WARNING'
                          ? 'warning'
                          : 'info'
                      }
                    />
                    <span style={{ fontWeight: 600, color: 'var(--text-main)' }}>{log.usuario}</span>
                  </div>
                  <span style={{ color: 'var(--text-secondary)' }}>{log.detalles}</span>
                </div>
                <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                  {formatMexicoCityDateTime(log.timestamp, { recordId: log.id })}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

interface AdministrativeProfileViewProps {
  profile: AdminProfileData;
}

export const AdministrativeProfileView: React.FC<AdministrativeProfileViewProps> = ({ profile }) => {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title="Mi perfil administrativo"
        subtitle="Información de solo consulta derivada de tu sesión autenticada vigente."
      />

      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1.25rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '1rem',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.75rem',
            paddingBottom: '0.9rem',
            borderBottom: '1px solid var(--border-color)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div
              style={{
                width: '44px',
                height: '44px',
                borderRadius: '50%',
                backgroundColor: 'var(--portal-icon-bg)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <ShieldCheck size={22} color="var(--portal-icon-color)" />
            </div>
            <div>
              <div style={{ fontWeight: 800, fontSize: '1.05rem', color: 'var(--header-title-color)' }}>
                {profile.nombre}
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                Rol activo: {profile.rol}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
            <StatusBadge label="Sesión activa" tone="success" />
            <StatusBadge label={profile.authMode} tone="info" />
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '0.9rem',
            fontSize: '0.86rem',
          }}
        >
          <div>
            <div style={{ color: 'var(--text-muted)', fontSize: '0.76rem', fontWeight: 600 }}>
              Nombre completo
            </div>
            <div style={{ color: 'var(--text-main)', fontWeight: 600, marginTop: '2px' }}>
              {profile.nombre}
            </div>
          </div>
          <div>
            <div style={{ color: 'var(--text-muted)', fontSize: '0.76rem', fontWeight: 600 }}>
              Identificador de sesión
            </div>
            <div style={{ color: 'var(--text-main)', fontWeight: 600, marginTop: '2px' }}>
              {profile.identificador}
            </div>
          </div>
          <div>
            <div style={{ color: 'var(--text-muted)', fontSize: '0.76rem', fontWeight: 600 }}>
              Correo registrado
            </div>
            <div style={{ color: 'var(--text-main)', fontWeight: 600, marginTop: '2px' }}>
              {profile.correo || 'No registrado en sesión'}
            </div>
          </div>
          <div>
            <div style={{ color: 'var(--text-muted)', fontSize: '0.76rem', fontWeight: 600 }}>
              Rol institucional
            </div>
            <div style={{ color: 'var(--text-main)', fontWeight: 600, marginTop: '2px' }}>
              {profile.rol}
            </div>
          </div>
          {profile.area && (
            <div>
              <div style={{ color: 'var(--text-muted)', fontSize: '0.76rem', fontWeight: 600 }}>
                Área / Adscripción
              </div>
              <div style={{ color: 'var(--text-main)', fontWeight: 600, marginTop: '2px' }}>
                {profile.area}
              </div>
            </div>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            backgroundColor: 'var(--bg-alt)',
            border: '1px solid var(--border-color)',
            borderRadius: '6px',
            padding: '0.7rem 0.85rem',
            fontSize: '0.8rem',
            color: 'var(--text-secondary)',
          }}
        >
          <CheckCircle2 size={16} color="var(--color-info)" style={{ flexShrink: 0 }} />
          <span>
            Perfil de solo consulta. La modificación de roles, credenciales o identidad no está
            habilitada desde este módulo por políticas de seguridad.
          </span>
        </div>
      </div>
    </div>
  );
};
