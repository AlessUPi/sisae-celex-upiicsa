import React, { useEffect, useState } from 'react';
import { 
  X, 
  CheckCircle2, 
  CalendarDays,
  FileCheck2,
  Landmark
} from 'lucide-react';
import type { AcademicLanguage, CelexCourse, AuthSession } from '../../types';
import { academicCatalogReader } from '../../layer2_business/catalogReadContracts';
import { validateCourseOpenForPreRegistration } from '../../layer2_business/enrollmentService';
import { GENERIC_LANGUAGE_VISUAL_URI, resolveLanguageVisual } from '../../utils/languageVisuals';

interface ActivityDetailModalProps {
  activity: CelexCourse | null;
  session?: AuthSession;
  isEnrolled: boolean;
  hasActiveRequest?: boolean;
  onViewActiveRequest?: () => void;
  onClose: () => void;
  onStartPreRegister: (course: CelexCourse) => void;
  onOpenAuth?: () => void;
  languagesCatalog?: readonly AcademicLanguage[];
  isRemoteMode?: boolean;
}

export const ActivityDetailModal: React.FC<ActivityDetailModalProps> = ({
  activity,
  session: _session,
  isEnrolled,
  hasActiveRequest = false,
  onViewActiveRequest,
  onClose,
  onStartPreRegister,
  onOpenAuth: _onOpenAuth,
  languagesCatalog,
  isRemoteMode = false,
}) => {
  const matchedRemoteLang =
    activity && languagesCatalog
      ? languagesCatalog.find(
          (l) => l.nombre.trim().toLowerCase() === activity.idioma.trim().toLowerCase()
        )
      : undefined;
  const resolvedVisual = activity
    ? matchedRemoteLang
      ? resolveLanguageVisual({
          nombre: matchedRemoteLang.nombre,
          codigo: matchedRemoteLang.codigo,
          flagAssetId: matchedRemoteLang.flagAssetId,
        })
      : isRemoteMode
      ? resolveLanguageVisual({ nombre: activity.idioma })
      : academicCatalogReader.resolveCourseVisual(activity.idioma)
    : null;
  const [imageSrc, setImageSrc] = useState<string>(
    resolvedVisual?.imageUri || GENERIC_LANGUAGE_VISUAL_URI
  );
  const [fallbackApplied, setFallbackApplied] = useState<boolean>(false);

  useEffect(() => {
    setImageSrc(resolvedVisual?.imageUri || GENERIC_LANGUAGE_VISUAL_URI);
    setFallbackApplied(false);
  }, [resolvedVisual?.imageUri]);

  if (!activity) return null;

  const handleImageError = () => {
    if (!fallbackApplied) {
      setFallbackApplied(true);
      setImageSrc(GENERIC_LANGUAGE_VISUAL_URI);
    }
  };

  const remoteReserved = isRemoteMode && typeof activity.reservasActivas === 'number'
    ? Math.max(0, activity.reservasActivas)
    : 0;
  const remoteAvailable = Math.max(0, activity.cupoMaximo - activity.cupoOcupado - remoteReserved);
  const eligibility = isRemoteMode
    ? {
        allowed:
          activity.activa &&
          (!matchedRemoteLang || matchedRemoteLang.activo) &&
          remoteAvailable > 0,
        code: !activity.activa
          ? ('COURSE_INACTIVE' as const)
          : matchedRemoteLang && !matchedRemoteLang.activo
          ? ('LANGUAGE_INACTIVE' as const)
          : remoteAvailable <= 0
          ? ('COURSE_FULL' as const)
          : ('OK' as const),
        availableSlots: remoteAvailable,
      }
    : validateCourseOpenForPreRegistration(activity);
  const isFull = eligibility.code === 'COURSE_FULL' || (isRemoteMode ? remoteAvailable <= 0 : activity.cupoOcupado >= activity.cupoMaximo);
  const isLanguageInactive = eligibility.code === 'LANGUAGE_INACTIVE';
  const isCourseInactive = eligibility.code === 'COURSE_INACTIVE';
  const availableSlots =
    eligibility.availableSlots ?? Math.max(0, activity.cupoMaximo - activity.cupoOcupado);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div 
        className="modal-content" 
        style={{ maxWidth: '780px' }} 
        onClick={(e) => e.stopPropagation()}
      >
        {/* Encabezado con Bandera / Imagen Local y Botón de Cierre */}
        <div style={{ position: 'relative', height: '220px', backgroundColor: '#0f172a', overflow: 'hidden' }}>
          <img
            src={imageSrc || GENERIC_LANGUAGE_VISUAL_URI}
            alt={`${activity.nombre} — ${resolvedVisual?.country || activity.idioma}`}
            onError={handleImageError}
            style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: 0.9 }}
          />
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: 'linear-gradient(to top, rgba(15,23,42,0.92) 0%, rgba(15,23,42,0.4) 55%, rgba(15,23,42,0.28) 100%)',
              pointerEvents: 'none'
            }}
          />
          <button
            onClick={onClose}
            className="btn btn-secondary btn-sm"
            aria-label="Cerrar ficha"
            style={{
              position: 'absolute',
              top: '14px',
              right: '14px',
              borderRadius: '50%',
              width: '40px',
              height: '40px',
              backgroundColor: 'rgba(0,0,0,0.65)',
              color: '#ffffff',
              border: 'none',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 10
            }}
          >
            <X size={18} />
          </button>

          <div style={{
            position: 'absolute',
            bottom: '14px',
            left: '16px',
            right: '16px',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            gap: '0.5rem'
          }}>
            <div>
              <span className="badge badge-gold" style={{ marginBottom: '0.5rem', marginRight: '0.5rem' }}>
                {activity.idioma} • {activity.subnivel || activity.nivel}
              </span>
              <span className="badge badge-guinda" style={{ backgroundColor: 'rgba(108,29,69,0.9)', color: '#ffffff', marginRight: '0.5rem' }}>
                {activity.modalidad}
              </span>
              {activity.semestrePeriodo && (
                <span className="badge badge-gold" data-testid="modal-period-badge">
                  Periodo {activity.semestrePeriodo}
                </span>
              )}
              <h2 style={{ color: '#ffffff', fontSize: '1.6rem', fontWeight: 800, textShadow: '0 2px 6px rgba(0,0,0,0.8)', marginTop: '0.35rem' }}>
                {activity.nombre}
              </h2>
            </div>
            
            <div style={{ textAlign: 'right', color: '#ffffff' }}>
              <span style={{ fontSize: '0.75rem', textTransform: 'uppercase', opacity: 0.9 }}>Cuota Interna IPN</span>
              <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#fef08a' }}>
                ${activity.costoInterno} MXN
              </div>
            </div>
          </div>
        </div>

        {/* Cuerpo del Modal con Información Estructurada (Documento CELEX p. 19-20) */}
        <div className="modal-body" style={{ padding: '1.75rem' }}>
          {/* Grid de Metadatos Rápidos */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: '1rem',
            padding: '1.25rem',
            backgroundColor: 'var(--bg-alt)',
            borderRadius: 'var(--radius-md)',
            marginBottom: '1.5rem'
          }}>
            <div>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Horario & Días</span>
              <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-main)', marginTop: '2px' }}>
                {activity.dias.join(', ')}
              </div>
              <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                {activity.horaInicio} - {activity.horaFin} ({activity.turno})
              </div>
            </div>

            <div>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Salón o Laboratorio</span>
              <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-main)', marginTop: '2px' }}>
                {activity.salonOEspacio}
              </div>
              <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Edificio CELEX UPIICSA</div>
            </div>

            <div>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Docente Titular</span>
              <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-main)', marginTop: '2px' }}>
                {activity.profesorNombre || 'Por asignar'}
              </div>
              <div style={{ fontSize: '0.85rem', color: 'var(--color-success)' }}>Acreditado CELEX</div>
            </div>

            <div>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Disponibilidad de Cupo</span>
              <div style={{ fontWeight: 700, fontSize: '0.9rem', color: isFull ? 'var(--color-danger)' : 'var(--color-success)', marginTop: '2px' }}>
                {availableSlots} lugares disponibles
              </div>
              <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                {activity.cupoOcupado} de {activity.cupoMaximo} registrados
              </div>
            </div>
          </div>

          {/* Cuotas de Recuperación Diferenciadas */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: '1rem',
            marginBottom: '1.5rem'
          }}>
            <div style={{
              padding: '1rem',
              border: '1px solid var(--border-color)',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--bg-card)'
            }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 600 }}>CUOTA ALUMNOS / EGRESADOS IPN</div>
              <div style={{ fontSize: '1.4rem', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.2rem' }}>
                ${activity.costoInterno}.00 MXN
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
                Requiere Boleta IPN vigente o constancia de egreso.
              </div>
            </div>

            <div style={{
              padding: '1rem',
              border: '1px solid var(--border-color)',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--bg-card)'
            }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 600 }}>CUOTA PÚBLICO GENERAL / EXTERNO</div>
              <div style={{ fontSize: '1.4rem', fontWeight: 800, color: 'var(--text-main)', marginTop: '0.2rem' }}>
                ${activity.costoExterno}.00 MXN
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
                Requiere RFC e identificación oficial vigente (INE/Pasaporte).
              </div>
            </div>
          </div>

          {/* Datos Bancarios Simulados de Demostración Académica */}
          <div style={{
            backgroundColor: 'rgba(197, 155, 39, 0.08)',
            border: '1px solid var(--ipn-oro)',
            borderRadius: 'var(--radius-md)',
            padding: '1rem 1.25rem',
            marginBottom: '1.5rem'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700, color: 'var(--header-sub-oro)', marginBottom: '0.5rem' }}>
              <Landmark size={18} />
              <span>Instrucciones Bancarias de Referencia (Entorno Simulado)</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem', fontSize: '0.85rem' }}>
              <div><strong>Banco (simulado):</strong> BBVA México</div>
              <div><strong>Convenio CIE (demo):</strong> 1849201</div>
              <div><strong>Concepto:</strong> CELEX UPIICSA {activity.semestrePeriodo || 'Vigente'}</div>
              <div><strong>Referencia:</strong> Tu Boleta o RFC</div>
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '0.65rem', lineHeight: 1.45 }}>
              <strong>Aviso de prototipo académico:</strong> Estos datos bancarios son simulados exclusivamente para fines de demostración. <strong>No realices pagos ni transferencias reales</strong> a estas referencias.
            </div>
          </div>

          {/* Descripción y Requisitos */}
          <div style={{ marginBottom: '1.5rem' }}>
            <h4 style={{ fontSize: '1.05rem', fontWeight: 700, marginBottom: '0.5rem' }}>Descripción del Programa Académico</h4>
            <p style={{ color: 'var(--text-secondary)', lineHeight: 1.6, fontSize: '0.95rem' }}>
              {activity.descripcion}
            </p>
          </div>

          <div style={{ marginBottom: '1.5rem' }}>
            <h4 style={{ fontSize: '1.05rem', fontWeight: 700, marginBottom: '0.5rem' }}>Requisitos de Ingreso y Documentación</h4>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
              <CheckCircle2 size={16} color="var(--color-success)" style={{ marginTop: '3px', flexShrink: 0 }} />
              <span>{activity.requisitos}</span>
            </div>
            {activity.fechaExamenDiagnostico && (
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.9rem', marginTop: '0.4rem' }}>
                <CalendarDays size={16} color="var(--ipn-oro)" style={{ marginTop: '3px', flexShrink: 0 }} />
                <span>Fecha límite para presentar Examen Diagnóstico / Ubicación: <strong>{activity.fechaExamenDiagnostico}</strong>.</span>
              </div>
            )}
          </div>

          {/* Botones de Acción */}
          <div style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1rem',
            borderTop: '1px solid var(--border-color)',
            paddingTop: '1.25rem'
          }}>
            <button onClick={onClose} className="btn btn-secondary">
              Cerrar Ficha
            </button>

            {isEnrolled ? (
              <div className="badge badge-success" style={{ padding: '0.6rem 1rem', fontSize: '0.9rem' }}>
                ✓ Ya estás inscrito en este curso
              </div>
            ) : hasActiveRequest ? (
              <div
                data-testid="detail-modal-active-request"
                style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.6rem' }}
              >
                <span className="badge badge-gold" style={{ padding: '0.55rem 0.9rem', fontSize: '0.86rem' }}>
                  Solicitud activa en trámite
                </span>
                {onViewActiveRequest && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onViewActiveRequest();
                    }}
                    className="btn btn-primary btn-sm"
                  >
                    Ir a Mis solicitudes
                  </button>
                )}
              </div>
            ) : isLanguageInactive ? (
              <div className="badge badge-danger" style={{ padding: '0.6rem 1rem', fontSize: '0.9rem' }}>
                Idioma no disponible para nuevas inscripciones
              </div>
            ) : isCourseInactive ? (
              <div className="badge badge-danger" style={{ padding: '0.6rem 1rem', fontSize: '0.9rem' }}>
                Curso inactivo para nuevas inscripciones
              </div>
            ) : isFull ? (
              <div className="badge badge-danger" style={{ padding: '0.6rem 1rem', fontSize: '0.9rem' }}>
                Cupo completo para este horario
              </div>
            ) : (
              <button
                onClick={() => {
                  onClose();
                  onStartPreRegister(activity);
                }}
                className="btn btn-primary btn-lg"
                style={{ fontWeight: 700 }}
              >
                <FileCheck2 size={18} />
                <span>Comenzar Pre-Registro para este Curso</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
