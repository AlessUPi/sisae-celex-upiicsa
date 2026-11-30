import React from 'react';
import { MapPin, Phone, Mail, ShieldCheck, FileText, BookOpen, Calendar } from 'lucide-react';
import logoIpn from '../../assets/logo_ipn.png';
import logoUpiicsa from '../../assets/logo_upiicsa.jpg';
import logoCelex from '../../assets/logo_celex.jpg';

interface FooterProps {
  onOpenPrivacy?: () => void;
  onOpenManual?: () => void;
  onOpenCalendar?: () => void;
  onOpenLayerInspector?: () => void;
}

export const Footer: React.FC<FooterProps> = ({
  onOpenPrivacy,
  onOpenManual,
  onOpenCalendar,
  onOpenLayerInspector: _onOpenLayerInspector
}) => {
  return (
    <footer className="no-print" style={{
      backgroundColor: 'var(--bg-card)',
      color: 'var(--text-main)',
      borderTop: '1px solid var(--border-color)',
      paddingTop: '3.5rem',
      paddingBottom: '2rem',
      marginTop: 'auto'
    }}>
      <div className="container">
        {/* Grid del pie de página: 1 col celular, 2 col tablet, 3 col computadora */}
        <div className="footer-grid" style={{ marginBottom: '3rem' }}>
          {/* Columna 1: Identidad Institucional con Logos Oficiales */}
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', marginBottom: '1.25rem', flexWrap: 'wrap' }}>
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
                backgroundColor: '#ffffff',
                padding: '4px 8px',
                borderRadius: '6px',
                flexShrink: 0,
                boxShadow: '0 1px 4px rgba(0,0,0,0.2)'
              }}>
                <img 
                  src={logoIpn} 
                  alt="IPN" 
                  title="Instituto Politécnico Nacional"
                  style={{ height: '36px', width: 'auto', objectFit: 'contain' }} 
                />
                <div style={{ width: '1px', height: '22px', backgroundColor: '#e2e8f0' }} />
                <img 
                  src={logoUpiicsa} 
                  alt="UPIICSA" 
                  title="UPIICSA"
                  style={{ height: '36px', width: 'auto', objectFit: 'contain' }} 
                />
                <div style={{ width: '1px', height: '22px', backgroundColor: '#e2e8f0' }} />
                <img 
                  src={logoCelex} 
                  alt="CELEX UPIICSA" 
                  title="Centro de Lenguas Extranjeras UPIICSA"
                  style={{ height: '36px', width: 'auto', objectFit: 'contain' }} 
                />
              </div>
              <div>
                <div style={{ fontWeight: 800, fontSize: '1.2rem', color: '#ffffff' }}>
                  SISAE <span style={{ color: 'var(--ipn-oro)' }}>CELEX</span>
                </div>
                <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
                  UPIICSA · Instituto Politécnico Nacional
                </div>
              </div>
            </div>

            <p style={{ fontSize: '0.85rem', color: '#cbd5e1', lineHeight: 1.6, marginBottom: '1.25rem' }}>
              Sistema de Administración Escolar (SISAE) – Módulo CELEX. 
              Plataforma institucional para la consulta de oferta académica de lenguas extranjeras, prerregistro digital, validación de pagos y gestión escolar por roles.
            </p>

            <div style={{
              display: 'inline-block',
              padding: '0.35rem 0.75rem',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'rgba(89, 21, 47, 0.4)',
              border: '1px solid rgba(89, 21, 47, 0.7)',
              fontSize: '0.78rem',
              fontWeight: 700,
              color: '#f9d976'
            }}>
              "La Técnica al Servicio de la Patria"
            </div>
          </div>

          {/* Columna 2: Oferta Curricular y Servicios de Apoyo */}
          <div>
            <h4 style={{ fontSize: '0.95rem', fontWeight: 700, color: '#ffffff', marginBottom: '1.25rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Servicios Escolares y Enlaces
            </h4>
            <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: '0.65rem', fontSize: '0.85rem', color: '#94a3b8' }}>
              <li>• Inglés (Básico 1-5, Intermedio 1-5, Avanzado 1-5)</li>
              <li>• Francés (Preparación DELF A1 a B2)</li>
              <li>• Alemán (Técnico para Ingenierías Goethe)</li>
              <li>• Italiano (Preparación CILS A1-B2)</li>
              <li>• Taller de Preparación TOEFL ITP (Titulación IPN)</li>
              {onOpenCalendar && (
                <li>
                  <button onClick={onOpenCalendar} style={{ background: 'none', border: 'none', color: '#cbd5e1', cursor: 'pointer', padding: 0, fontSize: '0.85rem', textAlign: 'left', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <Calendar size={14} color="var(--ipn-oro)" />
                    <span>Calendario Escolar Oficial 2026-2</span>
                  </button>
                </li>
              )}
              {onOpenManual && (
                <li>
                  <button onClick={onOpenManual} style={{ background: 'none', border: 'none', color: '#cbd5e1', cursor: 'pointer', padding: 0, fontSize: '0.85rem', textAlign: 'left', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <BookOpen size={14} color="var(--ipn-oro)" />
                    <span>Manual de Usuario y Operación</span>
                  </button>
                </li>
              )}
              {onOpenPrivacy && (
                <li>
                  <button onClick={onOpenPrivacy} style={{ background: 'none', border: 'none', color: '#cbd5e1', cursor: 'pointer', padding: 0, fontSize: '0.85rem', textAlign: 'left', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <FileText size={14} color="var(--ipn-oro)" />
                    <span>Aviso de Privacidad Integral IPN</span>
                  </button>
                </li>
              )}
              <li>
                <span style={{ color: '#cbd5e1', fontSize: '0.85rem', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <ShieldCheck size={14} color="var(--ipn-oro)" />
                  <span>Accesibilidad e Inclusión Web W3C</span>
                </span>
              </li>
              <li>
                <span style={{ color: '#94a3b8', fontSize: '0.8rem' }}>
                  Versión del Sistema: <strong>v2.4.0 (Oficial CELEX)</strong>
                </span>
              </li>
            </ul>
          </div>

          {/* Columna 3: Información de Contacto & Directorio */}
          <div>
            <h4 style={{ fontSize: '0.95rem', fontWeight: 700, color: '#ffffff', marginBottom: '1.25rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Directorio y Ubicación CELEX
            </h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', fontSize: '0.85rem', color: '#cbd5e1' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.65rem' }}>
                <MapPin size={18} color="var(--ipn-oro)" style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>Edificio CELEX · Av. Té No. 950, Col. Granjas México, Alcaldía Iztacalco, C.P. 08400, Ciudad de México.</span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                <Phone size={18} color="var(--ipn-oro)" style={{ flexShrink: 0 }} />
                <span>55 5624 2000 Ext. 70201 / 70205</span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                <Mail size={18} color="var(--ipn-oro)" style={{ flexShrink: 0 }} />
                <span>celex.upiicsa@ipn.mx · udi.upiicsa@ipn.mx</span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                <ShieldCheck size={18} color="var(--color-success)" style={{ flexShrink: 0 }} />
                <span>Unidad de Informática (UDI) · Plataforma Institucional UPIICSA</span>
              </div>
            </div>
          </div>
        </div>

        {/* Créditos y Copyright Institucional */}
        <div style={{
          borderTop: '1px solid #2d3748',
          paddingTop: '1.5rem',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
          fontSize: '0.8rem',
          color: '#94a3b8'
        }}>
          <div>
            © 2026 Instituto Politécnico Nacional · UPIICSA · Licenciatura en Ciencias de la Informática
          </div>
          <div>
            Asesor Académico: <strong>M. en C. Romero Hernández Antonio</strong> · Proyecto SISAE-CELEX
          </div>
        </div>
      </div>
    </footer>
  );
};
