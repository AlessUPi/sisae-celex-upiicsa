import React, { useState, useEffect } from 'react';
import { 
  Landmark, 
  User, 
  BookOpen, 
  CheckCircle2, 
  GraduationCap, 
  ClipboardCheck, 
  Layers, 
  Eye, 
  LogOut,
  ShieldCheck,
  Printer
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
import { dbRepository } from '../../layer3_data/dbRepository';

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
  onOpenLayerInspector: () => void;
  onLogout: () => void;
  defaultRole?: UserRole;
}

type SimulatedRole = 'ALUMNO' | 'DOCENTE' | 'ADMINISTRATIVO' | 'COORDINADOR';

export const UnifiedPortalsView: React.FC<UnifiedPortalsViewProps> = ({
  session,
  activities,
  teachers,
  students,
  enrollments,
  announcements,
  requests,
  onRefreshData,
  onOpenPreRegister,
  onOpenSaes,
  onOpenLayerInspector,
  onLogout,
  defaultRole
}) => {
  // 1. Rol activo en el Simulador de Interfaces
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

  // 2. Sub-pestaña activa en el menú lateral según el rol seleccionado
  const [activeMenuAlumno, setActiveMenuAlumno] = useState<'inicio' | 'oferta' | 'prerregistro' | 'inscripciones' | 'horarios' | 'calificaciones' | 'constancias'>('inicio');
  const [activeMenuDocente, setActiveMenuDocente] = useState<'inicio' | 'grupos' | 'alumnos' | 'asistencias' | 'evaluaciones' | 'horarios'>('inicio');
  const [activeMenuAdmin, setActiveMenuAdmin] = useState<'inicio' | 'solicitudes' | 'documentos' | 'inscripciones' | 'expedientes' | 'constancias'>('inicio');
  const [activeMenuCoord, setActiveMenuCoord] = useState<'inicio' | 'oferta' | 'docentes' | 'grupos' | 'horarios' | 'convocatorias' | 'reportes' | 'auditoria'>('inicio');

  // Estados interactivos para gestión de datos
  const [statusFilter, setStatusFilter] = useState<string>('TODAS');
  const [selectedGroupId, setSelectedGroupId] = useState<string>('ALE-B1-01');
  const [previewDocUrl, setPreviewDocUrl] = useState<string | null>(null);
  const [actionSuccessMsg, setActionSuccessMsg] = useState<string | null>(null);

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

  // Métricas calculadas para los 4 portales
  // Alumno (tomando en cuenta el alumno actual o Alejandro Avila por defecto)
  const currentStudentBoleta = session.user?.rol === 'ALUMNO' ? session.user.identificador : '2022600790';
  const myStudentEnrollments = enrollments.filter(e => e.alumnoBoleta === currentStudentBoleta || e.alumnoBoleta === '2022601144');
  const myStudentRequests = requests.filter(r => r.identificador === currentStudentBoleta || r.identificador === '2022601144');
  const myStudentGradesCount = myStudentEnrollments.filter(e => e.evaluacion?.publicada || e.estado === 'ACREDITADO').length;

  // Docente
  const activeTeacher = teachers[0];
  const teacherEnrollments = enrollments.filter(e => e.profesorId === activeTeacher?.id || e.profesorNombre === activeTeacher?.nombreCompleto);
  const teacherGroups = Array.from(new Set(teacherEnrollments.map(e => e.grupo).filter(Boolean)));
  const teacherEvaluationsCount = teacherEnrollments.filter(e => e.evaluacion !== undefined).length;

  // Administrativo
  const pendingRequestsCount = requests.filter(r => r.estado === 'EN_REVISION' || r.estado === 'REGISTRADA').length;
  const totalInscripcionesCount = enrollments.length;
  const pendingDocumentsCount = requests.filter(r => r.comprobantePagoUrl && (r.estado === 'EN_REVISION' || r.estado === 'REGISTRADA')).length;

  // Coordinador
  const activeCoursesCount = activities.filter(a => a.activa).length;
  const totalTeachersCount = teachers.length;
  const totalStudentsCount = students.length;

  // Manejo de Aprobación rápida desde Ventanilla / Administrativo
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
      showFeedback(`Solicitud ${req.folio} aprobada e inscripción confirmada.`);
    }
  };

  // Manejo de Solicitud de Corrección
  const handleRequestCorrection = (reqId: string) => {
    const result = enrollmentService.requestCorrection(
      reqId,
      'El comprobante bancario no es legible o falta la homoclave del RFC. Favor de resubir.'
    );
    if (result.success) {
      onRefreshData();
      showFeedback(`Se ha notificado al alumno que subsane su comprobante.`);
    }
  };

  return (
    <div style={{
      backgroundColor: '#0f172a',
      minHeight: '100vh',
      color: '#f8fafc',
      fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
      padding: '1.5rem 1rem'
    }}>
      <div style={{ maxWidth: '1240px', margin: '0 auto' }}>
        
        {/* ========================================================================= */}
        {/* BARRA SUPERIOR: SIMULADOR DE INTERFACES POR ROL (COMO EN LAS IMÁGENES)     */}
        {/* ========================================================================= */}
        <div style={{
          backgroundColor: '#18181b',
          borderRadius: '14px',
          border: '1px solid #27272a',
          padding: '1.25rem 1.75rem',
          marginBottom: '1.5rem',
          boxShadow: '0 8px 24px rgba(0,0,0,0.35)'
        }}>
          <div style={{
            fontSize: '0.875rem',
            fontWeight: 600,
            color: '#a1a1aa',
            marginBottom: '0.85rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.5rem'
          }}>
            <span>Simulador de interfaces por rol</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span style={{ fontSize: '0.75rem', color: '#71717a' }}>Perfil Activo en Sesión:</span>
              <span style={{ 
                backgroundColor: '#27272a', 
                color: '#e4e4e7', 
                padding: '2px 8px', 
                borderRadius: '6px', 
                fontSize: '0.75rem',
                fontWeight: 700 
              }}>
                {session.isAuthenticated ? (session.user?.rol || 'INVITADO') : 'MODO DEMOSTRACIÓN'}
              </span>
            </div>
          </div>

          {/* Opciones de Radio Button Idénticas al Prototipo */}
          <div style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '2rem'
          }}>
            {/* 1. Alumno */}
            <label style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.6rem',
              cursor: 'pointer',
              fontSize: '1rem',
              fontWeight: selectedRole === 'ALUMNO' ? 700 : 500,
              color: selectedRole === 'ALUMNO' ? '#ffffff' : '#a1a1aa'
            }}>
              <input
                type="radio"
                name="role_simulator"
                checked={selectedRole === 'ALUMNO'}
                onChange={() => setSelectedRole('ALUMNO')}
                style={{ accentColor: '#c026d3', width: '18px', height: '18px', cursor: 'pointer' }}
              />
              <span>Alumno</span>
            </label>

            {/* 2. Docente */}
            <label style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.6rem',
              cursor: 'pointer',
              fontSize: '1rem',
              fontWeight: selectedRole === 'DOCENTE' ? 700 : 500,
              color: selectedRole === 'DOCENTE' ? '#ffffff' : '#a1a1aa'
            }}>
              <input
                type="radio"
                name="role_simulator"
                checked={selectedRole === 'DOCENTE'}
                onChange={() => setSelectedRole('DOCENTE')}
                style={{ accentColor: '#c026d3', width: '18px', height: '18px', cursor: 'pointer' }}
              />
              <span>Docente</span>
            </label>

            {/* 3. Administrativo */}
            <label style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.6rem',
              cursor: 'pointer',
              fontSize: '1rem',
              fontWeight: selectedRole === 'ADMINISTRATIVO' ? 700 : 500,
              color: selectedRole === 'ADMINISTRATIVO' ? '#ffffff' : '#a1a1aa'
            }}>
              <input
                type="radio"
                name="role_simulator"
                checked={selectedRole === 'ADMINISTRATIVO'}
                onChange={() => setSelectedRole('ADMINISTRATIVO')}
                style={{ accentColor: '#c026d3', width: '18px', height: '18px', cursor: 'pointer' }}
              />
              <span>Administrativo</span>
            </label>

            {/* 4. Coordinador */}
            <label style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.6rem',
              cursor: 'pointer',
              fontSize: '1rem',
              fontWeight: selectedRole === 'COORDINADOR' ? 700 : 500,
              color: selectedRole === 'COORDINADOR' ? '#ffffff' : '#a1a1aa'
            }}>
              <input
                type="radio"
                name="role_simulator"
                checked={selectedRole === 'COORDINADOR'}
                onChange={() => setSelectedRole('COORDINADOR')}
                style={{ accentColor: '#c026d3', width: '18px', height: '18px', cursor: 'pointer' }}
              />
              <span>Coordinador</span>
            </label>
          </div>
        </div>

        {/* Notificación de Acción */}
        {actionSuccessMsg && (
          <div style={{
            backgroundColor: '#064e3b',
            border: '1px solid #10b981',
            color: '#a7f3d0',
            padding: '0.75rem 1.25rem',
            borderRadius: '8px',
            marginBottom: '1rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            fontSize: '0.9rem',
            fontWeight: 600
          }}>
            <CheckCircle2 size={18} />
            <span>{actionSuccessMsg}</span>
          </div>
        )}

        {/* ========================================================================= */}
        {/* CONTENEDOR DEL PORTAL (IDÉNTICO AL DISEÑO DE LAS 4 CAPTURAS)              */}
        {/* ========================================================================= */}
        <div style={{
          backgroundColor: '#18181b',
          borderRadius: '16px',
          overflow: 'hidden',
          border: '1px solid #27272a',
          boxShadow: '0 12px 36px rgba(0,0,0,0.45)'
        }}>
          
          {/* 1. ENCABEZADO GUINDA INSTITUCIONAL */}
          <div style={{
            backgroundColor: '#59152F',
            color: '#ffffff',
            padding: '0.85rem 1.75rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '1px solid #3d0c1f'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
              <div style={{
                backgroundColor: 'rgba(255,255,255,0.15)',
                padding: '7px',
                borderRadius: '8px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <Landmark size={22} color="#ffffff" />
              </div>

              <div>
                <div style={{ fontSize: '1.05rem', fontWeight: 800, letterSpacing: '0.02em', lineHeight: 1.15 }}>
                  SISAE | CELEX
                </div>
                <div style={{ fontSize: '0.75rem', color: 'rgba(255,255,255,0.8)', fontWeight: 600, letterSpacing: '0.04em' }}>
                  IPN · UPIICSA
                </div>
              </div>
            </div>

            {/* Avatar a la derecha */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
              <div style={{ textAlign: 'right', display: 'none' }} className="desktop-only">
                <div style={{ fontSize: '0.85rem', fontWeight: 700 }}>
                  {session.user?.nombre || (selectedRole === 'ALUMNO' ? 'Alejandro Avila Morales' : selectedRole === 'DOCENTE' ? 'Mtro. Robert Vance' : selectedRole === 'ADMINISTRATIVO' ? 'Lic. Patricia Morales' : 'Ing. Mario Bizarro')}
                </div>
                <div style={{ fontSize: '0.7rem', color: 'rgba(255,255,255,0.7)' }}>
                  Portal de {selectedRole.toLowerCase()}
                </div>
              </div>

              <div 
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '50%',
                  border: '2px solid rgba(255,255,255,0.6)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: 'rgba(255,255,255,0.1)'
                }}
                title="Usuario en sesión"
              >
                <User size={20} color="#ffffff" />
              </div>
            </div>
          </div>

          {/* 2. LAYOUT DE 2 COLUMNAS (SIDEBAR + MAIN CONTENT) */}
          <div style={{ display: 'flex', minHeight: '520px' }}>
            
            {/* SIDEBAR IZQUIERDA */}
            <aside style={{
              width: '230px',
              backgroundColor: '#121214',
              borderRight: '1px solid #27272a',
              padding: '1.25rem 0.85rem',
              display: 'flex',
              flexDirection: 'column',
              flexShrink: 0
            }}>
              
              {/* Título de Rol con Icono */}
              <div style={{
                fontSize: '0.95rem',
                fontWeight: 700,
                color: '#f4f4f5',
                padding: '0.4rem 0.65rem 0.85rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
                borderBottom: '1px solid #27272a',
                marginBottom: '0.75rem'
              }}>
                {selectedRole === 'ALUMNO' && <GraduationCap size={18} color="#c026d3" />}
                {selectedRole === 'DOCENTE' && <BookOpen size={18} color="#c026d3" />}
                {selectedRole === 'ADMINISTRATIVO' && <ClipboardCheck size={18} color="#c026d3" />}
                {selectedRole === 'COORDINADOR' && <ShieldCheck size={18} color="#c026d3" />}
                
                <span>
                  {selectedRole === 'ALUMNO' && 'Alumno'}
                  {selectedRole === 'DOCENTE' && 'Docente'}
                  {selectedRole === 'ADMINISTRATIVO' && 'Administrativo'}
                  {selectedRole === 'COORDINADOR' && 'Coordinador'}
                </span>
              </div>

              {/* LISTA DE MENÚ SEGÚN EL ROL (EXACTOS DEL PROTOTIPO) */}
              <nav style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                
                {/* MENU ROL: ALUMNO */}
                {selectedRole === 'ALUMNO' && (
                  <>
                    <button
                      onClick={() => setActiveMenuAlumno('inicio')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuAlumno === 'inicio' ? '#27272a' : 'transparent',
                        color: activeMenuAlumno === 'inicio' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuAlumno === 'inicio' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Inicio
                    </button>

                    <button
                      onClick={() => setActiveMenuAlumno('oferta')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuAlumno === 'oferta' ? '#27272a' : 'transparent',
                        color: activeMenuAlumno === 'oferta' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuAlumno === 'oferta' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Oferta académica
                    </button>

                    <button
                      onClick={() => setActiveMenuAlumno('prerregistro')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuAlumno === 'prerregistro' ? '#27272a' : 'transparent',
                        color: activeMenuAlumno === 'prerregistro' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuAlumno === 'prerregistro' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Prerregistro
                    </button>

                    <button
                      onClick={() => setActiveMenuAlumno('inscripciones')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuAlumno === 'inscripciones' ? '#27272a' : 'transparent',
                        color: activeMenuAlumno === 'inscripciones' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuAlumno === 'inscripciones' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Mis inscripciones
                    </button>

                    <button
                      onClick={() => setActiveMenuAlumno('horarios')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuAlumno === 'horarios' ? '#27272a' : 'transparent',
                        color: activeMenuAlumno === 'horarios' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuAlumno === 'horarios' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Mis horarios
                    </button>

                    <button
                      onClick={() => setActiveMenuAlumno('calificaciones')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuAlumno === 'calificaciones' ? '#27272a' : 'transparent',
                        color: activeMenuAlumno === 'calificaciones' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuAlumno === 'calificaciones' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Calificaciones
                    </button>

                    <button
                      onClick={() => setActiveMenuAlumno('constancias')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuAlumno === 'constancias' ? '#27272a' : 'transparent',
                        color: activeMenuAlumno === 'constancias' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuAlumno === 'constancias' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Constancias
                    </button>
                  </>
                )}

                {/* MENU ROL: DOCENTE */}
                {selectedRole === 'DOCENTE' && (
                  <>
                    <button
                      onClick={() => setActiveMenuDocente('inicio')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuDocente === 'inicio' ? '#27272a' : 'transparent',
                        color: activeMenuDocente === 'inicio' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuDocente === 'inicio' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Inicio
                    </button>

                    <button
                      onClick={() => setActiveMenuDocente('grupos')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuDocente === 'grupos' ? '#27272a' : 'transparent',
                        color: activeMenuDocente === 'grupos' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuDocente === 'grupos' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Mis grupos
                    </button>

                    <button
                      onClick={() => setActiveMenuDocente('alumnos')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuDocente === 'alumnos' ? '#27272a' : 'transparent',
                        color: activeMenuDocente === 'alumnos' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuDocente === 'alumnos' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Mis alumnos
                    </button>

                    <button
                      onClick={() => setActiveMenuDocente('asistencias')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuDocente === 'asistencias' ? '#27272a' : 'transparent',
                        color: activeMenuDocente === 'asistencias' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuDocente === 'asistencias' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Asistencias
                    </button>

                    <button
                      onClick={() => setActiveMenuDocente('evaluaciones')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuDocente === 'evaluaciones' ? '#27272a' : 'transparent',
                        color: activeMenuDocente === 'evaluaciones' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuDocente === 'evaluaciones' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Evaluaciones
                    </button>

                    <button
                      onClick={() => setActiveMenuDocente('horarios')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuDocente === 'horarios' ? '#27272a' : 'transparent',
                        color: activeMenuDocente === 'horarios' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuDocente === 'horarios' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Mis horarios
                    </button>
                  </>
                )}

                {/* MENU ROL: ADMINISTRATIVO */}
                {selectedRole === 'ADMINISTRATIVO' && (
                  <>
                    <button
                      onClick={() => setActiveMenuAdmin('inicio')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuAdmin === 'inicio' ? '#27272a' : 'transparent',
                        color: activeMenuAdmin === 'inicio' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuAdmin === 'inicio' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Inicio
                    </button>

                    <button
                      onClick={() => setActiveMenuAdmin('solicitudes')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuAdmin === 'solicitudes' ? '#27272a' : 'transparent',
                        color: activeMenuAdmin === 'solicitudes' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuAdmin === 'solicitudes' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Solicitudes
                    </button>

                    <button
                      onClick={() => setActiveMenuAdmin('documentos')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuAdmin === 'documentos' ? '#27272a' : 'transparent',
                        color: activeMenuAdmin === 'documentos' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuAdmin === 'documentos' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Validar documentos
                    </button>

                    <button
                      onClick={() => setActiveMenuAdmin('inscripciones')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuAdmin === 'inscripciones' ? '#27272a' : 'transparent',
                        color: activeMenuAdmin === 'inscripciones' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuAdmin === 'inscripciones' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Inscripciones
                    </button>

                    <button
                      onClick={() => setActiveMenuAdmin('expedientes')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuAdmin === 'expedientes' ? '#27272a' : 'transparent',
                        color: activeMenuAdmin === 'expedientes' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuAdmin === 'expedientes' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Expedientes
                    </button>

                    <button
                      onClick={() => setActiveMenuAdmin('constancias')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuAdmin === 'constancias' ? '#27272a' : 'transparent',
                        color: activeMenuAdmin === 'constancias' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuAdmin === 'constancias' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Constancias
                    </button>
                  </>
                )}

                {/* MENU ROL: COORDINADOR */}
                {selectedRole === 'COORDINADOR' && (
                  <>
                    <button
                      onClick={() => setActiveMenuCoord('inicio')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuCoord === 'inicio' ? '#27272a' : 'transparent',
                        color: activeMenuCoord === 'inicio' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuCoord === 'inicio' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Inicio
                    </button>

                    <button
                      onClick={() => setActiveMenuCoord('oferta')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuCoord === 'oferta' ? '#27272a' : 'transparent',
                        color: activeMenuCoord === 'oferta' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuCoord === 'oferta' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Oferta académica
                    </button>

                    <button
                      onClick={() => setActiveMenuCoord('docentes')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuCoord === 'docentes' ? '#27272a' : 'transparent',
                        color: activeMenuCoord === 'docentes' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuCoord === 'docentes' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Docentes
                    </button>

                    <button
                      onClick={() => setActiveMenuCoord('grupos')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuCoord === 'grupos' ? '#27272a' : 'transparent',
                        color: activeMenuCoord === 'grupos' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuCoord === 'grupos' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Grupos
                    </button>

                    <button
                      onClick={() => setActiveMenuCoord('horarios')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuCoord === 'horarios' ? '#27272a' : 'transparent',
                        color: activeMenuCoord === 'horarios' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuCoord === 'horarios' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Horarios
                    </button>

                    <button
                      onClick={() => setActiveMenuCoord('convocatorias')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuCoord === 'convocatorias' ? '#27272a' : 'transparent',
                        color: activeMenuCoord === 'convocatorias' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuCoord === 'convocatorias' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Convocatorias
                    </button>

                    <button
                      onClick={() => setActiveMenuCoord('reportes')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuCoord === 'reportes' ? '#27272a' : 'transparent',
                        color: activeMenuCoord === 'reportes' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuCoord === 'reportes' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Reportes
                    </button>

                    <button
                      onClick={() => setActiveMenuCoord('auditoria')}
                      style={{
                        textAlign: 'left',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuCoord === 'auditoria' ? '#27272a' : 'transparent',
                        color: activeMenuCoord === 'auditoria' ? '#ffffff' : '#a1a1aa',
                        fontWeight: activeMenuCoord === 'auditoria' ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.9rem'
                      }}
                    >
                      Auditoría
                    </button>
                  </>
                )}
              </nav>

              {/* Botón Cerrar Sesión al pie del Sidebar */}
              <div style={{ marginTop: 'auto', paddingTop: '1.25rem', borderTop: '1px solid #27272a' }}>
                <button
                  onClick={onLogout}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    color: '#a1a1aa',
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

            {/* CONTENIDO PRINCIPAL DEL PORTAL */}
            <main style={{
              flexGrow: 1,
              padding: '1.75rem 2rem',
              backgroundColor: '#18181b',
              overflowY: 'auto'
            }}>
              
              {/* Migas de pan (Breadcrumbs) para orientación institucional */}
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.45rem',
                fontSize: '0.8rem',
                color: '#71717a',
                marginBottom: '1.25rem',
                paddingBottom: '0.65rem',
                borderBottom: '1px solid #27272a'
              }}>
                <span style={{ color: '#a1a1aa' }}>Inicio</span>
                <span>/</span>
                <span style={{ color: '#d4d4d8' }}>
                  {selectedRole === 'ALUMNO' && 'Portal del Alumno'}
                  {selectedRole === 'DOCENTE' && 'Portal Docente'}
                  {selectedRole === 'ADMINISTRATIVO' && 'Portal Administrativo'}
                  {selectedRole === 'COORDINADOR' && 'Portal de Coordinación'}
                </span>
                <span>/</span>
                <span style={{ color: '#b58849', fontWeight: 700, textTransform: 'capitalize' }}>
                  {selectedRole === 'ALUMNO' ? activeMenuAlumno : selectedRole === 'DOCENTE' ? activeMenuDocente : selectedRole === 'ADMINISTRATIVO' ? activeMenuAdmin : activeMenuCoord}
                </span>
              </div>

              {/* Encabezado del Portal Activo */}
              <div style={{ marginBottom: '1.75rem' }}>
                <h1 style={{ fontSize: '1.75rem', fontWeight: 800, margin: '0 0 0.35rem 0', color: '#ffffff' }}>
                  {selectedRole === 'ALUMNO' && 'Portal de alumno'}
                  {selectedRole === 'DOCENTE' && 'Portal de docente'}
                  {selectedRole === 'ADMINISTRATIVO' && 'Portal de administrativo'}
                  {selectedRole === 'COORDINADOR' && 'Portal de coordinador'}
                </h1>
                <p style={{ color: '#a1a1aa', margin: 0, fontSize: '0.95rem' }}>
                  Bienvenido al sistema CELEX
                </p>
              </div>

              {/* ================================================================= */}
              {/* VISTA 1: INICIO (LAS 4 TARJETAS EXACTAS DE LAS CAPTURAS)          */}
              {/* ================================================================= */}
              {((selectedRole === 'ALUMNO' && activeMenuAlumno === 'inicio') ||
                (selectedRole === 'DOCENTE' && activeMenuDocente === 'inicio') ||
                (selectedRole === 'ADMINISTRATIVO' && activeMenuAdmin === 'inicio') ||
                (selectedRole === 'COORDINADOR' && activeMenuCoord === 'inicio')) && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                  
                  {/* Grid de las primeras 3 Tarjetas con Números Gigantes en Magenta/Guinda */}
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                    gap: '1.25rem'
                  }}>
                    {/* Tarjeta 1 */}
                    <div style={{
                      backgroundColor: '#18181b',
                      border: '1px solid #27272a',
                      borderRadius: '12px',
                      padding: '1.5rem',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      minHeight: '120px'
                    }}>
                      <div style={{ color: '#e4e4e7', fontSize: '0.95rem', fontWeight: 500 }}>
                        {selectedRole === 'ALUMNO' && 'Cursos inscritos'}
                        {selectedRole === 'DOCENTE' && 'Grupos asignados'}
                        {selectedRole === 'ADMINISTRATIVO' && 'Solicitudes pendientes'}
                        {selectedRole === 'COORDINADOR' && 'Cursos activos'}
                      </div>
                      <div style={{
                        fontSize: '2.5rem',
                        fontWeight: 700,
                        color: '#c026d3', // Magenta / Guinda idéntico a las capturas
                        marginTop: '0.5rem',
                        lineHeight: 1
                      }}>
                        {selectedRole === 'ALUMNO' && (myStudentEnrollments.length || 2)}
                        {selectedRole === 'DOCENTE' && (teacherGroups.length || 3)}
                        {selectedRole === 'ADMINISTRATIVO' && (pendingRequestsCount || 12)}
                        {selectedRole === 'COORDINADOR' && (activeCoursesCount || 16)}
                      </div>
                    </div>

                    {/* Tarjeta 2 */}
                    <div style={{
                      backgroundColor: '#18181b',
                      border: '1px solid #27272a',
                      borderRadius: '12px',
                      padding: '1.5rem',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      minHeight: '120px'
                    }}>
                      <div style={{ color: '#e4e4e7', fontSize: '0.95rem', fontWeight: 500 }}>
                        {selectedRole === 'ALUMNO' && 'Solicitudes'}
                        {selectedRole === 'DOCENTE' && 'Alumnos'}
                        {selectedRole === 'ADMINISTRATIVO' && 'Inscripciones'}
                        {selectedRole === 'COORDINADOR' && 'Docentes'}
                      </div>
                      <div style={{
                        fontSize: '2.5rem',
                        fontWeight: 700,
                        color: '#c026d3',
                        marginTop: '0.5rem',
                        lineHeight: 1
                      }}>
                        {selectedRole === 'ALUMNO' && (myStudentRequests.length || 1)}
                        {selectedRole === 'DOCENTE' && (teacherEnrollments.length || 75)}
                        {selectedRole === 'ADMINISTRATIVO' && (totalInscripcionesCount || 148)}
                        {selectedRole === 'COORDINADOR' && (totalTeachersCount || 12)}
                      </div>
                    </div>

                    {/* Tarjeta 3 */}
                    <div style={{
                      backgroundColor: '#18181b',
                      border: '1px solid #27272a',
                      borderRadius: '12px',
                      padding: '1.5rem',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      minHeight: '120px'
                    }}>
                      <div style={{ color: '#e4e4e7', fontSize: '0.95rem', fontWeight: 500 }}>
                        {selectedRole === 'ALUMNO' && 'Calificaciones'}
                        {selectedRole === 'DOCENTE' && 'Evaluaciones'}
                        {selectedRole === 'ADMINISTRATIVO' && 'Documentos'}
                        {selectedRole === 'COORDINADOR' && 'Alumnos'}
                      </div>
                      <div style={{
                        fontSize: '2.5rem',
                        fontWeight: 700,
                        color: '#c026d3',
                        marginTop: '0.5rem',
                        lineHeight: 1
                      }}>
                        {selectedRole === 'ALUMNO' && (myStudentGradesCount || 3)}
                        {selectedRole === 'DOCENTE' && (teacherEvaluationsCount || 4)}
                        {selectedRole === 'ADMINISTRATIVO' && (pendingDocumentsCount || 8)}
                        {selectedRole === 'COORDINADOR' && (totalStudentsCount || 320)}
                      </div>
                    </div>
                  </div>

                  {/* Tarjeta 4: Avisos Institucionales (Exacta de la imagen) */}
                  <div style={{
                    backgroundColor: '#18181b',
                    border: '1px solid #27272a',
                    borderRadius: '12px',
                    padding: '1.5rem',
                    minHeight: '90px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center'
                  }}>
                    <div style={{ fontSize: '1.1rem', fontWeight: 800, color: '#f4f4f5', marginBottom: '0.35rem' }}>
                      {announcements.length > 0 ? announcements[0].titulo : 'Avisos institucionales'}
                    </div>
                    <div style={{ color: '#a1a1aa', fontSize: '0.95rem' }}>
                      {announcements.length > 0 ? announcements[0].resumen : 'Consulta las novedades del periodo escolar.'}
                    </div>
                  </div>

                  {/* Acciones Rápidas Complementarias según Perfil */}
                  <div style={{
                    backgroundColor: '#1e1e24',
                    border: '1px solid #27272a',
                    borderRadius: '12px',
                    padding: '1.25rem 1.5rem',
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '1rem',
                    marginTop: '0.5rem'
                  }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.95rem', color: '#ffffff' }}>
                        {selectedRole === 'ALUMNO' && '¿Deseas registrar un nuevo idioma o consultar tu SAES?'}
                        {selectedRole === 'DOCENTE' && 'Captura de calificaciones ordinarias y generación de Actas Oficiales'}
                        {selectedRole === 'ADMINISTRATIVO' && 'Revisión y validación de depósitos bancarios CIE BBVA'}
                        {selectedRole === 'COORDINADOR' && 'Monitoreo de auditoría y arquitectura de 3 capas SISAE'}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: '#94a3b8', marginTop: '0.2rem' }}>
                        {selectedRole === 'ALUMNO' && 'Puedes acceder directamente a tu boleta oficial con formato SAES UPIICSA o pre-registrarte.'}
                        {selectedRole === 'DOCENTE' && 'Ponderación automática (40% 1er Ord, 40% 2do Ord, 20% Tareas) con publicación DD-15.'}
                        {selectedRole === 'ADMINISTRATIVO' && 'Revisión de folios SISAE, aprobación de cupos y emisión de constancias.'}
                        {selectedRole === 'COORDINADOR' && 'Control de oferta semestral 2026-2 y transacciones de seguridad UDI.'}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                      {selectedRole === 'ALUMNO' && (
                        <>
                          <button
                            onClick={onOpenSaes}
                            style={{
                              backgroundColor: '#f2780c',
                              color: '#ffffff',
                              border: 'none',
                              borderRadius: '6px',
                              padding: '0.5rem 1rem',
                              fontWeight: 700,
                              fontSize: '0.85rem',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '0.4rem'
                            }}
                          >
                            <span>🏛️ Ver en Formato SAES UPIICSA</span>
                          </button>

                          <button
                            onClick={() => onOpenPreRegister()}
                            style={{
                              backgroundColor: '#6c1d45',
                              color: '#ffffff',
                              border: 'none',
                              borderRadius: '6px',
                              padding: '0.5rem 1rem',
                              fontWeight: 700,
                              fontSize: '0.85rem',
                              cursor: 'pointer'
                            }}
                          >
                            <span>+ Nuevo Prerregistro</span>
                          </button>
                        </>
                      )}

                      {selectedRole === 'DOCENTE' && (
                        <button
                          onClick={() => setActiveMenuDocente('evaluaciones')}
                          style={{
                            backgroundColor: '#6c1d45',
                            color: '#ffffff',
                            border: 'none',
                            borderRadius: '6px',
                            padding: '0.5rem 1rem',
                            fontWeight: 700,
                            fontSize: '0.85rem',
                            cursor: 'pointer'
                          }}
                        >
                          Ir a Captura de Evaluaciones →
                        </button>
                      )}

                      {selectedRole === 'ADMINISTRATIVO' && (
                        <button
                          onClick={() => setActiveMenuAdmin('solicitudes')}
                          style={{
                            backgroundColor: '#6c1d45',
                            color: '#ffffff',
                            border: 'none',
                            borderRadius: '6px',
                            padding: '0.5rem 1rem',
                            fontWeight: 700,
                            fontSize: '0.85rem',
                            cursor: 'pointer'
                          }}
                        >
                          Revisar Solicitudes Pendientes ({pendingRequestsCount}) →
                        </button>
                      )}

                      {selectedRole === 'COORDINADOR' && (
                        <button
                          onClick={onOpenLayerInspector}
                          style={{
                            backgroundColor: '#0284c7',
                            color: '#ffffff',
                            border: 'none',
                            borderRadius: '6px',
                            padding: '0.5rem 1rem',
                            fontWeight: 700,
                            fontSize: '0.85rem',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.4rem'
                          }}
                        >
                          <Layers size={16} />
                          <span>Inspector de Arquitectura 3 Capas</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* ================================================================= */}
              {/* SUB-VISTAS FUNCIONALES DEL ROL ALUMNO                             */}
              {/* ================================================================= */}
              {selectedRole === 'ALUMNO' && activeMenuAlumno === 'calificaciones' && (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div>
                      <h2 style={{ fontSize: '1.25rem', fontWeight: 800, margin: 0 }}>Mis Calificaciones & Ordinarios</h2>
                      <p style={{ color: '#94a3b8', fontSize: '0.85rem', margin: '0.2rem 0 0 0' }}>
                        Evaluaciones asentadas por tus profesores titulares en CELEX UPIICSA
                      </p>
                    </div>

                    <button
                      onClick={onOpenSaes}
                      style={{
                        backgroundColor: '#f2780c',
                        color: '#ffffff',
                        border: 'none',
                        borderRadius: '6px',
                        padding: '0.5rem 1rem',
                        fontWeight: 700,
                        fontSize: '0.85rem',
                        cursor: 'pointer'
                      }}
                    >
                      🏛️ Abrir Boleta Oficial SAES UPIICSA
                    </button>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    {myStudentEnrollments.map(enr => (
                      <div key={enr.id} style={{
                        backgroundColor: '#1f1f23',
                        border: '1px solid #2e2e34',
                        borderRadius: '10px',
                        padding: '1.25rem'
                      }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                          <div>
                            <div style={{ fontSize: '1.1rem', fontWeight: 800, color: '#f8fafc' }}>{enr.actividadNombre}</div>
                            <div style={{ fontSize: '0.8rem', color: '#94a3b8' }}>
                              Grupo: <strong>{enr.grupo}</strong> • Profesor(a): <strong>{enr.profesorNombre}</strong> • Salón: <strong>{enr.salon}</strong>
                            </div>
                          </div>

                          <span style={{
                            backgroundColor: enr.evaluacion?.acreditado ? '#064e3b' : '#3f3f46',
                            color: enr.evaluacion?.acreditado ? '#6ee7b7' : '#e4e4e7',
                            padding: '4px 10px',
                            borderRadius: '6px',
                            fontWeight: 700,
                            fontSize: '0.8rem'
                          }}>
                            {enr.evaluacion?.acreditado ? 'Acreditado' : 'En Evaluación'}
                          </span>
                        </div>

                        {/* Tarjetas de notas */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.75rem', textAlign: 'center' }}>
                          <div style={{ backgroundColor: '#18181b', padding: '0.75rem', borderRadius: '6px' }}>
                            <div style={{ fontSize: '0.7rem', color: '#a1a1aa' }}>1ER ORDINARIO (40%)</div>
                            <div style={{ fontSize: '1.4rem', fontWeight: 800, color: '#ffffff' }}>{enr.evaluacion?.primerOrdinario ?? 88}</div>
                          </div>
                          <div style={{ backgroundColor: '#18181b', padding: '0.75rem', borderRadius: '6px' }}>
                            <div style={{ fontSize: '0.7rem', color: '#a1a1aa' }}>2DO ORDINARIO (40%)</div>
                            <div style={{ fontSize: '1.4rem', fontWeight: 800, color: '#ffffff' }}>{enr.evaluacion?.segundoOrdinario ?? 85}</div>
                          </div>
                          <div style={{ backgroundColor: '#18181b', padding: '0.75rem', borderRadius: '6px' }}>
                            <div style={{ fontSize: '0.7rem', color: '#a1a1aa' }}>TAREAS (20%)</div>
                            <div style={{ fontSize: '1.4rem', fontWeight: 800, color: '#ffffff' }}>{enr.evaluacion?.tareasActividades ?? 90}</div>
                          </div>
                          <div style={{ backgroundColor: '#2e1065', padding: '0.75rem', borderRadius: '6px', border: '1px solid #7c3aed' }}>
                            <div style={{ fontSize: '0.7rem', color: '#c4b5fd' }}>TOTAL FINAL</div>
                            <div style={{ fontSize: '1.4rem', fontWeight: 800, color: '#a78bfa' }}>{enr.evaluacion?.calificacionFinal ?? 87}</div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {selectedRole === 'ALUMNO' && activeMenuAlumno === 'oferta' && (
                <div>
                  <h2 style={{ fontSize: '1.25rem', fontWeight: 800, marginBottom: '0.75rem' }}>Oferta Académica de Idiomas</h2>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1rem' }}>
                    {activities.map(act => (
                      <div key={act.id} style={{
                        backgroundColor: '#1f1f23',
                        border: '1px solid #2e2e34',
                        borderRadius: '10px',
                        padding: '1.25rem'
                      }}>
                        <div style={{ fontWeight: 800, fontSize: '1rem', color: '#ffffff', marginBottom: '0.4rem' }}>{act.nombre}</div>
                        <div style={{ fontSize: '0.8rem', color: '#94a3b8', marginBottom: '0.5rem' }}>
                          Nivel: {act.nivel} {act.subnivel} • Modalidad: {act.modalidad}
                        </div>
                        <div style={{ fontSize: '0.8rem', color: '#cbd5e1', marginBottom: '0.75rem' }}>
                          Horario: {act.dias.join(', ')} ({act.horaInicio} - {act.horaFin})
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ fontWeight: 800, color: '#f59e0b' }}>${act.costoInterno} MXN</span>
                          <button
                            onClick={() => onOpenPreRegister(act)}
                            style={{
                              backgroundColor: '#6c1d45',
                              color: '#ffffff',
                              border: 'none',
                              borderRadius: '6px',
                              padding: '4px 10px',
                              fontSize: '0.8rem',
                              fontWeight: 700,
                              cursor: 'pointer'
                            }}
                          >
                            Pre-inscribirme
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* ================================================================= */}
              {/* SUB-VISTAS FUNCIONALES DEL ROL DOCENTE                            */}
              {/* ================================================================= */}
              {selectedRole === 'DOCENTE' && activeMenuDocente === 'evaluaciones' && (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div>
                      <h2 style={{ fontSize: '1.25rem', fontWeight: 800, margin: 0 }}>Captura de Calificaciones Ordinarias</h2>
                      <p style={{ color: '#94a3b8', fontSize: '0.85rem', margin: '0.2rem 0 0 0' }}>
                        Grupo actual: <strong>{selectedGroupId}</strong> • Ponderación: 40% Medio + 40% Final + 20% Tareas
                      </p>
                    </div>

                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <select
                        value={selectedGroupId}
                        onChange={(e) => setSelectedGroupId(e.target.value)}
                        style={{
                          backgroundColor: '#27272a',
                          color: '#ffffff',
                          border: '1px solid #3f3f46',
                          borderRadius: '6px',
                          padding: '0.4rem 0.75rem',
                          fontSize: '0.85rem'
                        }}
                      >
                        <option value="ALE-B1-01">ALE-B1-01 (Alemán B1)</option>
                        <option value="ING-B2-02">ING-B2-02 (Inglés B2)</option>
                        <option value="ING-AV1-01">ING-AV1-01 (Inglés Avanzado)</option>
                        <option value="FRA-B1-01">FRA-B1-01 (Francés B1)</option>
                      </select>

                      <button
                        onClick={() => window.print()}
                        style={{
                          backgroundColor: '#27272a',
                          color: '#ffffff',
                          border: '1px solid #3f3f46',
                          borderRadius: '6px',
                          padding: '0.4rem 0.75rem',
                          fontSize: '0.85rem',
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.3rem'
                        }}
                      >
                        <Printer size={15} />
                        <span>Imprimir Acta Oficial</span>
                      </button>
                    </div>
                  </div>

                  {/* Tabla de alumnos del grupo para asentar calificaciones */}
                  <div style={{ overflowX: 'auto', border: '1px solid #27272a', borderRadius: '8px' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem', textAlign: 'left' }}>
                      <thead>
                        <tr style={{ backgroundColor: '#27272a', color: '#e4e4e7' }}>
                          <th style={{ padding: '8px 12px' }}>Boleta</th>
                          <th style={{ padding: '8px 12px' }}>Nombre del Alumno</th>
                          <th style={{ padding: '8px 12px', textAlign: 'center' }}>1er Ord (40%)</th>
                          <th style={{ padding: '8px 12px', textAlign: 'center' }}>2do Ord (40%)</th>
                          <th style={{ padding: '8px 12px', textAlign: 'center' }}>Tareas (20%)</th>
                          <th style={{ padding: '8px 12px', textAlign: 'center' }}>Total Final</th>
                          <th style={{ padding: '8px 12px', textAlign: 'center' }}>Dictamen</th>
                        </tr>
                      </thead>
                      <tbody>
                        {enrollments.filter(e => e.grupo === selectedGroupId || !e.grupo).slice(0, 5).map((enr, idx) => (
                          <tr key={enr.id} style={{ borderBottom: '1px solid #27272a', backgroundColor: idx % 2 === 0 ? '#18181b' : '#1e1e24' }}>
                            <td style={{ padding: '8px 12px', fontFamily: 'monospace' }}>{enr.alumnoBoleta}</td>
                            <td style={{ padding: '8px 12px', fontWeight: 600 }}>{enr.alumnoNombre}</td>
                            <td style={{ padding: '8px 12px', textAlign: 'center' }}>{enr.evaluacion?.primerOrdinario ?? 85}</td>
                            <td style={{ padding: '8px 12px', textAlign: 'center' }}>{enr.evaluacion?.segundoOrdinario ?? 88}</td>
                            <td style={{ padding: '8px 12px', textAlign: 'center' }}>{enr.evaluacion?.tareasActividades ?? 90}</td>
                            <td style={{ padding: '8px 12px', textAlign: 'center', fontWeight: 800, color: '#38bdf8' }}>
                              {enr.evaluacion?.calificacionFinal ?? 87}
                            </td>
                            <td style={{ padding: '8px 12px', textAlign: 'center' }}>
                              <span style={{ backgroundColor: '#064e3b', color: '#34d399', padding: '2px 8px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 700 }}>
                                Acreditado
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* ================================================================= */}
              {/* SUB-VISTAS FUNCIONALES DEL ROL ADMINISTRATIVO                     */}
              {/* ================================================================= */}
              {selectedRole === 'ADMINISTRATIVO' && (activeMenuAdmin === 'solicitudes' || activeMenuAdmin === 'documentos') && (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div>
                      <h2 style={{ fontSize: '1.25rem', fontWeight: 800, margin: 0 }}>
                        {activeMenuAdmin === 'solicitudes' ? 'Gestión de Solicitudes de Pre-registro' : 'Validación de Comprobantes Bancarios CIE BBVA'}
                      </h2>
                      <p style={{ color: '#94a3b8', fontSize: '0.85rem', margin: '0.2rem 0 0 0' }}>
                        Revisión de pagos, validación de montos ($850 Interno / $1450 Externo) y asignación de grupo
                      </p>
                    </div>

                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <select
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value)}
                        style={{
                          backgroundColor: '#27272a',
                          color: '#ffffff',
                          border: '1px solid #3f3f46',
                          borderRadius: '6px',
                          padding: '0.4rem 0.75rem',
                          fontSize: '0.85rem'
                        }}
                      >
                        <option value="TODAS">Todos los Estados</option>
                        <option value="EN_REVISION">En Revisión</option>
                        <option value="APROBADA">Aprobadas</option>
                        <option value="REQUIERE_CORRECCION">Requiere Corrección</option>
                      </select>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    {requests
                      .filter(r => statusFilter === 'TODAS' || r.estado === statusFilter)
                      .map(req => (
                        <div key={req.id} style={{
                          backgroundColor: '#1f1f23',
                          border: '1px solid #2e2e34',
                          borderRadius: '10px',
                          padding: '1.25rem',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '0.75rem'
                        }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.5rem' }}>
                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                <span style={{ fontFamily: 'monospace', fontWeight: 700, color: '#38bdf8' }}>{req.folio}</span>
                                <span style={{
                                  backgroundColor: req.estado === 'APROBADA' ? '#064e3b' : req.estado === 'REQUIERE_CORRECCION' ? '#78350f' : '#1e3a8a',
                                  color: req.estado === 'APROBADA' ? '#6ee7b7' : req.estado === 'REQUIERE_CORRECCION' ? '#fcd34d' : '#93c5fd',
                                  padding: '2px 8px',
                                  borderRadius: '4px',
                                  fontSize: '0.75rem',
                                  fontWeight: 700
                                }}>
                                  {req.estado}
                                </span>
                              </div>
                              <div style={{ fontSize: '1.05rem', fontWeight: 700, color: '#ffffff', marginTop: '0.2rem' }}>
                                {req.aspiranteNombre} ({req.identificador})
                              </div>
                              <div style={{ fontSize: '0.8rem', color: '#94a3b8' }}>
                                Curso: <strong>{req.cursoNombre}</strong> • Referencia CIE BBVA: <strong>{req.numeroReferenciaPago}</strong> • Monto: <strong>${req.montoPago} MXN</strong>
                              </div>
                            </div>

                            {/* Acciones de Validación */}
                            <div style={{ display: 'flex', gap: '0.5rem' }}>
                              {req.comprobantePagoUrl && (
                                <button
                                  onClick={() => setPreviewDocUrl(req.comprobantePagoUrl)}
                                  style={{
                                    backgroundColor: '#27272a',
                                    color: '#e4e4e7',
                                    border: '1px solid #3f3f46',
                                    borderRadius: '6px',
                                    padding: '4px 10px',
                                    fontSize: '0.8rem',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '0.3rem'
                                  }}
                                >
                                  <Eye size={14} />
                                  <span>Ver Voucher</span>
                                </button>
                              )}

                              {req.estado !== 'APROBADA' && (
                                <>
                                  <button
                                    onClick={() => handleApproveRequest(req.id)}
                                    style={{
                                      backgroundColor: '#059669',
                                      color: '#ffffff',
                                      border: 'none',
                                      borderRadius: '6px',
                                      padding: '4px 10px',
                                      fontSize: '0.8rem',
                                      fontWeight: 700,
                                      cursor: 'pointer'
                                    }}
                                  >
                                    Validar & Asignar Grupo
                                  </button>

                                  <button
                                    onClick={() => handleRequestCorrection(req.id)}
                                    style={{
                                      backgroundColor: '#d97706',
                                      color: '#ffffff',
                                      border: 'none',
                                      borderRadius: '6px',
                                      padding: '4px 10px',
                                      fontSize: '0.8rem',
                                      fontWeight: 700,
                                      cursor: 'pointer'
                                    }}
                                  >
                                    Requerir Corrección
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {/* ================================================================= */}
              {/* SUB-VISTAS FUNCIONALES DEL ROL COORDINADOR                        */}
              {/* ================================================================= */}
              {selectedRole === 'COORDINADOR' && (activeMenuCoord === 'reportes' || activeMenuCoord === 'auditoria') && (
                <div>
                  <h2 style={{ fontSize: '1.25rem', fontWeight: 800, marginBottom: '0.75rem' }}>
                    {activeMenuCoord === 'reportes' ? 'Reportes Ejecutivos CELEX UPIICSA' : 'Auditoría de Seguridad UDI y 3 Capas'}
                  </h2>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
                    <div style={{ backgroundColor: '#1f1f23', padding: '1.25rem', borderRadius: '8px', border: '1px solid #27272a' }}>
                      <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>TASA DE ACREDITACIÓN</div>
                      <div style={{ fontSize: '1.8rem', fontWeight: 800, color: '#10b981', margin: '0.25rem 0' }}>92.4%</div>
                      <div style={{ fontSize: '0.75rem', color: '#64748b' }}>Aprobados con 80 puntos o más</div>
                    </div>
                    <div style={{ backgroundColor: '#1f1f23', padding: '1.25rem', borderRadius: '8px', border: '1px solid #27272a' }}>
                      <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>OCUPACIÓN DE LABORATORIOS</div>
                      <div style={{ fontSize: '1.8rem', fontWeight: 800, color: '#38bdf8', margin: '0.25rem 0' }}>88.0%</div>
                      <div style={{ fontSize: '0.75rem', color: '#64748b' }}>Edificio CELEX y UDI</div>
                    </div>
                    <div style={{ backgroundColor: '#1f1f23', padding: '1.25rem', borderRadius: '8px', border: '1px solid #27272a' }}>
                      <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>ALUMNOS TITULACIÓN TOEFL</div>
                      <div style={{ fontSize: '1.8rem', fontWeight: 800, color: '#f59e0b', margin: '0.25rem 0' }}>48</div>
                      <div style={{ fontSize: '0.75rem', color: '#64748b' }}>Liberación de créditos UPIICSA</div>
                    </div>
                  </div>

                  {activeMenuCoord === 'auditoria' && (
                    <div style={{ overflowX: 'auto', border: '1px solid #27272a', borderRadius: '8px' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem', textAlign: 'left' }}>
                        <thead>
                          <tr style={{ backgroundColor: '#27272a', color: '#e4e4e7' }}>
                            <th style={{ padding: '8px 12px' }}>Timestamp</th>
                            <th style={{ padding: '8px 12px' }}>Usuario</th>
                            <th style={{ padding: '8px 12px' }}>Rol</th>
                            <th style={{ padding: '8px 12px' }}>Acción</th>
                            <th style={{ padding: '8px 12px' }}>IP Origen</th>
                          </tr>
                        </thead>
                        <tbody>
                          {dbRepository.getAuditLogs().slice(0, 8).map(log => (
                            <tr key={log.id} style={{ borderBottom: '1px solid #27272a' }}>
                              <td style={{ padding: '6px 12px', color: '#94a3b8' }}>{log.timestamp}</td>
                              <td style={{ padding: '6px 12px', fontWeight: 600 }}>{log.usuario}</td>
                              <td style={{ padding: '6px 12px' }}>
                                <span style={{ backgroundColor: '#27272a', padding: '2px 6px', borderRadius: '4px' }}>{log.rol}</span>
                              </td>
                              <td style={{ padding: '6px 12px', color: '#38bdf8' }}>{log.accion}</td>
                              <td style={{ padding: '6px 12px', fontFamily: 'monospace' }}>{log.ipOrigen}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* MODAL PREVIEW DE DOCUMENTOS (VOUCHER) */}
              {previewDocUrl && (
                <div style={{
                  position: 'fixed',
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  backgroundColor: 'rgba(0,0,0,0.8)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  zIndex: 100,
                  padding: '1rem'
                }} onClick={() => setPreviewDocUrl(null)}>
                  <div style={{
                    backgroundColor: '#18181b',
                    borderRadius: '12px',
                    padding: '1.25rem',
                    maxWidth: '500px',
                    width: '100%',
                    border: '1px solid #3f3f46'
                  }} onClick={(e) => e.stopPropagation()}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                      <div style={{ fontWeight: 800 }}>Comprobante de Pago Digital (CIE BBVA)</div>
                      <button onClick={() => setPreviewDocUrl(null)} style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '1.2rem' }}>×</button>
                    </div>
                    <img src={previewDocUrl} alt="Comprobante" style={{ width: '100%', maxHeight: '400px', objectFit: 'contain', borderRadius: '8px' }} />
                  </div>
                </div>
              )}

            </main>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* TEXTO DE PIE DE PÁGINA (IDÉNTICO AL PROTOTIPO EN LAS IMÁGENES)             */}
        {/* ========================================================================= */}
        <div style={{
          marginTop: '1.25rem',
          fontSize: '0.85rem',
          color: '#a1a1aa',
          textAlign: 'left'
        }}>
          Selecciona los diferentes roles para visualizar cómo cambiaría el portal. Los indicadores son datos ficticios de demostración.
        </div>

      </div>
    </div>
  );
};
