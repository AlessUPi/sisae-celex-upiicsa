import React, { useState, useEffect } from 'react';
import { 
  Landmark, 
  User, 
  CheckCircle2, 
  LogOut,
  Bell, 
  Calendar, 
  FileText, 
  Check
} from 'lucide-react';
import type { 
  AuthSession, 
  CelexCourse, 
  Enrollment, 
  Teacher, 
  Student, 
  PreRegistrationRequest, 
  Announcement,
  UserRole
} from '../../types';
import { enrollmentService } from '../../layer2_business/enrollmentService';

interface UnifiedPortalsViewProps {
  session: AuthSession;
  activities: CelexCourse[];
  teachers: Teacher[];
  students: Student[];
  enrollments: Enrollment[];
  announcements: Announcement[];
  requests: PreRegistrationRequest[];
  onRefreshData: () => void;
  onOpenPreRegister: (course?: CelexCourse) => void;
  onOpenSaes: () => void;
  onOpenLayerInspector?: () => void;
  onLogout: () => void;
  defaultRole?: UserRole;
  isDemoMode?: boolean;
}

type SimulatedRole = 'ALUMNO' | 'DOCENTE' | 'ADMINISTRATIVO' | 'COORDINADOR';

export const UnifiedPortalsView: React.FC<UnifiedPortalsViewProps> = ({
  session,
  activities,
  teachers: _teachers,
  students: _students,
  enrollments: _enrollments,
  announcements: _announcements,
  requests,
  onRefreshData,
  onOpenPreRegister: _onOpenPreRegister,
  onOpenSaes,
  onOpenLayerInspector: _onOpenLayerInspector,
  onLogout,
  defaultRole,
  isDemoMode = false
}) => {
  // 1. Rol activo en la interfaz
  const [selectedRole, setSelectedRole] = useState<SimulatedRole>(() => {
    if (defaultRole === 'DOCENTE') return 'DOCENTE';
    if (defaultRole === 'ADMINISTRATIVO') return 'ADMINISTRATIVO';
    if (defaultRole === 'COORDINADOR' || defaultRole === 'ADMIN') return 'COORDINADOR';
    if (session.isAuthenticated && session.user?.rol) {
      if (session.user.rol === 'DOCENTE') return 'DOCENTE';
      if (session.user.rol === 'ADMINISTRATIVO') return 'ADMINISTRATIVO';
      if (session.user.rol === 'COORDINADOR' || session.user.rol === 'ADMIN') return 'COORDINADOR';
    }
    return 'ALUMNO';
  });

  // Modo demostración: oculto por defecto en producción salvo que se active explícitamente
  const [showDemoSimulator, setShowDemoSimulator] = useState<boolean>(isDemoMode || !session.isAuthenticated);

  // 2. Sub-pestañas por cada rol según la propuesta
  const [activeMenuAlumno, setActiveMenuAlumno] = useState<
    'inicio' | 'perfil' | 'oferta' | 'prerregistro' | 'solicitudes' | 'cursos' | 'horarios' | 'calificaciones' | 'historial' | 'constancias' | 'comprobantes' | 'notificaciones' | 'ayuda'
  >('inicio');

  const [activeMenuDocente, setActiveMenuDocente] = useState<
    'inicio' | 'grupos' | 'alumnos' | 'asistencias' | 'evaluaciones' | 'horarios' | 'actas' | 'calendario' | 'perfil'
  >('inicio');

  const [activeMenuAdmin, setActiveMenuAdmin] = useState<
    'inicio' | 'solicitudes' | 'documentos' | 'inscripciones' | 'expedientes' | 'constancias'
  >('inicio');

  const [activeMenuCoord, setActiveMenuCoord] = useState<
    'inicio' | 'oferta' | 'docentes' | 'grupos' | 'horarios' | 'convocatorias' | 'reportes' | 'auditoria'
  >('inicio');

  // Configuración de Ponderación Docente Configurable (Imagen 10)
  const [isEditingPonderacion, setIsEditingPonderacion] = useState(false);
  const [ponderacion, setPonderacion] = useState({
    primerOrdinario: 40,
    segundoOrdinario: 40,
    tareas: 20
  });

  // Filtros administrativos (Imagen 11)
  const [adminFilterIdioma, setAdminFilterIdioma] = useState('TODOS');
  const [adminFilterEstado, setAdminFilterEstado] = useState('TODOS');
  const [adminSearchTerm, setAdminSearchTerm] = useState('');
  const [actionSuccessMsg, setActionSuccessMsg] = useState<string | null>(null);

  // Trazabilidad / Historial de movimientos administrativo
  const [auditLog, setAuditLog] = useState<Array<{ fecha: string; accion: string; usuario: string }>>([
    { fecha: '28/02/2026 10:15', accion: 'Aprobación de comprobante BBVA folio CELEX-003', usuario: 'Lic. Patricia Morales' },
    { fecha: '28/02/2026 09:30', accion: 'Observación en comprobante folio CELEX-002: voucher ilegible', usuario: 'Lic. Patricia Morales' }
  ]);

  // Sincronizar si cambia la sesión
  useEffect(() => {
    if (session.isAuthenticated && session.user?.rol) {
      if (session.user.rol === 'DOCENTE') setSelectedRole('DOCENTE');
      else if (session.user.rol === 'ADMINISTRATIVO') setSelectedRole('ADMINISTRATIVO');
      else if (session.user.rol === 'COORDINADOR' || session.user.rol === 'ADMIN') setSelectedRole('COORDINADOR');
      else setSelectedRole('ALUMNO');
    }
  }, [session]);

  const showFeedback = (msg: string) => {
    setActionSuccessMsg(msg);
    setTimeout(() => setActionSuccessMsg(null), 3500);
  };

  // Manejo de Aprobación rápida administrativa
  const handleApproveRequest = (reqId: string) => {
    const req = requests.find(r => r.id === reqId);
    if (!req) return;
    const course = activities.find(a => a.id === req.cursoId);
    const result = enrollmentService.approveAndAssignRequest(reqId, {
      grupo: req.grupoAsignado || 'ING-B2-02',
      salon: req.salonAsignado || 'Edificio CELEX - Aula 102',
      profesorNombre: req.profesorAsignado || 'Lic. Brenda Morales Estrada',
      horarioTexto: req.horarioDeseado || `${course?.dias.join(', ')} ${course?.horaInicio} - ${course?.horaFin}`,
      dias: course ? course.dias : ['Lunes', 'Miércoles']
    });
    if (result.success) {
      onRefreshData();
      setAuditLog(prev => [
        { fecha: new Date().toLocaleString(), accion: `Aprobación e inscripción de folio ${req.folio}`, usuario: session.user?.nombre || 'Administración CELEX' },
        ...prev
      ]);
      showFeedback(`Solicitud ${req.folio} aprobada exitosamente.`);
    }
  };

  // Manejo de Solicitud de Corrección
  const handleRequestCorrection = (reqId: string) => {
    const req = requests.find(r => r.id === reqId);
    const result = enrollmentService.requestCorrection(
      reqId,
      'El comprobante bancario no es legible o falta la homoclave del RFC. Favor de resubir.'
    );
    if (result.success) {
      onRefreshData();
      setAuditLog(prev => [
        { fecha: new Date().toLocaleString(), accion: `Solicitud de corrección a folio ${req?.folio || reqId}`, usuario: session.user?.nombre || 'Administración CELEX' },
        ...prev
      ]);
      showFeedback(`Se ha marcado la solicitud para corrección de documento.`);
    }
  };

  // Filtrado de solicitudes administrativas
  const filteredRequests = requests.filter(r => {
    if (adminFilterEstado !== 'TODOS' && r.estado !== adminFilterEstado) return false;
    if (adminFilterIdioma !== 'TODOS' && r.idioma !== adminFilterIdioma) return false;
    if (adminSearchTerm.trim() !== '') {
      const q = adminSearchTerm.toLowerCase();
      return r.folio.toLowerCase().includes(q) || r.aspiranteNombre.toLowerCase().includes(q) || r.identificador.toLowerCase().includes(q);
    }
    return true;
  });

  return (
    <div style={{
      backgroundColor: '#F4F5F7',
      minHeight: '100vh',
      color: '#242424',
      padding: '1.5rem 1rem'
    }}>
      <div className="container" style={{ maxWidth: '1240px', margin: '0 auto' }}>

        {/* ========================================================================= */}
        {/* BARRA DE DEMOSTRACIÓN (OCULTABLE EN PRODUCCIÓN, ACTIVA EN ENTORNO DEMO)     */}
        {/* ========================================================================= */}
        {showDemoSimulator && (
          <div style={{
            backgroundColor: '#ffffff',
            borderRadius: '8px',
            border: '1px solid #e5e7eb',
            padding: '1rem 1.5rem',
            marginBottom: '1.25rem',
            boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1rem'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
              <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#4b5563' }}>
                Entorno de demostración académica:
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem' }}>
                {(['ALUMNO', 'DOCENTE', 'ADMINISTRATIVO', 'COORDINADOR'] as const).map(role => (
                  <label key={role} style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.45rem',
                    cursor: 'pointer',
                    fontSize: '0.9rem',
                    fontWeight: selectedRole === role ? 700 : 500,
                    color: selectedRole === role ? 'var(--ipn-guinda)' : '#4b5563'
                  }}>
                    <input
                      type="radio"
                      name="demo_role"
                      checked={selectedRole === role}
                      onChange={() => setSelectedRole(role)}
                      style={{ accentColor: 'var(--ipn-guinda)', cursor: 'pointer' }}
                    />
                    <span>
                      {role === 'ALUMNO' && 'Alumno'}
                      {role === 'DOCENTE' && 'Docente'}
                      {role === 'ADMINISTRATIVO' && 'Administrativo'}
                      {role === 'COORDINADOR' && 'Coordinador'}
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <button
              onClick={() => setShowDemoSimulator(false)}
              style={{
                background: 'none',
                border: '1px solid #d1d5db',
                borderRadius: '4px',
                padding: '3px 8px',
                fontSize: '0.75rem',
                color: '#6b7280',
                cursor: 'pointer'
              }}
              title="Ocultar barra de simulación para vista de producción"
            >
              Ocultar simulador
            </button>
          </div>
        )}

        {/* Notificación de Acción */}
        {actionSuccessMsg && (
          <div style={{
            backgroundColor: '#ecfdf5',
            border: '1px solid #10b981',
            color: '#065f46',
            padding: '0.75rem 1.25rem',
            borderRadius: '6px',
            marginBottom: '1rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            fontSize: '0.875rem',
            fontWeight: 600
          }}>
            <CheckCircle2 size={18} color="#10b981" />
            <span>{actionSuccessMsg}</span>
          </div>
        )}

        {/* ========================================================================= */}
        {/* CONTENEDOR DEL PORTAL (MODO CLARO INSTITUCIONAL - IMÁGENES 7 A 12)        */}
        {/* ========================================================================= */}
        <div style={{
          backgroundColor: '#ffffff',
          borderRadius: '10px',
          overflow: 'hidden',
          border: '1px solid #e5e7eb',
          boxShadow: '0 4px 16px rgba(0,0,0,0.06)'
        }}>
          
          {/* 1. ENCABEZADO GUINDA INSTITUCIONAL (#59152F) */}
          <div style={{
            backgroundColor: '#59152F',
            color: '#ffffff',
            padding: '0.9rem 1.75rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '1px solid #3d0c1f'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
              <div style={{
                backgroundColor: 'rgba(255,255,255,0.12)',
                padding: '6px',
                borderRadius: '6px',
                display: 'flex'
              }}>
                <Landmark size={20} color="#ffffff" />
              </div>

              <div>
                <div style={{ fontSize: '1.05rem', fontWeight: 800, letterSpacing: '0.02em', lineHeight: 1.2 }}>
                  SISAE CELEX | {selectedRole === 'ALUMNO' && 'Portal del alumno'}
                  {selectedRole === 'DOCENTE' && 'Portal docente'}
                  {selectedRole === 'ADMINISTRATIVO' && 'Portal administrativo'}
                  {selectedRole === 'COORDINADOR' && 'Portal de coordinación'}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'rgba(255,255,255,0.85)', letterSpacing: '0.03em' }}>
                  IPN · UPIICSA · Unidad de Informática (UDI)
                </div>
              </div>
            </div>

            {/* Usuario en dos líneas separadas y acciones (Imagen 13) */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
              <button 
                style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,0.85)', cursor: 'pointer', padding: '4px' }}
                title="Notificaciones escolares"
              >
                <Bell size={18} />
              </button>

              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: '0.85rem', fontWeight: 700, lineHeight: 1.2 }}>
                  {session.user?.nombre || (selectedRole === 'ALUMNO' ? 'Alejandro Ávila Morales' : selectedRole === 'DOCENTE' ? 'Mtro. Robert Vance' : selectedRole === 'ADMINISTRATIVO' ? 'Lic. Patricia Morales' : 'Ing. Mario Bizarro')}
                </div>
                <div style={{ fontSize: '0.725rem', color: '#fed7aa', marginTop: '2px' }}>
                  {selectedRole === 'ALUMNO' && 'Alumno Interno · Boleta: 2022600790'}
                  {selectedRole === 'DOCENTE' && 'Profesor Titular · RFC: VAGR780415'}
                  {selectedRole === 'ADMINISTRATIVO' && 'Ventanilla Escolar · Emp: ADM-0412'}
                  {selectedRole === 'COORDINADOR' && 'Coordinador Académico · UDI UPIICSA'}
                </div>
              </div>

              <div 
                style={{
                  width: '34px',
                  height: '34px',
                  borderRadius: '50%',
                  border: '1.5px solid rgba(255,255,255,0.7)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: 'rgba(255,255,255,0.1)'
                }}
              >
                <User size={18} color="#ffffff" />
              </div>
            </div>
          </div>

          {/* 2. LAYOUT CON SIDEBAR Y CONTENIDO EN MODO CLARO */}
          <div style={{ display: 'flex', minHeight: '560px' }}>
            
            {/* SIDEBAR IZQUIERDA */}
            <aside style={{
              width: '235px',
              backgroundColor: '#ffffff',
              borderRight: '1px solid #e5e7eb',
              padding: '1.25rem 0.75rem',
              display: 'flex',
              flexDirection: 'column',
              flexShrink: 0
            }}>
              
              {/* Título de Menú */}
              <div style={{
                fontSize: '0.75rem',
                fontWeight: 700,
                color: 'var(--ipn-oro)',
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                padding: '0 0.5rem 0.65rem',
                borderBottom: '1px solid #f3f4f6',
                marginBottom: '0.5rem'
              }}>
                Menú de servicios
              </div>

              {/* LISTA DE MENÚ SEGÚN EL ROL */}
              <nav style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                
                {/* 1. MENÚ ALUMNO (Imagen 8) */}
                {selectedRole === 'ALUMNO' && (
                  <>
                    {[
                      { id: 'inicio', label: 'Inicio' },
                      { id: 'perfil', label: 'Mi perfil' },
                      { id: 'oferta', label: 'Oferta académica' },
                      { id: 'prerregistro', label: 'Prerregistro' },
                      { id: 'solicitudes', label: 'Estado de mi solicitud' },
                      { id: 'cursos', label: 'Cursos activos' },
                      { id: 'horarios', label: 'Mis horarios' },
                      { id: 'calificaciones', label: 'Calificaciones' },
                      { id: 'historial', label: 'Historial académico' },
                      { id: 'constancias', label: 'Constancias' },
                      { id: 'comprobantes', label: 'Seguimiento de comprobantes' },
                      { id: 'notificaciones', label: 'Notificaciones' },
                      { id: 'ayuda', label: 'Ayuda y soporte' }
                    ].map(item => (
                      <button
                        key={item.id}
                        onClick={() => setActiveMenuAlumno(item.id as any)}
                        style={{
                          textAlign: 'left',
                          padding: '0.5rem 0.75rem',
                          borderRadius: '6px',
                          border: 'none',
                          backgroundColor: activeMenuAlumno === item.id ? '#fdf2f8' : 'transparent',
                          color: activeMenuAlumno === item.id ? 'var(--ipn-guinda)' : '#4b5563',
                          fontWeight: activeMenuAlumno === item.id ? 700 : 500,
                          cursor: 'pointer',
                          fontSize: '0.85rem'
                        }}
                      >
                        {item.label}
                      </button>
                    ))}
                  </>
                )}

                {/* 2. MENÚ DOCENTE (Imagen 10) */}
                {selectedRole === 'DOCENTE' && (
                  <>
                    {[
                      { id: 'inicio', label: 'Inicio' },
                      { id: 'grupos', label: 'Mis grupos' },
                      { id: 'alumnos', label: 'Listas de alumnos' },
                      { id: 'asistencias', label: 'Control de asistencia' },
                      { id: 'evaluaciones', label: 'Captura de calificaciones' },
                      { id: 'horarios', label: 'Mis horarios' },
                      { id: 'actas', label: 'Actas de evaluación' },
                      { id: 'calendario', label: 'Calendario académico' },
                      { id: 'perfil', label: 'Mi perfil' }
                    ].map(item => (
                      <button
                        key={item.id}
                        onClick={() => setActiveMenuDocente(item.id as any)}
                        style={{
                          textAlign: 'left',
                          padding: '0.5rem 0.75rem',
                          borderRadius: '6px',
                          border: 'none',
                          backgroundColor: activeMenuDocente === item.id ? '#fdf2f8' : 'transparent',
                          color: activeMenuDocente === item.id ? 'var(--ipn-guinda)' : '#4b5563',
                          fontWeight: activeMenuDocente === item.id ? 700 : 500,
                          cursor: 'pointer',
                          fontSize: '0.85rem'
                        }}
                      >
                        {item.label}
                      </button>
                    ))}
                  </>
                )}

                {/* 3. MENÚ ADMINISTRATIVO (Imagen 11) */}
                {selectedRole === 'ADMINISTRATIVO' && (
                  <>
                    {[
                      { id: 'inicio', label: 'Inicio' },
                      { id: 'solicitudes', label: 'Bandeja de solicitudes' },
                      { id: 'documentos', label: 'Documentos pendientes de revisión' },
                      { id: 'inscripciones', label: 'Inscripciones confirmadas' },
                      { id: 'expedientes', label: 'Expedientes' },
                      { id: 'constancias', label: 'Constancias' }
                    ].map(item => (
                      <button
                        key={item.id}
                        onClick={() => setActiveMenuAdmin(item.id as any)}
                        style={{
                          textAlign: 'left',
                          padding: '0.5rem 0.75rem',
                          borderRadius: '6px',
                          border: 'none',
                          backgroundColor: activeMenuAdmin === item.id ? '#fdf2f8' : 'transparent',
                          color: activeMenuAdmin === item.id ? 'var(--ipn-guinda)' : '#4b5563',
                          fontWeight: activeMenuAdmin === item.id ? 700 : 500,
                          cursor: 'pointer',
                          fontSize: '0.85rem'
                        }}
                      >
                        {item.label}
                      </button>
                    ))}
                  </>
                )}

                {/* 4. MENÚ COORDINADOR (Imagen 12) */}
                {selectedRole === 'COORDINADOR' && (
                  <>
                    {[
                      { id: 'inicio', label: 'Inicio' },
                      { id: 'oferta', label: 'Oferta académica' },
                      { id: 'docentes', label: 'Docentes' },
                      { id: 'grupos', label: 'Grupos' },
                      { id: 'horarios', label: 'Horarios' },
                      { id: 'convocatorias', label: 'Convocatorias' },
                      { id: 'reportes', label: 'Reportes' },
                      { id: 'auditoria', label: 'Auditoría' }
                    ].map(item => (
                      <button
                        key={item.id}
                        onClick={() => setActiveMenuCoord(item.id as any)}
                        style={{
                          textAlign: 'left',
                          padding: '0.5rem 0.75rem',
                          borderRadius: '6px',
                          border: 'none',
                          backgroundColor: activeMenuCoord === item.id ? '#fdf2f8' : 'transparent',
                          color: activeMenuCoord === item.id ? 'var(--ipn-guinda)' : '#4b5563',
                          fontWeight: activeMenuCoord === item.id ? 700 : 500,
                          cursor: 'pointer',
                          fontSize: '0.85rem'
                        }}
                      >
                        {item.label}
                      </button>
                    ))}
                  </>
                )}
              </nav>

              {/* Botón Cerrar Sesión al pie del Sidebar */}
              <div style={{ marginTop: 'auto', paddingTop: '1rem', borderTop: '1px solid #e5e7eb' }}>
                <button
                  onClick={onLogout}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    color: '#6b7280',
                    background: 'none',
                    border: 'none',
                    padding: '0.4rem 0.65rem',
                    cursor: 'pointer',
                    fontSize: '0.85rem',
                    width: '100%',
                    textAlign: 'left'
                  }}
                >
                  <LogOut size={16} />
                  <span>Cerrar sesión</span>
                </button>
              </div>
            </aside>

            {/* CONTENIDO PRINCIPAL DEL PORTAL EN MODO CLARO */}
            <main style={{
              flexGrow: 1,
              padding: '1.75rem 2rem',
              backgroundColor: '#F4F5F7',
              overflowY: 'auto'
            }}>
              
              {/* Migas de pan (Breadcrumbs) para orientación */}
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.45rem',
                fontSize: '0.8rem',
                color: '#6b7280',
                marginBottom: '1.25rem',
                paddingBottom: '0.65rem',
                borderBottom: '1px solid #e5e7eb'
              }}>
                <span style={{ color: '#4b5563' }}>Inicio</span>
                <span>/</span>
                <span style={{ color: '#374151' }}>
                  {selectedRole === 'ALUMNO' && 'Portal del alumno'}
                  {selectedRole === 'DOCENTE' && 'Portal docente'}
                  {selectedRole === 'ADMINISTRATIVO' && 'Portal administrativo'}
                  {selectedRole === 'COORDINADOR' && 'Portal de coordinación'}
                </span>
                <span>/</span>
                <span style={{ color: 'var(--ipn-guinda)', fontWeight: 700, textTransform: 'capitalize' }}>
                  {selectedRole === 'ALUMNO' ? activeMenuAlumno : selectedRole === 'DOCENTE' ? activeMenuDocente : selectedRole === 'ADMINISTRATIVO' ? activeMenuAdmin : activeMenuCoord}
                </span>
              </div>

              {/* ========================================================================= */}
              {/* 1. VISTA INICIO: PORTAL DEL ALUMNO (IMAGEN 9 EXACTA)                     */}
              {/* ========================================================================= */}
              {selectedRole === 'ALUMNO' && activeMenuAlumno === 'inicio' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                  <div>
                    <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: '#111827', margin: 0 }}>
                      Mi situación académica
                    </h2>
                    <p style={{ color: '#6b7280', fontSize: '0.875rem', marginTop: '2px' }}>
                      Resumen del periodo escolar
                    </p>
                  </div>

                  {/* 3 Tarjetas de Resumen (Cursos activos: 1, Solicitudes pendientes: 2, Promedio: 9.2) */}
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    gap: '1rem'
                  }}>
                    <div style={{
                      backgroundColor: '#ffffff',
                      border: '1px solid #e5e7eb',
                      borderRadius: '8px',
                      padding: '1.25rem 1.5rem'
                    }}>
                      <div style={{ color: '#4b5563', fontSize: '0.85rem', fontWeight: 600 }}>
                        Cursos activos
                      </div>
                      <div style={{ fontSize: '2.2rem', fontWeight: 800, color: 'var(--ipn-guinda)', marginTop: '0.35rem' }}>
                        1
                      </div>
                    </div>

                    <div style={{
                      backgroundColor: '#ffffff',
                      border: '1px solid #e5e7eb',
                      borderRadius: '8px',
                      padding: '1.25rem 1.5rem'
                    }}>
                      <div style={{ color: '#4b5563', fontSize: '0.85rem', fontWeight: 600 }}>
                        Solicitudes pendientes
                      </div>
                      <div style={{ fontSize: '2.2rem', fontWeight: 800, color: 'var(--ipn-guinda)', marginTop: '0.35rem' }}>
                        2
                      </div>
                    </div>

                    <div style={{
                      backgroundColor: '#ffffff',
                      border: '1px solid #e5e7eb',
                      borderRadius: '8px',
                      padding: '1.25rem 1.5rem'
                    }}>
                      <div style={{ color: '#4b5563', fontSize: '0.85rem', fontWeight: 600 }}>
                        Promedio actual
                      </div>
                      <div style={{ fontSize: '2.2rem', fontWeight: 800, color: 'var(--ipn-guinda)', marginTop: '0.35rem' }}>
                        9.2
                      </div>
                    </div>
                  </div>

                  {/* Tarjeta: Mi curso actual */}
                  <div style={{
                    backgroundColor: '#ffffff',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    padding: '1.5rem'
                  }}>
                    <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: '#374151', marginBottom: '0.75rem' }}>
                      Mi curso actual
                    </h3>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                      <div>
                        <div style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--ipn-guinda)' }}>
                          Inglés · Nivel 3
                        </div>
                        <div style={{ fontSize: '0.85rem', color: '#6b7280', marginTop: '2px' }}>
                          Grupo de ejemplo: ING-B3-01
                        </div>
                      </div>
                      <span style={{
                        backgroundColor: '#ecfdf5',
                        color: '#18794E',
                        border: '1px solid #a7f3d0',
                        padding: '4px 10px',
                        borderRadius: '12px',
                        fontSize: '0.75rem',
                        fontWeight: 700
                      }}>
                        Inscrito
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '1rem', fontSize: '0.85rem', color: '#4b5563' }}>
                      <Calendar size={16} color="var(--ipn-guinda)" />
                      <span>Lunes a viernes · 16:00–17:00</span>
                    </div>
                  </div>

                  {/* Tarjeta: Seguimiento de prerregistro (Stepper 1 a 4) */}
                  <div style={{
                    backgroundColor: '#ffffff',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    padding: '1.5rem'
                  }}>
                    <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: '#374151', marginBottom: '1.25rem' }}>
                      Seguimiento de prerregistro
                    </h3>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                      {/* Paso 1 */}
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.85rem' }}>
                        <div style={{
                          width: '24px',
                          height: '24px',
                          borderRadius: '50%',
                          backgroundColor: '#18794E',
                          color: '#ffffff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          flexShrink: 0
                        }}>
                          <Check size={14} />
                        </div>
                        <div>
                          <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#111827' }}>
                            1. Solicitud recibida
                          </div>
                          <div style={{ fontSize: '0.75rem', color: '#18794E', fontWeight: 600 }}>Completado</div>
                        </div>
                      </div>

                      {/* Paso 2 */}
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.85rem' }}>
                        <div style={{
                          width: '24px',
                          height: '24px',
                          borderRadius: '50%',
                          backgroundColor: '#18794E',
                          color: '#ffffff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          flexShrink: 0
                        }}>
                          <Check size={14} />
                        </div>
                        <div>
                          <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#111827' }}>
                            2. Documentación recibida
                          </div>
                          <div style={{ fontSize: '0.75rem', color: '#18794E', fontWeight: 600 }}>Completado</div>
                        </div>
                      </div>

                      {/* Paso 3 */}
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.85rem' }}>
                        <div style={{
                          width: '24px',
                          height: '24px',
                          borderRadius: '50%',
                          backgroundColor: 'var(--ipn-oro)',
                          color: '#ffffff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          flexShrink: 0
                        }}>
                          3
                        </div>
                        <div>
                          <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#111827' }}>
                            3. Validación administrativa
                          </div>
                          <div style={{
                            display: 'inline-block',
                            backgroundColor: '#fffbeb',
                            color: '#b45309',
                            border: '1px solid #fde68a',
                            borderRadius: '4px',
                            padding: '1px 6px',
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            marginTop: '2px'
                          }}>
                            En revisión
                          </div>
                        </div>
                      </div>

                      {/* Paso 4 */}
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.85rem' }}>
                        <div style={{
                          width: '24px',
                          height: '24px',
                          borderRadius: '50%',
                          backgroundColor: '#e5e7eb',
                          color: '#6b7280',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          flexShrink: 0
                        }}>
                          4
                        </div>
                        <div>
                          <div style={{ fontSize: '0.9rem', fontWeight: 600, color: '#6b7280' }}>
                            4. Confirmación de inscripción
                          </div>
                          <div style={{ fontSize: '0.75rem', color: '#9ca3af' }}>Pendiente de validación</div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ========================================================================= */}
              {/* 2. VISTA INICIO: PORTAL DOCENTE (IMAGEN 10 EXACTA)                        */}
              {/* ========================================================================= */}
              {selectedRole === 'DOCENTE' && activeMenuDocente === 'inicio' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                  <div>
                    <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: '#111827', margin: 0 }}>
                      Portal docente
                    </h2>
                    <p style={{ color: '#6b7280', fontSize: '0.875rem', marginTop: '2px' }}>
                      Actividades académicas y captura de calificaciones
                    </p>
                  </div>

                  {/* 4 Indicadores Principales */}
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                    gap: '1rem'
                  }}>
                    <div style={{ backgroundColor: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '8px', padding: '1.25rem' }}>
                      <div style={{ color: '#4b5563', fontSize: '0.85rem', fontWeight: 600 }}>Evaluaciones pendientes</div>
                      <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--ipn-guinda)', marginTop: '0.35rem' }}>4</div>
                    </div>
                    <div style={{ backgroundColor: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '8px', padding: '1.25rem' }}>
                      <div style={{ color: '#4b5563', fontSize: '0.85rem', fontWeight: 600 }}>Grupos asignados</div>
                      <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--ipn-guinda)', marginTop: '0.35rem' }}>3</div>
                    </div>
                    <div style={{ backgroundColor: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '8px', padding: '1.25rem' }}>
                      <div style={{ color: '#4b5563', fontSize: '0.85rem', fontWeight: 600 }}>Próximas clases</div>
                      <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--ipn-guinda)', marginTop: '0.35rem' }}>2 hoy</div>
                    </div>
                    <div style={{ backgroundColor: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '8px', padding: '1.25rem' }}>
                      <div style={{ color: '#4b5563', fontSize: '0.85rem', fontWeight: 600 }}>Límite de captura</div>
                      <div style={{ fontSize: '1.3rem', fontWeight: 800, color: 'var(--ipn-oro-dark)', marginTop: '0.75rem' }}>28 Mar 2026</div>
                    </div>
                  </div>

                  {/* Tarjeta de Ponderación Configurable (Requerimiento Imagen 10) */}
                  <div style={{
                    backgroundColor: '#ffffff',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    padding: '1.5rem'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
                      <div>
                        <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#111827', margin: 0 }}>
                          Ponderación de evaluaciones del curso (Parámetro configurable)
                        </h3>
                        <p style={{ fontSize: '0.825rem', color: '#6b7280', margin: '2px 0 0 0' }}>
                          Lineamiento CELEX UPIICSA para cálculo de calificación ordinaria
                        </p>
                      </div>

                      <button
                        onClick={() => setIsEditingPonderacion(!isEditingPonderacion)}
                        style={{
                          backgroundColor: isEditingPonderacion ? 'var(--ipn-guinda)' : '#ffffff',
                          color: isEditingPonderacion ? '#ffffff' : '#374151',
                          border: '1px solid #d1d5db',
                          borderRadius: '6px',
                          padding: '0.4rem 0.85rem',
                          fontSize: '0.8rem',
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        {isEditingPonderacion ? 'Guardar configuración' : 'Editar ponderación'}
                      </button>
                    </div>

                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(3, 1fr)',
                      gap: '1rem'
                    }}>
                      <div style={{ backgroundColor: '#f9fafb', padding: '1rem', borderRadius: '6px', border: '1px solid #e5e7eb' }}>
                        <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#4b5563' }}>Primer ordinario</div>
                        {isEditingPonderacion ? (
                          <input
                            type="number"
                            value={ponderacion.primerOrdinario}
                            onChange={(e) => setPonderacion({ ...ponderacion, primerOrdinario: Number(e.target.value) })}
                            style={{ width: '80px', padding: '4px 8px', marginTop: '4px', fontSize: '1.2rem', fontWeight: 800 }}
                          />
                        ) : (
                          <div style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--ipn-guinda)', marginTop: '4px' }}>
                            {ponderacion.primerOrdinario}%
                          </div>
                        )}
                      </div>

                      <div style={{ backgroundColor: '#f9fafb', padding: '1rem', borderRadius: '6px', border: '1px solid #e5e7eb' }}>
                        <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#4b5563' }}>Segundo ordinario</div>
                        {isEditingPonderacion ? (
                          <input
                            type="number"
                            value={ponderacion.segundoOrdinario}
                            onChange={(e) => setPonderacion({ ...ponderacion, segundoOrdinario: Number(e.target.value) })}
                            style={{ width: '80px', padding: '4px 8px', marginTop: '4px', fontSize: '1.2rem', fontWeight: 800 }}
                          />
                        ) : (
                          <div style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--ipn-guinda)', marginTop: '4px' }}>
                            {ponderacion.segundoOrdinario}%
                          </div>
                        )}
                      </div>

                      <div style={{ backgroundColor: '#f9fafb', padding: '1rem', borderRadius: '6px', border: '1px solid #e5e7eb' }}>
                        <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#4b5563' }}>Tareas y participación</div>
                        {isEditingPonderacion ? (
                          <input
                            type="number"
                            value={ponderacion.tareas}
                            onChange={(e) => setPonderacion({ ...ponderacion, tareas: Number(e.target.value) })}
                            style={{ width: '80px', padding: '4px 8px', marginTop: '4px', fontSize: '1.2rem', fontWeight: 800 }}
                          />
                        ) : (
                          <div style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--ipn-guinda)', marginTop: '4px' }}>
                            {ponderacion.tareas}%
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ========================================================================= */}
              {/* 3. VISTA INICIO: PORTAL ADMINISTRATIVO (IMAGEN 11 EXACTA)                 */}
              {/* ========================================================================= */}
              {selectedRole === 'ADMINISTRATIVO' && activeMenuAdmin === 'inicio' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                  <div>
                    <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: '#111827', margin: 0 }}>
                      Bandeja de trabajo administrativo
                    </h2>
                    <p style={{ color: '#6b7280', fontSize: '0.875rem', marginTop: '2px' }}>
                      Revisión de solicitudes, validación de depósitos BBVA y expedientes
                    </p>
                  </div>

                  {/* 4 Indicadores (Imagen 11 con números en dorado #916733) */}
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(4, 1fr)',
                    gap: '1rem'
                  }}>
                    <div style={{ backgroundColor: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '8px', padding: '1.25rem' }}>
                      <div style={{ color: '#4b5563', fontSize: '0.85rem', fontWeight: 600 }}>Solicitudes recibidas</div>
                      <div style={{ fontSize: '2.2rem', fontWeight: 800, color: 'var(--ipn-oro)', marginTop: '0.35rem' }}>12</div>
                    </div>

                    <div style={{ backgroundColor: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '8px', padding: '1.25rem' }}>
                      <div style={{ color: '#4b5563', fontSize: '0.85rem', fontWeight: 600 }}>Pendientes de validación</div>
                      <div style={{ fontSize: '2.2rem', fontWeight: 800, color: 'var(--ipn-oro)', marginTop: '0.35rem' }}>5</div>
                    </div>

                    <div style={{ backgroundColor: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '8px', padding: '1.25rem' }}>
                      <div style={{ color: '#4b5563', fontSize: '0.85rem', fontWeight: 600 }}>Documentos observados</div>
                      <div style={{ fontSize: '2.2rem', fontWeight: 800, color: 'var(--ipn-oro)', marginTop: '0.35rem' }}>3</div>
                    </div>

                    <div style={{ backgroundColor: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '8px', padding: '1.25rem' }}>
                      <div style={{ color: '#4b5563', fontSize: '0.85rem', fontWeight: 600 }}>Inscripciones confirmadas</div>
                      <div style={{ fontSize: '2.2rem', fontWeight: 800, color: 'var(--ipn-oro)', marginTop: '0.35rem' }}>24</div>
                    </div>
                  </div>

                  {/* Tabla de Solicitudes Recientes y Filtros (Imagen 11) */}
                  <div style={{
                    backgroundColor: '#ffffff',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    padding: '1.5rem'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.75rem' }}>
                      <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#111827', margin: 0 }}>
                        Solicitudes recientes
                      </h3>

                      {/* Filtros */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <select
                          value={adminFilterIdioma}
                          onChange={(e) => setAdminFilterIdioma(e.target.value)}
                          style={{ padding: '4px 8px', borderRadius: '4px', border: '1px solid #d1d5db', fontSize: '0.8rem' }}
                        >
                          <option value="TODOS">Todos los idiomas</option>
                          <option value="Inglés">Inglés</option>
                          <option value="Francés">Francés</option>
                          <option value="Alemán">Alemán</option>
                          <option value="Italiano">Italiano</option>
                        </select>
                        <select
                          value={adminFilterEstado}
                          onChange={(e) => setAdminFilterEstado(e.target.value)}
                          style={{ padding: '4px 8px', borderRadius: '4px', border: '1px solid #d1d5db', fontSize: '0.8rem' }}
                        >
                          <option value="TODOS">Todos los estados</option>
                          <option value="REGISTRADA">Pendiente</option>
                          <option value="EN_REVISION">En revisión</option>
                          <option value="REQUIERE_CORRECCION">Observado</option>
                          <option value="APROBADA">Validado / Asignado</option>
                        </select>

                        <input
                          type="text"
                          placeholder="Buscar folio o nombre..."
                          value={adminSearchTerm}
                          onChange={(e) => setAdminSearchTerm(e.target.value)}
                          style={{ padding: '4px 8px', borderRadius: '4px', border: '1px solid #d1d5db', fontSize: '0.8rem', width: '160px' }}
                        />
                      </div>
                    </div>

                    {/* Tabla de Solicitudes */}
                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                        <thead>
                          <tr style={{ backgroundColor: '#f9fafb', borderBottom: '1px solid #e5e7eb', color: '#4b5563', textAlign: 'left' }}>
                            <th style={{ padding: '8px 12px' }}>Folio</th>
                            <th style={{ padding: '8px 12px' }}>Trámite</th>
                            <th style={{ padding: '8px 12px' }}>Solicitante</th>
                            <th style={{ padding: '8px 12px' }}>Estado</th>
                            <th style={{ padding: '8px 12px', textAlign: 'center' }}>Acciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredRequests.slice(0, 6).map((req) => (
                            <tr key={req.id} style={{ borderBottom: '1px solid #f3f4f6' }}>
                              <td style={{ padding: '8px 12px', fontWeight: 700, color: 'var(--ipn-guinda)' }}>{req.folio}</td>
                              <td style={{ padding: '8px 12px' }}>{req.idioma} ({req.nivel})</td>
                              <td style={{ padding: '8px 12px' }}>
                                <div>{req.aspiranteNombre}</div>
                                <div style={{ fontSize: '0.75rem', color: '#6b7280' }}>{req.identificador}</div>
                              </td>
                              <td style={{ padding: '8px 12px' }}>
                                <span style={{
                                  padding: '2px 8px',
                                  borderRadius: '10px',
                                  fontSize: '0.75rem',
                                  fontWeight: 700,
                                  backgroundColor: req.estado === 'APROBADA' ? '#ecfdf5' : req.estado === 'REQUIERE_CORRECCION' ? '#fef2f2' : '#fffbeb',
                                  color: req.estado === 'APROBADA' ? '#18794E' : req.estado === 'REQUIERE_CORRECCION' ? '#b91c1c' : '#b45309'
                                }}>
                                  {req.estado === 'APROBADA' ? 'Validado' : req.estado === 'REQUIERE_CORRECCION' ? 'Observado' : 'Pendiente'}
                                </span>
                              </td>
                              <td style={{ padding: '8px 12px', textAlign: 'center' }}>
                                <div style={{ display: 'inline-flex', gap: '0.35rem' }}>
                                  <button
                                    onClick={() => handleApproveRequest(req.id)}
                                    style={{
                                      backgroundColor: 'var(--ipn-guinda)',
                                      color: '#ffffff',
                                      border: 'none',
                                      borderRadius: '4px',
                                      padding: '3px 8px',
                                      fontSize: '0.75rem',
                                      cursor: 'pointer'
                                    }}
                                  >
                                    Validar
                                  </button>
                                  <button
                                    onClick={() => handleRequestCorrection(req.id)}
                                    style={{
                                      backgroundColor: '#ffffff',
                                      color: '#b45309',
                                      border: '1px solid #fde68a',
                                      borderRadius: '4px',
                                      padding: '3px 8px',
                                      fontSize: '0.75rem',
                                      cursor: 'pointer'
                                    }}
                                  >
                                    Observar
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Historial de Movimientos de Trazabilidad */}
                    <div style={{ marginTop: '1.5rem', paddingTop: '1rem', borderTop: '1px solid #e5e7eb' }}>
                      <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#4b5563', marginBottom: '0.5rem' }}>
                        Historial reciente de validaciones:
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                        {auditLog.map((log, i) => (
                          <div key={i} style={{ fontSize: '0.75rem', color: '#6b7280', display: 'flex', gap: '0.5rem' }}>
                            <span style={{ fontWeight: 600 }}>{log.fecha}</span>
                            <span>•</span>
                            <span>{log.accion}</span>
                            <span style={{ color: 'var(--ipn-guinda)', marginLeft: 'auto' }}>{log.usuario}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ========================================================================= */}
              {/* 4. VISTA INICIO: PORTAL DE COORDINACIÓN (IMAGEN 12 EXACTA)                */}
              {/* ========================================================================= */}
              {selectedRole === 'COORDINADOR' && activeMenuCoord === 'inicio' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                  <div>
                    <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: '#111827', margin: 0 }}>
                      Portal de coordinación
                    </h2>
                    <p style={{ color: '#6b7280', fontSize: '0.875rem', marginTop: '2px' }}>
                      Centro de supervisión curricular, cupos y planeación docente
                    </p>
                  </div>

                  {/* Resumen de Coordinación (Cursos: 8, Docentes: 5, Alumnos: 147, Ocupación: 82%) */}
                  <div style={{
                    backgroundColor: '#ffffff',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    padding: '1.5rem'
                  }}>
                    <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: '#374151', marginBottom: '1rem' }}>
                      Resumen de coordinación
                    </h3>

                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(4, 1fr)',
                      gap: '1rem'
                    }}>
                      <div style={{ borderRight: '1px solid #f3f4f6', paddingRight: '1rem' }}>
                        <div style={{ color: '#4b5563', fontSize: '0.85rem' }}>Cursos activos</div>
                        <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--ipn-guinda)', marginTop: '0.25rem' }}>8</div>
                      </div>

                      <div style={{ borderRight: '1px solid #f3f4f6', paddingRight: '1rem' }}>
                        <div style={{ color: '#4b5563', fontSize: '0.85rem' }}>Docentes asignados</div>
                        <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--ipn-guinda)', marginTop: '0.25rem' }}>5</div>
                      </div>

                      <div style={{ borderRight: '1px solid #f3f4f6', paddingRight: '1rem' }}>
                        <div style={{ color: '#4b5563', fontSize: '0.85rem' }}>Alumnos inscritos</div>
                        <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--ipn-guinda)', marginTop: '0.25rem' }}>147</div>
                      </div>

                      <div>
                        <div style={{ color: '#4b5563', fontSize: '0.85rem' }}>Ocupación de grupos</div>
                        <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--ipn-oro)', marginTop: '0.25rem' }}>82%</div>
                      </div>
                    </div>
                  </div>

                  {/* Ocupación por Idioma (Barras en guinda #59152F - Imagen 12) */}
                  <div style={{
                    backgroundColor: '#ffffff',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    padding: '1.5rem'
                  }}>
                    <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: '#374151', marginBottom: '1.25rem' }}>
                      Ocupación por idioma
                    </h3>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                      {[
                        { idioma: 'Inglés', porcentaje: 90 },
                        { idioma: 'Francés', porcentaje: 75 },
                        { idioma: 'Alemán', porcentaje: 60 },
                        { idioma: 'Italiano', porcentaje: 80 }
                      ].map((item) => (
                        <div key={item.idioma}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.35rem' }}>
                            <span style={{ fontWeight: 600 }}>{item.idioma}</span>
                            <span style={{ fontWeight: 700, color: 'var(--ipn-guinda)' }}>{item.porcentaje}%</span>
                          </div>
                          <div style={{ width: '100%', height: '8px', backgroundColor: '#f3f4f6', borderRadius: '4px', overflow: 'hidden' }}>
                            <div style={{
                              width: `${item.porcentaje}%`,
                              height: '100%',
                              backgroundColor: 'var(--ipn-guinda)',
                              borderRadius: '4px'
                            }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* VISTAS SECUNDARIAS (Calificaciones, Oferta, Constancias, etc.) */}
              {((selectedRole === 'ALUMNO' && activeMenuAlumno === 'calificaciones') || (selectedRole === 'DOCENTE' && activeMenuDocente === 'evaluaciones')) && (
                <div style={{ backgroundColor: '#ffffff', padding: '1.5rem', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                    <h3 style={{ fontSize: '1.15rem', fontWeight: 700, margin: 0, color: 'var(--ipn-guinda)' }}>
                      Consulta oficial de calificaciones ordinarias
                    </h3>
                    <button
                      onClick={onOpenSaes}
                      style={{
                        backgroundColor: '#ffffff',
                        border: '1px solid var(--ipn-oro-dark)',
                        color: 'var(--ipn-oro-dark)',
                        padding: '4px 10px',
                        borderRadius: '6px',
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                    >
                      Ver formato SAES UPIICSA ↗
                    </button>
                  </div>

                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                    <thead>
                      <tr style={{ backgroundColor: '#f9fafb', borderBottom: '1px solid #e5e7eb', textAlign: 'left', color: '#4b5563' }}>
                        <th style={{ padding: '8px 12px' }}>Grupo</th>
                        <th style={{ padding: '8px 12px' }}>Curso de Idioma</th>
                        <th style={{ padding: '8px 12px' }}>1er Parcial</th>
                        <th style={{ padding: '8px 12px' }}>2do Parcial</th>
                        <th style={{ padding: '8px 12px' }}>Final</th>
                        <th style={{ padding: '8px 12px' }}>Estado</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr style={{ borderBottom: '1px solid #f3f4f6' }}>
                        <td style={{ padding: '8px 12px', fontWeight: 700 }}>8CM80</td>
                        <td style={{ padding: '8px 12px' }}>C804 - GESTIÓN DE PROYECTOS</td>
                        <td style={{ padding: '8px 12px' }}>8</td>
                        <td style={{ padding: '8px 12px' }}>10</td>
                        <td style={{ padding: '8px 12px', fontWeight: 700, color: 'var(--ipn-guinda)' }}>9 (nueve)</td>
                        <td style={{ padding: '8px 12px' }}>
                          <span style={{ backgroundColor: '#ecfdf5', color: '#18794E', padding: '2px 8px', borderRadius: '10px', fontSize: '0.75rem', fontWeight: 700 }}>Acreditado</span>
                        </td>
                      </tr>
                      <tr style={{ borderBottom: '1px solid #f3f4f6' }}>
                        <td style={{ padding: '8px 12px', fontWeight: 700 }}>8CV80</td>
                        <td style={{ padding: '8px 12px' }}>C802 - ARQUITECTURA DE LAS ORGANIZACIONES</td>
                        <td style={{ padding: '8px 12px' }}>8</td>
                        <td style={{ padding: '8px 12px' }}>8</td>
                        <td style={{ padding: '8px 12px', fontWeight: 700, color: 'var(--ipn-guinda)' }}>8 (ocho)</td>
                        <td style={{ padding: '8px 12px' }}>
                          <span style={{ backgroundColor: '#ecfdf5', color: '#18794E', padding: '2px 8px', borderRadius: '10px', fontSize: '0.75rem', fontWeight: 700 }}>Acreditado</span>
                        </td>
                      </tr>
                      <tr style={{ borderBottom: '1px solid #f3f4f6' }}>
                        <td style={{ padding: '8px 12px', fontWeight: 700 }}>8CM80</td>
                        <td style={{ padding: '8px 12px' }}>C805 - MEJORES PRÁCTICAS TI</td>
                        <td style={{ padding: '8px 12px' }}>9</td>
                        <td style={{ padding: '8px 12px' }}>10</td>
                        <td style={{ padding: '8px 12px', fontWeight: 700, color: 'var(--ipn-guinda)' }}>10 (diez)</td>
                        <td style={{ padding: '8px 12px' }}>
                          <span style={{ backgroundColor: '#ecfdf5', color: '#18794E', padding: '2px 8px', borderRadius: '10px', fontSize: '0.75rem', fontWeight: 700 }}>Acreditado</span>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}

              {/* Vista Constancias */}
              {(activeMenuAlumno === 'constancias' || activeMenuAdmin === 'constancias') && (
                <div style={{ backgroundColor: '#ffffff', padding: '1.5rem', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
                  <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--ipn-guinda)', marginBottom: '0.5rem' }}>
                    Emisión oficial de constancias con código QR
                  </h3>
                  <p style={{ fontSize: '0.85rem', color: '#6b7280', marginBottom: '1.25rem' }}>
                    Documento con firma electrónica avanzada y validación ante la DFLE IPN para trámites de titulación.
                  </p>
                  <div style={{ border: '1px dashed #d1d5db', padding: '1.5rem', borderRadius: '6px', textAlign: 'center', backgroundColor: '#f9fafb' }}>
                    <FileText size={36} color="var(--ipn-guinda)" style={{ margin: '0 auto 0.5rem' }} />
                    <div style={{ fontWeight: 700 }}>Constancia de Acreditación de Idioma (Nivel Básico 5)</div>
                    <div style={{ fontSize: '0.8rem', color: '#6b7280', marginTop: '2px' }}>Folio: CELEX-CONST-2026-0891 · Estatus: Liberada</div>
                    <button
                      onClick={() => alert('Descargando Constancia Oficial Digital con Código QR verificable en formato PDF.')}
                      style={{
                        marginTop: '1rem',
                        backgroundColor: 'var(--ipn-guinda)',
                        color: '#ffffff',
                        border: 'none',
                        borderRadius: '6px',
                        padding: '0.5rem 1.25rem',
                        fontWeight: 700,
                        fontSize: '0.85rem',
                        cursor: 'pointer'
                      }}
                    >
                      Descargar constancia PDF
                    </button>
                  </div>
                </div>
              )}
            </main>
          </div>
        </div>

      </div>
    </div>
  );
};
