import React from 'react';
import { 
  GraduationCap, 
  BookOpen, 
  ClipboardList, 
  ShieldCheck,
  Lock,
  CheckCircle2
} from 'lucide-react';
import type { AuthSession } from '../../types';
import {
  mapPortalCardRoleToAuthContext,
  type AuthPortalContext
} from '../../layer2_business/portalAuthContext';
import { canRoleAccessPortalCard } from '../../layer2_business/routeAuthorizationRules';

interface PortalsSectionProps {
  onSelectRolePortal: (role: 'ALUMNO' | 'DOCENTE' | 'ADMINISTRATIVO' | 'COORDINADOR') => void;
  onOpenAuth: (portalContext?: AuthPortalContext | null) => void;
  session?: AuthSession;
}

export const PortalsSection: React.FC<PortalsSectionProps> = ({
  onSelectRolePortal,
  onOpenAuth,
  session
}) => {
  const portals = [
    {
      role: 'ALUMNO' as const,
      titulo: 'Portal del alumno',
      subtitulo: 'Inscripciones, horarios, historial académico, calificaciones y constancias.',
      icono: GraduationCap,
      reqAuth: false
    },
    {
      role: 'DOCENTE' as const,
      titulo: 'Portal docente',
      subtitulo: 'Grupos asignados, asistencias, evaluaciones y seguimiento académico.',
      icono: BookOpen,
      reqAuth: true
    },
    {
      role: 'COORDINADOR' as const,
      titulo: 'Portal de coordinación',
      subtitulo: 'Planeación académica, docentes, grupos, horarios y supervisión.',
      icono: ShieldCheck,
      reqAuth: true
    },
    {
      role: 'ADMINISTRATIVO' as const,
      titulo: 'Portal administrativo',
      subtitulo: 'Prerregistros, validación documental, pagos, inscripciones y expedientes.',
      icono: ClipboardList,
      reqAuth: true
    }
  ];

  const getAccessStatus = (targetRole: 'ALUMNO' | 'DOCENTE' | 'ADMINISTRATIVO' | 'COORDINADOR') => {
    if (!session?.isAuthenticated || !session?.user) {
      return {
        label: 'Requiere iniciar sesión',
        icon: Lock,
        color: 'var(--text-muted)',
        bg: 'transparent',
        border: 'var(--border-color)'
      };
    }

    const userRole = session.user.rol;
    const isAuthorized = canRoleAccessPortalCard(userRole, targetRole);

    if (isAuthorized) {
      return {
        label: 'Acceso disponible',
        icon: CheckCircle2,
        color: '#16a34a',
        bg: 'rgba(22, 163, 74, 0.1)',
        border: 'rgba(22, 163, 74, 0.25)'
      };
    } else {
      return {
        label: 'Acceso restringido',
        icon: Lock,
        color: 'var(--color-warning, #d97706)',
        bg: 'var(--color-warning-bg, rgba(217, 119, 6, 0.1))',
        border: 'rgba(217, 119, 6, 0.25)'
      };
    }
  };

  const handlePortalAccess = (targetRole: 'ALUMNO' | 'DOCENTE' | 'ADMINISTRATIVO' | 'COORDINADOR') => {
    // Si no está autenticado, abrir autenticación contextual para el portal seleccionado
    if (!session?.isAuthenticated || !session?.user) {
      onOpenAuth(mapPortalCardRoleToAuthContext(targetRole));
      return;
    }

    const userRole = session.user.rol;
    if (canRoleAccessPortalCard(userRole, targetRole)) {
      onSelectRolePortal(targetRole);
      return;
    }

    alert('Acceso restringido: tu perfil autenticado no cuenta con autorización para este portal.');
  };

  return (
    <section id="servicios-escolares" style={{
      padding: '3rem 0 3.5rem',
      backgroundColor: 'var(--bg-alt)',
      borderBottom: '1px solid var(--border-color)'
    }}>
      <div className="container" style={{ maxWidth: '1240px', margin: '0 auto' }}>
        
        {/* Tarjeta Contenedor con Fondo Claro y Borde Sutil (Lámina 2.2) */}
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '14px',
          border: '1px solid var(--border-color)',
          padding: 'clamp(1.25rem, 3vw, 2.25rem)',
          boxShadow: 'var(--shadow-sm)'
        }}>
          {/* Encabezado en Guinda Institucional / Blanco Cálido en Dark */}
          <div style={{ marginBottom: '1.75rem' }}>
            <h2 style={{
              fontWeight: 800,
              color: 'var(--header-title-color)',
              marginBottom: '0.35rem',
              letterSpacing: '-0.01em'
            }}>
              Servicios escolares
            </h2>
            <p style={{
              fontSize: '0.95rem',
              color: 'var(--text-secondary)',
              margin: 0
            }}>
              Accede a los servicios correspondientes a tu perfil institucional.
            </p>
          </div>

          {/* Grid de 4 Tarjetas: 1 col celular, 2 col tablet, 4 col computadora */}
          <div className="portals-grid">
            {portals.map((p) => {
              const Icon = p.icono;
              const status = getAccessStatus(p.role);
              const StatusIcon = status.icon;

              return (
                <div
                  key={p.role}
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    borderRadius: '10px',
                    border: '1px solid var(--border-color)',
                    padding: '1.35rem',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    boxShadow: 'var(--shadow-sm)',
                    transition: 'transform var(--transition-fast), box-shadow var(--transition-fast)',
                    minWidth: 0
                  }}
                >
                  <div>
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      marginBottom: '0.85rem'
                    }}>
                      <div style={{
                        color: 'var(--portal-icon-color)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: 'var(--portal-icon-bg)',
                        padding: '0.65rem',
                        borderRadius: '8px'
                      }}>
                        <Icon size={24} strokeWidth={2} />
                      </div>
                      
                      <span style={{
                        fontSize: '0.72rem',
                        color: status.color,
                        backgroundColor: status.bg,
                        border: `1px solid ${status.border}`,
                        padding: '2px 8px',
                        borderRadius: '12px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        fontWeight: 600,
                        whiteSpace: 'nowrap'
                      }}>
                        <StatusIcon size={12} />
                        <span>{status.label}</span>
                      </span>
                    </div>

                    <h3 style={{
                      fontSize: '1.1rem',
                      fontWeight: 700,
                      color: 'var(--text-main)',
                      marginBottom: '0.35rem'
                    }}>
                      {p.titulo}
                    </h3>

                    <p style={{
                      fontSize: '0.85rem',
                      color: 'var(--text-secondary)',
                      lineHeight: 1.45,
                      marginBottom: '1.25rem',
                      minHeight: '2.5rem'
                    }}>
                      {p.subtitulo}
                    </p>
                  </div>

                  <button
                    onClick={() => handlePortalAccess(p.role)}
                    className="btn btn-primary"
                    style={{
                      width: '100%',
                      padding: '0.65rem 1rem',
                      fontSize: '0.9rem',
                      fontWeight: 700,
                      borderRadius: '6px',
                      backgroundColor: 'var(--ipn-guinda)'
                    }}
                  >
                    Ingresar
                  </button>
                </div>
              );
            })}
          </div>
        </div>

      </div>
    </section>
  );
};
