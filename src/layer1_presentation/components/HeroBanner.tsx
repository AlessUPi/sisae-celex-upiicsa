import React from 'react';
import { 
  BookOpen, 
  Award, 
  CheckCircle2, 
  FileCheck2, 
  ShieldCheck, 
  Languages, 
  CreditCard, 
  User, 
  Globe 
} from 'lucide-react';
import logoUpiicsa from '../../assets/logo_upiicsa.jpg';

interface HeroBannerProps {
  totalActivities: number;
  totalStudents: number;
  totalRequests: number;
  onExploreClick: () => void;
  onOpenPreRegister: () => void;
  onOpenPortales?: () => void;
  onQuickDemoStudent: () => void;
  onQuickDemoExterno: () => void;
  onQuickDemoAdmin: () => void;
}

export const HeroBanner: React.FC<HeroBannerProps> = ({
  totalActivities,
  totalStudents,
  totalRequests,
  onExploreClick,
  onOpenPreRegister,
  onOpenPortales,
  onQuickDemoStudent,
  onQuickDemoExterno,
  onQuickDemoAdmin
}) => {
  return (
    <div style={{
      position: 'relative',
      backgroundColor: 'var(--bg-alt)',
      borderBottom: '1px solid var(--border-color)',
      paddingTop: '3.5rem',
      paddingBottom: '3.5rem'
    }}>
      <div className="container">
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
          gap: '2.5rem',
          alignItems: 'center'
        }}>
          {/* Columna Izquierda: Mensaje y Objetivos SISAE */}
          <div>
            <div style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem', width: '100%' }}>
              <span className="badge badge-guinda" style={{ fontSize: '0.8rem', padding: '0.35rem 0.8rem' }}>
                <Languages size={14} /> Módulo CELEX · Semestre 2026-2
              </span>
              <span className="badge badge-gold" style={{ fontSize: '0.8rem', padding: '0.35rem 0.8rem' }}>
                <Award size={14} /> Requisito de Titulación IPN
              </span>
              <span className="badge badge-info" style={{ fontSize: '0.8rem', padding: '0.35rem 0.8rem' }}>
                <ShieldCheck size={14} /> Unidad de Informática (UDI)
              </span>
            </div>

            <h1 style={{
              fontSize: '2.4rem',
              fontWeight: 800,
              lineHeight: 1.2,
              marginBottom: '1.25rem',
              letterSpacing: '-0.03em',
              color: 'var(--ipn-guinda)'
            }}>
              Sistema de Administración Escolar{' '}
              <span style={{ color: 'var(--ipn-oro)' }}>
                (SISAE) – Módulo CELEX
              </span>
            </h1>

            <p style={{
              fontSize: '1.05rem',
              color: 'var(--text-secondary)',
              marginBottom: '1.75rem',
              lineHeight: 1.6
            }}>
              Plataforma institucional para la gestión integral de los Cursos Extracurriculares de Lenguas Extranjeras en la UPIICSA. 
              Consulta la oferta académica de <strong>Inglés, Francés, Alemán e Italiano</strong>, realiza tu prerregistro en línea, carga tu comprobante bancario BBVA y obtén tu asignación oficial con código QR verificable.
            </p>

            {/* Acciones prioritarias */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.85rem', marginBottom: '2rem' }}>
              <button onClick={onOpenPreRegister} className="btn btn-primary btn-lg" style={{ fontWeight: 700 }}>
                <FileCheck2 size={19} />
                <span>Realizar Prerregistro</span>
              </button>

              <button onClick={onExploreClick} className="btn btn-secondary btn-lg" style={{ fontWeight: 700 }}>
                <BookOpen size={19} />
                <span>Consultar Oferta Académica</span>
              </button>

              {onOpenPortales && (
                <button 
                  onClick={onOpenPortales} 
                  className="btn btn-secondary btn-lg"
                  style={{
                    fontWeight: 700,
                    borderColor: 'var(--ipn-guinda)',
                    color: 'var(--ipn-guinda)'
                  }}
                  title="Acceso diferenciado a los 4 portales institucionales"
                >
                  <ShieldCheck size={19} />
                  <span>Portales por Perfil</span>
                </button>
              )}
            </div>

            {/* Accesos institucionales de verificación */}
            <div style={{
              backgroundColor: 'var(--bg-card)',
              padding: '1rem',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-color)',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.5rem'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.825rem', fontWeight: 700, color: 'var(--text-secondary)' }}>
                <ShieldCheck size={15} color="var(--ipn-guinda)" />
                <span>Simulación de Perfiles para Evaluación Institucional:</span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                <button
                  onClick={onQuickDemoStudent}
                  className="btn btn-sm btn-secondary"
                  style={{ fontSize: '0.8rem', padding: '0.35rem 0.65rem' }}
                  title="Acceso como Alumno Interno IPN con Boleta autorizada"
                >
                  <User size={14} style={{ marginRight: '4px' }} />
                  Alumno Interno (Boleta)
                </button>
                <button
                  onClick={onQuickDemoExterno}
                  className="btn btn-sm btn-secondary"
                  style={{ fontSize: '0.8rem', padding: '0.35rem 0.65rem' }}
                  title="Acceso como Aspirante Externo con RFC"
                >
                  <Globe size={14} style={{ marginRight: '4px' }} />
                  Aspirante Externo (RFC)
                </button>
                <button
                  onClick={onQuickDemoAdmin}
                  className="btn btn-sm btn-gold"
                  style={{ fontSize: '0.8rem', padding: '0.35rem 0.65rem' }}
                  title="Acceso al Portal de Coordinación y Control Escolar"
                >
                  <ShieldCheck size={14} style={{ marginRight: '4px' }} />
                  Coordinación CELEX / UDI
                </button>
              </div>
            </div>
          </div>

          {/* Columna Derecha: Tarjeta Institucional de Beneficios y Cuentas Oficiales */}
          <div>
            <div className="card" style={{
              padding: '1.75rem',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              boxShadow: 'var(--shadow-xl)',
              position: 'relative'
            }}>
              <div style={{
                position: 'absolute',
                top: '-12px',
                right: '20px',
                backgroundColor: 'var(--ipn-guinda)',
                color: '#ffffff',
                padding: '0.25rem 0.75rem',
                borderRadius: 'var(--radius-full)',
                fontSize: '0.75rem',
                fontWeight: 700
              }}>
                Plataforma Oficial UPIICSA
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.25rem' }}>
                <div style={{
                  backgroundColor: '#ffffff',
                  padding: '3px 6px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  display: 'flex',
                  alignItems: 'center',
                  boxShadow: '0 2px 5px rgba(0,0,0,0.05)'
                }}>
                  <img src={logoUpiicsa} alt="UPIICSA" style={{ height: '36px', width: 'auto', objectFit: 'contain' }} />
                </div>
                <div>
                  <h3 style={{ fontSize: '1.15rem', fontWeight: 800 }}>Módulo CELEX UPIICSA</h3>
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Cursos Extracurriculares de Lenguas Extranjeras</p>
                </div>
              </div>

              {/* Indicadores clave */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: '0.75rem',
                marginBottom: '1.5rem',
                textAlign: 'center'
              }}>
                <div style={{ padding: '0.75rem', background: 'var(--bg-alt)', borderRadius: 'var(--radius-md)' }}>
                  <div style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--ipn-guinda)' }}>
                    {totalActivities}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Cursos de Idiomas</div>
                </div>

                <div style={{ padding: '0.75rem', background: 'var(--bg-alt)', borderRadius: 'var(--radius-md)' }}>
                  <div style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--ipn-oro-dark)' }}>
                    {totalRequests}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Solicitudes SISAE</div>
                </div>

                <div style={{ padding: '0.75rem', background: 'var(--bg-alt)', borderRadius: 'var(--radius-md)' }}>
                  <div style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--color-success)' }}>
                    {totalStudents}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Alumnos Inscritos</div>
                </div>
              </div>

              {/* Cuotas oficiales de recuperación */}
              <div style={{
                border: '1px dashed var(--border-color)',
                padding: '1rem',
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'var(--bg-alt)',
                marginBottom: '1.25rem'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', fontWeight: 700, fontSize: '0.85rem' }}>
                  <CreditCard size={16} color="var(--ipn-guinda)" />
                  <span>Cuotas Institucionales de Recuperación:</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.25rem' }}>
                  <span>Comunidad IPN (Alumnos / Egresados):</span>
                  <strong style={{ color: 'var(--ipn-guinda)' }}>$850.00 MXN</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.25rem' }}>
                  <span>Público General / Externos:</span>
                  <strong style={{ color: 'var(--text-main)' }}>$1,450.00 MXN</strong>
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.4rem' }}>
                  Convenio BBVA CIE IPN: <strong>1849201</strong> • Concepto: CELEX UPIICSA
                </div>
              </div>

              {/* Checklist de beneficios del SISAE */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '0.85rem' }}>
                  <CheckCircle2 size={16} color="var(--color-success)" style={{ flexShrink: 0 }} />
                  <span>Bandeja centralizada de revisión y control de cupos</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '0.85rem' }}>
                  <CheckCircle2 size={16} color="var(--color-success)" style={{ flexShrink: 0 }} />
                  <span>Emisión de constancia con código QR y validación oficial</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '0.85rem' }}>
                  <CheckCircle2 size={16} color="var(--color-success)" style={{ flexShrink: 0 }} />
                  <span>Arquitectura escalable a Seminarios de Titulación y Cursos</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
