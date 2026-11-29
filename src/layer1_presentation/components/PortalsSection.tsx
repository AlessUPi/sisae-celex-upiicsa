import React from 'react';
import { 
  GraduationCap, 
  Award, 
  UserCheck, 
  ShieldCheck, 
  ArrowRight,
  CheckCircle2
} from 'lucide-react';

interface PortalsSectionProps {
  onSelectRolePortal: (role: 'ALUMNO' | 'DOCENTE' | 'ADMINISTRATIVO' | 'COORDINADOR') => void;
  onOpenAuth: () => void;
}

export const PortalsSection: React.FC<PortalsSectionProps> = ({
  onSelectRolePortal,
  onOpenAuth
}) => {
  const portals = [
    {
      role: 'ALUMNO' as const,
      titulo: 'Portal del Alumno / Aspirante',
      subtitulo: 'Servicios Escolares para la Comunidad Estudiantil',
      icono: GraduationCap,
      servicios: [
        'Consulta de oferta académica de idiomas y cupos',
        'Pre-registro digital y carga de comprobante BBVA',
        'Horarios de clase asignados en el Edificio CELEX',
        'Consulta de calificaciones por ordinarios (1er, 2do y Final)',
        'Descarga de constancias oficiales de acreditación para titulación'
      ],
      accionTexto: 'Acceder al Portal del Alumno',
      colorBorde: 'var(--ipn-guinda)'
    },
    {
      role: 'DOCENTE' as const,
      titulo: 'Portal Docente',
      subtitulo: 'Gestión Académica de Grupos y Evaluaciones',
      icono: Award,
      servicios: [
        'Consulta de grupos asignados y salones de clase',
        'Listas oficiales de alumnos inscritos',
        'Registro diario de asistencias escolares',
        'Captura de evaluaciones parciales y exámenes ordinarios',
        'Horarios y calendario de entrega de actas a la UDI'
      ],
      accionTexto: 'Acceder al Portal Docente',
      colorBorde: 'var(--ipn-guinda-secundario)'
    },
    {
      role: 'ADMINISTRATIVO' as const,
      titulo: 'Portal Administrativo',
      subtitulo: 'Cotejo Documental y Control Escolar',
      icono: UserCheck,
      servicios: [
        'Bandeja centralizada de solicitudes de pre-registro',
        'Validación y cotejo de comprobantes bancarios BBVA',
        'Asignación oficial de folios y control de cupos',
        'Expedientes digitales de alumnos internos y externos',
        'Emisión y validación de constancias escolares'
      ],
      accionTexto: 'Acceder al Portal Administrativo',
      colorBorde: 'var(--ipn-oro)'
    },
    {
      role: 'COORDINADOR' as const,
      titulo: 'Portal de Coordinación',
      subtitulo: 'Supervisión Curricular, Directiva y Auditoría',
      icono: ShieldCheck,
      servicios: [
        'Catálogo de cursos de lenguas extranjeras y niveles',
        'Plantilla y asignación de profesores titulares',
        'Planificación semestral de horarios y salones',
        'Publicación y gestión de convocatorias oficiales',
        'Reportes ejecutivos de matrícula y bitácora de auditoría'
      ],
      accionTexto: 'Acceder a Coordinación',
      colorBorde: '#374151'
    }
  ];

  return (
    <section id="portales-institucionales" style={{
      padding: '4rem 0',
      backgroundColor: 'var(--bg-alt)',
      borderTop: '1px solid var(--border-color)',
      borderBottom: '1px solid var(--border-color)'
    }}>
      <div className="container">
        {/* Encabezado de la sección */}
        <div style={{ textAlign: 'center', maxWidth: '780px', margin: '0 auto 3rem' }}>
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.5rem',
            padding: '0.35rem 0.85rem',
            borderRadius: 'var(--radius-full)',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            fontSize: '0.8rem',
            fontWeight: 700,
            color: 'var(--ipn-guinda)',
            marginBottom: '0.75rem'
          }}>
            <ShieldCheck size={15} />
            <span>Separación de Responsabilidades y Servicios Escolares</span>
          </div>
          <h2 style={{ fontSize: '2.2rem', fontWeight: 800, color: 'var(--ipn-guinda)', letterSpacing: '-0.02em' }}>
            Portales Institucionales SISAE CELEX
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '1.02rem', marginTop: '0.5rem', lineHeight: 1.5 }}>
            Acceso diferenciado según tu perfil institucional. Cada portal cuenta con herramientas diseñadas específicamente para sus responsabilidades escolares.
          </p>
        </div>

        {/* Grid de las 4 Tarjetas */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(270px, 1fr))',
          gap: '1.5rem',
          alignItems: 'stretch'
        }}>
          {portals.map((p) => {
            const Icon = p.icono;
            return (
              <div
                key={p.role}
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border-color)',
                  borderTop: `4px solid ${p.colorBorde}`,
                  padding: '1.75rem 1.5rem',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  boxShadow: 'var(--shadow-sm)',
                  transition: 'transform 0.2s ease, box-shadow 0.2s ease'
                }}
              >
                <div>
                  <div style={{
                    width: '46px',
                    height: '46px',
                    borderRadius: 'var(--radius-md)',
                    backgroundColor: 'var(--bg-alt)',
                    color: 'var(--ipn-guinda)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginBottom: '1.25rem',
                    border: '1px solid var(--border-color)'
                  }}>
                    <Icon size={24} />
                  </div>

                  <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--text-main)', marginBottom: '0.35rem' }}>
                    {p.titulo}
                  </h3>
                  <p style={{ fontSize: '0.825rem', color: 'var(--text-muted)', marginBottom: '1.25rem', fontWeight: 600 }}>
                    {p.subtitulo}
                  </p>

                  <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '1rem', marginBottom: '1.5rem' }}>
                    <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.75rem' }}>
                      Servicios Disponibles
                    </div>
                    <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                      {p.servicios.map((s, idx) => (
                        <li key={idx} style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                          <CheckCircle2 size={15} color="var(--ipn-guinda)" style={{ flexShrink: 0, marginTop: '2px' }} />
                          <span>{s}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div style={{ paddingTop: '1rem', borderTop: '1px solid var(--border-color)' }}>
                  <button
                    onClick={() => onSelectRolePortal(p.role)}
                    className="btn btn-primary"
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '0.5rem',
                      fontWeight: 700,
                      fontSize: '0.9rem',
                      padding: '0.65rem 1rem'
                    }}
                  >
                    <span>{p.accionTexto}</span>
                    <ArrowRight size={16} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Nota Institucional de Seguridad y Unificación */}
        <div style={{
          marginTop: '2.5rem',
          backgroundColor: 'var(--bg-card)',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border-color)',
          padding: '1.25rem 1.5rem',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
            <div style={{
              backgroundColor: 'var(--bg-alt)',
              padding: '8px',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--ipn-guinda)'
            }}>
              <ShieldCheck size={22} />
            </div>
            <div>
              <div style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-main)' }}>
                Inicio de Sesión Unificado y Control de Accesos por Credencial
              </div>
              <div style={{ fontSize: '0.825rem', color: 'var(--text-secondary)' }}>
                El sistema detecta automáticamente tu rol institucional (Boleta, RFC o Clave de empleado) y restringe la navegación al portal autorizado.
              </div>
            </div>
          </div>

          <button
            onClick={onOpenAuth}
            className="btn btn-secondary btn-sm"
            style={{ fontWeight: 700, whiteSpace: 'nowrap' }}
          >
            Identificarse en el Sistema
          </button>
        </div>
      </div>
    </section>
  );
};
