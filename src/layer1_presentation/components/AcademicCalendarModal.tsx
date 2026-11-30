import React from 'react';
import { X, Calendar, AlertTriangle } from 'lucide-react';

interface AcademicCalendarModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface CalendarEvent {
  periodo: string;
  actividad: string;
  descripcion: string;
  tipo: 'REGISTRO' | 'EXAMEN' | 'CLASES' | 'EVALUACION' | 'TRAMITE';
}

const CALENDAR_EVENTS: CalendarEvent[] = [
  {
    periodo: '15 ene - 10 feb 2026',
    actividad: 'Periodo de Pre-Registro en Línea',
    descripcion: 'Aspirantes internos y externos seleccionan idioma, nivel y cargan comprobante bancario BBVA.',
    tipo: 'REGISTRO'
  },
  {
    periodo: '11 feb - 14 feb 2026',
    actividad: 'Exámenes de Diagnóstico y Colocación',
    descripcion: 'Evaluación presencial en los Laboratorios de Cómputo del Edificio CELEX para alumnos con conocimientos previos.',
    tipo: 'EXAMEN'
  },
  {
    periodo: '18 feb 2026',
    actividad: 'Publicación Oficial de Grupos y Salones',
    descripcion: 'Asignación definitiva de horarios, profesores titulares y salones en la UPIICSA.',
    tipo: 'TRAMITE'
  },
  {
    periodo: '23 feb 2026',
    actividad: 'Inicio de Clases - Semestre 2026-2',
    descripcion: 'Arranque oficial de cursos regulares matutinos, vespertinos y modalidad sabatina.',
    tipo: 'CLASES'
  },
  {
    periodo: '24 mar - 28 mar 2026',
    actividad: 'Primer Periodo de Evaluaciones Parciales',
    descripcion: 'Captura obligatoria de calificaciones ordinarias del 1er Parcial en el Portal Docente.',
    tipo: 'EVALUACION'
  },
  {
    periodo: '28 abr - 02 may 2026',
    actividad: 'Segundo Periodo de Evaluaciones Parciales',
    descripcion: 'Captura de calificaciones del 2do Parcial y seguimiento de asistencias escolares.',
    tipo: 'EVALUACION'
  },
  {
    periodo: '08 jun - 12 jun 2026',
    actividad: 'Evaluaciones Finales y Tercer Parcial',
    descripcion: 'Exámenes finales orales y escritos. Cierre de actas ordinarias.',
    tipo: 'EVALUACION'
  },
  {
    periodo: '15 jun - 17 jun 2026',
    actividad: 'Entrega de Actas Oficiales a la UDI',
    descripcion: 'Firma y validación institucional de calificaciones por parte de la Coordinación CELEX.',
    tipo: 'TRAMITE'
  },
  {
    periodo: '19 jun 2026',
    actividad: 'Fin de Cursos y Emisión de Constancias',
    descripcion: 'Descarga de constancias digitales con código QR para trámite de titulación IPN.',
    tipo: 'CLASES'
  }
];

export const AcademicCalendarModal: React.FC<AcademicCalendarModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(36, 36, 36, 0.75)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 100,
      padding: '1.25rem'
    }}>
      <div style={{
        backgroundColor: 'var(--bg-card)',
        borderRadius: 'var(--radius-lg)',
        border: '1px solid var(--border-color)',
        width: '100%',
        maxWidth: '780px',
        maxHeight: '90vh',
        boxShadow: 'var(--shadow-xl)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden'
      }}>
        {/* Cabecera Modal (Sticky y fija al desplazarse) */}
        <div style={{
          padding: '1.25rem 1.5rem',
          borderBottom: '1px solid var(--border-color)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          backgroundColor: 'var(--bg-alt)',
          position: 'sticky',
          top: 0,
          zIndex: 10,
          flexShrink: 0
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div style={{
              backgroundColor: 'var(--ipn-guinda)',
              color: '#ffffff',
              padding: '8px',
              borderRadius: 'var(--radius-md)',
              display: 'flex'
            }}>
              <Calendar size={22} />
            </div>
            <div>
              <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--header-title-color)' }}>
                Calendario Escolar Oficial CELEX
              </h3>
              <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                Ciclo Escolar 2026-2 · IPN UPIICSA · Unidad de Informática (UDI)
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="btn btn-secondary btn-sm"
            style={{ borderRadius: '50%', padding: '0.4rem', border: 'none' }}
          >
            <X size={20} />
          </button>
        </div>

        {/* Contenido con scroll independiente */}
        <div style={{
          padding: '1.5rem',
          overflowY: 'auto',
          flexGrow: 1
        }}>
          <div style={{
            backgroundColor: 'var(--color-warning-bg)',
            border: '1px solid rgba(180, 83, 9, 0.25)',
            borderRadius: 'var(--radius-md)',
            padding: '0.85rem 1rem',
            marginBottom: '1.5rem',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '0.75rem'
          }}>
            <AlertTriangle size={20} color="var(--color-warning)" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div style={{ fontSize: '0.875rem', color: 'var(--text-main)', lineHeight: 1.5 }}>
              <strong>Aviso a la comunidad:</strong> Las fechas de captura de evaluaciones son estrictas de conformidad con los lineamientos de la Dirección de Formación en Lenguas Extranjeras (DFLE) del IPN.
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {CALENDAR_EVENTS.map((evt, idx) => (
              <div
                key={idx}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '1rem',
                  padding: '1rem',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-card)'
                }}
              >
                <div style={{
                  minWidth: '130px',
                  padding: '0.45rem 0.65rem',
                  backgroundColor: 'var(--bg-alt)',
                  borderRadius: 'var(--radius-sm)',
                  textAlign: 'center',
                  fontSize: '0.8rem',
                  fontWeight: 700,
                  color: 'var(--header-sub-guinda)',
                  border: '1px solid var(--border-color)'
                }}>
                  {evt.periodo}
                </div>
                <div style={{ flexGrow: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                    <h4 style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      {evt.actividad}
                    </h4>
                    <span style={{
                      fontSize: '0.7rem',
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: '12px',
                      backgroundColor: evt.tipo === 'EVALUACION' ? 'var(--color-warning-bg)' : 'var(--color-info-bg)',
                      color: evt.tipo === 'EVALUACION' ? 'var(--color-warning)' : 'var(--color-info)'
                    }}>
                      {evt.tipo}
                    </span>
                  </div>
                  <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                    {evt.descripcion}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Pie Modal */}
        <div style={{
          padding: '1rem 1.5rem',
          borderTop: '1px solid var(--border-color)',
          backgroundColor: 'var(--bg-alt)',
          display: 'flex',
          justifyContent: 'flex-end',
          gap: '0.75rem',
          flexShrink: 0
        }}>
          <button onClick={onClose} className="btn btn-secondary btn-sm">
            Cerrar Calendario
          </button>
        </div>
      </div>
    </div>
  );
};
