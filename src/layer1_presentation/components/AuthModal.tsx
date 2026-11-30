import React, { useState } from 'react';
import { 
  X, 
  LogIn, 
  UserPlus, 
  AlertCircle
} from 'lucide-react';
import { authService } from '../../layer2_business/authService';
import type { CareerUPIICSA, TurnoType, TipoAspirante } from '../../types';
import logoIpn from '../../assets/logo_ipn.png';
import logoUpiicsa from '../../assets/logo_upiicsa.jpg';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

const CAREERS: CareerUPIICSA[] = [
  'Licenciatura en Ciencias de la Informática',
  'Ingeniería en Informática',
  'Ingeniería en Inteligencia Artificial',
  'Ingeniería en Transporte',
  'Ingeniería Industrial',
  'Licenciatura en Administración Industrial',
  'Público Externo / Otra Institución'
];

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  onSuccess
}) => {
  const [tab, setTab] = useState<'LOGIN' | 'REGISTER'>('LOGIN');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Form State Login
  const [loginId, setLoginId] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Form State Register
  const [regTipo, setRegTipo] = useState<TipoAspirante>('INTERNO_IPN');
  const [regBoleta, setRegBoleta] = useState('');
  const [regRfc, setRegRfc] = useState('');
  const [regNombre, setRegNombre] = useState('');
  const [regCorreo, setRegCorreo] = useState('');
  const [regTelefono, setRegTelefono] = useState('');
  const [regCarrera, setRegCarrera] = useState<CareerUPIICSA>('Licenciatura en Ciencias de la Informática');
  const [regSemestre] = useState(1);
  const [regTurno] = useState<TurnoType>('Matutino');
  const [regPassword, setRegPassword] = useState('');

  if (!isOpen) return null;

  const handleLoginSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const result = authService.login(loginId, loginPassword);
    if (result.success) {
      onSuccess();
      onClose();
    } else {
      setErrorMessage(result.message);
    }
  };

  const handleRegisterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const result = authService.registerStudent({
      tipoAspirante: regTipo,
      boleta: regBoleta,
      rfc: regRfc.trim().toUpperCase(),
      nombreCompleto: regNombre,
      correo: regCorreo,
      telefono: regTelefono,
      carrera: regCarrera,
      semestre: regSemestre,
      turno: regTurno,
      password: regPassword
    });

    if (result.success) {
      onSuccess();
      onClose();
    } else {
      setErrorMessage(result.message);
    }
  };

  const handleDemoLogin = (role: 'ALUMNO_INTERNO' | 'ALUMNO_EXTERNO' | 'ADMIN' | 'DOCENTE' | 'DOCENTE_VANCE' | 'DOCENTE_WEBER' | 'ALUMNO_AVILA' | 'ADMINISTRATIVO' | 'COORDINADOR') => {
    authService.quickDemoLogin(role);
    onSuccess();
    onClose();
  };

  const detectedRole = authService.detectRoleFromIdentifier(loginId);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div 
        className="modal-content" 
        style={{ maxWidth: '540px' }} 
        onClick={(e) => e.stopPropagation()}
      >
        {/* Encabezado con Logos Institucionales */}
        <div className="modal-header auth-modal-header" style={{
          backgroundColor: 'var(--ipn-guinda)',
          color: '#ffffff',
          padding: '1rem 1.25rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          borderBottom: '1px solid var(--ipn-guinda-dark)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.35rem',
              backgroundColor: '#ffffff',
              padding: '3px 6px',
              borderRadius: '6px',
              flexShrink: 0
            }}>
              <img src={logoIpn} alt="IPN" style={{ height: '28px', width: 'auto', objectFit: 'contain' }} />
              <div style={{ width: '1px', height: '16px', backgroundColor: '#e2e8f0' }} />
              <img src={logoUpiicsa} alt="UPIICSA" style={{ height: '28px', width: 'auto', objectFit: 'contain' }} />
            </div>
            <div style={{ minWidth: 0 }}>
              <span style={{ fontSize: '0.7rem', color: '#fed7aa', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', display: 'block' }}>
                SISAE · MÓDULO CELEX
              </span>
              <h3 
                className="auth-modal-title"
                style={{ 
                  fontSize: 'clamp(1.05rem, 2.5vw, 1.25rem)', 
                  fontWeight: 800, 
                  marginTop: '2px', 
                  lineHeight: 1.2, 
                  color: '#FFFFFF' 
                }}
              >
                Autenticación institucional
              </h3>
            </div>
          </div>
          <button 
            onClick={onClose} 
            className="btn btn-secondary btn-sm" 
            aria-label="Cerrar modal de autenticación"
            style={{ 
              borderRadius: '50%', 
              width: '40px', 
              height: '40px', 
              color: '#ffffff', 
              backgroundColor: 'rgba(255,255,255,0.2)', 
              border: 'none', 
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Tabs de Login vs Registro */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          borderBottom: '1px solid var(--border-color)',
          backgroundColor: 'var(--bg-alt)'
        }}>
          <button
            onClick={() => { setTab('LOGIN'); setErrorMessage(null); }}
            style={{
              padding: '0.85rem',
              fontWeight: 700,
              fontSize: '0.9rem',
              border: 'none',
              cursor: 'pointer',
              backgroundColor: tab === 'LOGIN' ? 'var(--bg-card)' : 'transparent',
              color: tab === 'LOGIN' ? 'var(--nav-active-color)' : 'var(--text-secondary)',
              borderBottom: tab === 'LOGIN' ? '3px solid var(--nav-active-color)' : 'none',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem'
            }}
          >
            <LogIn size={16} />
            <span>Iniciar Sesión</span>
          </button>

          <button
            onClick={() => { setTab('REGISTER'); setErrorMessage(null); }}
            style={{
              padding: '0.85rem',
              fontWeight: 700,
              fontSize: '0.9rem',
              border: 'none',
              cursor: 'pointer',
              backgroundColor: tab === 'REGISTER' ? 'var(--bg-card)' : 'transparent',
              color: tab === 'REGISTER' ? 'var(--nav-active-color)' : 'var(--text-secondary)',
              borderBottom: tab === 'REGISTER' ? '3px solid var(--nav-active-color)' : 'none',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem'
            }}
          >
            <UserPlus size={16} />
            <span>Registro Nuevo</span>
          </button>
        </div>

        {/* Mensaje de Error */}
        {errorMessage && (
          <div style={{
            margin: '1rem 1.5rem 0',
            padding: '0.75rem 1rem',
            backgroundColor: 'var(--color-danger-bg)',
            border: '1px solid var(--color-danger)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--color-danger)',
            fontSize: '0.875rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem'
          }}>
            <AlertCircle size={18} />
            <span>{errorMessage}</span>
          </div>
        )}

        <div className="modal-body" style={{ padding: '1.5rem' }}>
          {/* TAB 1: LOGIN */}
          {tab === 'LOGIN' && (
            <form onSubmit={handleLoginSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                  Boleta IPN (10 dígitos), RFC, Correo institucional o ID Docente *
                </label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="Ej. 2023600123, rvanceg@ipn.mx, ventanilla o admin"
                  value={loginId}
                  onChange={(e) => setLoginId(e.target.value)}
                  required
                />
                {detectedRole && (
                  <div style={{
                    marginTop: '0.45rem',
                    padding: '6px 10px',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    backgroundColor: detectedRole === 'ALUMNO' ? 'var(--color-info-bg)' : detectedRole === 'DOCENTE' ? 'var(--portal-icon-bg)' : detectedRole === 'ADMINISTRATIVO' ? 'var(--color-success-bg)' : 'var(--color-warning-bg)',
                    color: detectedRole === 'ALUMNO' ? 'var(--color-info)' : detectedRole === 'DOCENTE' ? 'var(--nav-active-color)' : detectedRole === 'ADMINISTRATIVO' ? 'var(--color-success)' : 'var(--color-warning)',
                    border: `1px solid ${detectedRole === 'ALUMNO' ? 'var(--color-info)' : detectedRole === 'DOCENTE' ? 'var(--nav-active-color)' : detectedRole === 'ADMINISTRATIVO' ? 'var(--color-success)' : 'var(--color-warning)'}`
                  }}>
                    <span>Detección de Rol Institucional:</span>
                    <span>
                      {detectedRole === 'ALUMNO' && 'Alumno / Aspirante → Redirección a Portal del Alumno'}
                      {detectedRole === 'DOCENTE' && 'Docente Titular → Redirección a Portal Docente'}
                      {detectedRole === 'ADMINISTRATIVO' && 'Personal Administrativo → Redirección a Portal Administrativo'}
                      {detectedRole === 'COORDINADOR' && 'Coordinador CELEX / UDI → Redirección a Portal de Coordinación'}
                    </span>
                  </div>
                )}
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                  <label style={{ fontSize: '0.85rem', fontWeight: 600 }}>
                    Contraseña Institucional *
                  </label>
                  <button
                    type="button"
                    onClick={() => alert('Para restablecer tu acceso institucional, envía un correo a soporte: udi.upiicsa@ipn.mx adjuntando tu credencial del IPN o INE.')}
                    style={{ background: 'none', border: 'none', color: 'var(--nav-active-color)', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer', padding: 0 }}
                  >
                    ¿Olvidaste tu contraseña?
                  </button>
                </div>
                <input
                  type="password"
                  className="input-field"
                  placeholder="Ingresa tu contraseña"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  required
                />
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  (Contraseñas de muestra institucional: Admin: admin123 | Docentes: docente123)
                </span>
              </div>

              <button type="submit" className="btn btn-primary btn-block btn-lg" style={{ marginTop: '0.5rem', fontWeight: 700 }}>
                <LogIn size={18} />
                <span>Iniciar Sesión en SISAE</span>
              </button>

              <div style={{
                textAlign: 'center',
                fontSize: '0.78rem',
                color: 'var(--text-muted)',
                marginTop: '0.25rem'
              }}>
                Al ingresar, aceptas el tratamiento de tus datos conforme al{' '}
                <span style={{ color: 'var(--nav-active-color)', fontWeight: 700 }}>Aviso de Privacidad Integral del IPN</span>.
              </div>

              {/* Botones de Prueba Rápida Institucional (Exclusivos para Entorno de Demostración Académica) */}
              <div style={{
                marginTop: '1.25rem',
                padding: '0.85rem 1rem',
                backgroundColor: 'var(--bg-alt)',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                textAlign: 'center'
              }}>
                <div style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  color: 'var(--header-sub-oro)',
                  marginBottom: '0.25rem',
                  textTransform: 'uppercase',
                  letterSpacing: '0.04em'
                }}>
                  <span>Entorno de demostración académica</span>
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '0.75rem', lineHeight: 1.35 }}>
                  Accesos directos de evaluación para simulación de roles sin contraseña. Esta funcionalidad no está habilitada en el entorno de producción.
                </div>
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '0.5rem'
                }}>
                  <button
                    type="button"
                    onClick={() => handleDemoLogin('ALUMNO_AVILA')}
                    className="btn btn-sm btn-secondary"
                    style={{ fontSize: '0.78rem', justifyContent: 'center', borderColor: 'var(--border-color)' }}
                  >
                    Alumno SAES (Alejandro Ávila)
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDemoLogin('ALUMNO_INTERNO')}
                    className="btn btn-sm btn-secondary"
                    style={{ fontSize: '0.78rem', justifyContent: 'center', borderColor: 'var(--border-color)' }}
                  >
                    Alumno Interno (Daniel H.)
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDemoLogin('ALUMNO_EXTERNO')}
                    className="btn btn-sm btn-secondary"
                    style={{ fontSize: '0.78rem', justifyContent: 'center', borderColor: 'var(--border-color)' }}
                  >
                    Aspirante Externo (Fernanda H.)
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDemoLogin('DOCENTE_VANCE')}
                    className="btn btn-sm btn-secondary"
                    style={{ fontSize: '0.78rem', justifyContent: 'center', borderColor: 'var(--border-color)' }}
                  >
                    Docente (Mtro. Robert Vance)
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDemoLogin('ADMINISTRATIVO')}
                    className="btn btn-sm btn-secondary"
                    style={{ fontSize: '0.78rem', justifyContent: 'center', borderColor: 'var(--border-color)' }}
                  >
                    Administrativo (Ventanilla UDI)
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDemoLogin('COORDINADOR')}
                    className="btn btn-sm btn-gold"
                    style={{ fontSize: '0.78rem', justifyContent: 'center' }}
                  >
                    Coordinador CELEX (Ing. Bizarro)
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* TAB 2: REGISTRO */}
          {tab === 'REGISTER' && (
            <form onSubmit={handleRegisterSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => {
                    setRegTipo('INTERNO_IPN');
                    setRegCarrera('Licenciatura en Ciencias de la Informática');
                  }}
                  className={`btn btn-sm ${regTipo === 'INTERNO_IPN' ? 'btn-primary' : 'btn-secondary'}`}
                >
                  Alumno IPN
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRegTipo('EXTERNO');
                    setRegCarrera('Público Externo / Otra Institución');
                  }}
                  className={`btn btn-sm ${regTipo === 'EXTERNO' ? 'btn-primary' : 'btn-secondary'}`}
                >
                  Aspirante Externo
                </button>
              </div>

              {regTipo === 'INTERNO_IPN' && (
                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Boleta IPN (10 dígitos numéricos) *
                  </label>
                  <input
                    type="text"
                    className="input-field"
                    placeholder="2023600123"
                    maxLength={10}
                    value={regBoleta}
                    onChange={(e) => setRegBoleta(e.target.value.replace(/\D/g, ''))}
                    required
                  />
                </div>
              )}

              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                  Registro Federal de Contribuyentes (RFC) *
                </label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="Ej. HERA030415XX8"
                  maxLength={13}
                  value={regRfc}
                  onChange={(e) => setRegRfc(e.target.value.toUpperCase())}
                  required
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                  Nombre Completo *
                </label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="Nombre y Apellidos"
                  value={regNombre}
                  onChange={(e) => setRegNombre(e.target.value)}
                  required
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Correo Electrónico *
                  </label>
                  <input
                    type="email"
                    className="input-field"
                    placeholder="correo@ipn.mx"
                    value={regCorreo}
                    onChange={(e) => setRegCorreo(e.target.value)}
                    required
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Teléfono Móvil *
                  </label>
                  <input
                    type="tel"
                    className="input-field"
                    placeholder="55 1234 5678"
                    value={regTelefono}
                    onChange={(e) => setRegTelefono(e.target.value)}
                    required
                  />
                </div>
              </div>

              {regTipo === 'INTERNO_IPN' && (
                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Carrera en UPIICSA *
                  </label>
                  <select
                    className="input-field"
                    value={regCarrera}
                    onChange={(e) => setRegCarrera(e.target.value as CareerUPIICSA)}
                  >
                    {CAREERS.map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                  Crear Contraseña *
                </label>
                <input
                  type="password"
                  className="input-field"
                  placeholder="Mínimo 6 caracteres"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  required
                />
              </div>

              <button type="submit" className="btn btn-primary btn-block btn-lg" style={{ marginTop: '0.5rem' }}>
                <UserPlus size={18} />
                <span>Registrarme en SISAE CELEX</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
