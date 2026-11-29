import React, { useState } from 'react';
import { HelpCircle, ChevronDown, ChevronUp } from 'lucide-react';

interface FaqItem {
  id: string;
  pregunta: string;
  respuesta: React.ReactNode;
  categoria: 'PAGOS' | 'TITULACION' | 'INSCRIPCIONES' | 'EVALUACIONES' | 'TRAMITES';
}

const FAQS: FaqItem[] = [
  {
    id: 'faq-externos',
    categoria: 'INSCRIPCIONES',
    pregunta: '¿Cómo se realiza el registro para aspirantes externos o público en general sin boleta IPN?',
    respuesta: (
      <div>
        <p style={{ marginBottom: '0.5rem' }}>
          El CELEX UPIICSA está abierto a la comunidad externa, profesionistas y estudiantes de otras instituciones:
        </p>
        <ul style={{ paddingLeft: '1.25rem', marginBottom: '0.5rem', lineHeight: 1.6 }}>
          <li><strong>Identificador de acceso:</strong> En lugar de número de boleta, los aspirantes externos se registran utilizando su <strong>RFC oficial con homoclave</strong> (13 caracteres para personas físicas).</li>
          <li><strong>Cuota de recuperación:</strong> Corresponde a <strong>$1,450.00 MXN</strong> por curso/módulo bimestral o semestral.</li>
          <li><strong>Documentos:</strong> INE/Pasaporte digitalizado y comprobante de pago bancario BBVA mediante Convenio CIE 1849201.</li>
        </ul>
        <p>
          Al validar el pago, el sistema genera automáticamente un identificador con prefijo <em>EXT-[RFC]</em> con el que podrán consultar asistencias, material didáctico y evaluaciones en el Portal del Alumno.
        </p>
      </div>
    )
  },
  {
    id: 'faq-diagnostico',
    categoria: 'INSCRIPCIONES',
    pregunta: '¿Cuándo y cómo se realizan los exámenes de colocación o diagnóstico?',
    respuesta: (
      <div>
        <p style={{ marginBottom: '0.5rem' }}>
          Si ya posees conocimientos previos en el idioma elegido y no deseas iniciar desde el nivel Básico 1:
        </p>
        <ol style={{ paddingLeft: '1.25rem', marginBottom: '0.5rem', lineHeight: 1.6 }}>
          <li><strong>Registro en línea:</strong> Selecciona la opción de «Examen de Colocación / Diagnóstico» en el periodo de prerregistro indicado en el calendario oficial.</li>
          <li><strong>Aplicación:</strong> Los exámenes se aplican una semana previa al inicio de clases en los laboratorios multimedia de cómputo del Edificio CELEX o mediante plataforma en línea.</li>
          <li><strong>Dictamen y Asignación:</strong> El resultado se captura en el sistema el mismo día; una vez asignado el nivel (ej. Básico 3 o Intermedio 1), el alumno procede a completar su inscripción al grupo correspondiente sin costo de penalización.</li>
        </ol>
      </div>
    )
  },
  {
    id: 'faq-reinscripcion',
    categoria: 'INSCRIPCIONES',
    pregunta: '¿Cómo funciona la reinscripción a niveles subsecuentes (continuidad académica)?',
    respuesta: (
      <div>
        <p style={{ marginBottom: '0.5rem' }}>
          Los alumnos activos que aprobaron satisfactoriamente su nivel anterior gozan de <strong>pase directo de continuidad</strong>:
        </p>
        <ul style={{ paddingLeft: '1.25rem', lineHeight: 1.6 }}>
          <li>El sistema reconoce automáticamente tus materias y niveles acreditados en tu historial académico.</li>
          <li>Durante la ventana de reinscripciones del calendario, ingresa con tu Boleta o RFC, selecciona el grupo del nivel consecutivo (ej. de BAS-01 a BAS-02) y adjunta el nuevo comprobante de pago de cuota semestral.</li>
          <li>No requieres volver a cargar identificación oficial ni documentación ya validada en tu expediente.</li>
        </ul>
      </div>
    )
  },
  {
    id: 'faq-password',
    categoria: 'TRAMITES',
    pregunta: '¿Cómo recupero mi acceso o contraseña si olvidé mis credenciales?',
    respuesta: (
      <div>
        <p style={{ marginBottom: '0.5rem' }}>
          Para recuperar el acceso al sistema sin acudir presencialmente a la ventanilla:
        </p>
        <ul style={{ paddingLeft: '1.25rem', lineHeight: 1.6 }}>
          <li>En la ventana de <em>Iniciar sesión</em>, da clic en el enlace <strong>«¿Olvidaste tu contraseña?»</strong>.</li>
          <li>Ingresa tu Boleta (si eres alumno IPN) o RFC (si eres externo) junto con el correo electrónico registrado durante tu prerregistro.</li>
          <li>El sistema enviará de inmediato un enlace seguro para restablecer tu clave institucional con vigencia de 24 horas.</li>
          <li>En caso de requerir cambio de correo registrado, comunícate con la Unidad de Informática (UDI) o mesa de soporte CELEX.</li>
        </ul>
      </div>
    )
  },
  {
    id: 'faq-pagos',
    categoria: 'PAGOS',
    pregunta: '¿Cuáles son las cuotas y cómo se realiza el pago bancario en BBVA?',
    respuesta: (
      <div>
        <p style={{ marginBottom: '0.5rem' }}>
          De conformidad con el tabulador de recuperación institucional vigente para el CELEX UPIICSA:
        </p>
        <ul style={{ paddingLeft: '1.25rem', marginBottom: '0.5rem', lineHeight: 1.6 }}>
          <li><strong>Comunidad IPN (Alumnos regulares y egresados):</strong> $850.00 MXN por curso/módulo.</li>
          <li><strong>Público Externo y Aspirantes Generales:</strong> $1,450.00 MXN por curso/módulo.</li>
          <li><strong>Taller de Preparación TOEFL ITP:</strong> $950.00 MXN (Internos) / $1,650.00 MXN (Externos).</li>
        </ul>
        <p>
          El depósito se realiza en sucursales, practicajas o banca móvil <strong>BBVA</strong> mediante el <strong>Convenio CIE 1849201</strong> a nombre de <em>CELEX UPIICSA IPN</em>, ingresando tu Boleta o RFC como referencia alfanumérica.
        </p>
      </div>
    )
  },
  {
    id: 'faq-observacion',
    categoria: 'INSCRIPCIONES',
    pregunta: '¿Qué debo hacer si mi comprobante de pago fue marcado con observación o rechazado?',
    respuesta: (
      <div>
        <p style={{ marginBottom: '0.5rem' }}>
          Los motivos más frecuentes de observación administrativa son:
        </p>
        <ul style={{ paddingLeft: '1.25rem', marginBottom: '0.5rem', lineHeight: 1.6 }}>
          <li>Folio bancario ilegible, cortado o borroso en la fotografía/PDF adjunto.</li>
          <li>Monto no coincidente con el tipo de aspirante (ej. pagar cuota interna sin boleta vigente).</li>
          <li>Depósito realizado fuera del Convenio CIE oficial de UPIICSA o fecha posterior a la fecha límite.</li>
        </ul>
        <p>
          Si tu solicitud muestra el estado <em>«Requiere Corrección»</em>, recibirás un correo con la observación exacta. Solo debes entrar al Portal del Alumno, sustituir el archivo observado y guardar cambios para que el área administrativa vuelva a procesar tu inscripción sin perder tu prelación.
        </p>
      </div>
    )
  },
  {
    id: 'faq-cambios',
    categoria: 'TRAMITES',
    pregunta: '¿Se pueden solicitar cambios de grupo, profesor o de horario una vez inscrito?',
    respuesta: (
      <div>
        <p style={{ marginBottom: '0.5rem' }}>
          Las solicitudes de cambio de grupo u horario se rigen bajo los siguientes lineamientos:
        </p>
        <ul style={{ paddingLeft: '1.25rem', lineHeight: 1.6 }}>
          <li><strong>Plazo:</strong> Únicamente durante los primeros <strong>3 días hábiles</strong> posteriores al inicio oficial de clases del semestre.</li>
          <li><strong>Condición de cupo:</strong> El grupo solicitado debe contar con al menos un lugar disponible en el sistema (cupo libre &gt; 0).</li>
          <li><strong>Trámite:</strong> Se solicita directamente a la Coordinación Académica a través del sistema o en ventanilla CELEX presentando tu tira de asignación digital.</li>
        </ul>
      </div>
    )
  },
  {
    id: 'faq-titulacion',
    categoria: 'TITULACION',
    pregunta: '¿Cómo se acredita el idioma como requisito de titulación y se emite la constancia oficial con QR?',
    respuesta: (
      <div>
        <p style={{ marginBottom: '0.5rem' }}>
          Para cumplir el requisito de titulación en planes de estudio de nivel superior de la UPIICSA:
        </p>
        <ul style={{ paddingLeft: '1.25rem', marginBottom: '0.5rem', lineHeight: 1.6 }}>
          <li>Aprobar los 5 niveles básicos del idioma correspondiente (o nivel intermedio según la carrera y reglamento IPN).</li>
          <li>O bien, acreditar mediante certificación internacional TOEFL ITP con puntaje oficial aprobatorio (mínimo 460 puntos).</li>
          <li>Al concluir el módulo, la Coordinación CELEX valida el expediente digital y emite la <strong>Constancia Oficial de Acreditación Digital con código QR de verificación criptográfica</strong>, vinculada a los registros del SAES para la Subdirección Académica.</li>
        </ul>
      </div>
    )
  },
  {
    id: 'faq-calificaciones',
    categoria: 'EVALUACIONES',
    pregunta: '¿Dónde y cómo se consultan las calificaciones oficiales en formato SAES?',
    respuesta: (
      <div>
        <p>
          Las calificaciones parciales y finales registradas por los docentes están disponibles en dos modalidades: en el <strong>Portal del Alumno</strong> de SISAE CELEX y a través de la vista especializada en formato oficial de <strong>SAES UPIICSA</strong>, donde se desglosan las actas por grupo, periodos parciales, evaluaciones extraordinarias y promedio general final.
        </p>
      </div>
    )
  }
];

export const FaqSection: React.FC = () => {
  const [openId, setOpenId] = useState<string | null>('faq-externos');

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
            color: 'var(--header-sub-guinda)',
            marginBottom: '0.75rem'
          }}>
            <HelpCircle size={15} />
            <span>Servicios de Apoyo al Estudiante</span>
          </div>
          <h2 style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--header-title-color)', letterSpacing: '-0.02em' }}>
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
                  <span style={{ paddingRight: '1rem', color: isOpen ? 'var(--nav-active-color)' : 'var(--text-main)' }}>
                    {faq.pregunta}
                  </span>
                  {isOpen ? (
                    <ChevronUp size={18} color="var(--nav-active-color)" style={{ flexShrink: 0 }} />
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
