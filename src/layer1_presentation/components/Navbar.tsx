import React, { useState } from 'react';
import { 
  LogOut, 
  LogIn, 
  UserCheck, 
  Sun, 
  Moon, 
  BookOpen, 
  Calendar, 
  Menu, 
  X, 
  FileCheck2,
  Home,
  Megaphone,
  GraduationCap,
  Mail,
  ExternalLink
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
  onOpenCalendar,
  onLogout
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<'inicio' | 'oferta' | 'convocatorias' | 'servicios' | 'contacto'>('inicio');

  // Detección automática de la sección visible (ScrollSpy de alta precisión)
  React.useEffect(() => {
    if (activeTab !== 'inicio') return;

    const handleScroll = () => {
      const scrollY = window.scrollY;
      const windowHeight = window.innerHeight;
      const docHeight = document.documentElement.scrollHeight;

      // 1. Si el usuario está al final de la página (dentro de los últimos 140px) -> Contacto
      if (scrollY + windowHeight >= docHeight - 140) {
        setActiveSection('contacto');
        return;
      }

      // 2. Si está en el encabezado/hero inicial -> Inicio
      if (scrollY < 220) {
        setActiveSection('inicio');
        return;
      }

      // 3. Evaluar secciones principales mediante línea de lectura activa (offset de 220px bajo el navbar)
      const sections: Array<{ id: string; name: 'inicio' | 'oferta' | 'convocatorias' | 'servicios' | 'contacto' }> = [
        { id: 'servicios-escolares', name: 'servicios' },
        { id: 'convocatorias', name: 'convocatorias' },
        { id: 'catalogo-cursos', name: 'oferta' },
      ];

      const readOffset = 220;
      let matched: 'inicio' | 'oferta' | 'convocatorias' | 'servicios' | 'contacto' | null = null;

      for (const s of sections) {
        const el = document.getElementById(s.id);
        if (el) {
          const rect = el.getBoundingClientRect();
          if (rect.top <= readOffset) {
            matched = s.name;
          }
        }
      }

      if (matched) {
        setActiveSection(matched);
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll();
    return () => window.removeEventListener('scroll', handleScroll);
  }, [activeTab]);

  const handleToggleTheme = () => {
    const nextMode = !darkMode;
    setDarkMode(nextMode);
    try {
      localStorage.setItem('sisae_theme', nextMode ? 'dark' : 'light');
    } catch {
      // Ignorar en sandbox restringido
    }
  };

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
      {/* ========================================================
          1. ENCABEZADO INSTITUCIONAL DE ESCRITORIO (>= 769px)
          ======================================================== */}
      <div className="desktop-only" style={{
        backgroundColor: 'var(--bg-card)',
        borderBottom: '1px solid var(--border-color)',
        padding: '0.65rem 1.25rem',
        flexDirection: 'column',
        width: '100%'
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
              color: 'var(--header-sub-guinda)',
              textTransform: 'uppercase'
            }}>
              Instituto Politécnico Nacional
            </div>
            <div style={{
              fontSize: '0.98rem',
              fontWeight: 900,
              letterSpacing: '-0.01em',
              color: 'var(--header-title-color)',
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
              <span style={{ fontWeight: 800, color: 'var(--header-sub-guinda)' }}>SISAE</span>
              <span>•</span>
              <span style={{ fontWeight: 700, color: 'var(--header-sub-oro)' }}>Sistema de Administración Escolar</span>
              <span>•</span>
              <span style={{ fontWeight: 700, color: 'var(--header-sub-guinda)' }}>Módulo CELEX UPIICSA</span>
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

      {/* Navegación Sobria Horizontal de Escritorio (>= 769px) */}
      <div className="desktop-only" style={{
        width: '100%',
        borderTop: '1px solid var(--border-color)'
      }}>
        <div className="container" style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingTop: '0.45rem',
          paddingBottom: '0.45rem'
        }}>
          {/* Enlaces de Navegación de Escritorio con ScrollSpy */}
          <nav style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
            <button
              onClick={() => {
                if (activeTab !== 'inicio') handleTabClick('inicio');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              style={{
                background: 'none',
                border: 'none',
                padding: '0.5rem 0.85rem',
                borderRadius: '4px',
                fontSize: '0.9rem',
                fontWeight: activeTab === 'inicio' && activeSection === 'inicio' ? 700 : 500,
                color: activeTab === 'inicio' && activeSection === 'inicio' ? 'var(--nav-active-color)' : 'var(--text-secondary)',
                cursor: 'pointer',
                borderBottom: activeTab === 'inicio' && activeSection === 'inicio' ? '2px solid var(--nav-active-color)' : '2px solid transparent'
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
                fontWeight: activeTab === 'inicio' && activeSection === 'oferta' ? 700 : 500,
                color: activeTab === 'inicio' && activeSection === 'oferta' ? 'var(--nav-active-color)' : 'var(--text-secondary)',
                cursor: 'pointer',
                borderBottom: activeTab === 'inicio' && activeSection === 'oferta' ? '2px solid var(--nav-active-color)' : '2px solid transparent'
              }}
            >
              Oferta académica
            </button>

            <button
              onClick={() => {
                if (activeTab !== 'inicio') handleTabClick('inicio');
                setTimeout(() => {
                  document.getElementById('convocatorias')?.scrollIntoView({ behavior: 'smooth' });
                }, 100);
              }}
              style={{
                background: 'none',
                border: 'none',
                padding: '0.5rem 0.85rem',
                borderRadius: '4px',
                fontSize: '0.9rem',
                fontWeight: (activeTab === 'inicio' && activeSection === 'convocatorias') || activeTab === 'convocatorias' ? 700 : 500,
                color: (activeTab === 'inicio' && activeSection === 'convocatorias') || activeTab === 'convocatorias' ? 'var(--nav-active-color)' : 'var(--text-secondary)',
                cursor: 'pointer',
                borderBottom: (activeTab === 'inicio' && activeSection === 'convocatorias') || activeTab === 'convocatorias' ? '2px solid var(--nav-active-color)' : '2px solid transparent'
              }}
            >
              Convocatorias
            </button>

            <button
              onClick={() => {
                if (onOpenCalendar) onOpenCalendar();
                else handleTabClick('calendario');
              }}
              style={{
                background: 'none',
                border: 'none',
                padding: '0.5rem 0.85rem',
                borderRadius: '4px',
                fontSize: '0.9rem',
                fontWeight: activeTab === 'calendario' ? 700 : 500,
                color: activeTab === 'calendario' ? 'var(--nav-active-color)' : 'var(--text-secondary)',
                cursor: 'pointer',
                borderBottom: activeTab === 'calendario' ? '2px solid var(--nav-active-color)' : '2px solid transparent'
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
                fontWeight: activeTab === 'inicio' && activeSection === 'servicios' ? 700 : 500,
                color: activeTab === 'inicio' && activeSection === 'servicios' ? 'var(--nav-active-color)' : 'var(--text-secondary)',
                cursor: 'pointer',
                borderBottom: activeTab === 'inicio' && activeSection === 'servicios' ? '2px solid var(--nav-active-color)' : '2px solid transparent'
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
                fontWeight: activeTab === 'inicio' && activeSection === 'contacto' ? 700 : 500,
                color: activeTab === 'inicio' && activeSection === 'contacto' ? 'var(--nav-active-color)' : 'var(--text-secondary)',
                cursor: 'pointer',
                borderBottom: activeTab === 'inicio' && activeSection === 'contacto' ? '2px solid var(--nav-active-color)' : '2px solid transparent'
              }}
            >
              Contacto
            </button>

            <a
              href="https://www.saes.upiicsa.ipn.mx"
              target="_blank"
              rel="noopener noreferrer"
              style={{
                textDecoration: 'none',
                padding: '0.5rem 0.85rem',
                borderRadius: '4px',
                fontSize: '0.85rem',
                fontWeight: 600,
                color: 'var(--nav-saes-color)',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px'
              }}
              title="Abrir portal institucional oficial SAES UPIICSA en pestaña nueva"
            >
              Portal SAES ↗
            </a>
          </nav>

          {/* Acciones de Usuario & Tema (Escritorio) */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <button
              onClick={handleToggleTheme}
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
        </div>
      </div>

      {/* ========================================================
          2. ENCABEZADO INSTITUCIONAL MÓVIL (< 769px) - LÁMINA 2
          ======================================================== */}
      <div className="mobile-only" style={{
        flexDirection: 'column',
        width: '100%',
        backgroundColor: 'var(--bg-card)'
      }}>
        {/* Fila 1: Escudo IPN (izq), Identidad Institucional (centro), Escudo UPIICSA (der) */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0.45rem 0.85rem',
          borderBottom: '1px solid var(--border-color)',
          gap: '0.5rem'
        }}>
          {/* Logo IPN a la izquierda */}
          <div 
            onClick={() => handleTabClick('inicio')}
            style={{ 
              display: 'flex', 
              alignItems: 'center', 
              cursor: 'pointer',
              flexShrink: 0
            }}
          >
            <div style={{
              backgroundColor: '#ffffff',
              padding: '3px 5px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-color)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}>
              <img 
                src={logoIpn} 
                alt="IPN" 
                style={{ height: '34px', width: 'auto', objectFit: 'contain' }} 
              />
            </div>
          </div>

          {/* Centro: Textos Compactos Institucionales */}
          <div 
            onClick={() => handleTabClick('inicio')}
            style={{ 
              textAlign: 'center', 
              cursor: 'pointer', 
              flexGrow: 1,
              minWidth: 0
            }}
          >
            <div style={{
              fontSize: '0.62rem',
              fontWeight: 800,
              letterSpacing: '0.04em',
              color: 'var(--header-sub-guinda)',
              textTransform: 'uppercase',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis'
            }}>
              Instituto Politécnico Nacional
            </div>
            <div style={{
              fontSize: '1rem',
              fontWeight: 900,
              letterSpacing: '-0.02em',
              color: 'var(--header-title-color)',
              lineHeight: 1.15
            }}>
              SISAE · CELEX
            </div>
            <div style={{
              fontSize: '0.68rem',
              fontWeight: 700,
              color: 'var(--header-sub-oro)',
              letterSpacing: '0.02em'
            }}>
              UPIICSA
            </div>
          </div>

          {/* Logo UPIICSA a la derecha */}
          <div 
            onClick={() => handleTabClick('inicio')}
            style={{ 
              display: 'flex', 
              alignItems: 'center', 
              cursor: 'pointer',
              flexShrink: 0
            }}
          >
            <div style={{
              backgroundColor: '#ffffff',
              padding: '3px 5px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-color)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}>
              <img 
                src={logoUpiicsa} 
                alt="UPIICSA" 
                style={{ height: '34px', width: 'auto', objectFit: 'contain' }} 
              />
            </div>
          </div>
        </div>

        {/* Fila 2: Barra Compacta de Acciones Móvil (Menú, Tema e Inicio de Sesión) */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0.35rem 0.85rem',
          backgroundColor: 'var(--bg-card)'
        }}>
          {/* Botón Hamburguesa con Touch Target >= 44x44px */}
          <button
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Abrir menú de navegación"
            className="touch-target"
            style={{
              background: 'var(--bg-alt)',
              border: '1px solid var(--border-color)',
              borderRadius: '6px',
              color: 'var(--text-main)',
              cursor: 'pointer'
            }}
          >
            <Menu size={22} />
          </button>

          {/* Acciones Derecha: Tema e Inicio de Sesión */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <button
              onClick={handleToggleTheme}
              aria-label={darkMode ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
              className="touch-target"
              style={{
                background: 'var(--bg-alt)',
                border: '1px solid var(--border-color)',
                borderRadius: '6px',
                cursor: 'pointer',
                color: 'var(--text-secondary)'
              }}
            >
              {darkMode ? <Sun size={20} color="#b58849" /> : <Moon size={20} color="var(--ipn-guinda)" />}
            </button>

            {session.isAuthenticated && session.user ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <button
                  onClick={() => handleTabClick(session.user?.rol === 'ADMIN' || session.user?.rol === 'COORDINADOR' ? 'coordinador' : session.user?.rol === 'ADMINISTRATIVO' ? 'administrativo' : session.user?.rol === 'DOCENTE' ? 'docente' : 'alumno')}
                  className="btn btn-primary"
                  style={{
                    minHeight: '40px',
                    padding: '0 0.75rem',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    borderRadius: '6px'
                  }}
                >
                  <UserCheck size={14} />
                  <span>Mi Portal</span>
                </button>
                <button
                  onClick={onLogout}
                  className="touch-target"
                  style={{
                    background: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '6px',
                    cursor: 'pointer',
                    color: 'var(--text-secondary)',
                    minWidth: '40px',
                    minHeight: '40px'
                  }}
                  title="Cerrar sesión"
                >
                  <LogOut size={16} />
                </button>
              </div>
            ) : (
              <button
                onClick={onOpenAuth}
                className="btn btn-primary"
                style={{
                  minHeight: '40px',
                  padding: '0 0.95rem',
                  fontSize: '0.825rem',
                  fontWeight: 700,
                  borderRadius: '6px'
                }}
              >
                <LogIn size={15} />
                <span>Iniciar sesión</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ========================================================
          3. MENÚ LATERAL DESPLEGABLE MÓVIL (DRAWER) - LÁMINA 3
          ======================================================== */}
      {mobileMenuOpen && (
        <>
          {/* Backdrop con desenfoque suave */}
          <div 
            className="drawer-backdrop"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />

          {/* Panel Lateral Drawer */}
          <div className="drawer-panel" role="dialog" aria-modal="true" aria-label="Menú principal de navegación">
            {/* Cabecera del Drawer */}
            <div className="drawer-header" style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              width: '100%',
              boxSizing: 'border-box'
            }}>
              <div>
                <div style={{
                  fontSize: '1.1rem',
                  fontWeight: 800,
                  color: 'var(--header-sub-guinda)',
                  lineHeight: 1.2
                }}>
                  SISAE · CELEX
                </div>
                <div style={{
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  color: 'var(--text-secondary)'
                }}>
                  IPN · UPIICSA
                </div>
              </div>

              <button
                onClick={() => setMobileMenuOpen(false)}
                className="touch-target"
                aria-label="Cerrar menú lateral"
                style={{
                  borderRadius: '50%',
                  border: '1px solid var(--border-color)',
                  background: 'var(--bg-card)',
                  color: 'var(--text-main)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '38px',
                  height: '38px',
                  minWidth: '38px',
                  minHeight: '38px',
                  flexShrink: 0
                }}
              >
                <X size={20} />
              </button>
            </div>

            {/* Opciones de Navegación del Drawer */}
            <div className="drawer-body">
              {/* 1. Inicio */}
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  if (activeTab !== 'inicio') handleTabClick('inicio');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className={`drawer-item ${activeTab === 'inicio' && activeSection === 'inicio' ? 'active' : ''}`}
              >
                <Home size={19} color="var(--portal-icon-color)" />
                <span>Inicio</span>
              </button>

              {/* 2. Oferta académica */}
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  if (activeTab !== 'inicio') handleTabClick('inicio');
                  setTimeout(() => {
                    document.getElementById('catalogo-cursos')?.scrollIntoView({ behavior: 'smooth' });
                  }, 120);
                }}
                className={`drawer-item ${activeTab === 'inicio' && activeSection === 'oferta' ? 'active' : ''}`}
              >
                <BookOpen size={19} color="var(--portal-icon-color)" />
                <span>Oferta académica</span>
              </button>

              {/* 3. Convocatorias */}
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  if (activeTab !== 'inicio') handleTabClick('inicio');
                  setTimeout(() => {
                    document.getElementById('convocatorias')?.scrollIntoView({ behavior: 'smooth' });
                  }, 120);
                }}
                className={`drawer-item ${(activeTab === 'inicio' && activeSection === 'convocatorias') || activeTab === 'convocatorias' ? 'active' : ''}`}
              >
                <Megaphone size={19} color="var(--portal-icon-color)" />
                <span>Convocatorias</span>
              </button>

              {/* 4. Calendario escolar */}
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  if (onOpenCalendar) onOpenCalendar();
                  else handleTabClick('calendario');
                }}
                className={`drawer-item ${activeTab === 'calendario' ? 'active' : ''}`}
              >
                <Calendar size={19} color="var(--portal-icon-color)" />
                <span>Calendario escolar</span>
              </button>

              {/* 5. Servicios escolares */}
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  if (activeTab !== 'inicio') handleTabClick('inicio');
                  setTimeout(() => {
                    document.getElementById('servicios-escolares')?.scrollIntoView({ behavior: 'smooth' });
                  }, 120);
                }}
                className={`drawer-item ${activeTab === 'inicio' && activeSection === 'servicios' ? 'active' : ''}`}
              >
                <GraduationCap size={19} color="var(--portal-icon-color)" />
                <span>Servicios escolares</span>
              </button>

              {/* 6. Realizar prerregistro */}
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenPreRegister();
                }}
                className="drawer-item"
                style={{ color: 'var(--header-sub-guinda)', fontWeight: 700 }}
              >
                <FileCheck2 size={19} color="var(--header-sub-guinda)" />
                <span>Realizar prerregistro</span>
              </button>

              {/* 7. Contacto */}
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  document.querySelector('footer')?.scrollIntoView({ behavior: 'smooth' });
                }}
                className={`drawer-item ${activeTab === 'inicio' && activeSection === 'contacto' ? 'active' : ''}`}
              >
                <Mail size={19} color="var(--portal-icon-color)" />
                <span>Contacto</span>
              </button>

              {/* 8. Portal SAES ↗ */}
              <a
                href="https://www.saes.upiicsa.ipn.mx"
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setMobileMenuOpen(false)}
                className="drawer-item"
                style={{ color: 'var(--header-sub-oro)', fontWeight: 700 }}
              >
                <ExternalLink size={19} color="var(--header-sub-oro)" />
                <span>Portal SAES ↗</span>
              </a>
            </div>

            {/* Pie del Drawer: Cambio de Tema e Inicio de Sesión */}
            <div className="drawer-footer">
              {/* Cambio de Tema */}
              <button
                onClick={handleToggleTheme}
                className="btn btn-secondary"
                style={{ width: '100%', justifyContent: 'flex-start', gap: '0.75rem', minHeight: '44px' }}
              >
                {darkMode ? <Sun size={19} color="#b58849" /> : <Moon size={19} color="var(--ipn-guinda)" />}
                <span>{darkMode ? 'Modo claro' : 'Modo oscuro'}</span>
              </button>

              {/* Inicio o Cierre de Sesión */}
              {session.isAuthenticated && session.user ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  <button
                    onClick={() => {
                      setMobileMenuOpen(false);
                      handleTabClick(session.user?.rol === 'ADMIN' || session.user?.rol === 'COORDINADOR' ? 'coordinador' : session.user?.rol === 'ADMINISTRATIVO' ? 'administrativo' : session.user?.rol === 'DOCENTE' ? 'docente' : 'alumno');
                    }}
                    className="btn btn-primary"
                    style={{ width: '100%', minHeight: '44px', fontWeight: 700 }}
                  >
                    <UserCheck size={18} />
                    <span>
                      {session.user.rol === 'COORDINADOR' || session.user.rol === 'ADMIN' ? 'Portal de coordinación' : session.user.rol === 'ADMINISTRATIVO' ? 'Portal administrativo' : session.user.rol === 'DOCENTE' ? 'Portal docente' : 'Portal del alumno'}
                    </span>
                  </button>

                  <button
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onLogout();
                    }}
                    className="btn btn-secondary"
                    style={{ width: '100%', minHeight: '44px' }}
                  >
                    <LogOut size={18} />
                    <span>Cerrar sesión</span>
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenAuth();
                  }}
                  className="btn btn-primary"
                  style={{ width: '100%', minHeight: '44px', fontWeight: 700 }}
                >
                  <LogIn size={18} />
                  <span>Iniciar sesión</span>
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </header>
  );
};
