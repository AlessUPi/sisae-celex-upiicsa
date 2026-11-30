import React from 'react';
import { Calendar, ChevronLeft, Printer, Clock, FileCheck2 } from 'lucide-react';

interface CalendarPageProps {
  onBack: () => void;
  onOpenPreRegister: () => void;
}

interface CalendarEvent {
  periodo: string;
  actividad: string;
  descripcion: string;
  estado: 'Finalizado' | 'En curso' | 'Próximo' | 'Programado';
  responsable: string;
}

const OFFICIAL_CALENDAR_EVENTS: CalendarEvent[] = [
  {
    periodo: '15 ene – 10 feb 2026',
    actividad: 'Periodo de prerregistro en línea',
    descripcion: 'Aspirantes internos (UPIICSA/IPN) y externos realizan solicitud y adjuntan comprobante bancario BBVA Convenio CIE 1849201.',
    estado: 'Finalizado',
    responsable: 'Aspirantes / Coordinación CELEX'
  },
  {
    periodo: '11 feb – 14 feb 2026',
    actividad: 'Exámenes de diagnóstico y colocación',
    descripcion: 'Evaluación presencial en los Laboratorios de Cómputo del Edificio CELEX para alumnos con conocimientos previos del idioma.',
    estado: 'En curso',
    responsable: 'Academia de Idiomas'
  },
  {
    periodo: '18 feb 2026',
    actividad: 'Publicación oficial de grupos y salones',
    descripcion: 'Asignación definitiva de horarios, aulas en UPIICSA y profesores titulares en el sistema SISAE.',
    estado: 'Próximo',
    responsable: 'Servicios Escolares CELEX'
  },
  {
    periodo: '23 feb 2026',
    actividad: 'Inicio de clases · Semestre 2026-2',
    descripcion: 'Arranque del ciclo lectivo para cursos semanales (matutinos y vespertinos) y modalidad sabatina.',
    estado: 'Programado',
    responsable: 'Comunidad docente y estudiantil'
  },
  {
    periodo: '23 – 28 mar 2026',
    actividad: 'Primer Periodo de Evaluaciones Parciales (1er Ordinario)',
    descripcion: 'Captura obligatoria de calificaciones ordinarias en el Portal Docente y consulta en tiempo real para alumnos.',
    estado: 'Programado',
    responsable: 'Profesores Titulares'
  },
  {
    periodo: '27 abr – 02 may 2026',
    actividad: 'Segundo Periodo de Evaluaciones Parciales (2do Ordinario)',
    descripcion: 'Evaluación de habilidades orales y auditivas. Verificación de avance académico.',
    estado: 'Programado',
    responsable: 'Profesores Titulares'
  },
  {
    periodo: '01 – 06 jun 2026',
    actividad: 'Tercer Periodo y Exámenes Finales (3er Ordinario)',
    descripcion: 'Cierre de ciclo lectivo, evaluación integradora y emisión de actas de fin de curso.',
    estado: 'Programado',
    responsable: 'Academia y Coordinación'
  },
  {
    periodo: '15 – 19 jun 2026',
    actividad: 'Emisión y Entrega de Constancias de Acreditación',
    descripcion: 'Generación digital con código QR de constancias para trámite de titulación en UPIICSA.',
    estado: 'Programado',
    responsable: 'Dirección de Educación Continua'
  }
];

export const CalendarPage: React.FC<CalendarPageProps> = ({
  onBack,
  onOpenPreRegister
}) => {
  const getBadgeStyle = (estado: CalendarEvent['estado']) => {
    switch (estado) {
      case 'Finalizado':
        return {
          bg: '#f3f4f6',
          color: '#4b5563',
          border: '#d1d5db'
        };
      case 'En curso':
        return {
          bg: '#ecfdf5',
          color: '#18794E',
          border: '#a7f3d0'
        };
      case 'Próximo':
        return {
          bg: '#fffbeb',
          color: '#b45309',
          border: '#fde68a'
        };
      case 'Programado':
      default:
        return {
          bg: '#eff6ff',
          color: '#1d4ed8',
          border: '#bfdbfe'
        };
    }
  };

  return (
    <div style={{
      backgroundColor: 'var(--bg-main)',
      color: 'var(--text-main)',
      minHeight: '100vh',
      padding: '2rem 1rem 4rem'
    }}>
      <div className="container" style={{ maxWidth: '980px', margin: '0 auto' }}>
        
        {/* Barra Superior de Navegación */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: '1.75rem',
          flexWrap: 'wrap',
          gap: '1rem'
        }}>
          <button
            onClick={onBack}
            className="btn btn-secondary btn-sm"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              backgroundColor: 'var(--bg-card)'
            }}
          >
            <ChevronLeft size={16} />
            <span>Volver al inicio</span>
          </button>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              onClick={() => window.print()}
              className="btn btn-secondary btn-sm"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                backgroundColor: 'var(--bg-card)'
              }}
            >
              <Printer size={15} />
              <span>Imprimir calendario</span>
            </button>
            <button
              onClick={onOpenPreRegister}
              className="btn btn-primary btn-sm"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem'
              }}
            >
              <FileCheck2 size={15} />
              <span>Iniciar prerregistro</span>
            </button>
          </div>
        </div>

        {/* Tarjeta Principal del Calendario */}
        <div style={{
          backgroundColor: '#ffffff',
          borderRadius: '12px',
          border: '1px solid #e5e7eb',
          padding: '2.5rem',
          boxShadow: '0 2px 8px rgba(0,0,0,0.04)'
        }}>
          
          {/* Encabezado Institucional */}
          <div style={{
            borderBottom: '2px solid var(--ipn-guinda)',
            paddingBottom: '1.25rem',
            marginBottom: '2rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '1rem'
          }}>
            <div>
              <div style={{
                fontSize: '0.8rem',
                fontWeight: 800,
                color: 'var(--ipn-oro-dark)',
                textTransform: 'uppercase',
                letterSpacing: '0.06em'
              }}>
                Instituto Politécnico Nacional · UPIICSA
              </div>
              <h1 style={{
                fontSize: '1.9rem',
                fontWeight: 800,
                color: 'var(--ipn-guinda)',
                margin: '0.25rem 0'
              }}>
                Calendario Escolar Oficial CELEX · Semestre 2026-2
              </h1>
              <p style={{
                color: '#6b7280',
                fontSize: '0.925rem',
                margin: 0
              }}>
                Fechas institucionales de prerregistro, evaluaciones ordinarias, publicación de grupos y entrega de constancias.
              </p>
            </div>

            <div style={{
              backgroundColor: 'rgba(89, 21, 47, 0.06)',
              padding: '0.75rem 1rem',
              borderRadius: '8px',
              border: '1px solid rgba(89, 21, 47, 0.15)',
              textAlign: 'center'
            }}>
              <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--ipn-guinda)' }}>
                ESTADO ACTUAL
              </div>
              <div style={{ fontSize: '1.1rem', fontWeight: 800, color: '#18794E' }}>
                Exámenes en curso
              </div>
            </div>
          </div>

          {/* Tarjetas Cronológicas con Badges Dinámicos de Estado (Lámina 6 / Imagen 10) */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            {OFFICIAL_CALENDAR_EVENTS.map((item, index) => {
              const badgeStyle = getBadgeStyle(item.estado);
              return (
                <div
                  key={index}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '180px 1fr auto',
                    gap: '1.5rem',
                    alignItems: 'center',
                    padding: '1.25rem 1.5rem',
                    backgroundColor: '#f9fafb',
                    borderRadius: '8px',
                    border: '1px solid #e5e7eb',
                    transition: 'all 0.2s'
                  }}
                >
                  {/* Fecha / Periodo */}
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.65rem',
                    color: '#111827',
                    fontWeight: 700,
                    fontSize: '0.95rem'
                  }}>
                    <Calendar size={18} color="var(--ipn-guinda)" style={{ flexShrink: 0 }} />
                    <span>{item.periodo}</span>
                  </div>

                  {/* Actividad y Descripción */}
                  <div>
                    <h3 style={{
                      fontSize: '1.05rem',
                      fontWeight: 700,
                      color: '#111827',
                      margin: '0 0 0.25rem 0'
                    }}>
                      {item.actividad}
                    </h3>
                    <p style={{
                      fontSize: '0.85rem',
                      color: '#4b5563',
                      margin: 0,
                      lineHeight: 1.45
                    }}>
                      {item.descripcion}
                    </p>
                    <div style={{
                      fontSize: '0.75rem',
                      color: '#6b7280',
                      marginTop: '0.35rem'
                    }}>
                      Responsable: <strong>{item.responsable}</strong>
                    </div>
                  </div>

                  {/* Badge de Estado Dinámico */}
                  <div>
                    <span style={{
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      padding: '5px 12px',
                      borderRadius: '12px',
                      backgroundColor: badgeStyle.bg,
                      color: badgeStyle.color,
                      border: `1px solid ${badgeStyle.border}`,
                      whiteSpace: 'nowrap',
                      display: 'inline-block'
                    }}>
                      {item.estado}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Nota Regulatoria */}
          <div style={{
            marginTop: '2rem',
            padding: '1rem',
            backgroundColor: '#ffffff',
            borderRadius: '6px',
            border: '1px solid #e5e7eb',
            fontSize: '0.825rem',
            color: '#6b7280',
            display: 'flex',
            alignItems: 'center',
            gap: '0.65rem'
          }}>
            <Clock size={16} color="var(--ipn-oro-dark)" style={{ flexShrink: 0 }} />
            <span>
              Las fechas oficiales son emitidas por la Coordinación del Centro de Lenguas Extranjeras (CELEX) UPIICSA de acuerdo con el calendario institucional general del Instituto Politécnico Nacional.
            </span>
          </div>

        </div>

      </div>
    </div>
  );
};
