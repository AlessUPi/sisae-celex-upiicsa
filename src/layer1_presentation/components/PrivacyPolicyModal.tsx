import React from 'react';
import { X, ShieldCheck } from 'lucide-react';

interface PrivacyPolicyModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({ isOpen, onClose }) => {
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
        maxWidth: '750px',
        maxHeight: '92vh',
        boxShadow: 'var(--shadow-xl)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden'
      }}>
        {/* Cabecera Sticky */}
        <div style={{
          padding: '1rem 1.25rem',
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
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
            <div style={{
              backgroundColor: 'var(--ipn-guinda)',
              color: '#ffffff',
              padding: '8px',
              borderRadius: 'var(--radius-md)',
              display: 'flex',
              flexShrink: 0
            }}>
              <ShieldCheck size={20} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h3 style={{ fontSize: 'clamp(1rem, 2.5vw, 1.2rem)', fontWeight: 800, color: 'var(--header-title-color)', lineHeight: 1.2 }}>
                Aviso de Privacidad Integral
              </h3>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                IPN · UPIICSA · CELEX
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Cerrar aviso de privacidad"
            className="btn btn-secondary btn-sm"
            style={{ borderRadius: '50%', width: '40px', height: '40px', padding: 0, border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
          >
            <X size={20} />
          </button>
        </div>

        {/* Contenido con scroll independiente */}
        <div style={{ padding: 'clamp(1rem, 2.5vw, 1.75rem)', fontSize: '0.9rem', color: 'var(--text-main)', lineHeight: 1.6, overflowY: 'auto', flexGrow: 1 }}>
          <p style={{ marginBottom: '1rem' }}>
            El <strong>Instituto Politécnico Nacional (IPN)</strong>, a través de la <strong>Unidad Profesional Interdisciplinaria de Ingeniería y Ciencias Sociales y Administrativas (UPIICSA)</strong> y la <strong>Unidad de Informática (UDI)</strong>, con domicilio en Av. Té No. 950, Col. Granjas México, Alcaldía Iztacalco, C.P. 08400, Ciudad de México, es el responsable del tratamiento y resguardo de los datos personales que usted nos proporcione mediante el Sistema de Administración Escolar (SISAE) – Módulo CELEX.
          </p>

          <h4 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--header-sub-guinda)', margin: '1.25rem 0 0.5rem' }}>
            1. Datos personales recabados y finalidad
          </h4>
          <p style={{ marginBottom: '0.5rem' }}>
            Los datos personales recabados (nombre completo, número de boleta, RFC, correo electrónico institucional, teléfono de contacto y comprobantes de aportación bancaria) serán utilizados única y exclusivamente para:
          </p>
          <ul style={{ paddingLeft: '1.5rem', marginBottom: '1rem' }}>
            <li>Registro formal e inscripción en los Cursos Extracurriculares de Lenguas Extranjeras.</li>
            <li>Validación y cotejo de cuotas de recuperación ante la caja de finanzas del IPN.</li>
            <li>Asignación de grupo, control de asistencia y registro de evaluaciones ordinarias.</li>
            <li>Emisión de cédulas oficiales y constancias de acreditación con valor curricular para trámites de titulación.</li>
          </ul>

          <h4 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--header-sub-guinda)', margin: '1.25rem 0 0.5rem' }}>
            2. Transferencia de datos
          </h4>
          <p style={{ marginBottom: '1rem' }}>
            Sus datos no serán transferidos ni divulgados a personas físicas o morales ajenas al Instituto Politécnico Nacional, salvo en los casos expresamente previstos en el artículo 70 de la <em>Ley General de Protección de Datos Personales en Posesión de Sujetos Obligados</em>.
          </p>

          <h4 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--header-sub-guinda)', margin: '1.25rem 0 0.5rem' }}>
            3. Ejercicio de Derechos ARCO
          </h4>
          <p style={{ marginBottom: '1rem' }}>
            Usted tiene derecho a conocer qué datos personales tenemos de usted, para qué los utilizamos y las condiciones del uso que les damos (Acceso). Asimismo, es su derecho solicitar la corrección de su información personal en caso de que esté desactualizada, sea inexacta o incompleta (Rectificación); que la eliminemos de nuestros registros cuando considere que no está siendo utilizada conforme a los principios y deberes aplicables (Cancelación); así como oponerse al uso de sus datos para fines específicos (Oposición). Para ejercer estos derechos, podrá dirigirse a la Unidad de Transparencia del IPN o al correo institucional: <code>transparencia@ipn.mx</code>.
          </p>
        </div>

        {/* Pie */}
        <div style={{
          padding: '1rem 1.5rem',
          borderTop: '1px solid var(--border-color)',
          backgroundColor: 'var(--bg-alt)',
          display: 'flex',
          justifyContent: 'flex-end'
        }}>
          <button onClick={onClose} className="btn btn-primary btn-sm">
            Entendido y Aceptar
          </button>
        </div>
      </div>
    </div>
  );
};
