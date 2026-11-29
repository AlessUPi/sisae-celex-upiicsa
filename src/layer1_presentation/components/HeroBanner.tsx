import React from 'react';
import { 
  BookOpen, 
  FileCheck2, 
  ChevronRight,
  CreditCard,
  Calendar,
  FileText
} from 'lucide-react';
import logoCelex from '../../assets/logo_celex.jpg';

interface HeroBannerProps {
  onExploreClick: () => void;
  onOpenPreRegister: () => void;
  onOpenCalendar?: () => void;
  onOpenManual?: () => void;
}

export const HeroBanner: React.FC<HeroBannerProps> = ({
  onExploreClick,
  onOpenPreRegister,
  onOpenCalendar,
  onOpenManual
}) => {
  const [showCuotas, setShowCuotas] = React.useState(false);

  return (
    <div style={{
      backgroundColor: 'var(--bg-main)',
      borderBottom: '1px solid var(--border-color)',
      paddingTop: '2.5rem',
      paddingBottom: '3rem'
    }}>
      <div className="container" style={{ maxWidth: '1240px', margin: '0 auto' }}>
        
        {/* Distribución a Dos Columnas en Escritorio (Lámina 2.1) */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))',
          gap: '2.5rem',
          alignItems: 'start'
        }}>
          
          {/* Columna Izquierda: Identidad y Acciones de Bienvenida */}
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
            <div style={{
              fontSize: '0.85rem',
              fontWeight: 800,
              letterSpacing: '0.06em',
              color: 'var(--header-sub-oro)',
              textTransform: 'uppercase',
              marginBottom: '0.5rem'
            }}>
              Centro de Lenguas Extranjeras · UPIICSA
            </div>

            <h1 style={{
              fontSize: '2.6rem',
              fontWeight: 800,
              lineHeight: 1.15,
              color: 'var(--hero-title-color)',
              letterSpacing: '-0.02em',
              marginBottom: '0.35rem'
            }}>
              Sistema de Administración Escolar
            </h1>

            <div style={{
              fontSize: '1.35rem',
              fontWeight: 700,
              color: 'var(--header-sub-oro)',
              marginBottom: '1rem'
            }}>
              SISAE – Módulo CELEX
            </div>

            <p style={{
              fontSize: '1.05rem',
              color: 'var(--text-secondary)',
              lineHeight: 1.6,
              marginBottom: '2rem',
              maxWidth: '540px'
            }}>
              Consulta la oferta académica, realiza tu prerregistro y da seguimiento a tus servicios escolares en línea.
            </p>

            {/* Acciones principales */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.85rem' }}>
              <button
                onClick={onOpenPreRegister}
                className="btn btn-primary"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  fontWeight: 700,
                  padding: '0.8rem 1.6rem',
                  fontSize: '0.95rem',
                  borderRadius: '6px'
                }}
              >
                <FileCheck2 size={18} />
                <span>Realizar prerregistro</span>
              </button>

              <button
                onClick={onExploreClick}
                className="btn btn-secondary"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  fontWeight: 600,
                  padding: '0.8rem 1.6rem',
                  fontSize: '0.95rem',
                  borderRadius: '6px'
                }}
              >
                <BookOpen size={18} />
                <span>Consultar oferta académica</span>
              </button>
            </div>

            {/* Ubicación Oficial del Logotipo CELEX UPIICSA (Lámina 2 / Imagen 1) */}
            <div style={{
              marginTop: '2rem',
              padding: '1rem 1.25rem',
              backgroundColor: 'var(--bg-card)',
              borderRadius: '10px',
              border: '1px solid var(--border-color)',
              display: 'flex',
              alignItems: 'center',
              gap: '1.25rem',
              boxShadow: 'var(--shadow-sm)',
              maxWidth: '480px'
            }}>
              <div style={{
                backgroundColor: '#ffffff',
                padding: '4px 8px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}>
                <img 
                  src={logoCelex} 
                  alt="Logotipo Oficial CELEX UPIICSA" 
                  style={{ height: '54px', width: 'auto', objectFit: 'contain' }}
                />
              </div>
              <div>
                <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--header-sub-guinda)', letterSpacing: '0.02em' }}>
                  CELEX · UPIICSA
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '2px', lineHeight: 1.4 }}>
                  Centro de Lenguas Extranjeras · Unidad Profesional Interdisciplinaria de Ingeniería y Ciencias Sociales y Administrativas
                </div>
              </div>
            </div>
          </div>

          {/* Columna Derecha: Tarjeta Blanca Unificada de Idiomas e Información para Aspirantes */}
          <div style={{
            backgroundColor: 'var(--bg-card)',
            borderRadius: '12px',
            border: '1px solid var(--border-color)',
            padding: '1.75rem',
            boxShadow: 'var(--shadow-sm)'
          }}>
            {/* Oferta de idiomas: Abreviaturas EN, FR, DE, IT */}
            <div style={{ marginBottom: '1.5rem' }}>
              <h3 style={{
                fontSize: '1rem',
                fontWeight: 700,
                color: 'var(--text-main)',
                marginBottom: '0.85rem'
              }}>
                Oferta de idiomas
              </h3>

              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(4, 1fr)',
                gap: '0.75rem',
                textAlign: 'center'
              }}>
                <div style={{ padding: '0.75rem 0.5rem', backgroundColor: 'var(--lang-siglas-bg)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--lang-siglas-color)' }}>EN</div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '2px' }}>Inglés</div>
                </div>

                <div style={{ padding: '0.75rem 0.5rem', backgroundColor: 'var(--lang-siglas-bg)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--lang-siglas-color)' }}>FR</div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '2px' }}>Francés</div>
                </div>

                <div style={{ padding: '0.75rem 0.5rem', backgroundColor: 'var(--lang-siglas-bg)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--lang-siglas-color)' }}>DE</div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '2px' }}>Alemán</div>
                </div>

                <div style={{ padding: '0.75rem 0.5rem', backgroundColor: 'var(--lang-siglas-bg)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--lang-siglas-color)' }}>IT</div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '2px' }}>Italiano</div>
                </div>
              </div>
            </div>

            {/* Información para aspirantes */}
            <div>
              <h3 style={{
                fontSize: '1rem',
                fontWeight: 700,
                color: 'var(--text-main)',
                marginBottom: '0.65rem'
              }}>
                Información para aspirantes
              </h3>

              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {/* 1. Requisitos de inscripción */}
                <button
                  onClick={onOpenManual}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '0.85rem 0.5rem',
                    background: 'none',
                    border: 'none',
                    borderBottom: '1px solid var(--border-color)',
                    color: 'var(--text-main)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    fontSize: '0.9rem',
                    fontWeight: 500
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                    <FileText size={17} color="var(--text-muted)" />
                    <span>Requisitos de inscripción</span>
                  </div>
                  <ChevronRight size={17} color="var(--text-muted)" />
                </button>

                {/* 2. Cuotas de recuperación */}
                <div style={{ borderBottom: '1px solid var(--border-color)' }}>
                  <button
                    onClick={() => setShowCuotas(!showCuotas)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      width: '100%',
                      padding: '0.85rem 0.5rem',
                      background: 'none',
                      border: 'none',
                      color: 'var(--text-main)',
                      cursor: 'pointer',
                      textAlign: 'left',
                      fontSize: '0.9rem',
                      fontWeight: 500
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                      <CreditCard size={17} color="var(--text-muted)" />
                      <span>Cuotas de recuperación</span>
                    </div>
                    <ChevronRight size={17} color="var(--text-muted)" style={{ transform: showCuotas ? 'rotate(90deg)' : 'none', transition: 'transform 0.2s' }} />
                  </button>
                  {showCuotas && (
                    <div style={{
                      padding: '0.75rem 1rem 1rem 2.25rem',
                      backgroundColor: 'var(--bg-alt)',
                      borderRadius: '6px',
                      marginBottom: '0.5rem',
                      fontSize: '0.85rem',
                      lineHeight: 1.5
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
                        <span>Comunidad IPN (Alumnos y Egresados):</span>
                        <strong style={{ color: 'var(--ipn-guinda)' }}>$850.00 MXN</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
                        <span>Público General y Externos:</span>
                        <strong>$1,450.00 MXN</strong>
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
                        Depósito bancario BBVA · Convenio CIE IPN: <strong>1849201</strong> · Concepto: CELEX UPIICSA
                      </div>
                    </div>
                  )}
                </div>

                {/* 3. Calendario escolar */}
                <button
                  onClick={onOpenCalendar}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '0.85rem 0.5rem',
                    background: 'none',
                    border: 'none',
                    borderBottom: '1px solid var(--border-color)',
                    color: 'var(--text-main)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    fontSize: '0.9rem',
                    fontWeight: 500
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                    <Calendar size={17} color="var(--text-muted)" />
                    <span>Calendario escolar</span>
                  </div>
                  <ChevronRight size={17} color="var(--text-muted)" />
                </button>

                {/* 4. Proceso de prerregistro */}
                <button
                  onClick={onOpenPreRegister}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '0.85rem 0.5rem',
                    background: 'none',
                    border: 'none',
                    color: 'var(--text-main)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    fontSize: '0.9rem',
                    fontWeight: 500
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                    <FileCheck2 size={17} color="var(--text-muted)" />
                    <span>Proceso de prerregistro</span>
                  </div>
                  <ChevronRight size={17} color="var(--text-muted)" />
                </button>
              </div>
            </div>

          </div>

        </div>

      </div>
    </div>
  );
};
