import React, { useState } from 'react';
import { HelpCircle, ChevronDown, ChevronUp } from 'lucide-react';

interface FaqItem {
  id: string;
  pregunta: string;
  respuesta: React.ReactNode;
  categoria: 'PAGOS' | 'TITULACION' | 'INSCRIPCIONES' | 'EVALUACIONES';
}

const FAQS: FaqItem[] = [
  {
    id: 'faq-1',
    categoria: 'PAGOS',
    pregunta: '¿Cuáles son las cuotas y cómo se realiza el pago bancario en BBVA?',
    respuesta: (
      <div>
        <p style={{ marginBottom: '0.5rem' }}>
          De conformidad con el tabulador de recuperación institucional vigente para el CELEX UPIICSA:
        </p>
        <ul style={{ paddingLeft: '1.25rem', marginBottom: '0.5rem', lineHeight: 1.6 }}>
          <li><strong>Comunidad IPN (Alumnos y Egresados):</strong> $850.00 MXN por curso/módulo.</li>
          <li><strong>Público Externo y Aspirantes Generales:</strong> $1,450.00 MXN por curso/módulo.</li>
        </ul>
        <p>
          El depósito se realiza en cualquier sucursal, practicaja o banca móvil <strong>BBVA</strong> mediante el <strong>Convenio CIE 1849201</strong> a nombre de <em>CELEX UPIICSA IPN</em>, indicando tu Boleta o RFC como referencia alfanumérica.
        </p>
      </div>
    )
  },
  {
    id: 'faq-2',
    categoria: 'TITULACION',
    pregunta: '¿Cómo se acredita el idioma como requisito de titulación del IPN?',
    respuesta: (
      <div>
        <p style={{ marginBottom: '0.5rem' }}>
          Para cumplir con el requisito de titulación en planes de estudio de nivel superior de la UPIICSA:
        </p>
        <ul style={{ paddingLeft: '1.25rem', lineHeight: 1.6 }}>
          <li>Aprobar el nivel Básico 5 (o nivel B1 según la carrera) en cualquiera de las lenguas impartidas.</li>
          <li>O bien, presentar examen de colocación o constancia de certificación internacional (ej. TOEFL ITP con puntaje mínimo de 460 puntos o DELF B1).</li>
          <li>Una vez concluido y validado, la Coordinación CELEX emite la <strong>Constancia Oficial Digital con código QR</strong> para la Subdirección Académica.</li>
        </ul>
      </div>
    )
  },
  {
    id: 'faq-3',
    categoria: 'INSCRIPCIONES',
    pregunta: '¿Qué documentos debo anexar durante el pre-registro digital?',
    respuesta: (
      <div>
        <p style={{ marginBottom: '0.5rem' }}>Los aspirantes deben adjuntar en formato digital (PDF o imagen legible):</p>
        <ol style={{ paddingLeft: '1.25rem', lineHeight: 1.6 }}>
          <li>Comprobante de depósito bancario BBVA (voucher o comprobante digital con número de folio y fecha visible).</li>
          <li>Identificación oficial con fotografía (Credencial IPN vigente para alumnos internos, o INE para externos).</li>
          <li>Comprobante de nivel previo (en caso de reingreso a niveles Intermedios o Avanzados).</li>
        </ol>
      </div>
    )
  },
  {
    id: 'faq-4',
    categoria: 'INSCRIPCIONES',
    pregunta: '¿Qué sucede si mi comprobante de pago fue marcado para corrección?',
    respuesta: (
      <div>
        <p>
          Si el departamento administrativo observa inconsistencias (folio borroso, importe incompleto o fecha vencida), recibirás una notificación de estado <em>«Requiere Corrección»</em>. Podrás ingresar a tu Portal de Alumno con tu identificador para sustituir el archivo sin perder tu turno de solicitud.
        </p>
      </div>
    )
  },
  {
    id: 'faq-5',
    categoria: 'EVALUACIONES',
    pregunta: '¿Cómo se registran y consultan las calificaciones ordinarias?',
    respuesta: (
      <div>
        <p>
          Los profesores registran evaluaciones en tres periodos ordinarios (1er Parcial, 2do Parcial y 3er Parcial/Final). Los alumnos pueden consultar sus notas en tiempo real tanto en el <strong>Portal del Alumno</strong> como en la vista oficial estilo <strong>SAES UPIICSA</strong> con su Boleta autorizada.
        </p>
      </div>
    )
  }
];

export const FaqSection: React.FC = () => {
  const [openId, setOpenId] = useState<string | null>('faq-1');

  const toggleFaq = (id: string) => {
    setOpenId(openId === id ? null : id);
  };

  return (
    <section id="preguntas-frecuentes" style={{ padding: '3.5rem 0', backgroundColor: 'var(--bg-main)' }}>
      <div className="container" style={{ maxWidth: '850px' }}>
        <div style={{ textAlign: 'center', marginBottom: '2.5rem' }}>
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.5rem',
            padding: '0.35rem 0.85rem',
            borderRadius: 'var(--radius-full)',
            backgroundColor: 'var(--bg-alt)',
            border: '1px solid var(--border-color)',
            fontSize: '0.8rem',
            fontWeight: 700,
            color: 'var(--ipn-guinda)',
            marginBottom: '0.75rem'
          }}>
            <HelpCircle size={15} />
            <span>Servicios de Apoyo al Estudiante</span>
          </div>
          <h2 style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--ipn-guinda)', letterSpacing: '-0.02em' }}>
            Preguntas Frecuentes (FAQ)
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.98rem', marginTop: '0.5rem' }}>
            Respuestas a las dudas más comunes sobre pagos, registro, trámites de titulación y operación escolar en CELEX UPIICSA.
          </p>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          {FAQS.map(faq => {
            const isOpen = openId === faq.id;
            return (
              <div
                key={faq.id}
                style={{
                  border: '1px solid var(--border-color)',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--bg-card)',
                  overflow: 'hidden',
                  transition: 'border-color 0.2s ease'
                }}
              >
                <button
                  onClick={() => toggleFaq(faq.id)}
                  style={{
                    width: '100%',
                    padding: '1.15rem 1.25rem',
                    textAlign: 'left',
                    background: 'none',
                    border: 'none',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    cursor: 'pointer',
                    color: 'var(--text-main)',
                    fontWeight: 700,
                    fontSize: '0.98rem'
                  }}
                >
                  <span style={{ paddingRight: '1rem', color: isOpen ? 'var(--ipn-guinda)' : 'var(--text-main)' }}>
                    {faq.pregunta}
                  </span>
                  {isOpen ? (
                    <ChevronUp size={18} color="var(--ipn-guinda)" style={{ flexShrink: 0 }} />
                  ) : (
                    <ChevronDown size={18} color="var(--text-muted)" style={{ flexShrink: 0 }} />
                  )}
                </button>

                {isOpen && (
                  <div style={{
                    padding: '0 1.25rem 1.25rem',
                    fontSize: '0.9rem',
                    color: 'var(--text-secondary)',
                    lineHeight: 1.6,
                    borderTop: '1px solid var(--border-color)',
                    paddingTop: '0.85rem'
                  }}>
                    {faq.respuesta}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
