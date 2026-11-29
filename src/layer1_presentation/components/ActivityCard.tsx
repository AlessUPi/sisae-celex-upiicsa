import React from 'react';
import { 
  Calendar, 
  Clock, 
  MapPin, 
  User, 
  ArrowUpRight,
  FileCheck2
} from 'lucide-react';
import type { CelexCourse } from '../../types';

interface ActivityCardProps {
  activity: CelexCourse;
  onViewDetails: (activity: CelexCourse) => void;
  onEnrollDirectly?: (activity: CelexCourse) => void;
  isEnrolled?: boolean;
}

export const ActivityCard: React.FC<ActivityCardProps> = ({
  activity,
  onViewDetails,
  onEnrollDirectly,
  isEnrolled = false
}) => {
  const availableSlots = Math.max(0, activity.cupoMaximo - activity.cupoOcupado);
  const isNoSlots = availableSlots === 0;
  const isLastSlots = availableSlots > 0 && availableSlots <= 5;

  const availabilityColor = isNoSlots ? '#b91c1c' : isLastSlots ? '#d97706' : '#18794E';
  const availabilityBadgeBg = isNoSlots ? '#fef2f2' : isLastSlots ? '#fffbeb' : '#ecfdf5';
  const availabilityText = isNoSlots ? 'Cupo agotado' : isLastSlots ? 'Últimos lugares' : 'Disponible';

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
          src={activity.imagenUrl}
          alt={activity.nombre}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            transition: 'transform var(--transition-normal)'
          }}
          className="card-image-hover"
        />

        {/* Gradiente oscuro sobre la imagen para legibilidad */}
        <div style={{
          position: 'absolute',
          inset: 0,
          background: 'linear-gradient(to top, rgba(15,23,42,0.85) 0%, rgba(15,23,42,0.15) 60%, transparent 100%)'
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
            {activity.idioma} • {activity.subnivel || activity.nivel}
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
            <Calendar size={15} color="var(--ipn-guinda)" style={{ flexShrink: 0 }} />
            <span>{activity.dias.join(', ')}</span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Clock size={15} color="var(--ipn-guinda)" style={{ flexShrink: 0 }} />
            <span>{activity.horaInicio} a {activity.horaFin} hrs</span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <MapPin size={15} color="var(--ipn-guinda)" style={{ flexShrink: 0 }} />
            <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {activity.salonOEspacio}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <User size={15} color="var(--ipn-guinda)" style={{ flexShrink: 0 }} />
            <span style={{ fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {activity.profesorNombre || 'Instructor por asignar'}
            </span>
          </div>
        </div>

        {/* Disponibilidad de Lugares y Estado (Lámina 4) */}
        <div style={{
          marginTop: 'auto',
          marginBottom: '1rem',
          padding: '0.75rem 1rem',
          backgroundColor: 'var(--bg-alt)',
          borderRadius: '8px',
          border: '1px solid var(--border-color)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between'
        }}>
          <div>
            <div style={{ fontSize: '1.45rem', fontWeight: 800, color: availabilityColor, lineHeight: 1 }}>
              {availableSlots}
            </div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '3px' }}>
              Lugares disponibles
            </div>
          </div>

          <span style={{
            fontSize: '0.75rem',
            fontWeight: 700,
            padding: '4px 10px',
            borderRadius: '12px',
            backgroundColor: availabilityBadgeBg,
            color: availabilityColor,
            border: `1px solid ${availabilityColor}33`
          }}>
            {availabilityText}
          </span>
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
