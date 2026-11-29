import React from 'react';
import { 
  GraduationCap, 
  BookOpen, 
  ClipboardList, 
  ShieldCheck
} from 'lucide-react';

interface PortalsSectionProps {
  onSelectRolePortal: (role: 'ALUMNO' | 'DOCENTE' | 'ADMINISTRATIVO' | 'COORDINADOR') => void;
  onOpenAuth: () => void;
}

export const PortalsSection: React.FC<PortalsSectionProps> = ({
  onSelectRolePortal
}) => {
  const portals = [
    {
      role: 'ALUMNO' as const,
      titulo: 'Portal del alumno',
      subtitulo: 'Inscripciones, horarios, historial académico, calificaciones y constancias.',
      icono: GraduationCap
    },
    {
      role: 'DOCENTE' as const,
      titulo: 'Portal docente',
      subtitulo: 'Grupos asignados, asistencias, evaluaciones y seguimiento académico.',
      icono: BookOpen
    },
    {
      role: 'COORDINADOR' as const,
      titulo: 'Portal de coordinación',
      subtitulo: 'Planeación académica, docentes, grupos, horarios y supervisión.',
      icono: ShieldCheck
    },
    {
      role: 'ADMINISTRATIVO' as const,
      titulo: 'Portal administrativo',
      subtitulo: 'Prerregistros, validación documental, pagos, inscripciones y expedientes.',
      icono: ClipboardList
    }
  ];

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
          padding: '2.25rem',
          boxShadow: 'var(--shadow-sm)'
        }}>
          {/* Encabezado en Guinda Institucional */}
          <div style={{ marginBottom: '1.75rem' }}>
            <h2 style={{
              fontSize: '1.5rem',
              fontWeight: 800,
              color: 'var(--ipn-guinda)',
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
              Accede a los servicios correspondientes a tu perfil.
            </p>
          </div>

          {/* Grid de 4 Tarjetas Blancas con Iconos Institucionales */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
            gap: '1.25rem'
          }}>
            {portals.map((p) => {
              const Icon = p.icono;
              return (
                <div
                  key={p.role}
                  style={{
                    backgroundColor: 'var(--bg-main)',
                    borderRadius: '10px',
                    border: '1px solid var(--border-color)',
                    padding: '1.5rem',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    boxShadow: '0 2px 6px rgba(0,0,0,0.03)',
                    transition: 'transform var(--transition-fast), box-shadow var(--transition-fast)'
                  }}
                >
                  <div>
                    <div style={{
                      color: 'var(--ipn-guinda)',
                      marginBottom: '0.85rem',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: 'rgba(89, 21, 47, 0.08)',
                      padding: '0.65rem',
                      borderRadius: '8px'
                    }}>
                      <Icon size={24} strokeWidth={2} />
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
                      marginBottom: '1.5rem',
                      minHeight: '2.5rem'
                    }}>
                      {p.subtitulo}
                    </p>
                  </div>

                  <button
                    onClick={() => onSelectRolePortal(p.role)}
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
