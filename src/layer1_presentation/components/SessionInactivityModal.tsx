import React from 'react';
import { Clock, ShieldAlert, LogOut, CheckCircle2 } from 'lucide-react';
import { authService } from '../../layer2_business/authService';
import logoIpn from '../../assets/logo_ipn.png';
import logoUpiicsa from '../../assets/logo_upiicsa.jpg';

interface SessionInactivityModalProps {
  isOpen: boolean;
  remainingSeconds: number;
  onExtend: () => void;
  onLogout: () => void;
}

export const SessionInactivityModal: React.FC<SessionInactivityModalProps> = ({
  isOpen,
  remainingSeconds,
  onExtend,
  onLogout
}) => {
  if (!isOpen) return null;

  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds % 60;
  const formattedTime = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  const configuredTimeoutMinutes = authService.getInactivityConfig().timeoutMinutes;

  return (
    <div 
      className="modal-overlay" 
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.65)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9999,
        padding: '1rem'
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="inactivity-modal-title"
    >
      <div 
        style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '12px',
          width: '100%',
          maxWidth: '480px',
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.4), 0 10px 10px -5px rgba(0, 0, 0, 0.3)',
          border: '1px solid var(--border-color)',
          overflow: 'hidden',
          animation: 'modalSlideIn 0.2s ease-out'
        }}
      >
        {/* Encabezado Institucional Guinda con Escudos Oficiales */}
        <div style={{
          backgroundColor: 'var(--ipn-guinda)',
          padding: '1.25rem 1.5rem',
          color: '#ffffff',
          position: 'relative'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.4rem',
              backgroundColor: '#ffffff',
              padding: '2px 6px',
              borderRadius: '4px',
              boxShadow: '0 1px 3px rgba(0,0,0,0.2)'
            }}>
              <img src={logoIpn} alt="IPN" style={{ height: '24px', width: 'auto' }} />
              <div style={{ width: '1px', height: '16px', backgroundColor: '#e2e8f0' }} />
              <img src={logoUpiicsa} alt="UPIICSA" style={{ height: '24px', width: 'auto' }} />
            </div>

            <div style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              fontSize: '0.75rem',
              color: '#FDE68A',
              fontWeight: 700,
              backgroundColor: 'rgba(0,0,0,0.2)',
              padding: '3px 8px',
              borderRadius: '12px'
            }}>
              <ShieldAlert size={14} color="#FDE68A" />
              <span>Seguridad SISAE</span>
            </div>
          </div>

          <h3 
            id="inactivity-modal-title" 
            style={{ 
              margin: 0, 
              fontSize: '1.2rem', 
              fontWeight: 800, 
              color: '#ffffff', 
              letterSpacing: '-0.01em' 
            }}
          >
            Aviso de Inactividad de Sesión
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: '0.8rem', color: '#f3c4d3' }}>
            Centro de Lenguas Extranjeras · UPIICSA IPN
          </p>
        </div>

        {/* Cuerpo del Modal */}
        <div style={{ padding: '1.5rem' }}>
          <p style={{ 
            fontSize: '0.92rem', 
            color: 'var(--text-main)', 
            lineHeight: 1.55, 
            margin: '0 0 1.25rem' 
          }}>
            Por políticas institucionales de protección de datos académicos, tu sesión se cerrará automáticamente debido a falta de interacción en la plataforma:
          </p>

          {/* Temporizador Destacado */}
          <div style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'var(--bg-alt)',
            border: '2px dashed var(--inactivity-timer-accent)',
            borderRadius: '10px',
            padding: '1.1rem 1rem',
            marginBottom: '1.25rem',
            textAlign: 'center'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
              <Clock size={20} color="var(--inactivity-timer-accent)" />
              <span style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Tiempo Restante
              </span>
            </div>
            <div style={{
              fontSize: '2.5rem',
              fontWeight: 900,
              color: remainingSeconds <= 30 ? 'var(--inactivity-timer-critical)' : 'var(--inactivity-timer-accent)',
              fontFamily: 'monospace',
              letterSpacing: '2px',
              lineHeight: 1
            }}>
              {formattedTime}
            </div>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
              {remainingSeconds} segundos para el cierre automático
            </span>
          </div>

          <p style={{ 
            fontSize: '0.825rem', 
            color: 'var(--text-secondary)', 
            lineHeight: 1.5, 
            margin: '0 0 1.5rem',
            backgroundColor: 'rgba(212, 170, 101, 0.12)',
            padding: '0.65rem 0.85rem',
            borderRadius: '6px',
            borderLeft: '3px solid var(--ipn-oro)'
          }}>
            ¿Deseas continuar navegando? Pulsa <strong>«Mantener sesión activa»</strong> para renovar tu periodo de trabajo por {configuredTimeoutMinutes} minutos adicionales.
          </p>

          {/* Botones de Acción */}
          <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button
              onClick={onLogout}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.45rem',
                padding: '0.6rem 1rem',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'transparent',
                color: 'var(--text-main)',
                fontSize: '0.875rem',
                fontWeight: 600,
                cursor: 'pointer',
                transition: 'background-color 0.15s ease'
              }}
              onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--bg-alt)')}
              onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
            >
              <LogOut size={16} />
              <span>Cerrar sesión ahora</span>
            </button>

            <button
              onClick={onExtend}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.45rem',
                padding: '0.6rem 1.25rem',
                borderRadius: '6px',
                border: 'none',
                backgroundColor: 'var(--ipn-guinda)',
                color: '#ffffff',
                fontSize: '0.875rem',
                fontWeight: 700,
                cursor: 'pointer',
                boxShadow: '0 2px 4px rgba(89, 21, 47, 0.25)',
                transition: 'opacity 0.15s ease'
              }}
              onMouseEnter={(e) => (e.currentTarget.style.opacity = '0.9')}
              onMouseLeave={(e) => (e.currentTarget.style.opacity = '1')}
            >
              <CheckCircle2 size={16} color="#ffffff" />
              <span>Mantener sesión activa</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
