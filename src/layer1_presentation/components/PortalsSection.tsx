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
      subtitulo: 'Acceso autenticado',
      icono: GraduationCap
    },
    {
      role: 'DOCENTE' as const,
      titulo: 'Portal docente',
      subtitulo: 'Acceso autenticado',
      icono: BookOpen
    },
    {
      role: 'ADMINISTRATIVO' as const,
      titulo: 'Portal administrativo',
      subtitulo: 'Acceso autenticado',
      icono: ClipboardList
    },
    {
      role: 'COORDINADOR' as const,
      titulo: 'Portal de coordinación',
      subtitulo: 'Acceso autenticado',
      icono: ShieldCheck
    }
  ];

  return (
    <section id="servicios-escolares" style={{
      padding: '3.5rem 0 4rem',
      backgroundColor: '#111827',
      color: '#ffffff'
    }}>
      <div className="container" style={{ maxWidth: '820px', margin: '0 auto' }}>
        <h2 style={{
          fontSize: '1.25rem',
          fontWeight: 700,
          color: '#ffffff',
          marginBottom: '1.5rem',
          letterSpacing: '-0.01em'
        }}>
          Servicios escolares
        </h2>

        {/* Grid de 4 Tarjetas Idéntico al Diseño Propuesto en Image 4 */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
          gap: '1.25rem'
        }}>
          {portals.map((p) => {
            const Icon = p.icono;
            return (
              <div
                key={p.role}
                style={{
                  backgroundColor: '#1f2937',
                  borderRadius: '10px',
                  border: '1px solid #374151',
                  padding: '1.75rem 1.5rem',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  textAlign: 'center',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.25)'
                }}
              >
                <div style={{
                  color: '#9ca3af',
                  marginBottom: '1rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}>
                  <Icon size={28} strokeWidth={1.75} />
                </div>

                <h3 style={{
                  fontSize: '1.05rem',
                  fontWeight: 700,
                  color: '#ffffff',
                  marginBottom: '0.25rem'
                }}>
                  {p.titulo}
                </h3>

                <p style={{
                  fontSize: '0.8rem',
                  color: '#9ca3af',
                  marginBottom: '1.5rem'
                }}>
                  {p.subtitulo}
                </p>

                <button
                  onClick={() => onSelectRolePortal(p.role)}
                  style={{
                    width: '100%',
                    backgroundColor: 'var(--ipn-guinda)',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: '6px',
                    padding: '0.6rem 1.25rem',
                    fontSize: '0.9rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    transition: 'background-color 0.15s ease'
                  }}
                  onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'var(--ipn-guinda-secundario)'}
                  onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'var(--ipn-guinda)'}
                >
                  Ingresar
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
