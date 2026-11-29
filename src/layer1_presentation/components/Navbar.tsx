import React, { useState } from 'react';
import { 
  LogOut, 
  LogIn, 
  UserCheck, 
  ShieldCheck, 
  Sun, 
  Moon, 
  BookOpen, 
  CalendarDays, 
  BellRing, 
  Menu, 
  X, 
  FileCheck2,
  Award
} from 'lucide-react';
import type { AuthSession } from '../../types';
import logoIpn from '../../assets/logo_ipn.png';
import logoUpiicsa from '../../assets/logo_upiicsa.jpg';

interface NavbarProps {
  session: AuthSession;
  darkMode: boolean;
  setDarkMode: (val: boolean) => void;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onOpenAuth: () => void;
  onOpenPreRegister: () => void;
  onOpenCalendar?: () => void;
  onOpenManual?: () => void;
  onLogout: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  session,
  darkMode,
  setDarkMode,
  activeTab,
  setActiveTab,
  onOpenAuth,
  onOpenPreRegister,
  onOpenCalendar: _onOpenCalendar,
  onLogout
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleTabClick = (tab: string) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
    // Sincronizar ruta en barra de direcciones de forma amigable (celex)
    if (window.history && window.history.pushState) {
      const subpath = tab === 'inicio' ? '' : `/${tab}`;
      const newUrl = window.location.pathname.includes('/celex') 
        ? `/celex${subpath}` 
        : `${window.location.pathname.split('#')[0]}#${tab}`;
      window.history.pushState(null, '', newUrl);
    }
  };

  return (
    <header className="navbar-wrapper no-print" style={{
      position: 'sticky',
      top: 0,
      zIndex: 50,
      backgroundColor: 'var(--bg-card)',
      borderBottom: '1px solid var(--border-color)',
      boxShadow: 'var(--shadow-sm)'
    }}>
      {/* Encabezado Institucional Oficial SAES UPIICSA con Logos en Cada Extremo */}
      <div style={{
        backgroundColor: 'var(--bg-card)',
        borderBottom: '1px solid var(--border-color)',
        padding: '0.65rem 1.25rem'
      }}>
        <div className="container" style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem'
        }}>
          {/* Extremo Izquierdo: Escudo Oficial IPN */}
          <div 
            onClick={() => handleTabClick('inicio')}
            style={{ 
              display: 'flex', 
              alignItems: 'center', 
              cursor: 'pointer', 
              flexShrink: 0 
            }}
            title="Instituto Politécnico Nacional"
          >
            <div style={{
              backgroundColor: '#ffffff',
              padding: '4px 6px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-color)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}>
              <img 
                src={logoIpn} 
                alt="Logo Oficial IPN" 
                style={{ 
                  height: '50px', 
                  width: 'auto', 
                  objectFit: 'contain' 
                }} 
              />
            </div>
          </div>

          {/* Centro: Títulos Institucionales SAES UPIICSA */}
          <div 
            onClick={() => handleTabClick('inicio')}
            style={{ 
              textAlign: 'center', 
              cursor: 'pointer', 
              flexGrow: 1,
              padding: '0 0.5rem'
            }}
          >
            <div style={{
              fontSize: '0.78rem',
              fontWeight: 800,
              letterSpacing: '0.06em',
              color: 'var(--ipn-guinda-dark)',
              textTransform: 'uppercase'
            }}>
              Instituto Politécnico Nacional
            </div>
            <div style={{
              fontSize: '0.98rem',
              fontWeight: 900,
              letterSpacing: '-0.01em',
              color: 'var(--ipn-guinda)',
              textTransform: 'uppercase',
              lineHeight: 1.25,
              marginTop: '1px'
            }}>
              Unidad Profesional Interdisciplinaria de Ingeniería y Ciencias Sociales y Administrativas
            </div>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              marginTop: '3px',
              fontSize: '0.8rem',
              color: 'var(--text-secondary)'
            }}>
              <span style={{ fontWeight: 800, color: 'var(--ipn-guinda)' }}>SISAE</span>
              <span>•</span>
              <span style={{ fontWeight: 700, color: 'var(--ipn-oro-dark)' }}>Sistema de Administración Escolar</span>
              <span>•</span>
              <span style={{ fontWeight: 700, color: 'var(--ipn-guinda)' }}>Módulo CELEX UPIICSA</span>
            </div>
          </div>

          {/* Extremo Derecho: Escudo Oficial UPIICSA */}
          <div 
            onClick={() => handleTabClick('inicio')}
            style={{ 
              display: 'flex', 
              alignItems: 'center', 
              cursor: 'pointer', 
              flexShrink: 0 
            }}
            title="UPIICSA - Instituto Politécnico Nacional"
          >
            <div style={{
              backgroundColor: '#ffffff',
              padding: '4px 6px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-color)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}>
              <img 
                src={logoUpiicsa} 
                alt="Logo Oficial UPIICSA" 
                style={{ 
                  height: '50px', 
                  width: 'auto', 
                  objectFit: 'contain' 
                }} 
              />
            </div>
          </div>
        </div>
      </div>

      {/* Navegación Sobria Horizontal Institucional (Estilo Propuesta SISAE) */}
      <div className="container" style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: '0.45rem',
        paddingBottom: '0.45rem',
        borderTop: '1px solid var(--border-color)'
      }}>
        {/* Enlaces de Navegación de Escritorio - Sobrio y Horizontal */}
        <nav className="desktop-only" style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
          <button
            onClick={() => handleTabClick('inicio')}
            style={{
              background: 'none',
              border: 'none',
              padding: '0.5rem 0.85rem',
              borderRadius: '4px',
              fontSize: '0.9rem',
              fontWeight: activeTab === 'inicio' ? 700 : 500,
              color: activeTab === 'inicio' ? 'var(--ipn-guinda)' : 'var(--text-secondary)',
              cursor: 'pointer',
              borderBottom: activeTab === 'inicio' ? '2px solid var(--ipn-guinda)' : '2px solid transparent'
            }}
          >
            Inicio
          </button>

          <button
            onClick={() => {
              if (activeTab !== 'inicio') handleTabClick('inicio');
              setTimeout(() => {
                document.getElementById('catalogo-cursos')?.scrollIntoView({ behavior: 'smooth' });
              }, 100);
            }}
            style={{
              background: 'none',
              border: 'none',
              padding: '0.5rem 0.85rem',
              borderRadius: '4px',
              fontSize: '0.9rem',
              fontWeight: 500,
              color: 'var(--text-secondary)',
              cursor: 'pointer'
            }}
          >
            Oferta académica
          </button>

          <button
            onClick={() => handleTabClick('convocatorias')}
            style={{
              background: 'none',
              border: 'none',
              padding: '0.5rem 0.85rem',
              borderRadius: '4px',
              fontSize: '0.9rem',
              fontWeight: activeTab === 'convocatorias' ? 700 : 500,
              color: activeTab === 'convocatorias' ? 'var(--ipn-guinda)' : 'var(--text-secondary)',
              cursor: 'pointer',
              borderBottom: activeTab === 'convocatorias' ? '2px solid var(--ipn-guinda)' : '2px solid transparent'
            }}
          >
            Convocatorias
          </button>

          <button
            onClick={() => handleTabClick('calendario')}
            style={{
              background: 'none',
              border: 'none',
              padding: '0.5rem 0.85rem',
              borderRadius: '4px',
              fontSize: '0.9rem',
              fontWeight: activeTab === 'calendario' ? 700 : 500,
              color: activeTab === 'calendario' ? 'var(--ipn-guinda)' : 'var(--text-secondary)',
              cursor: 'pointer',
              borderBottom: activeTab === 'calendario' ? '2px solid var(--ipn-guinda)' : '2px solid transparent'
            }}
          >
            Calendario
          </button>

          <button
            onClick={() => {
              if (activeTab !== 'inicio') handleTabClick('inicio');
              setTimeout(() => {
                document.getElementById('servicios-escolares')?.scrollIntoView({ behavior: 'smooth' });
              }, 100);
            }}
            style={{
              background: 'none',
              border: 'none',
              padding: '0.5rem 0.85rem',
              borderRadius: '4px',
              fontSize: '0.9rem',
              fontWeight: 500,
              color: 'var(--text-secondary)',
              cursor: 'pointer'
            }}
          >
            Servicios
          </button>

          <button
            onClick={() => {
              document.querySelector('footer')?.scrollIntoView({ behavior: 'smooth' });
            }}
            style={{
              background: 'none',
              border: 'none',
              padding: '0.5rem 0.85rem',
              borderRadius: '4px',
              fontSize: '0.9rem',
              fontWeight: 500,
              color: 'var(--text-secondary)',
              cursor: 'pointer'
            }}
          >
            Contacto
          </button>

          <button
            onClick={() => handleTabClick('saes')}
            style={{
              background: 'none',
              border: 'none',
              padding: '0.5rem 0.85rem',
              borderRadius: '4px',
              fontSize: '0.85rem',
              fontWeight: 600,
              color: 'var(--ipn-oro-dark)',
              cursor: 'pointer'
            }}
            title="Consulta de calificaciones en formato oficial SAES"
          >
            Portal SAES ↗
          </button>
        </nav>

        {/* Acciones de Usuario & Tema (Escritorio) */}
        <div className="desktop-only" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          {/* Switch Dark/Light Mode */}
          <button
            onClick={() => setDarkMode(!darkMode)}
            style={{
              background: 'none',
              border: 'none',
              padding: '0.4rem',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              color: 'var(--text-secondary)'
            }}
            title={darkMode ? 'Cambiar a Modo Claro' : 'Cambiar a Modo Oscuro'}
          >
            {darkMode ? <Sun size={19} color="#b58849" /> : <Moon size={19} color="var(--ipn-guinda)" />}
          </button>

          {session.isAuthenticated && session.user ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <button
                onClick={() => handleTabClick(session.user?.rol === 'ADMIN' || session.user?.rol === 'COORDINADOR' ? 'coordinador' : session.user?.rol === 'ADMINISTRATIVO' ? 'administrativo' : session.user?.rol === 'DOCENTE' ? 'docente' : 'alumno')}
                className="btn btn-sm btn-primary"
                style={{ borderRadius: '6px', fontWeight: 700, padding: '0.45rem 1rem' }}
              >
                <span>
                  {session.user.rol === 'COORDINADOR' || session.user.rol === 'ADMIN' ? 'Portal de coordinación' : session.user.rol === 'ADMINISTRATIVO' ? 'Portal administrativo' : session.user.rol === 'DOCENTE' ? 'Portal docente' : 'Portal del alumno'}
                </span>
              </button>

              <button
                onClick={onLogout}
                className="btn btn-secondary btn-sm"
                style={{ padding: '0.45rem 0.75rem', borderRadius: '6px' }}
                title="Cerrar sesión"
              >
                <LogOut size={16} />
              </button>
            </div>
          ) : (
            <button
              onClick={onOpenAuth}
              style={{
                backgroundColor: 'var(--ipn-guinda)',
                color: '#ffffff',
                border: 'none',
                borderRadius: '6px',
                padding: '0.5rem 1.25rem',
                fontSize: '0.9rem',
                fontWeight: 700,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                transition: 'background-color 0.15s ease'
              }}
            >
              Iniciar sesión
            </button>
          )}
        </div>

        {/* Botón Hamburguesa Móvil */}
        <div style={{ display: 'none' }} className="mobile-only">
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="btn btn-secondary btn-sm"
            style={{ padding: '0.5rem' }}
          >
            {mobileMenuOpen ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
      </div>

      {/* Menú Desplegable Móvil */}
      {mobileMenuOpen && (
        <div className="mobile-only" style={{
          backgroundColor: 'var(--bg-card)',
          borderTop: '1px solid var(--border-color)',
          padding: '1rem 1.25rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.75rem'
        }}>
          <button
            onClick={() => handleTabClick('inicio')}
            className={`btn btn-block ${activeTab === 'inicio' ? 'btn-primary' : 'btn-secondary'}`}
          >
            <BookOpen size={18} />
            <span>Oferta Académica</span>
          </button>

          <button
            onClick={() => handleTabClick('portales')}
            className={`btn btn-block ${activeTab === 'portales' ? 'btn-primary' : 'btn-secondary'}`}
          >
            <ShieldCheck size={18} />
            <span>Portales por Perfil</span>
          </button>

          <button
            onClick={() => {
              setMobileMenuOpen(false);
              onOpenPreRegister();
            }}
            className="btn btn-block btn-gold"
          >
            <FileCheck2 size={18} />
            <span>Pre-Registro en Línea</span>
          </button>

          <button
            onClick={() => handleTabClick('convocatorias')}
            className={`btn btn-block ${activeTab === 'convocatorias' ? 'btn-primary' : 'btn-secondary'}`}
          >
            <BellRing size={18} />
            <span>Convocatorias</span>
          </button>

          <button
            onClick={() => handleTabClick('horarios')}
            className={`btn btn-block ${activeTab === 'horarios' ? 'btn-primary' : 'btn-secondary'}`}
          >
            <CalendarDays size={18} />
            <span>Horarios</span>
          </button>

          <button
            onClick={() => handleTabClick('saes')}
            className="btn btn-block btn-secondary"
          >
            <Award size={18} />
            <span>Portal SAES (Calificaciones)</span>
          </button>

          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
            <button
              onClick={() => setDarkMode(!darkMode)}
              className="btn btn-secondary"
              style={{ flex: 1 }}
            >
              {darkMode ? <Sun size={18} /> : <Moon size={18} />}
              <span>{darkMode ? 'Modo Claro' : 'Modo Oscuro'}</span>
            </button>

            {session.isAuthenticated ? (
              <button onClick={onLogout} className="btn btn-secondary">
                <LogOut size={18} />
              </button>
            ) : null}
          </div>

          {session.isAuthenticated && session.user ? (
            <button
              onClick={() => handleTabClick(session.user?.rol === 'ADMIN' ? 'admin' : session.user?.rol === 'DOCENTE' ? 'docente' : 'alumno')}
              className="btn btn-primary btn-block"
              style={{ marginTop: '0.5rem' }}
            >
              {session.user.rol === 'ADMIN' ? <ShieldCheck size={18} /> : session.user.rol === 'DOCENTE' ? <Award size={18} /> : <UserCheck size={18} />}
              <span>{session.user.rol === 'ADMIN' ? 'Panel de Coordinación UDI' : session.user.rol === 'DOCENTE' ? 'Portal Docente' : 'Portal del Alumno'}</span>
            </button>
          ) : (
            <button
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenAuth();
              }}
              className="btn btn-primary btn-block"
              style={{ marginTop: '0.5rem' }}
            >
              <LogIn size={18} />
              <span>Iniciar Sesión / Registro</span>
            </button>
          )}
        </div>
      )}
    </header>
  );
};
