import React, { useEffect, useState } from 'react';
import { 
  Calendar, 
  Clock, 
  MapPin, 
  User, 
  ArrowUpRight,
  FileCheck2
} from 'lucide-react';
import type { AcademicLanguage, CelexCourse } from '../../types';
import { academicCatalogReader } from '../../layer2_business/catalogReadContracts';
import { GENERIC_LANGUAGE_VISUAL_URI, resolveLanguageVisual } from '../../utils/languageVisuals';

interface ActivityCardProps {
  activity: CelexCourse;
  onViewDetails: (activity: CelexCourse) => void;
  onEnrollDirectly?: (activity: CelexCourse) => void;
  isEnrolled?: boolean;
  hasActiveRequest?: boolean;
  onViewActiveRequest?: () => void;
  languagesCatalog?: readonly Pick<AcademicLanguage, 'id' | 'nombre' | 'codigo' | 'flagAssetId' | 'activo'>[];
  isRemoteMode?: boolean;
}

export const ActivityCard: React.FC<ActivityCardProps> = ({
  activity,
  onViewDetails,
  onEnrollDirectly,
  isEnrolled = false,
  hasActiveRequest = false,
  onViewActiveRequest,
  languagesCatalog,
  isRemoteMode = false,
}) => {
  // Nomenclatura institucional de grupos no confusa con MCER (Lámina 3.4)
  const codigoGrupo = activity.codigoGrupo || activity.subnivel || 'BAS-01';

  // Disponibilidad de lugares conforme a fórmula institucional (Lámina 3.5):
  // En modo SUPABASE_AUTH jamás se simulan reservas locales ni se presenta 0 como dato
  // confirmado cuando aún no se han consultado las solicitudes (integración en P1.4B).
  const capacidad = activity.cupoMaximo || 25;
  const inscritos = activity.cupoOcupado;
  const hasKnownReservations = !isRemoteMode || typeof activity.reservasActivas === 'number';
  const reservas = isRemoteMode
    ? (typeof activity.reservasActivas === 'number' ? activity.reservasActivas : 0)
    : activity.reservasActivas ?? Math.min(2, Math.max(0, capacidad - inscritos));
  const availableSlots = Math.max(0, capacidad - inscritos - reservas);

  const inscritosPct = Math.min(100, (inscritos / capacidad) * 100);
  const reservasPct = hasKnownReservations
    ? Math.min(100 - inscritosPct, (reservas / capacidad) * 100)
    : 0;
  const disponiblesPct = Math.max(0, 100 - inscritosPct - reservasPct);

  const isNoSlots = availableSlots === 0;
  const isLastSlots = availableSlots > 0 && availableSlots <= 5;

  const availabilityColor = isNoSlots ? 'var(--color-danger)' : isLastSlots ? 'var(--color-warning)' : 'var(--color-success)';
  const availabilityBadgeBg = isNoSlots ? 'var(--color-danger-bg)' : isLastSlots ? 'var(--color-warning-bg)' : 'var(--color-success-bg)';
  const availabilityText = isNoSlots ? 'Cupo agotado' : isLastSlots ? 'Últimos lugares' : 'Disponible';

  const matchedRemoteLang = languagesCatalog?.find(
    (l) => l.nombre.trim().toLowerCase() === activity.idioma.trim().toLowerCase()
  );
  const resolvedVisual = matchedRemoteLang
    ? resolveLanguageVisual({
        nombre: matchedRemoteLang.nombre,
        codigo: matchedRemoteLang.codigo,
        flagAssetId: matchedRemoteLang.flagAssetId,
      })
    : isRemoteMode
    ? resolveLanguageVisual({ nombre: activity.idioma })
    : academicCatalogReader.resolveCourseVisual(activity.idioma);
  const [imageSrc, setImageSrc] = useState<string>(resolvedVisual.imageUri);
  const [fallbackApplied, setFallbackApplied] = useState<boolean>(false);

  useEffect(() => {
    setImageSrc(resolvedVisual.imageUri);
    setFallbackApplied(false);
  }, [resolvedVisual.imageUri]);

  const handleImageError = () => {
    if (!fallbackApplied) {
      setFallbackApplied(true);
      setImageSrc(GENERIC_LANGUAGE_VISUAL_URI);
    }
  };

  return (
    <div className="card" style={{
      display: 'flex',
      flexDirection: 'column',
      height: '100%',
      position: 'relative'
    }}>
      {/* Imagen y Tags flotantes */}
      <div style={{
        position: 'relative',
        height: '180px',
        overflow: 'hidden',
        backgroundColor: 'var(--bg-alt)'
      }}>
        <img
          src={imageSrc || GENERIC_LANGUAGE_VISUAL_URI}
          alt={`${activity.nombre} — ${resolvedVisual.country}`}
          onError={handleImageError}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            transition: 'transform var(--transition-normal)'
          }}
          className="card-image-hover"
        />

        {/* Gradiente oscuro de alto contraste sobre la bandera/imagen para legibilidad */}
        <div style={{
          position: 'absolute',
          inset: 0,
          background: 'linear-gradient(to top, rgba(15,23,42,0.9) 0%, rgba(15,23,42,0.38) 55%, rgba(15,23,42,0.28) 100%)'
        }} />

        {/* Badges superiores con fondo sólido para alto contraste (Lámina 3) */}
        <div style={{
          position: 'absolute',
          top: '12px',
          left: '12px',
          right: '12px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}>
          <span style={{
            fontWeight: 800,
            fontSize: '0.75rem',
            backgroundColor: 'var(--ipn-guinda)',
            color: '#ffffff',
            padding: '3px 8px',
            borderRadius: '4px',
            boxShadow: '0 2px 4px rgba(0,0,0,0.35)'
          }}>
            {activity.idioma} • Grupo {codigoGrupo}
          </span>

          <span style={{
            fontSize: '0.75rem',
            fontWeight: 700,
            backgroundColor: '#ffffff',
            color: 'var(--ipn-oro-dark)',
            padding: '3px 8px',
            borderRadius: '4px',
            boxShadow: '0 2px 4px rgba(0,0,0,0.35)'
          }}>
            {activity.modalidad}
          </span>
        </div>

        {/* Datos en la base de la imagen */}
        <div style={{
          position: 'absolute',
          bottom: '12px',
          left: '12px',
          right: '12px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          color: '#ffffff'
        }}>
          <div>
            <div style={{ fontSize: '0.75rem', opacity: 0.9, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Nivel: {activity.nivel}
            </div>
            <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>
              {activity.turno}
              {activity.semestrePeriodo ? (
                <span data-testid="card-period-label"> · Periodo {activity.semestrePeriodo}</span>
              ) : null}
            </div>
          </div>

          <div style={{ textAlign: 'right' }}>
            <span style={{ fontSize: '0.75rem', opacity: 0.9 }}>Cuota IPN</span>
            <div style={{ fontSize: '1rem', fontWeight: 800, color: '#fef08a' }}>
              ${activity.costoInterno} MXN
            </div>
          </div>
        </div>
      </div>

      {/* Contenido del Taller / Curso */}
      <div style={{ padding: '1.25rem', display: 'flex', flexDirection: 'column', flexGrow: 1 }}>
        <h3 style={{
          fontSize: '1.2rem',
          fontWeight: 700,
          lineHeight: 1.3,
          marginBottom: '0.75rem',
          color: 'var(--text-main)'
        }}>
          {activity.nombre}
        </h3>

        <p style={{
          fontSize: '0.875rem',
          color: 'var(--text-secondary)',
          lineHeight: 1.5,
          marginBottom: '1rem',
          display: '-webkit-box',
          WebkitLineClamp: 2,
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden'
        }}>
          {activity.descripcion}
        </p>

        {/* Metadatos: Horario, Días, Salón, Profesor */}
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '0.45rem',
          fontSize: '0.825rem',
          color: 'var(--text-secondary)',
          marginBottom: '1rem'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Calendar size={15} color="var(--portal-icon-color)" style={{ flexShrink: 0 }} />
            <span>{activity.dias.join(', ')}</span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Clock size={15} color="var(--portal-icon-color)" style={{ flexShrink: 0 }} />
            <span>{activity.horaInicio} a {activity.horaFin} hrs</span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <MapPin size={15} color="var(--portal-icon-color)" style={{ flexShrink: 0 }} />
            <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {activity.salonOEspacio}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <User size={15} color="var(--portal-icon-color)" style={{ flexShrink: 0 }} />
            <span style={{ fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {activity.profesorNombre || 'Instructor por asignar'}
            </span>
          </div>
        </div>

        {/* Disponibilidad de Lugares Tripartita Conforme a Fórmula Oficial (Lámina 3.5) */}
        <div style={{
          marginTop: 'auto',
          marginBottom: '1rem',
          padding: '0.85rem 1rem',
          backgroundColor: 'var(--bg-alt)',
          borderRadius: '8px',
          border: '1px solid var(--border-color)'
        }}>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '0.45rem'
          }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px' }}>
              <span style={{ fontSize: '1.35rem', fontWeight: 800, color: availabilityColor, lineHeight: 1 }}>
                {availableSlots}
              </span>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
                lugares disponibles
              </span>
            </div>

            <span style={{
              fontSize: '0.72rem',
              fontWeight: 700,
              padding: '3px 8px',
              borderRadius: '10px',
              backgroundColor: availabilityBadgeBg,
              color: availabilityColor,
              border: `1px solid ${availabilityColor}33`
            }}>
              {availabilityText}
            </span>
          </div>

          {/* Barra Tripartita de Progreso (Inscritos: Guinda | Reservados: Dorado | Disponibles: Verde) */}
          <div 
            style={{
              height: '8px',
              borderRadius: '4px',
              backgroundColor: 'var(--border-color)',
              overflow: 'hidden',
              display: 'flex',
              width: '100%',
              marginBottom: '0.55rem'
            }}
            title={
              hasKnownReservations
                ? `Inscritos: ${inscritos} | En Reserva: ${reservas} | Disponibles: ${availableSlots}`
                : `Inscritos: ${inscritos} | Reservas: no disponible hasta P1.4B | Lugares sin inscripción: ${availableSlots}`
            }
          >
            <div
              style={{
                width: `${inscritosPct}%`,
                backgroundColor: '#59152F',
                transition: 'width 0.3s ease'
              }}
            />
            {hasKnownReservations && (
              <div
                style={{
                  width: `${reservasPct}%`,
                  backgroundColor: '#916733',
                  transition: 'width 0.3s ease'
                }}
              />
            )}
            <div
              style={{
                width: `${disponiblesPct}%`,
                backgroundColor: '#18794E',
                transition: 'width 0.3s ease'
              }}
            />
          </div>

          {/* Indicadores numéricos detallados */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '0.72rem',
            color: 'var(--text-secondary)',
            flexWrap: 'wrap',
            gap: '4px'
          }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <span style={{ width: '7px', height: '7px', borderRadius: '50%', backgroundColor: '#59152F', display: 'inline-block' }} />
              <span>{inscritos} inscritos</span>
            </span>
            {hasKnownReservations ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ width: '7px', height: '7px', borderRadius: '50%', backgroundColor: '#916733', display: 'inline-block' }} />
                <span>{reservas} reserva</span>
              </span>
            ) : (
              <span
                data-testid="remote-reservations-unavailable"
                title="El conteo de solicitudes en reserva estará disponible al integrar P1.4B"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--text-muted)' }}
              >
                <span style={{ width: '7px', height: '7px', borderRadius: '50%', backgroundColor: 'var(--border-color)', display: 'inline-block' }} />
                <span>Reservas: no disponible (P1.4B)</span>
              </span>
            )}
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <span style={{ width: '7px', height: '7px', borderRadius: '50%', backgroundColor: '#18794E', display: 'inline-block' }} />
              <span>{availableSlots} libres</span>
            </span>
            <span style={{ fontWeight: 700, color: 'var(--text-muted)' }}>
              Cap. {capacidad}
            </span>
          </div>
        </div>

        {/* Acciones del Card */}
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button
            onClick={() => onViewDetails(activity)}
            className="btn btn-secondary btn-sm"
            style={{ flex: 1 }}
          >
            <span>Ver Ficha</span>
            <ArrowUpRight size={14} />
          </button>

          {isEnrolled ? (
            <button className="btn btn-sm" disabled style={{ backgroundColor: 'var(--color-success-bg)', color: 'var(--color-success)', border: '1px solid var(--color-success)' }}>
              Inscrito
            </button>
          ) : hasActiveRequest ? (
            <button
              type="button"
              data-testid={`card-active-request-${activity.id}`}
              onClick={() => (onViewActiveRequest ? onViewActiveRequest() : onViewDetails(activity))}
              className="btn btn-sm btn-secondary"
              style={{
                flex: 1.2,
                backgroundColor: 'var(--color-warning-bg)',
                color: 'var(--header-title-color)',
                border: '1px solid var(--color-warning)',
                fontWeight: 700,
              }}
              title="Ya cuentas con una solicitud activa en trámite para este grupo"
            >
              <FileCheck2 size={14} />
              <span>Solicitud activa · Ver</span>
            </button>
          ) : (
            <button
              onClick={() => onEnrollDirectly ? onEnrollDirectly(activity) : onViewDetails(activity)}
              disabled={isNoSlots}
              className={`btn btn-sm ${isNoSlots ? 'btn-secondary' : 'btn-primary'}`}
              style={{
                flex: 1.2,
                cursor: isNoSlots ? 'not-allowed' : 'pointer',
                opacity: isNoSlots ? 0.65 : 1
              }}
            >
              <FileCheck2 size={14} />
              <span>{isNoSlots ? 'Sin disponibilidad' : 'Prerregistro'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
