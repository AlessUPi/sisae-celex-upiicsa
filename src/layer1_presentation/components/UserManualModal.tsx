import React, { useState } from 'react';
import { X, BookOpen, User, Award, ShieldCheck } from 'lucide-react';

interface UserManualModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const UserManualModal: React.FC<UserManualModalProps> = ({ isOpen, onClose }) => {
  const [activeTab, setActiveTab] = useState<'ALUMNO' | 'DOCENTE' | 'ADMIN'>('ALUMNO');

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
        maxWidth: '820px',
        maxHeight: '90vh',
        overflowY: 'auto',
        boxShadow: 'var(--shadow-xl)',
        display: 'flex',
        flexDirection: 'column'
      }}>
        {/* Cabecera */}
        <div style={{
          padding: '1.25rem 1.5rem',
          borderBottom: '1px solid var(--border-color)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          backgroundColor: 'var(--bg-alt)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div style={{
              backgroundColor: 'var(--ipn-guinda)',
              color: '#ffffff',
              padding: '8px',
              borderRadius: 'var(--radius-md)',
              display: 'flex'
            }}>
              <BookOpen size={22} />
            </div>
            <div>
              <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--header-title-color)' }}>
                Manual de Usuario y Guía de Operación
              </h3>
              <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                Procedimientos y trámites en el Sistema de Administración Escolar (SISAE CELEX)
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

        {/* Selector de perfil */}
        <div style={{
          padding: '0.75rem 1.5rem',
          borderBottom: '1px solid var(--border-color)',
          display: 'flex',
          gap: '0.5rem',
          backgroundColor: 'var(--bg-card)'
        }}>
          <button
            onClick={() => setActiveTab('ALUMNO')}
            className={`btn btn-sm ${activeTab === 'ALUMNO' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            <User size={15} />
            <span>Guía del Alumno / Aspirante</span>
          </button>
          <button
            onClick={() => setActiveTab('DOCENTE')}
            className={`btn btn-sm ${activeTab === 'DOCENTE' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            <Award size={15} />
            <span>Guía del Docente</span>
          </button>
          <button
            onClick={() => setActiveTab('ADMIN')}
            className={`btn btn-sm ${activeTab === 'ADMIN' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            <ShieldCheck size={15} />
            <span>Guía Administrativa / Coordinación</span>
          </button>
        </div>

        {/* Contenido según perfil */}
        <div style={{ padding: '1.75rem' }}>
          {activeTab === 'ALUMNO' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              <div style={{
                padding: '1rem',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-alt)'
              }}>
                <h4 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--header-sub-guinda)', marginBottom: '0.35rem' }}>
                  Paso 1: Consulta del Catálogo de Idiomas
                </h4>
                <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  En la página principal, filtra por idioma (Inglés, Francés, Alemán o Italiano), turno deseado (matutino, vespertino o sabatino) y nivel curricular. Revisa el cupo disponible en tiempo real.
                </p>
              </div>

              <div style={{
                padding: '1rem',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-alt)'
              }}>
                <h4 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--header-sub-guinda)', marginBottom: '0.35rem' }}>
                  Paso 2: Pre-Registro Digital y Carga de Depósito
                </h4>
                <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  Haz clic en <strong>«Realizar Prerregistro»</strong>. Ingresa tu número de Boleta (10 dígitos para alumnos del IPN) o RFC (para externos). Realiza tu pago en BBVA al convenio CIE 1849201 y adjunta el comprobante con el número de folio.
                </p>
              </div>

              <div style={{
                padding: '1rem',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-alt)'
              }}>
                <h4 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--header-sub-guinda)', marginBottom: '0.35rem' }}>
                  Paso 3: Validación y Descarga de Cédula QR
                </h4>
                <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  El área administrativa coteja tu pago en un plazo no mayor a 24 horas hábiles. Una vez aprobado, tu estatus cambia a <em>«Inscrito»</em> y podrás descargar tu comprobante oficial con código QR de verificación.
                </p>
              </div>

              <div style={{
                padding: '1rem',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-alt)'
              }}>
                <h4 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--header-sub-guinda)', marginBottom: '0.35rem' }}>
                  Paso 4: Consulta de Calificaciones y Constancia de Titulación
                </h4>
                <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  Accede a tu <strong>Portal de Alumno</strong> o al <strong>Portal SAES UPIICSA</strong> para verificar tus notas por parcial (1er, 2do y Ordinario Final). Al completar el ciclo acreditatorio, genera tu constancia de liberación para trámites de titulación.
                </p>
              </div>
            </div>
          )}

          {activeTab === 'DOCENTE' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              <div style={{
                padding: '1rem',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-alt)'
              }}>
                <h4 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--header-sub-guinda)', marginBottom: '0.35rem' }}>
                  1. Acceso y Consulta de Grupos
                </h4>
                <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  Inicia sesión con tu RFC oficial docente. En el panel lateral, el menú <em>«Mis grupos»</em> muestra la carga académica semestral, salón asignado y horario en el Edificio CELEX.
                </p>
              </div>

              <div style={{
                padding: '1rem',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-alt)'
              }}>
                <h4 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--header-sub-guinda)', marginBottom: '0.35rem' }}>
                  2. Pase de Lista y Asistencia
                </h4>
                <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  En la sección <em>«Asistencias»</em>, marca la asistencia, retardo o falta de cada alumno. El sistema computa el porcentaje de asistencia requerido (mínimo 80%) para derecho a examen final.
                </p>
              </div>

              <div style={{
                padding: '1rem',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-alt)'
              }}>
                <h4 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--header-sub-guinda)', marginBottom: '0.35rem' }}>
                  3. Captura y Cierre de Calificaciones
                </h4>
                <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  En <em>«Evaluaciones»</em>, ingresa calificaciones numéricas del 0 al 10 en las columnas correspondientes a 1er Parcial, 2do Parcial y Evaluación Ordinaria. El promedio final se calcula automáticamente.
                </p>
              </div>
            </div>
          )}

          {activeTab === 'ADMIN' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              <div style={{
                padding: '1rem',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-alt)'
              }}>
                <h4 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--header-sub-guinda)', marginBottom: '0.35rem' }}>
                  1. Bandeja de Solicitudes y Cotejo Bancario
                </h4>
                <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  Revisa los comprobantes de depósito cargados por los aspirantes. Compara el folio bancario BBVA y el monto ($850 MXN o $1,450 MXN). Puedes <strong>«Aprobar e Inscribir»</strong> o <strong>«Solicitar Corrección»</strong> justificando la razón.
                </p>
              </div>

              <div style={{
                padding: '1rem',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-alt)'
              }}>
                <h4 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--header-sub-guinda)', marginBottom: '0.35rem' }}>
                  2. Control de Matrícula y Auditoría
                </h4>
                <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  Supervisa cupos en salones, asignación de docentes por grupo y bitácora de operaciones del sistema con trazabilidad y registro de fechas.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Pie */}
        <div style={{
          padding: '1rem 1.5rem',
          borderTop: '1px solid var(--border-color)',
          backgroundColor: 'var(--bg-alt)',
          display: 'flex',
          justifyContent: 'flex-end'
        }}>
          <button onClick={onClose} className="btn btn-secondary btn-sm">
            Cerrar Manual
          </button>
        </div>
      </div>
    </div>
  );
};
