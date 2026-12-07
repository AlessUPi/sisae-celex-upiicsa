import React from 'react';
import { 
  BookOpen, 
  FileCheck2, 
  ChevronRight,
  CreditCard,
  Calendar,
  FileText,
  RefreshCw
} from 'lucide-react';
import type { AcademicLanguage } from '../../types';
import { academicCatalogReader } from '../../layer2_business/catalogReadContracts';
import { GENERIC_LANGUAGE_VISUAL_URI, resolveLanguageVisual } from '../../utils/languageVisuals';
import logoCelex from '../../assets/logo_celex.jpg';

interface HeroBannerProps {
  onExploreClick: () => void;
  onOpenPreRegister: () => void;
  onOpenCalendar?: () => void;
  onOpenManual?: () => void;
  remoteActiveLanguages?: readonly Pick<AcademicLanguage, 'id' | 'nombre' | 'codigo' | 'flagAssetId' | 'activo'>[];
  isRemoteMode?: boolean;
  languagesLoading?: boolean;
  languagesError?: string | null;
  onRetryLanguages?: () => void;
}

export const HeroBanner: React.FC<HeroBannerProps> = ({
  onExploreClick,
  onOpenPreRegister,
  onOpenCalendar,
  onOpenManual,
  remoteActiveLanguages,
  isRemoteMode = false,
  languagesLoading = false,
  languagesError = null,
  onRetryLanguages,
}) => {
  const [showCuotas, setShowCuotas] = React.useState(false);
  const activeLanguages = isRemoteMode
    ? (remoteActiveLanguages ?? []).filter((l) => l.activo)
    : academicCatalogReader.getActiveLanguages();

  return (
    <div style={{
      backgroundColor: 'var(--bg-main)',
      borderBottom: '1px solid var(--border-color)',
      paddingTop: '2.5rem',
      paddingBottom: '3rem'
    }}>
      <div className="container" style={{ maxWidth: '1240px', margin: '0 auto' }}>
        
        {/* Distribución Responsiva: 1 columna en móvil, 2 en escritorio (Lámina 2.1) */}
        <div className="hero-grid">
          
          {/* Columna Izquierda: Identidad y Acciones de Bienvenida */}
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: 0 }}>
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
              marginBottom: '1.75rem',
              maxWidth: '540px'
            }}>
              Consulta la oferta académica, realiza tu prerregistro y da seguimiento a tus servicios escolares en línea.
            </p>

            {/* Acciones principales (Ancho completo en celulares) */}
            <div className="hero-buttons" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.85rem' }}>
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
              marginTop: '1.75rem',
              padding: '0.85rem 1.15rem',
              backgroundColor: 'var(--bg-card)',
              borderRadius: '10px',
              border: '1px solid var(--border-color)',
              display: 'flex',
              alignItems: 'center',
              gap: '1rem',
              boxShadow: 'var(--shadow-sm)',
              maxWidth: '480px',
              width: '100%',
              boxSizing: 'border-box'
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
                  style={{ height: '48px', width: 'auto', objectFit: 'contain' }}
                />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--header-sub-guinda)', letterSpacing: '0.02em' }}>
                  CELEX · UPIICSA
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '2px', lineHeight: 1.4 }}>
                  Centro de Lenguas Extranjeras · UPIICSA
                </div>
              </div>
            </div>
          </div>

          {/* Columna Derecha: Tarjeta Blanca Unificada de Idiomas e Información para Aspirantes */}
          <div style={{
            backgroundColor: 'var(--bg-card)',
            borderRadius: '12px',
            border: '1px solid var(--border-color)',
            padding: '1.5rem',
            boxShadow: 'var(--shadow-sm)',
            minWidth: 0
          }}>
            {/* Oferta de idiomas dinámica (catálogo remoto en SUPABASE_AUTH, local en DEMO_ISOLATED) */}
            <div style={{ marginBottom: '1.5rem' }}>
              <h3 style={{
                fontSize: '1rem',
                fontWeight: 700,
                color: 'var(--text-main)',
                marginBottom: '0.85rem'
              }}>
                Oferta de idiomas
              </h3>

              {isRemoteMode && languagesLoading ? (
                <div
                  role="status"
                  data-testid="hero-languages-loading"
                  style={{
                    padding: '1rem',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-alt)',
                    fontSize: '0.84rem',
                    color: 'var(--text-secondary)',
                    textAlign: 'center',
                  }}
                >
                  Cargando idiomas activos desde Supabase…
                </div>
              ) : isRemoteMode && languagesError ? (
                <div
                  role="alert"
                  data-testid="hero-languages-error"
                  style={{
                    padding: '0.9rem 1rem',
                    borderRadius: '8px',
                    border: '1px solid var(--color-danger)',
                    backgroundColor: 'var(--bg-alt)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.6rem',
                    fontSize: '0.82rem',
                    color: 'var(--text-main)',
                  }}
                >
                  <span>No fue posible consultar el catálogo de idiomas activos: {languagesError}</span>
                  {onRetryLanguages && (
                    <button
                      type="button"
                      onClick={onRetryLanguages}
                      className="btn btn-secondary btn-sm"
                      style={{ width: 'fit-content', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                    >
                      <RefreshCw size={14} /> Reintentar
                    </button>
                  )}
                </div>
              ) : activeLanguages.length === 0 ? (
                <div
                  data-testid="hero-languages-empty"
                  style={{
                    padding: '1rem',
                    borderRadius: '8px',
                    border: '1px dashed var(--border-color)',
                    backgroundColor: 'var(--bg-alt)',
                    fontSize: '0.84rem',
                    color: 'var(--text-secondary)',
                    textAlign: 'center',
                  }}
                >
                  Por el momento no hay idiomas activos publicados en el catálogo.
                </div>
              ) : (
                <div className="languages-grid" data-testid="hero-languages-grid">
                  {activeLanguages.map((lang) => {
                    const visual = resolveLanguageVisual({
                      nombre: lang.nombre,
                      codigo: lang.codigo,
                      flagAssetId: lang.flagAssetId,
                    });
                    return (
                      <div
                        key={lang.id}
                        data-testid={`hero-language-item-${lang.codigo}`}
                        style={{
                          padding: '0.65rem 0.5rem',
                          backgroundColor: 'var(--lang-siglas-bg)',
                          borderRadius: '8px',
                          border: '1px solid var(--border-color)',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: '0.3rem',
                          textAlign: 'center',
                          minWidth: 0,
                        }}
                      >
                        <img
                          src={visual.imageUri || GENERIC_LANGUAGE_VISUAL_URI}
                          alt={`Bandera de ${lang.nombre}`}
                          onError={(e) => {
                            if (e.currentTarget.src !== GENERIC_LANGUAGE_VISUAL_URI) {
                              e.currentTarget.src = GENERIC_LANGUAGE_VISUAL_URI;
                            }
                          }}
                          style={{
                            width: '32px',
                            height: '21px',
                            objectFit: 'cover',
                            borderRadius: '3px',
                            border: '1px solid var(--border-color)',
                          }}
                        />
                        <div style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--lang-siglas-color)', lineHeight: 1.1 }}>
                          {lang.codigo}
                        </div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.2, overflowWrap: 'anywhere' }}>
                          {lang.nombre}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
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
