import React, { useState, useEffect } from 'react';
import { 
  Landmark, 
  User, 
  CheckCircle2, 
  LogOut,
  Bell, 
  Calendar, 
  FileText, 
  Check,
  AlertTriangle,
  X,
  ChevronRight,
  ChevronDown,
  Menu,
  Search,
  Clock,
  BookOpen,
  Users,
  Award,
  ShieldCheck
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
import { notificationService } from '../../layer2_business/notificationService';
import { StudentProfileView } from '../components/StudentProfileView';
import { StudentNotificationsView } from '../components/StudentNotificationsView';
import { StudentAcademicOfferView } from '../components/StudentAcademicOfferView';
import { StudentPreRegistrationView } from '../components/StudentPreRegistrationView';
import { StudentRequestsView } from '../components/StudentRequestsView';
import { StudentPaymentTrackingView } from '../components/StudentPaymentTrackingView';
import { StudentCoursesView } from '../components/StudentCoursesView';
import { StudentScheduleView } from '../components/StudentScheduleView';
import { StudentGradesView } from '../components/StudentGradesView';
import { StudentAcademicHistoryView } from '../components/StudentAcademicHistoryView';
import { StudentSupportView } from '../components/StudentSupportView';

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
  initialStudentTab?: 'inicio' | 'perfil' | 'oferta' | 'prerregistro' | 'solicitudes' | 'cursos' | 'horarios' | 'calificaciones' | 'historial' | 'constancias' | 'comprobantes' | 'notificaciones' | 'ayuda';
  initialDocenteTab?: 'inicio' | 'grupos' | 'alumnos' | 'asistencias' | 'evaluaciones' | 'horarios' | 'actas' | 'calendario' | 'perfil';
  initialAdminTab?: 'inicio' | 'solicitudes' | 'documentos' | 'inscripciones' | 'expedientes' | 'constancias';
  initialCoordTab?: 'inicio' | 'oferta' | 'docentes' | 'grupos' | 'horarios' | 'convocatorias' | 'reportes' | 'auditoria';
  onSubTabChange?: (role: SimulatedRole, subTab: string) => void;
  isDemoMode?: boolean;
}

type SimulatedRole = 'ALUMNO' | 'DOCENTE' | 'ADMINISTRATIVO' | 'COORDINADOR';

export const UnifiedPortalsView: React.FC<UnifiedPortalsViewProps> = ({
  session,
  activities,
  teachers: _teachers,
  students: _students,
  enrollments,
  announcements: _announcements,
  requests,
  onRefreshData,
  onOpenPreRegister,
  onOpenSaes,
  onOpenLayerInspector: _onOpenLayerInspector,
  onLogout,
  defaultRole,
  initialStudentTab,
  initialDocenteTab,
  initialAdminTab,
  initialCoordTab,
  onSubTabChange,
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

  // Modo demostración: solo activo si se pasa isDemoMode o si se solicita expresamente
  const [showDemoSimulator, setShowDemoSimulator] = useState<boolean>(isDemoMode);

  // 2. Sub-pestañas por cada rol
  const [activeMenuAlumno, setActiveMenuAlumno] = useState<
    'inicio' | 'perfil' | 'oferta' | 'prerregistro' | 'solicitudes' | 'cursos' | 'horarios' | 'calificaciones' | 'historial' | 'constancias' | 'comprobantes' | 'notificaciones' | 'ayuda'
  >(initialStudentTab || 'inicio');

  const [focusedTrackingRequestId, setFocusedTrackingRequestId] = useState<string | null>(null);

  const pendingStudentRequestsCount = React.useMemo(() => {
    void requests;
    if (!session.isAuthenticated || !session.user || session.user.rol !== 'ALUMNO') {
      return 0;
    }
    return enrollmentService
      .getRequestsForAuthenticatedStudent()
      .filter(
        (r) =>
          r.estado === 'REGISTRADA' ||
          r.estado === 'EN_REVISION' ||
          r.estado === 'REQUIERE_CORRECCION'
      ).length;
  }, [session.isAuthenticated, session.user, requests]);

  React.useEffect(() => {
    if (initialStudentTab) {
      setActiveMenuAlumno(initialStudentTab);
      if (initialStudentTab === 'perfil') {
        setSelectedRole('ALUMNO');
      }
    }
  }, [initialStudentTab]);

  const [activeMenuDocente, setActiveMenuDocente] = useState<
    'inicio' | 'grupos' | 'alumnos' | 'asistencias' | 'evaluaciones' | 'horarios' | 'actas' | 'calendario' | 'perfil'
  >(initialDocenteTab || 'inicio');

  const [activeMenuAdmin, setActiveMenuAdmin] = useState<
    'inicio' | 'solicitudes' | 'documentos' | 'inscripciones' | 'expedientes' | 'constancias'
  >(initialAdminTab || 'inicio');

  const [activeMenuCoord, setActiveMenuCoord] = useState<
    'inicio' | 'oferta' | 'docentes' | 'grupos' | 'horarios' | 'convocatorias' | 'reportes' | 'auditoria'
  >(initialCoordTab || 'inicio');

  React.useEffect(() => {
    if (initialDocenteTab) setActiveMenuDocente(initialDocenteTab);
  }, [initialDocenteTab]);

  React.useEffect(() => {
    if (initialAdminTab) setActiveMenuAdmin(initialAdminTab);
  }, [initialAdminTab]);

  React.useEffect(() => {
    if (initialCoordTab) setActiveMenuCoord(initialCoordTab);
  }, [initialCoordTab]);

  // Filtros administrativos (Lámina 8 y 11)
  const [adminFilterIdioma, setAdminFilterIdioma] = useState('TODOS');
  const [adminFilterEstado, setAdminFilterEstado] = useState('TODOS');
  const [adminSearchTerm, setAdminSearchTerm] = useState('');
  const [actionSuccessMsg, setActionSuccessMsg] = useState<string | null>(null);

  // Modal para revisar expediente de solicitud (Lámina 8)
  const [selectedExpedienteReq, setSelectedExpedienteReq] = useState<PreRegistrationRequest | null>(null);
  const [motivoCorreccion, setMotivoCorreccion] = useState('');
  const [showCorrectionInput, setShowCorrectionInput] = useState(false);

  // Filtros de Coordinación (Lámina 9)
  const [coordPeriodo, setCoordPeriodo] = useState('2026-2');
  const [coordIdioma, setCoordIdioma] = useState('TODOS');
  const [coordModalidad, setCoordModalidad] = useState('TODAS');

  // Trazabilidad / Historial de movimientos administrativo
  const [auditLog, setAuditLog] = useState<Array<{ fecha: string; accion: string; usuario: string }>>([
    { fecha: '28/02/2026 10:15', accion: 'Validación de comprobante BBVA folio SISAE-CELEX-2026-0842', usuario: 'Lic. Patricia Morales' },
    { fecha: '28/02/2026 09:30', accion: 'Observación en comprobante folio SISAE-CELEX-2026-0840: voucher poco legible', usuario: 'Lic. Patricia Morales' }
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

  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState<number>(() =>
    notificationService.getNotificationsForCurrentUser().summary.unread
  );
  const [studentMobileMenuOpen, setStudentMobileMenuOpen] = useState<boolean>(false);

  useEffect(() => {
    const refreshUnread = () => {
      setUnreadNotificationsCount(notificationService.getNotificationsForCurrentUser().summary.unread);
    };
    refreshUnread();
    const unsub = notificationService.subscribe(refreshUnread);
    return () => unsub();
  }, [session.user?.id, session.user?.identificador]);

  const showFeedback = (msg: string) => {
    setActionSuccessMsg(msg);
    setTimeout(() => setActionSuccessMsg(null), 3500);
  };

  // Manejo de Validación administrativa
  const handleApproveRequest = (reqId: string) => {
    const req = requests.find(r => r.id === reqId);
    if (!req) return;
    const course = activities.find(a => a.id === req.cursoId);
    const result = enrollmentService.approveAndAssignRequest(reqId, {
      grupo: req.grupoAsignado || course?.codigoGrupo || course?.subnivel || 'BAS-02',
      salon: req.salonAsignado || 'Edificio CELEX - Aula 102',
      profesorNombre: req.profesorAsignado || 'Lic. Brenda Morales Estrada',
      horarioTexto: req.horarioDeseado || `${course?.dias.join(', ')} ${course?.horaInicio} - ${course?.horaFin}`,
      dias: course ? course.dias : ['Lunes', 'Miércoles']
    });
    if (result.success) {
      onRefreshData();
      setAuditLog(prev => [
        { fecha: new Date().toLocaleString(), accion: `Validación e inscripción autorizada para folio ${req.folio}`, usuario: session.user?.nombre || 'Administración CELEX' },
        ...prev
      ]);
      showFeedback(`Solicitud ${req.folio} validada exitosamente.`);
      setSelectedExpedienteReq(null);
    }
  };

  // Manejo de Observación / Solicitud de Corrección
  const handleRequestCorrection = (reqId: string, observacion?: string) => {
    const req = requests.find(r => r.id === reqId);
    const mensaje = observacion || 'El comprobante bancario no es legible o falta la referencia del convenio CIE 1849201. Favor de resubir.';
    const result = enrollmentService.requestCorrection(reqId, mensaje);
    if (result.success) {
      onRefreshData();
      setAuditLog(prev => [
        { fecha: new Date().toLocaleString(), accion: `Solicitud de corrección a folio ${req?.folio || reqId}: ${mensaje}`, usuario: session.user?.nombre || 'Administración CELEX' },
        ...prev
      ]);
      showFeedback(`Se ha marcado la solicitud para corrección de documento.`);
      setSelectedExpedienteReq(null);
      setShowCorrectionInput(false);
      setMotivoCorreccion('');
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

  // Datos del usuario anonimizados / institucionales sintéticos
  const userDisplayName = session.user?.nombre || (
    selectedRole === 'ALUMNO' ? 'Alejandro Morales Ávila' :
    selectedRole === 'DOCENTE' ? 'Mtro. Roberto Gómez Bolaños' :
    selectedRole === 'ADMINISTRATIVO' ? 'Lic. Patricia Morales Sánchez' :
    'Dra. Martha Patricia Jiménez (Coordinadora CELEX)'
  );

  const userIdentifier = session.user?.identificador || (
    selectedRole === 'ALUMNO' ? 'Boleta: 2022600790' :
    selectedRole === 'DOCENTE' ? 'RFC: GOBR780512-HDF' :
    selectedRole === 'ADMINISTRATIVO' ? 'RFC: MOSP820315-9KA' :
    'RFC: JIMA690422-IPN'
  );

  const userRoleTitle = (
    selectedRole === 'ALUMNO' ? 'Portal del alumno' :
    selectedRole === 'DOCENTE' ? 'Portal docente' :
    selectedRole === 'ADMINISTRATIVO' ? 'Portal administrativo' :
    'Portal de coordinación'
  );

  // Menú agrupado del Alumno (Lámina 6)
  const alumnoMenuGroups = [
    {
      category: 'GENERAL',
      items: [
        { id: 'inicio', label: 'Inicio', icon: User },
        { id: 'perfil', label: 'Mi perfil', icon: User },
        { id: 'notificaciones', label: 'Notificaciones', icon: Bell }
      ]
    },
    {
      category: 'INSCRIPCIONES Y TRÁMITES',
      items: [
        { id: 'oferta', label: 'Oferta académica', icon: BookOpen },
        { id: 'prerregistro', label: 'Prerregistro', icon: FileText },
        { id: 'solicitudes', label: 'Mis solicitudes', icon: FileText },
        { id: 'comprobantes', label: 'Seguimiento de comprobantes', icon: FileText }
      ]
    },
    {
      category: 'SERVICIOS ACADÉMICOS',
      items: [
        { id: 'cursos', label: 'Mis cursos', icon: BookOpen },
        { id: 'horarios', label: 'Mis horarios', icon: Calendar },
        { id: 'calificaciones', label: 'Calificaciones', icon: CheckCircle2 },
        { id: 'historial', label: 'Historial académico', icon: Award },
        { id: 'constancias', label: 'Constancias', icon: FileText }
      ]
    },
    {
      category: 'ASISTENCIA',
      items: [
        { id: 'ayuda', label: 'Ayuda y soporte', icon: Bell }
      ]
    }
  ];

  return (
    <div style={{
      backgroundColor: 'var(--bg-main)',
      minHeight: '100vh',
      color: 'var(--text-main)',
      padding: '1.5rem 1rem'
    }}>
      <div className="container" style={{ maxWidth: '1240px', margin: '0 auto' }}>

        {/* Notificación de Acción Administrativa */}
        {actionSuccessMsg && (
          <div style={{
            position: 'fixed',
            top: '20px',
            right: '20px',
            zIndex: 9999,
            backgroundColor: '#18794E',
            color: '#ffffff',
            padding: '0.85rem 1.25rem',
            borderRadius: '6px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            fontSize: '0.9rem',
            fontWeight: 600
          }}>
            <Check size={18} />
            <span>{actionSuccessMsg}</span>
          </div>
        )}

        {/* BARRA DE DEMOSTRACIÓN (SOLO SI SE ACTIVA EXPLÍCITAMENTE, LÁMINA 11) */}
        {showDemoSimulator && (
          <div style={{
            backgroundColor: 'var(--bg-card)',
            borderRadius: '8px',
            border: '1px solid var(--border-color)',
            padding: '0.75rem 1rem',
            marginBottom: '1rem',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--header-sub-oro)', textTransform: 'uppercase' }}>
                Entorno de demostración académica:
              </span>
              <div style={{ display: 'inline-flex', gap: '0.5rem' }}>
                {(['ALUMNO', 'DOCENTE', 'ADMINISTRATIVO', 'COORDINADOR'] as SimulatedRole[]).map((role) => (
                  <button
                    key={role}
                    onClick={() => setSelectedRole(role)}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '4px',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: selectedRole === role ? '1px solid var(--ipn-guinda)' : '1px solid var(--border-color)',
                      backgroundColor: selectedRole === role ? 'var(--ipn-guinda)' : 'var(--bg-card)',
                      color: selectedRole === role ? '#ffffff' : 'var(--text-main)'
                    }}
                  >
                    {role === 'ALUMNO' ? 'Alumno' : role === 'DOCENTE' ? 'Docente' : role === 'ADMINISTRATIVO' ? 'Administrativo' : 'Coordinador'}
                  </button>
                ))}
              </div>
            </div>

            <button
              onClick={() => setShowDemoSimulator(false)}
              style={{
                fontSize: '0.75rem',
                color: 'var(--text-muted)',
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                textDecoration: 'underline'
              }}
            >
              Ocultar barra de prueba
            </button>
          </div>
        )}

        {/* ESTRUCTURA PRINCIPAL DEL PORTAL INSTITUCIONAL */}
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '12px',
          border: '1px solid var(--border-color)',
          overflow: 'hidden',
          boxShadow: 'var(--shadow-md)'
        }}>

          {/* CABECERA INSTITUCIONAL GUINDA SOBRIA */}
          <div className="portal-header-bar">
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
              <div style={{
                backgroundColor: 'rgba(255, 255, 255, 0.12)',
                padding: '0.5rem',
                borderRadius: '6px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}>
                <Landmark size={22} color="#ffffff" />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '1.1rem', fontWeight: 800, letterSpacing: '0.02em', lineHeight: 1.2 }}>
                  SISAE | CELEX
                </div>
                <div style={{ fontSize: '0.75rem', color: '#fef08a', fontWeight: 600 }}>
                  IPN · UPIICSA
                </div>
              </div>
            </div>

            {/* Identidad del Usuario en Dos Líneas Distintas (Lámina 13) */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0, maxWidth: '100%' }}>
              <div style={{ textAlign: 'right', minWidth: 0 }}>
                <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#ffffff', wordBreak: 'break-word' }}>
                  {userDisplayName}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'rgba(255, 255, 255, 0.85)', wordBreak: 'break-word' }}>
                  {userRoleTitle} · {userIdentifier}
                </div>
              </div>

              <div style={{
                width: '36px',
                height: '36px',
                borderRadius: '50%',
                backgroundColor: 'rgba(255, 255, 255, 0.2)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#ffffff',
                flexShrink: 0
              }}>
                <User size={18} />
              </div>
            </div>
          </div>

          {/* CUERPO DEL PORTAL: SIDEBAR IZQUIERDO Y CONTENIDO DERECHO (Responsivo) */}
          <div className="portal-layout-grid">
            
            {/* SIDEBAR DE SERVICIOS */}
            <aside className="portal-sidebar">
              {/* Botón colapsable exclusivo para móviles en Portal del Alumno */}
              {selectedRole === 'ALUMNO' && (
                <button
                  type="button"
                  className="portal-mobile-menu-toggle"
                  aria-expanded={studentMobileMenuOpen}
                  aria-controls="student-portal-sidebar-menu"
                  onClick={() => setStudentMobileMenuOpen((prev) => !prev)}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', minWidth: 0 }}>
                    <Menu size={18} color="var(--header-sub-guinda)" style={{ flexShrink: 0 }} />
                    <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', textAlign: 'left', minWidth: 0 }}>
                      <span style={{ fontSize: '0.88rem', fontWeight: 800, color: 'var(--text-main)' }}>
                        Menú del alumno
                      </span>
                      <span style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--nav-active-color)' }}>
                        Apartado: {alumnoMenuGroups.flatMap(g => g.items).find(i => i.id === activeMenuAlumno)?.label || 'Inicio'}
                      </span>
                    </span>
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexShrink: 0 }}>
                    {unreadNotificationsCount > 0 && (
                      <span
                        aria-label={`${unreadNotificationsCount} notificaciones sin leer`}
                        style={{
                          fontSize: '0.7rem',
                          fontWeight: 700,
                          padding: '1px 7px',
                          borderRadius: '999px',
                          backgroundColor: 'var(--ipn-guinda)',
                          color: '#ffffff'
                        }}
                      >
                        {unreadNotificationsCount}
                      </span>
                    )}
                    <ChevronDown
                      size={18}
                      color="var(--text-secondary)"
                      style={{
                        transform: studentMobileMenuOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                        transition: 'transform 0.2s ease'
                      }}
                    />
                  </span>
                </button>
              )}

              <div
                id="student-portal-sidebar-menu"
                className={`portal-sidebar-body ${
                  selectedRole !== 'ALUMNO'
                    ? 'portal-sidebar-body--always'
                    : studentMobileMenuOpen
                    ? 'is-open'
                    : ''
                }`}
              >
              {/* Encabezado del Perfil Activo */}
              <div style={{
                padding: '0.75rem',
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                marginBottom: '1.25rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.65rem'
              }}>
                <div style={{
                  padding: '6px',
                  borderRadius: '6px',
                  backgroundColor: 'var(--portal-icon-bg)',
                  color: 'var(--portal-icon-color)'
                }}>
                  <User size={18} />
                </div>
                <div>
                  <div style={{ fontSize: '0.875rem', fontWeight: 800, color: 'var(--text-main)' }}>
                    {selectedRole === 'ALUMNO' ? 'Alumno' : selectedRole === 'DOCENTE' ? 'Docente' : selectedRole === 'ADMINISTRATIVO' ? 'Administrativo' : 'Coordinador'}
                  </div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                    Acceso autenticado
                  </div>
                </div>
              </div>

              {/* LISTA DE MENÚ: AGRUPADA PARA ALUMNO (LÁMINA 6) */}
              {selectedRole === 'ALUMNO' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', overflowY: 'auto' }}>
                  {alumnoMenuGroups.map((group) => (
                    <div key={group.category}>
                      <div style={{
                        fontSize: '0.7rem',
                        fontWeight: 800,
                        color: 'var(--header-sub-oro)',
                        textTransform: 'uppercase',
                        letterSpacing: '0.05em',
                        marginBottom: '0.35rem',
                        paddingLeft: '0.5rem'
                      }}>
                        {group.category}
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}>
                        {group.items.map((item) => (
                          <button
                            key={item.id}
                            onClick={() => {
                              setActiveMenuAlumno(item.id as any);
                              setStudentMobileMenuOpen(false);
                              onSubTabChange?.('ALUMNO', item.id);
                            }}
                            style={{
                              textAlign: 'left',
                              padding: '0.45rem 0.65rem',
                              borderRadius: '6px',
                              border: 'none',
                              backgroundColor: activeMenuAlumno === item.id ? 'var(--portal-icon-bg)' : 'transparent',
                              color: activeMenuAlumno === item.id ? 'var(--nav-active-color)' : 'var(--text-secondary)',
                              fontWeight: activeMenuAlumno === item.id ? 700 : 500,
                              cursor: 'pointer',
                              fontSize: '0.825rem',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '0.5rem'
                            }}
                          >
                            <item.icon size={15} color={activeMenuAlumno === item.id ? 'var(--nav-active-color)' : 'var(--text-muted)'} />
                            <span style={{ flex: 1 }}>{item.label}</span>
                            {item.id === 'notificaciones' && unreadNotificationsCount > 0 && (
                              <span
                                aria-label={`${unreadNotificationsCount} sin leer`}
                                style={{
                                  fontSize: '0.7rem',
                                  fontWeight: 700,
                                  padding: '1px 6px',
                                  borderRadius: '999px',
                                  backgroundColor: 'var(--ipn-guinda)',
                                  color: '#ffffff',
                                  lineHeight: 1.3
                                }}
                              >
                                {unreadNotificationsCount}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : selectedRole === 'DOCENTE' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                  {[
                    { id: 'inicio', label: 'Inicio', icon: User },
                    { id: 'grupos', label: 'Mis grupos', icon: Users },
                    { id: 'alumnos', label: 'Listas de alumnos', icon: Users },
                    { id: 'asistencias', label: 'Control de asistencia', icon: Calendar },
                    { id: 'evaluaciones', label: 'Captura de calificaciones', icon: CheckCircle2 },
                    { id: 'horarios', label: 'Mis horarios', icon: Clock },
                    { id: 'actas', label: 'Actas de evaluación', icon: FileText },
                    { id: 'calendario', label: 'Calendario académico', icon: Calendar },
                    { id: 'perfil', label: 'Mi perfil', icon: User }
                  ].map(item => (
                    <button
                      key={item.id}
                      onClick={() => {
                        setActiveMenuDocente(item.id as any);
                        onSubTabChange?.('DOCENTE', item.id);
                      }}
                      style={{
                        textAlign: 'left',
                        padding: '0.5rem 0.75rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuDocente === item.id ? 'var(--portal-icon-bg)' : 'transparent',
                        color: activeMenuDocente === item.id ? 'var(--nav-active-color)' : 'var(--text-secondary)',
                        fontWeight: activeMenuDocente === item.id ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.85rem',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem'
                      }}
                    >
                      <item.icon size={16} color={activeMenuDocente === item.id ? 'var(--nav-active-color)' : 'var(--text-muted)'} />
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              ) : selectedRole === 'ADMINISTRATIVO' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                  {[
                    { id: 'inicio', label: 'Inicio', icon: User },
                    { id: 'solicitudes', label: 'Bandeja de solicitudes', icon: FileText },
                    { id: 'documentos', label: 'Validar documentos', icon: CheckCircle2 },
                    { id: 'inscripciones', label: 'Inscripciones confirmadas', icon: Users },
                    { id: 'expedientes', label: 'Expedientes', icon: FileText },
                    { id: 'constancias', label: 'Constancias', icon: Award }
                  ].map(item => (
                    <button
                      key={item.id}
                      onClick={() => {
                        setActiveMenuAdmin(item.id as any);
                        onSubTabChange?.('ADMINISTRATIVO', item.id);
                      }}
                      style={{
                        textAlign: 'left',
                        padding: '0.5rem 0.75rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuAdmin === item.id ? 'var(--portal-icon-bg)' : 'transparent',
                        color: activeMenuAdmin === item.id ? 'var(--nav-active-color)' : 'var(--text-secondary)',
                        fontWeight: activeMenuAdmin === item.id ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.85rem',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem'
                      }}
                    >
                      <item.icon size={16} color={activeMenuAdmin === item.id ? 'var(--nav-active-color)' : 'var(--text-muted)'} />
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                  {[
                    { id: 'inicio', label: 'Inicio', icon: User },
                    { id: 'oferta', label: 'Oferta académica', icon: BookOpen },
                    { id: 'docentes', label: 'Docentes', icon: Users },
                    { id: 'grupos', label: 'Grupos', icon: Users },
                    { id: 'horarios', label: 'Horarios', icon: Clock },
                    { id: 'convocatorias', label: 'Convocatorias', icon: Bell },
                    { id: 'reportes', label: 'Reportes', icon: FileText },
                    { id: 'auditoria', label: 'Auditoría', icon: ShieldCheck }
                  ].map(item => (
                    <button
                      key={item.id}
                      onClick={() => {
                        setActiveMenuCoord(item.id as any);
                        onSubTabChange?.('COORDINADOR', item.id);
                      }}
                      style={{
                        textAlign: 'left',
                        padding: '0.5rem 0.75rem',
                        borderRadius: '6px',
                        border: 'none',
                        backgroundColor: activeMenuCoord === item.id ? 'var(--portal-icon-bg)' : 'transparent',
                        color: activeMenuCoord === item.id ? 'var(--nav-active-color)' : 'var(--text-secondary)',
                        fontWeight: activeMenuCoord === item.id ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.85rem',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem'
                      }}
                    >
                      <item.icon size={16} color={activeMenuCoord === item.id ? 'var(--nav-active-color)' : 'var(--text-muted)'} />
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Botón Cerrar Sesión al pie del Sidebar */}
              <div style={{ marginTop: 'auto', paddingTop: '1.25rem', borderTop: '1px solid var(--border-color)' }}>
                <button
                  onClick={() => {
                    setStudentMobileMenuOpen(false);
                    onLogout();
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    width: '100%',
                    padding: '0.5rem 0.75rem',
                    background: 'none',
                    border: 'none',
                    color: 'var(--text-muted)',
                    fontSize: '0.85rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    textAlign: 'left'
                  }}
                >
                  <LogOut size={16} />
                  <span>Cerrar sesión</span>
                </button>
              </div>
              </div>
            </aside>

            {/* CONTENIDO PRINCIPAL DEL PORTAL */}
            <main className="portal-main">

              {/* Breadcrumb de Navegación Institucional Reutilizable */}
              <div style={{
                fontSize: '0.825rem',
                color: 'var(--text-muted)',
                marginBottom: '1.25rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.35rem'
              }}>
                <button
                  onClick={() => {
                    window.location.hash = 'inicio';
                    window.dispatchEvent(new Event('popstate'));
                  }}
                  style={{ background: 'none', border: 'none', color: 'inherit', padding: 0, cursor: 'pointer', font: 'inherit' }}
                >
                  Inicio
                </button>
                <ChevronRight size={14} />
                <button
                  onClick={() => {
                    if (selectedRole === 'ALUMNO') setActiveMenuAlumno('inicio');
                    else if (selectedRole === 'DOCENTE') setActiveMenuDocente('inicio');
                    else if (selectedRole === 'ADMINISTRATIVO') setActiveMenuAdmin('inicio');
                    else setActiveMenuCoord('inicio');
                  }}
                  style={{ background: 'none', border: 'none', color: 'inherit', padding: 0, cursor: 'pointer', font: 'inherit' }}
                >
                  {userRoleTitle}
                </button>
                <ChevronRight size={14} />
                <span style={{ fontWeight: 600, color: 'var(--nav-active-color)' }}>
                  {selectedRole === 'ALUMNO' && activeMenuAlumno === 'perfil'
                    ? 'Mi perfil'
                    : (selectedRole === 'ALUMNO'
                        ? (activeMenuAlumno === 'oferta' ? 'Oferta académica' :
                           activeMenuAlumno === 'prerregistro' ? 'Prerregistro' :
                           activeMenuAlumno === 'solicitudes' ? 'Mis solicitudes' :
                           activeMenuAlumno === 'cursos' ? 'Mis cursos' :
                           activeMenuAlumno === 'calificaciones' ? 'Calificaciones' :
                           activeMenuAlumno === 'horarios' ? 'Horarios' :
                           activeMenuAlumno === 'constancias' ? 'Constancias' :
                           activeMenuAlumno === 'comprobantes' ? 'Comprobantes' :
                           activeMenuAlumno === 'notificaciones' ? 'Notificaciones' :
                           activeMenuAlumno === 'historial' ? 'Historial académico' :
                           activeMenuAlumno === 'ayuda' ? 'Ayuda y soporte' : activeMenuAlumno)
                        : (selectedRole === 'DOCENTE' ? activeMenuDocente : selectedRole === 'ADMINISTRATIVO' ? activeMenuAdmin : activeMenuCoord)
                      )}
                </span>
              </div>

              {/* ========================================================================= */}
              {/* VISTA: MIS SOLICITUDES (PORTAL DEL ALUMNO)                                */}
              {/* ========================================================================= */}
              {selectedRole === 'ALUMNO' && activeMenuAlumno === 'solicitudes' && (
                <StudentRequestsView
                  session={session}
                  requests={requests}
                  onNavigateStudentTab={(tab) => {
                    setActiveMenuAlumno(tab);
                    onSubTabChange?.('ALUMNO', tab);
                  }}
                  onNavigateToPaymentTracking={(requestId) => {
                    setFocusedTrackingRequestId(requestId);
                    setActiveMenuAlumno('comprobantes');
                    onSubTabChange?.('ALUMNO', 'comprobantes');
                  }}
                />
              )}

              {/* ========================================================================= */}
              {/* VISTA: SEGUIMIENTO DE COMPROBANTES (PORTAL DEL ALUMNO)                    */}
              {/* ========================================================================= */}
              {selectedRole === 'ALUMNO' && activeMenuAlumno === 'comprobantes' && (
                <StudentPaymentTrackingView
                  session={session}
                  focusedRequestId={focusedTrackingRequestId}
                  onConsumeFocusedRequest={() => setFocusedTrackingRequestId(null)}
                  onNavigateStudentTab={(tab) => {
                    setActiveMenuAlumno(tab);
                    onSubTabChange?.('ALUMNO', tab);
                  }}
                />
              )}

              {/* ========================================================================= */}
              {/* VISTA: HISTORIAL ACADÉMICO (PORTAL DEL ALUMNO)                            */}
              {/* ========================================================================= */}
              {selectedRole === 'ALUMNO' && activeMenuAlumno === 'historial' && (
                <StudentAcademicHistoryView
                  session={session}
                  onNavigateStudentTab={(tab) => {
                    setActiveMenuAlumno(tab);
                    onSubTabChange?.('ALUMNO', tab);
                  }}
                />
              )}

              {/* ========================================================================= */}
              {/* VISTA: AYUDA Y SOPORTE (PORTAL DEL ALUMNO)                                */}
              {/* ========================================================================= */}
              {selectedRole === 'ALUMNO' && activeMenuAlumno === 'ayuda' && (
                <StudentSupportView
                  session={session}
                  onNavigateStudentTab={(tab) => {
                    setActiveMenuAlumno(tab as typeof activeMenuAlumno);
                    onSubTabChange?.('ALUMNO', tab);
                  }}
                />
              )}

              {/* ========================================================================= */}
              {/* VISTA: CALIFICACIONES (PORTAL DEL ALUMNO)                                 */}
              {/* ========================================================================= */}
              {selectedRole === 'ALUMNO' && activeMenuAlumno === 'calificaciones' && (
                <StudentGradesView
                  session={session}
                  onNavigateStudentTab={(tab) => {
                    setActiveMenuAlumno(tab);
                    onSubTabChange?.('ALUMNO', tab);
                  }}
                />
              )}

              {/* ========================================================================= */}
              {/* VISTA: MIS HORARIOS (PORTAL DEL ALUMNO)                                   */}
              {/* ========================================================================= */}
              {selectedRole === 'ALUMNO' && activeMenuAlumno === 'horarios' && (
                <StudentScheduleView
                  session={session}
                  onNavigateStudentTab={(tab) => {
                    setActiveMenuAlumno(tab);
                    onSubTabChange?.('ALUMNO', tab);
                  }}
                />
              )}

              {/* ========================================================================= */}
              {/* VISTA: MIS CURSOS (PORTAL DEL ALUMNO)                                     */}
              {/* ========================================================================= */}
              {selectedRole === 'ALUMNO' && activeMenuAlumno === 'cursos' && (
                <StudentCoursesView
                  session={session}
                  onNavigateStudentTab={(tab) => {
                    setActiveMenuAlumno(tab);
                    onSubTabChange?.('ALUMNO', tab);
                  }}
                />
              )}

              {/* ========================================================================= */}
              {/* VISTA: PRERREGISTRO (PORTAL DEL ALUMNO)                                   */}
              {/* ========================================================================= */}
              {selectedRole === 'ALUMNO' && activeMenuAlumno === 'prerregistro' && (
                <StudentPreRegistrationView
                  session={session}
                  activities={activities}
                  enrollments={enrollments}
                  requests={requests}
                  onOpenPreRegister={(course) => onOpenPreRegister(course)}
                  onNavigateStudentTab={(tab) => {
                    setActiveMenuAlumno(tab);
                    onSubTabChange?.('ALUMNO', tab);
                  }}
                />
              )}

              {/* ========================================================================= */}
              {/* VISTA: OFERTA ACADÉMICA (PORTAL DEL ALUMNO)                               */}
              {/* ========================================================================= */}
              {selectedRole === 'ALUMNO' && activeMenuAlumno === 'oferta' && (
                <StudentAcademicOfferView
                  session={session}
                  activities={activities}
                  enrollments={enrollments}
                  requests={requests}
                  onOpenPreRegister={onOpenPreRegister}
                />
              )}

              {/* ========================================================================= */}
              {/* VISTA: NOTIFICACIONES (PORTAL DEL ALUMNO)                                 */}
              {/* ========================================================================= */}
              {selectedRole === 'ALUMNO' && activeMenuAlumno === 'notificaciones' && (
                <StudentNotificationsView
                  session={session}
                  onNavigateStudentTab={(tab) => {
                    setActiveMenuAlumno(tab);
                    onSubTabChange?.('ALUMNO', tab);
                  }}
                />
              )}

              {/* ========================================================================= */}
              {/* VISTA: MI PERFIL (PORTAL DEL ALUMNO)                                      */}
              {/* ========================================================================= */}
              {selectedRole === 'ALUMNO' && activeMenuAlumno === 'perfil' && (
                <StudentProfileView
                  session={session}
                  onRefreshData={onRefreshData}
                  onNavigateTab={(tab) => {
                    if (tab === 'inicio' || tab === 'alumno') {
                      setActiveMenuAlumno('inicio');
                    }
                  }}
                />
              )}

              {/* ========================================================================= */}
              {/* 1. VISTA INICIO: PORTAL DEL ALUMNO (LÁMINA 5, 8 Y 9)                       */}
              {/* ========================================================================= */}
              {selectedRole === 'ALUMNO' && activeMenuAlumno === 'inicio' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                  <div>
                    <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
                      Portal del alumno
                    </h2>
                    <p style={{ color: 'var(--text-muted)', fontSize: '0.875rem', marginTop: '2px' }}>
                      Bienvenido al Sistema de Administración Escolar CELEX UPIICSA
                    </p>
                  </div>

                  {/* Mi situación académica: Cuadrícula responsiva (1 col <360px, 2 col móvil, 3 col escritorio) */}
                  <div>
                    <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.75rem' }}>
                      Mi situación académica
                    </h3>
                    <div className="student-stats-grid">
                      <div className="student-stat-card">
                        <div style={{ color: 'var(--text-secondary)', fontSize: '0.82rem' }}>Cursos activos</div>
                        <div style={{ fontSize: 'clamp(1.5rem, 4vw, 2rem)', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.25rem' }}>1</div>
                      </div>
                      <div className="student-stat-card">
                        <div style={{ color: 'var(--text-secondary)', fontSize: '0.82rem' }}>Solicitudes pendientes</div>
                        <div style={{ fontSize: 'clamp(1.5rem, 4vw, 2rem)', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.25rem' }}>
                          {pendingStudentRequestsCount}
                        </div>
                      </div>
                      <div className="student-stat-card">
                        <div style={{ color: 'var(--text-secondary)', fontSize: '0.82rem' }}>Promedio actual</div>
                        <div style={{ fontSize: 'clamp(1.5rem, 4vw, 2rem)', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.25rem' }}>9.2</div>
                      </div>
                    </div>
                  </div>

                  {/* Mi Curso Actual */}
                  <div className="portal-section-card">
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.6rem', marginBottom: '1rem' }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--header-sub-oro)', textTransform: 'uppercase' }}>
                          Ciclo Escolar Vigente 2026-2
                        </div>
                        <h4 style={{ fontSize: 'clamp(1.02rem, 3vw, 1.2rem)', fontWeight: 700, color: 'var(--text-main)', margin: '2px 0 0 0' }}>
                          Inglés · Nivel 3 (Básico Intermedio)
                        </h4>
                      </div>
                      <span style={{
                        padding: '4px 12px',
                        borderRadius: '12px',
                        backgroundColor: 'var(--color-success-bg)',
                        color: 'var(--color-success)',
                        fontWeight: 700,
                        fontSize: '0.75rem',
                        border: '1px solid rgba(52, 211, 153, 0.3)',
                        flexShrink: 0
                      }}>
                        Inscrito
                      </span>
                    </div>

                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))',
                      gap: '0.65rem 0.75rem',
                      fontSize: '0.84rem',
                      color: 'var(--text-secondary)',
                      backgroundColor: 'var(--bg-alt)',
                      padding: '0.85rem 1rem',
                      borderRadius: '6px'
                    }}>
                      <div><strong>Grupo:</strong> ING-B3-01</div>
                      <div><strong>Horario:</strong> Lun a Jue 07:00 - 09:00</div>
                      <div><strong>Aula:</strong> CELEX A-201</div>
                      <div><strong>Profesor:</strong> Mtro. Roberto Gómez</div>
                    </div>
                  </div>

                  {/* Stepper de 5 Fases de Seguimiento de Prerregistro (Lámina 5) */}
                  <div className="portal-section-card">
                    <div style={{ marginBottom: '1rem' }}>
                      <h4 style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                        Seguimiento de prerregistro
                      </h4>
                      <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: '2px 0 0 0', wordBreak: 'break-word' }}>
                        Folio: <strong>SISAE-CELEX-2026-0842</strong> · Francés Nivel 1 · Turno Sabatino
                      </p>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                      {/* Paso 1 */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
                        <div style={{
                          width: '26px',
                          height: '26px',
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
                          <Check size={16} />
                        </div>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-main)' }}>
                            1. Solicitud recibida
                          </div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--color-success)', fontWeight: 600 }}>Completado · 15 Ene 2026</div>
                        </div>
                      </div>

                      {/* Paso 2 */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
                        <div style={{
                          width: '26px',
                          height: '26px',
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
                          <Check size={16} />
                        </div>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-main)' }}>
                            2. Documentación recibida
                          </div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--color-success)', fontWeight: 600 }}>Completado · Comprobante BBVA adjunto</div>
                        </div>
                      </div>

                      {/* Paso 3 con Escenarios de Validación (Lámina 5) */}
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.7rem' }}>
                        <div style={{
                          width: '26px',
                          height: '26px',
                          borderRadius: '50%',
                          backgroundColor: 'var(--ipn-oro)',
                          color: '#ffffff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '0.8rem',
                          fontWeight: 700,
                          flexShrink: 0
                        }}>
                          3
                        </div>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-main)' }}>
                            3. Validación administrativa
                          </div>
                          
                          {/* Cuadro de Escenarios Posibles */}
                          <div className="student-validation-box">
                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', color: 'var(--color-success)', fontWeight: 600 }}>
                              <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
                              <span style={{ minWidth: 0 }}>Documentación correcta (Estado actual: En revisión por analista CELEX)</span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', color: 'var(--color-warning)' }}>
                              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
                              <span style={{ minWidth: 0 }}>Documentación observada (Se notifica si el comprobante bancario requiere corrección)</span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', color: 'var(--color-danger)' }}>
                              <X size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
                              <span style={{ minWidth: 0 }}>Solicitud rechazada (En caso de sobrecupo o duplicidad de trámite)</span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Paso 4 */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
                        <div style={{
                          width: '26px',
                          height: '26px',
                          borderRadius: '50%',
                          backgroundColor: 'var(--bg-alt)',
                          color: 'var(--text-muted)',
                          border: '1px solid var(--border-color)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '0.8rem',
                          fontWeight: 700,
                          flexShrink: 0
                        }}>
                          4
                        </div>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                            4. Confirmación de inscripción
                          </div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Emisión de comprobante con código QR institucional</div>
                        </div>
                      </div>

                      {/* Paso 5 */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
                        <div style={{
                          width: '26px',
                          height: '26px',
                          borderRadius: '50%',
                          backgroundColor: 'var(--bg-alt)',
                          color: 'var(--text-muted)',
                          border: '1px solid var(--border-color)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '0.8rem',
                          fontWeight: 700
                        }}>
                          5
                        </div>
                        <div>
                          <div style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                            5. Asignación de grupo y horario
                          </div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Notificación de aula y profesor titular</div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ========================================================================= */}
              {/* 2. VISTA INICIO: PORTAL DOCENTE (LÁMINA 7 Y 10)                           */}
              {/* ========================================================================= */}
              {selectedRole === 'DOCENTE' && activeMenuDocente === 'inicio' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                  <div>
                    <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--header-title-color)', margin: 0 }}>
                      Portal docente
                    </h2>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', marginTop: '2px' }}>
                      Actividades académicas, listas de asistencia y captura de evaluaciones
                    </p>
                  </div>

                  {/* 4 Indicadores Principales */}
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                    gap: '1rem'
                  }}>
                    <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem' }}>
                      <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 600 }}>Evaluaciones pendientes</div>
                      <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.35rem' }}>4</div>
                    </div>
                    <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem' }}>
                      <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 600 }}>Grupos asignados</div>
                      <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.35rem' }}>3</div>
                    </div>
                    <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem' }}>
                      <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 600 }}>Próximas clases</div>
                      <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.35rem' }}>2 hoy</div>
                    </div>
                    <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem' }}>
                      <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 600 }}>Límite de captura</div>
                      <div style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--header-sub-oro)', marginTop: '0.75rem' }}>28 Mar 2026</div>
                    </div>
                  </div>

                  {/* Ponderación Institucional Reglamentaria (Solo Lectura, Lámina 7) */}
                  <div style={{
                    backgroundColor: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '1.5rem'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                      <div>
                        <h4 style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--header-title-color)', margin: 0 }}>
                          Ponderación institucional reglamentaria
                        </h4>
                        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '2px 0 0 0' }}>
                          Lineamientos normativos CELEX UPIICSA · Esquema oficial de 3 periodos ordinarios
                        </p>
                      </div>
                      <span style={{
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        backgroundColor: 'var(--bg-alt)',
                        color: 'var(--text-secondary)',
                        padding: '4px 10px',
                        borderRadius: '4px',
                        border: '1px solid var(--border-color)'
                      }}>
                        Solo lectura para docentes · Fijado por Coordinación
                      </span>
                    </div>

                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                      gap: '1rem',
                      marginBottom: '1.25rem'
                    }}>
                      <div style={{ padding: '1rem', backgroundColor: 'var(--bg-alt)', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 600 }}>1er Parcial Ordinario</div>
                        <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.2rem' }}>35%</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>Examen de comprensión y gramática</div>
                      </div>
                      <div style={{ padding: '1rem', backgroundColor: 'var(--bg-alt)', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 600 }}>2do Parcial Ordinario</div>
                        <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.2rem' }}>35%</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>Evaluación oral y auditiva</div>
                      </div>
                      <div style={{ padding: '1rem', backgroundColor: 'var(--bg-alt)', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 600 }}>3er Parcial / Examen Final</div>
                        <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.2rem' }}>20%</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>Evaluación global integradora</div>
                      </div>
                      <div style={{ padding: '1rem', backgroundColor: 'var(--bg-alt)', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 600 }}>Tareas y Laboratorio</div>
                        <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--header-sub-oro)', marginTop: '0.2rem' }}>10%</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>Prácticas y participación continua</div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button
                        onClick={() => setActiveMenuDocente('evaluaciones')}
                        className="btn btn-primary"
                        style={{ fontSize: '0.875rem', padding: '0.65rem 1.25rem', borderRadius: '6px' }}
                      >
                        <CheckCircle2 size={16} />
                        <span>Capturar calificaciones de grupos asignados</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* ========================================================================= */}
              {/* 3. VISTA INICIO: PORTAL ADMINISTRATIVO (LÁMINA 8 Y 11)                    */}
              {/* ========================================================================= */}
              {selectedRole === 'ADMINISTRATIVO' && activeMenuAdmin === 'inicio' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                  <div>
                    <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--header-title-color)', margin: 0 }}>
                      Portal administrativo
                    </h2>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', marginTop: '2px' }}>
                      Bandeja centralizada de revisión, control de cupos y emisión de constancias
                    </p>
                  </div>

                  {/* 4 Indicadores Métricos */}
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                    gap: '1rem'
                  }}>
                    <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem' }}>
                      <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 600 }}>Solicitudes recibidas</div>
                      <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.35rem' }}>{requests.length}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>Periodo escolar vigente 2026-2</div>
                    </div>
                    <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem' }}>
                      <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 600 }}>Pendientes de validación</div>
                      <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.35rem' }}>
                        {requests.filter(r => r.estado === 'REGISTRADA' || r.estado === 'EN_REVISION').length}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>En revisión de pago y boleta</div>
                    </div>
                    <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem' }}>
                      <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 600 }}>Documentos observados</div>
                      <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.35rem' }}>
                        {requests.filter(r => r.estado === 'REQUIERE_CORRECCION').length}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>Requiere corrección del aspirante</div>
                    </div>
                    <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem' }}>
                      <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 600 }}>Inscripciones confirmadas</div>
                      <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--header-sub-oro)', marginTop: '0.35rem' }}>
                        {enrollments.length}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>Periodo escolar vigente 2026-2</div>
                    </div>
                  </div>

                  {/* Bandeja de Solicitudes con Botones Contextuales (Lámina 8) */}
                  <div style={{
                    backgroundColor: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '1.5rem'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.75rem' }}>
                      <h3 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--header-title-color)', margin: 0 }}>
                        Solicitudes recientes
                      </h3>

                      {/* Filtros claros */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <select
                          value={adminFilterIdioma}
                          onChange={(e) => setAdminFilterIdioma(e.target.value)}
                          style={{ padding: '6px 10px', borderRadius: '4px', border: '1px solid var(--border-color)', fontSize: '0.8rem', backgroundColor: 'var(--bg-alt)', color: 'var(--text-main)' }}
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
                          style={{ padding: '6px 10px', borderRadius: '4px', border: '1px solid var(--border-color)', fontSize: '0.8rem', backgroundColor: 'var(--bg-alt)', color: 'var(--text-main)' }}
                        >
                          <option value="TODOS">Todos los estados</option>
                          <option value="REGISTRADA">Pendiente</option>
                          <option value="EN_REVISION">En revisión</option>
                          <option value="REQUIERE_CORRECCION">Observado</option>
                          <option value="APROBADA">Validado</option>
                        </select>

                        <div style={{ position: 'relative' }}>
                          <input
                            type="text"
                            placeholder="Buscar folio o alumno..."
                            value={adminSearchTerm}
                            onChange={(e) => setAdminSearchTerm(e.target.value)}
                            style={{ padding: '6px 10px 6px 26px', borderRadius: '4px', border: '1px solid var(--border-color)', fontSize: '0.8rem', width: '180px', backgroundColor: 'var(--bg-alt)', color: 'var(--text-main)' }}
                          />
                          <Search size={13} style={{ position: 'absolute', left: '8px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                        </div>
                      </div>
                    </div>

                    {/* Tabla de Solicitudes */}
                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                        <thead>
                          <tr style={{ backgroundColor: 'var(--bg-alt)', borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)', textAlign: 'left' }}>
                            <th style={{ padding: '10px 12px' }}>Folio</th>
                            <th style={{ padding: '10px 12px' }}>Trámite</th>
                            <th style={{ padding: '10px 12px' }}>Solicitante</th>
                            <th style={{ padding: '10px 12px' }}>Estado</th>
                            <th style={{ padding: '10px 12px', textAlign: 'center' }}>Acciones contextuales</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredRequests.slice(0, 6).map((req) => (
                            <tr key={req.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                              <td style={{ padding: '10px 12px', fontWeight: 700, color: 'var(--header-sub-guinda)' }}>{req.folio}</td>
                              <td style={{ padding: '10px 12px' }}>
                                <div style={{ fontWeight: 600 }}>{req.cursoNombre || `${req.idioma} Básico 2 (Regular)`}</div>
                                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Nivel: {req.nivel || 'Básico 2'} · Grupo: {req.grupoAsignado || 'BAS-02'}</div>
                              </td>
                              <td style={{ padding: '10px 12px' }}>
                                <div>{req.aspiranteNombre}</div>
                                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{req.identificador}</div>
                              </td>
                              <td style={{ padding: '10px 12px' }}>
                                <span style={{
                                  padding: '3px 8px',
                                  borderRadius: '10px',
                                  fontSize: '0.75rem',
                                  fontWeight: 700,
                                  backgroundColor: req.estado === 'APROBADA' ? 'var(--color-success-bg)' : req.estado === 'REQUIERE_CORRECCION' ? 'var(--color-danger-bg)' : 'var(--color-warning-bg)',
                                  color: req.estado === 'APROBADA' ? 'var(--color-success)' : req.estado === 'REQUIERE_CORRECCION' ? 'var(--color-danger)' : 'var(--color-warning)'
                                }}>
                                  {req.estado === 'APROBADA' ? 'Validado' : req.estado === 'REQUIERE_CORRECCION' ? 'Observado' : 'Pendiente'}
                                </span>
                              </td>
                              <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                                <div style={{ display: 'inline-flex', gap: '0.35rem', flexWrap: 'wrap', justifyContent: 'center' }}>
                                  
                                  {/* Botones según Estado (Lámina 8) */}
                                  {(req.estado === 'REGISTRADA' || req.estado === 'EN_REVISION') && (
                                    <>
                                      <button
                                        onClick={() => setSelectedExpedienteReq(req)}
                                        style={{
                                          backgroundColor: 'var(--bg-alt)',
                                          color: 'var(--header-sub-guinda)',
                                          border: '1px solid var(--header-sub-guinda)',
                                          borderRadius: '4px',
                                          padding: '4px 8px',
                                          fontSize: '0.75rem',
                                          fontWeight: 600,
                                          cursor: 'pointer'
                                        }}
                                      >
                                        Revisar
                                      </button>
                                      <button
                                        onClick={() => handleApproveRequest(req.id)}
                                        style={{
                                          backgroundColor: 'var(--ipn-guinda)',
                                          color: '#ffffff',
                                          border: 'none',
                                          borderRadius: '4px',
                                          padding: '4px 8px',
                                          fontSize: '0.75rem',
                                          fontWeight: 600,
                                          cursor: 'pointer'
                                        }}
                                      >
                                        Validar
                                      </button>
                                      <button
                                        onClick={() => handleRequestCorrection(req.id)}
                                        style={{
                                          backgroundColor: 'var(--bg-alt)',
                                          color: 'var(--color-warning)',
                                          border: '1px solid var(--color-warning)',
                                          borderRadius: '4px',
                                          padding: '4px 8px',
                                          fontSize: '0.75rem',
                                          cursor: 'pointer'
                                        }}
                                      >
                                        Observar
                                      </button>
                                    </>
                                  )}

                                  {req.estado === 'REQUIERE_CORRECCION' && (
                                    <>
                                      <button
                                        onClick={() => setSelectedExpedienteReq(req)}
                                        style={{
                                          backgroundColor: 'var(--bg-alt)',
                                          color: 'var(--color-warning)',
                                          border: '1px solid var(--color-warning)',
                                          borderRadius: '4px',
                                          padding: '4px 8px',
                                          fontSize: '0.75rem',
                                          fontWeight: 600,
                                          cursor: 'pointer'
                                        }}
                                      >
                                        Revisar corrección
                                      </button>
                                      <button
                                        onClick={() => showFeedback(`Historial consultado para ${req.folio}`)}
                                        style={{
                                          backgroundColor: 'var(--bg-alt)',
                                          color: 'var(--text-secondary)',
                                          border: '1px solid var(--border-color)',
                                          borderRadius: '4px',
                                          padding: '4px 8px',
                                          fontSize: '0.75rem',
                                          cursor: 'pointer'
                                        }}
                                      >
                                        Historial
                                      </button>
                                    </>
                                  )}

                                  {req.estado === 'APROBADA' && (
                                    <>
                                      <button
                                        onClick={() => setSelectedExpedienteReq(req)}
                                        style={{
                                          backgroundColor: 'var(--bg-alt)',
                                          color: 'var(--color-success)',
                                          border: '1px solid var(--color-success)',
                                          borderRadius: '4px',
                                          padding: '4px 8px',
                                          fontSize: '0.75rem',
                                          fontWeight: 600,
                                          cursor: 'pointer'
                                        }}
                                      >
                                        Consultar expediente
                                      </button>
                                      <span style={{ fontSize: '0.75rem', color: 'var(--color-success)', fontWeight: 700, padding: '4px' }}>
                                        Inscripción confirmada ✓
                                      </span>
                                    </>
                                  )}

                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Bitácora de Trazabilidad */}
                  <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem' }}>
                    <h4 style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--header-title-color)', marginBottom: '0.75rem' }}>
                      Bitácora de movimientos y trazabilidad administrativa
                    </h4>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                      {auditLog.slice(0, 3).map((log, idx) => (
                        <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', padding: '0.5rem', backgroundColor: 'var(--bg-alt)', borderRadius: '4px', border: '1px solid var(--border-color)' }}>
                          <span><strong>{log.fecha}:</strong> {log.accion}</span>
                          <span style={{ color: 'var(--text-muted)' }}>{log.usuario}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* ========================================================================= */}
              {/* 4. VISTA INICIO: PORTAL DE COORDINACIÓN (LÁMINA 9 Y 12)                   */}
              {/* ========================================================================= */}
              {selectedRole === 'COORDINADOR' && activeMenuCoord === 'inicio' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
                    <div>
                      <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--header-title-color)', margin: 0 }}>
                        Portal de coordinación
                      </h2>
                      <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', marginTop: '2px' }}>
                        Planeación académica, supervisión curricular y control de cupos institucionales
                      </p>
                    </div>

                    {/* Filtros de Coordinación (Lámina 9) */}
                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <select
                        value={coordPeriodo}
                        onChange={(e) => setCoordPeriodo(e.target.value)}
                        style={{ padding: '6px 10px', borderRadius: '4px', border: '1px solid var(--border-color)', fontSize: '0.8rem', backgroundColor: 'var(--bg-alt)', color: 'var(--text-main)' }}
                      >
                        <option value="2026-2">Semestre 2026-2 (Vigente)</option>
                        <option value="2026-1">Semestre 2026-1</option>
                      </select>

                      <select
                        value={coordIdioma}
                        onChange={(e) => setCoordIdioma(e.target.value)}
                        style={{ padding: '6px 10px', borderRadius: '4px', border: '1px solid var(--border-color)', fontSize: '0.8rem', backgroundColor: 'var(--bg-alt)', color: 'var(--text-main)' }}
                      >
                        <option value="TODOS">Todos los idiomas</option>
                        <option value="Inglés">Inglés</option>
                        <option value="Francés">Francés</option>
                        <option value="Alemán">Alemán</option>
                        <option value="Italiano">Italiano</option>
                      </select>

                      <select
                        value={coordModalidad}
                        onChange={(e) => setCoordModalidad(e.target.value)}
                        style={{ padding: '6px 10px', borderRadius: '4px', border: '1px solid var(--border-color)', fontSize: '0.8rem', backgroundColor: 'var(--bg-alt)', color: 'var(--text-main)' }}
                      >
                        <option value="TODAS">Todas las modalidades</option>
                        <option value="Regular">Regular</option>
                        <option value="Sabatino">Sabatino</option>
                        <option value="Intensivo">Intensivo</option>
                      </select>
                    </div>
                  </div>

                  {/* Resumen Principal de Coordinación */}
                  <div style={{
                    backgroundColor: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '1.5rem'
                  }}>
                    <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--header-title-color)', marginBottom: '1rem' }}>
                      Resumen ejecutivo de coordinación
                    </h3>

                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                      gap: '1rem'
                    }}>
                      <div style={{ borderRight: '1px solid var(--border-color)', paddingRight: '1rem' }}>
                        <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Cursos activos</div>
                        <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.25rem' }}>8</div>
                      </div>

                      <div style={{ borderRight: '1px solid var(--border-color)', paddingRight: '1rem' }}>
                        <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Docentes asignados</div>
                        <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.25rem' }}>5</div>
                      </div>

                      <div style={{ borderRight: '1px solid var(--border-color)', paddingRight: '1rem' }}>
                        <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Alumnos inscritos</div>
                        <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.25rem' }}>147</div>
                      </div>

                      <div>
                        <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Ocupación de grupos</div>
                        <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--header-sub-oro)', marginTop: '0.25rem' }}>82%</div>
                      </div>
                    </div>
                  </div>

                  {/* Indicadores Adicionales de Coordinación (Lámina 9) */}
                  <div>
                    <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--header-title-color)', marginBottom: '0.75rem' }}>
                      Indicadores de seguimiento institucional
                    </h3>
                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                      gap: '1rem'
                    }}>
                      <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem' }}>
                        <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 600 }}>Grupos próximos a llenarse</div>
                        <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.25rem' }}>3</div>
                      </div>
                      <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem' }}>
                        <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 600 }}>Grupos sin docente asignado</div>
                        <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.25rem' }}>1</div>
                      </div>
                      <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem' }}>
                        <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 600 }}>Evaluaciones pendientes</div>
                        <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.25rem' }}>7</div>
                      </div>
                      <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem' }}>
                        <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 600 }}>Constancias pendientes</div>
                        <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--header-sub-guinda)', marginTop: '0.25rem' }}>12</div>
                      </div>
                    </div>
                  </div>

                  {/* Ocupación por Idioma (Barras en guinda) */}
                  <div style={{
                    backgroundColor: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '1.5rem'
                  }}>
                    <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--header-title-color)', marginBottom: '1.25rem' }}>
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
                            <span style={{ fontWeight: 600, color: 'var(--text-main)' }}>{item.idioma}</span>
                            <span style={{ fontWeight: 700, color: 'var(--header-sub-guinda)' }}>{item.porcentaje}%</span>
                          </div>
                          <div style={{ width: '100%', height: '8px', backgroundColor: 'var(--border-color)', borderRadius: '4px', overflow: 'hidden' }}>
                            <div style={{
                              width: `${item.porcentaje}%`,
                              height: '100%',
                              backgroundColor: 'var(--header-sub-guinda)',
                              borderRadius: '4px'
                            }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* VISTAS DE OTRAS SUB-PESTAÑAS */}
              {selectedRole === 'DOCENTE' && activeMenuDocente === 'evaluaciones' && (
                <div style={{ backgroundColor: 'var(--bg-card)', padding: '1.5rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                    <div>
                      <h3 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--header-title-color)', margin: 0 }}>
                        Registro Oficial de Calificaciones
                      </h3>
                      <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: '2px 0 0 0' }}>
                        Periodo Escolar 2026-2 · Evaluación Ordinaria CELEX UPIICSA
                      </p>
                    </div>
                    <button onClick={onOpenSaes} className="btn btn-secondary btn-sm">
                      Sincronizar SAES ↗
                    </button>
                  </div>

                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}>
                    <thead>
                      <tr style={{ backgroundColor: 'var(--bg-alt)', borderBottom: '1px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
                        <th style={{ padding: '8px 12px' }}>Grupo</th>
                        <th style={{ padding: '8px 12px' }}>Materia / Idioma</th>
                        <th style={{ padding: '8px 12px', textAlign: 'center' }}>1er Ord (35%)</th>
                        <th style={{ padding: '8px 12px', textAlign: 'center' }}>2do Ord (35%)</th>
                        <th style={{ padding: '8px 12px', textAlign: 'center' }}>3er Ord (20%)</th>
                        <th style={{ padding: '8px 12px', textAlign: 'center' }}>Final</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr style={{ borderBottom: '1px solid var(--border-color)' }}>
                        <td style={{ padding: '8px 12px', fontWeight: 600 }}>ING-B3-01</td>
                        <td style={{ padding: '8px 12px' }}>Inglés Básico 3</td>
                        <td style={{ padding: '8px 12px', textAlign: 'center', fontWeight: 700 }}>9</td>
                        <td style={{ padding: '8px 12px', textAlign: 'center', fontWeight: 700 }}>10</td>
                        <td style={{ padding: '8px 12px', textAlign: 'center', color: 'var(--text-muted)' }}>-</td>
                        <td style={{ padding: '8px 12px', textAlign: 'center', fontWeight: 800, color: 'var(--header-sub-guinda)' }}>9.5</td>
                      </tr>
                      <tr style={{ borderBottom: '1px solid var(--border-color)' }}>
                        <td style={{ padding: '8px 12px', fontWeight: 600 }}>FRA-B1-02</td>
                        <td style={{ padding: '8px 12px' }}>Francés Básico 1</td>
                        <td style={{ padding: '8px 12px', textAlign: 'center', fontWeight: 700 }}>8</td>
                        <td style={{ padding: '8px 12px', textAlign: 'center', fontWeight: 700 }}>9</td>
                        <td style={{ padding: '8px 12px', textAlign: 'center', color: 'var(--text-muted)' }}>-</td>
                        <td style={{ padding: '8px 12px', textAlign: 'center', fontWeight: 800, color: 'var(--header-sub-guinda)' }}>8.5</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}

              {/* Constancias */}
              {(activeMenuAlumno === 'constancias' || activeMenuAdmin === 'constancias') && (
                <div style={{ backgroundColor: 'var(--bg-card)', padding: '1.5rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--header-title-color)', marginBottom: '0.5rem' }}>
                    Emisión de Constancias y Certificados de Nivel
                  </h3>
                  <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '1.25rem' }}>
                    Documentos con validez oficial para titulación en licenciaturas e ingenierías de la UPIICSA.
                  </p>
                  <div style={{ padding: '1.25rem', backgroundColor: 'var(--bg-alt)', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>Constancia de Acreditación de Idioma Inglés B2</div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '2px' }}>Folio Oficial: IPN-UPIICSA-CELEX-2025-0419 · Verificación QR activa</div>
                      </div>
                      <button onClick={() => showFeedback('Descargando constancia digital oficial en PDF...')} className="btn btn-primary btn-sm">
                        Descargar PDF
                      </button>
                    </div>
                  </div>
                </div>
              )}

            </main>
          </div>
        </div>

        {/* MODAL DE REVISIÓN DE EXPEDIENTE (LÁMINA 8) */}
        {selectedExpedienteReq && (
          <div className="modal-overlay" onClick={() => { setSelectedExpedienteReq(null); setShowCorrectionInput(false); }}>
            <div
              className="modal-content"
              style={{ maxWidth: '640px', backgroundColor: 'var(--bg-card)', borderRadius: '10px', padding: '2rem', border: '1px solid var(--border-color)', color: 'var(--text-main)' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.85rem' }}>
                <div>
                  <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--header-sub-oro)', textTransform: 'uppercase' }}>
                    Expediente Digital de Prerregistro
                  </div>
                  <h3 style={{ fontSize: '1.3rem', fontWeight: 800, color: 'var(--header-title-color)', margin: '2px 0 0 0' }}>
                    Folio: {selectedExpedienteReq.folio}
                  </h3>
                </div>
                <button
                  onClick={() => { setSelectedExpedienteReq(null); setShowCorrectionInput(false); }}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
                >
                  <X size={20} />
                </button>
              </div>

              {/* Datos del Solicitante */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', fontSize: '0.875rem' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', backgroundColor: 'var(--bg-alt)', padding: '1rem', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                  <div><strong>Aspirante:</strong> {selectedExpedienteReq.aspiranteNombre}</div>
                  <div><strong>Identificador:</strong> {selectedExpedienteReq.identificador}</div>
                  <div><strong>Correo:</strong> {selectedExpedienteReq.correo}</div>
                  <div><strong>Teléfono:</strong> {selectedExpedienteReq.telefono}</div>
                  <div><strong>Carrera UPIICSA:</strong> {selectedExpedienteReq.carrera}</div>
                  <div><strong>Tipo:</strong> {selectedExpedienteReq.tipoAspirante}</div>
                </div>

                {/* Datos del Curso */}
                <div style={{ padding: '0.75rem 1rem', border: '1px solid var(--border-color)', borderRadius: '6px', backgroundColor: 'var(--bg-card)' }}>
                  <div style={{ fontWeight: 700, color: 'var(--header-sub-guinda)', marginBottom: '0.35rem' }}>Curso Solicitado</div>
                  <div><strong>Idioma y Nivel:</strong> {selectedExpedienteReq.idioma} - {selectedExpedienteReq.nivel}</div>
                  <div><strong>Modalidad y Turno:</strong> {selectedExpedienteReq.modalidad} · {selectedExpedienteReq.horarioDeseado}</div>
                </div>

                {/* Datos del Pago Bancario */}
                <div style={{ padding: '0.75rem 1rem', border: '1px solid var(--border-color)', borderRadius: '6px', backgroundColor: 'var(--bg-card)' }}>
                  <div style={{ fontWeight: 700, color: 'var(--header-sub-guinda)', marginBottom: '0.35rem' }}>Comprobante Bancario BBVA</div>
                  <div><strong>Convenio CIE IPN:</strong> 1849201 · Concepto: CELEX UPIICSA</div>
                  <div><strong>Referencia de Depósito:</strong> {selectedExpedienteReq.numeroReferenciaPago || 'BBVA-0842-DEP-99'}</div>
                  <div><strong>Monto Abonado:</strong> ${selectedExpedienteReq.montoPago || 850}.00 MXN</div>
                  <div style={{ marginTop: '0.5rem', color: 'var(--color-success)', fontSize: '0.8rem', fontWeight: 600 }}>
                    [✓ Archivo adjunto: comprobante_deposito_bbva.pdf verificado]
                  </div>
                </div>

                {/* Campo para observación de corrección */}
                {showCorrectionInput && (
                  <div style={{ marginTop: '0.5rem' }}>
                    <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: 'var(--color-warning)', marginBottom: '0.35rem' }}>
                      Indica el motivo de la observación para el aspirante:
                    </label>
                    <textarea
                      value={motivoCorreccion}
                      onChange={(e) => setMotivoCorreccion(e.target.value)}
                      placeholder="Ejemplo: Comprobante ilegible, monto no coincide con la cuota oficial..."
                      style={{ width: '100%', minHeight: '70px', padding: '8px', fontSize: '0.85rem', borderRadius: '4px', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-alt)', color: 'var(--text-main)' }}
                    />
                  </div>
                )}

                {/* Acciones del Expediente */}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.65rem', marginTop: '1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
                  {showCorrectionInput ? (
                    <>
                      <button
                        onClick={() => setShowCorrectionInput(false)}
                        className="btn btn-secondary btn-sm"
                      >
                        Cancelar observación
                      </button>
                      <button
                        onClick={() => handleRequestCorrection(selectedExpedienteReq.id, motivoCorreccion)}
                        style={{ backgroundColor: 'var(--color-warning)', color: '#ffffff', border: 'none', padding: '0.5rem 1rem', borderRadius: '4px', fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer' }}
                      >
                        Enviar observación
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => setShowCorrectionInput(true)}
                        style={{ backgroundColor: 'var(--bg-alt)', color: 'var(--color-warning)', border: '1px solid var(--color-warning)', padding: '0.5rem 1rem', borderRadius: '4px', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer' }}
                      >
                        Solicitar corrección
                      </button>
                      <button
                        onClick={() => handleApproveRequest(selectedExpedienteReq.id)}
                        className="btn btn-primary"
                        style={{ padding: '0.5rem 1.25rem', fontSize: '0.85rem', borderRadius: '4px' }}
                      >
                        Validar y confirmar inscripción
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
};
