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
  Clock,
  BookOpen,
  Building2,
  Languages,
  Users,
  UserCog,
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
import { isSupabaseAuthMode } from '../../layer2_business/authModeConfig';
import { enrollmentService } from '../../layer2_business/enrollmentService';
import { notificationService } from '../../layer2_business/notificationService';
import { resolvePortalRoleFromSession } from '../../layer2_business/routeAuthorizationRules';
import { RemoteStudentPendingViews } from '../components/RemoteStudentPendingViews';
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
import { TeacherPortalView } from '../components/teacher/TeacherPortalView';
import type { TeacherPortalTab } from '../components/teacher/teacherUi';
import { CoordinationPortalView } from '../components/coordination/CoordinationPortalView';
import { isCoordinationTab, type CoordinationPortalTab } from '../components/coordination/coordinationTabs';
import { AdministrativePortalView } from '../components/administrative/AdministrativePortalView';
import {
  ADMINISTRATIVE_MODULES,
  isAdministrativeTab,
  type AdministrativePortalTab,
} from '../components/administrative/administrativeTabs';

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
  initialDocenteTab?: TeacherPortalTab;
  initialAdminTab?: AdministrativePortalTab | string;
  initialCoordTab?: CoordinationPortalTab | string;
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
  onOpenSaes: _onOpenSaes,
  onOpenLayerInspector: _onOpenLayerInspector,
  onLogout,
  defaultRole: _defaultRole,
  initialStudentTab,
  initialDocenteTab,
  initialAdminTab,
  initialCoordTab,
  onSubTabChange,
  isDemoMode: _isDemoMode = false
}) => {
  // 1. Rol activo derivado estrictamente de la sesión autenticada (sin simulador ni defaultRole externo)
  const resolvedRole = resolvePortalRoleFromSession(session);
  const selectedRole: SimulatedRole = resolvedRole ?? 'ALUMNO';

  // 2. Sub-pestañas por cada rol
  const [activeMenuAlumno, setActiveMenuAlumno] = useState<
    'inicio' | 'perfil' | 'oferta' | 'prerregistro' | 'solicitudes' | 'cursos' | 'horarios' | 'calificaciones' | 'historial' | 'constancias' | 'comprobantes' | 'notificaciones' | 'ayuda'
  >(initialStudentTab || 'inicio');

  const [focusedTrackingRequestId, setFocusedTrackingRequestId] = useState<string | null>(null);

  const isRemoteSession = isSupabaseAuthMode() || session.authMode === 'SUPABASE_AUTH';

  const pendingStudentRequestsCount = React.useMemo(() => {
    void requests;
    if (isRemoteSession || !session.isAuthenticated || !session.user || session.user.rol !== 'ALUMNO') {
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
  }, [isRemoteSession, session.isAuthenticated, session.user, requests]);

  React.useEffect(() => {
    if (initialStudentTab) {
      setActiveMenuAlumno(initialStudentTab);
    }
  }, [initialStudentTab]);

  const [activeMenuDocente, setActiveMenuDocente] = useState<TeacherPortalTab>(
    initialDocenteTab || 'inicio'
  );

  const [activeMenuAdmin, setActiveMenuAdmin] = useState<AdministrativePortalTab>(
    isAdministrativeTab(initialAdminTab) ? initialAdminTab : 'inicio'
  );

  const [activeMenuCoord, setActiveMenuCoord] = useState<CoordinationPortalTab>(() => {
    const initial = isCoordinationTab(initialCoordTab) ? initialCoordTab : 'inicio';
    if ((initial === 'usuarios' || initial === 'catalogos') && session.user?.rol !== 'ADMIN') {
      return 'inicio';
    }
    return initial;
  });

  React.useEffect(() => {
    if (initialDocenteTab) setActiveMenuDocente(initialDocenteTab);
  }, [initialDocenteTab]);

  React.useEffect(() => {
    if (isAdministrativeTab(initialAdminTab)) setActiveMenuAdmin(initialAdminTab);
  }, [initialAdminTab]);

  React.useEffect(() => {
    if (isCoordinationTab(initialCoordTab)) {
      if ((initialCoordTab === 'usuarios' || initialCoordTab === 'catalogos') && session.user?.rol !== 'ADMIN') {
        setActiveMenuCoord('inicio');
      } else {
        setActiveMenuCoord(initialCoordTab);
      }
    }
  }, [initialCoordTab, session.user?.rol]);

  const [actionSuccessMsg, setActionSuccessMsg] = useState<string | null>(null);

  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState<number>(() =>
    isRemoteSession ? 0 : notificationService.getNotificationsForCurrentUser().summary.unread
  );
  const [studentMobileMenuOpen, setStudentMobileMenuOpen] = useState<boolean>(false);

  useEffect(() => {
    if (isRemoteSession) {
      setUnreadNotificationsCount(0);
      return;
    }
    const refreshUnread = () => {
      setUnreadNotificationsCount(notificationService.getNotificationsForCurrentUser().summary.unread);
    };
    refreshUnread();
    const unsub = notificationService.subscribe(refreshUnread);
    return () => unsub();
  }, [isRemoteSession, session.user?.id, session.user?.identificador]);

  const showFeedback = (msg: string) => {
    setActionSuccessMsg(msg);
    setTimeout(() => setActionSuccessMsg(null), 3500);
  };

  // Guarda fail-closed: jamás renderizar portales ni identidades sintéticas sin sesión válida
  if (!session.isAuthenticated || !session.user || !resolvedRole) {
    return (
      <div style={{ maxWidth: '560px', margin: '3rem auto', padding: '2rem', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '10px', textAlign: 'center' }}>
        <h2 style={{ margin: '0 0 0.75rem', color: 'var(--header-title-color)' }}>Autenticación requerida</h2>
        <p style={{ color: 'var(--text-secondary)', marginBottom: '1.25rem' }}>
          Inicia sesión con tus credenciales individuales para acceder a tu portal institucional.
        </p>
      </div>
    );
  }

  // Datos exclusivos del usuario autenticado (sin identidades sintéticas de respaldo)
  const userDisplayName = session.user.nombre;
  const userIdentifier = session.user.identificador;

  const userRoleTitle = (
    selectedRole === 'ALUMNO' ? 'Portal del alumno' :
    selectedRole === 'DOCENTE' ? 'Portal docente' :
    selectedRole === 'ADMINISTRATIVO' ? 'Portal administrativo' :
    session.user.rol === 'ADMIN' ? 'Administración del sistema' :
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

  const docenteMenuItems: Array<{ id: TeacherPortalTab; label: string; icon: React.ComponentType<{ size?: number; color?: string }> }> = [
    { id: 'inicio', label: 'Inicio', icon: User },
    { id: 'perfil', label: 'Mi perfil', icon: User },
    { id: 'grupos', label: 'Mis grupos', icon: Users },
    { id: 'alumnos', label: 'Alumnos inscritos', icon: Users },
    { id: 'asistencias', label: 'Control de asistencia', icon: Calendar },
    { id: 'evaluaciones', label: 'Evaluaciones MT/FN', icon: CheckCircle2 },
    { id: 'horarios', label: 'Mis horarios', icon: Clock },
    { id: 'historial', label: 'Historial de grupos', icon: BookOpen },
    { id: 'notificaciones', label: 'Notificaciones', icon: Bell },
    { id: 'ayuda', label: 'Ayuda y soporte', icon: ShieldCheck }
  ];

  const coordMenuItems: Array<{ id: CoordinationPortalTab; label: string; icon: React.ComponentType<{ size?: number; color?: string }> }> = [
    { id: 'inicio', label: 'Inicio', icon: User },
    { id: 'perfil', label: 'Mi perfil', icon: User },
    ...(session.user.rol === 'ADMIN'
      ? [
          { id: 'usuarios' as CoordinationPortalTab, label: 'Gestión de usuarios', icon: UserCog },
          { id: 'catalogos' as CoordinationPortalTab, label: 'Catálogos institucionales', icon: Building2 },
        ]
      : []),
    { id: 'idiomas', label: 'Catálogo de idiomas', icon: Languages },
    { id: 'docentes', label: 'Docentes', icon: Users },
    { id: 'grupos', label: 'Grupos y cursos', icon: BookOpen },
    { id: 'asignaciones', label: 'Asignación docente', icon: ShieldCheck },
    { id: 'horarios', label: 'Planeación de horarios', icon: Clock },
    { id: 'empalmes', label: 'Empalmes', icon: AlertTriangle },
    { id: 'alumnos', label: 'Alumnos inscritos', icon: Users },
    { id: 'asistencias', label: 'Supervisión de asistencias', icon: Calendar },
    { id: 'evaluaciones', label: 'Supervisión de evaluaciones', icon: CheckCircle2 },
    { id: 'reportes', label: 'Reportes', icon: FileText },
    { id: 'notificaciones', label: 'Notificaciones', icon: Bell },
    { id: 'ayuda', label: 'Ayuda y soporte', icon: ShieldCheck }
  ];

  return (
    <div
      className={`portal-page-wrapper${(selectedRole === 'ALUMNO' || selectedRole === 'DOCENTE' || selectedRole === 'COORDINADOR') ? ' portal-student-mobile-full' : ''}`}
      style={{
        backgroundColor: 'var(--bg-main)',
        minHeight: '100vh',
        color: 'var(--text-main)'
      }}
    >
      <div className="container">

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

        {/* ESTRUCTURA PRINCIPAL DEL PORTAL INSTITUCIONAL */}
        <div className="portal-shell">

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
              {/* Botón colapsable para móviles en Portal del Alumno y Portal Docente */}
              {(selectedRole === 'ALUMNO' || selectedRole === 'DOCENTE' || selectedRole === 'COORDINADOR') && (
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
                        {selectedRole === 'DOCENTE'
                          ? 'Menú del docente'
                          : selectedRole === 'COORDINADOR'
                          ? session.user.rol === 'ADMIN'
                            ? 'Menú de administración'
                            : 'Menú de coordinación'
                          : 'Menú del alumno'}
                      </span>
                      <span style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--nav-active-color)' }}>
                        Apartado: {
                          selectedRole === 'DOCENTE'
                            ? docenteMenuItems.find(i => i.id === activeMenuDocente)?.label || 'Inicio'
                            : selectedRole === 'COORDINADOR'
                            ? coordMenuItems.find(i => i.id === activeMenuCoord)?.label || 'Inicio'
                            : alumnoMenuGroups.flatMap(g => g.items).find(i => i.id === activeMenuAlumno)?.label || 'Inicio'
                        }
                      </span>
                    </span>
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexShrink: 0 }}>
                    {selectedRole === 'ALUMNO' && unreadNotificationsCount > 0 && (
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
                  selectedRole !== 'ALUMNO' && selectedRole !== 'DOCENTE' && selectedRole !== 'COORDINADOR'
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
                    {selectedRole === 'ALUMNO'
                      ? 'Alumno'
                      : selectedRole === 'DOCENTE'
                      ? 'Docente'
                      : selectedRole === 'ADMINISTRATIVO'
                      ? 'Administrativo'
                      : session.user.rol === 'ADMIN'
                      ? 'Administrador'
                      : 'Coordinador'}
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
                  {docenteMenuItems.map(item => (
                    <button
                      key={item.id}
                      onClick={() => {
                        setActiveMenuDocente(item.id);
                        setStudentMobileMenuOpen(false);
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
                  {ADMINISTRATIVE_MODULES.map(item => {
                    const isActive = activeMenuAdmin === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveMenuAdmin(item.id);
                          setStudentMobileMenuOpen(false);
                          onSubTabChange?.('ADMINISTRATIVO', item.id);
                        }}
                        style={{
                          textAlign: 'left',
                          padding: '0.46rem 0.7rem',
                          borderRadius: '6px',
                          border: 'none',
                          backgroundColor: isActive ? 'var(--portal-icon-bg)' : 'transparent',
                          color: isActive
                            ? 'var(--nav-active-color)'
                            : item.implemented
                            ? 'var(--text-secondary)'
                            : 'var(--text-muted)',
                          fontWeight: isActive ? 700 : item.implemented ? 500 : 400,
                          cursor: 'pointer',
                          fontSize: '0.82rem',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '0.4rem'
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', minWidth: 0 }}>
                          <FileText size={14} color={isActive ? 'var(--nav-active-color)' : 'var(--text-muted)'} style={{ flexShrink: 0 }} />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {item.shortLabel}
                          </span>
                        </span>
                        {!item.implemented && (
                          <span
                            style={{
                              fontSize: '0.64rem',
                              padding: '1px 5px',
                              borderRadius: '999px',
                              border: '1px solid var(--border-color)',
                              color: item.institutionalDependency ? 'var(--color-warning)' : 'var(--text-muted)',
                              flexShrink: 0,
                            }}
                          >
                            {item.institutionalDependency ? 'Dep.' : 'Próx.'}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                  {coordMenuItems.map(item => (
                    <button
                      key={item.id}
                      onClick={() => {
                        setActiveMenuCoord(item.id);
                        setStudentMobileMenuOpen(false);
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
                    if (selectedRole === 'ALUMNO') {
                      setActiveMenuAlumno('inicio');
                      onSubTabChange?.('ALUMNO', 'inicio');
                    } else if (selectedRole === 'DOCENTE') {
                      setActiveMenuDocente('inicio');
                      onSubTabChange?.('DOCENTE', 'inicio');
                    } else if (selectedRole === 'ADMINISTRATIVO') {
                      setActiveMenuAdmin('inicio');
                      onSubTabChange?.('ADMINISTRATIVO', 'inicio');
                    } else {
                      setActiveMenuCoord('inicio');
                      onSubTabChange?.('COORDINADOR', 'inicio');
                    }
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
                        : (selectedRole === 'DOCENTE'
                            ? (docenteMenuItems.find(i => i.id === activeMenuDocente)?.label || activeMenuDocente)
                            : selectedRole === 'ADMINISTRATIVO'
                            ? activeMenuAdmin
                            : (coordMenuItems.find(i => i.id === activeMenuCoord)?.label || activeMenuCoord))
                      )}
                </span>
              </div>

              {/* ========================================================================= */}
              {/* PORTAL DEL ALUMNO EN MODO REMOTO (SUPABASE_AUTH — CERO DATOS SIMULADOS)   */}
              {/* ========================================================================= */}
              {selectedRole === 'ALUMNO' && isRemoteSession && (
                <RemoteStudentPendingViews
                  session={session}
                  activeTab={activeMenuAlumno}
                  onNavigate={(tab) => {
                    setActiveMenuAlumno(tab);
                    setStudentMobileMenuOpen(false);
                    onSubTabChange?.('ALUMNO', tab);
                  }}
                />
              )}

              {/* ========================================================================= */}
              {/* VISTA: MIS SOLICITUDES (PORTAL DEL ALUMNO — DEMO_ISOLATED)                */}
              {/* ========================================================================= */}
              {selectedRole === 'ALUMNO' && !isRemoteSession && activeMenuAlumno === 'solicitudes' && (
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
              {selectedRole === 'ALUMNO' && !isRemoteSession && activeMenuAlumno === 'comprobantes' && (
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
              {selectedRole === 'ALUMNO' && !isRemoteSession && activeMenuAlumno === 'historial' && (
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
              {selectedRole === 'ALUMNO' && !isRemoteSession && activeMenuAlumno === 'ayuda' && (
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
              {selectedRole === 'ALUMNO' && !isRemoteSession && activeMenuAlumno === 'calificaciones' && (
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
              {selectedRole === 'ALUMNO' && !isRemoteSession && activeMenuAlumno === 'horarios' && (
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
              {selectedRole === 'ALUMNO' && !isRemoteSession && activeMenuAlumno === 'cursos' && (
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
              {selectedRole === 'ALUMNO' && !isRemoteSession && activeMenuAlumno === 'prerregistro' && (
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
              {selectedRole === 'ALUMNO' && !isRemoteSession && activeMenuAlumno === 'oferta' && (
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
              {selectedRole === 'ALUMNO' && !isRemoteSession && activeMenuAlumno === 'notificaciones' && (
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
              {selectedRole === 'ALUMNO' && !isRemoteSession && activeMenuAlumno === 'perfil' && (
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
              {selectedRole === 'ALUMNO' && !isRemoteSession && activeMenuAlumno === 'inicio' && (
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
              {/* PORTAL DOCENTE UNIFICADO (FASE D)                                         */}
              {/* ========================================================================= */}
              {selectedRole === 'DOCENTE' && (
                <TeacherPortalView
                  session={session}
                  activeTab={activeMenuDocente}
                  onNavigate={(tab) => {
                    setActiveMenuDocente(tab);
                    onSubTabChange?.('DOCENTE', tab);
                  }}
                  onRefreshData={onRefreshData}
                />
              )}

              {/* ========================================================================= */}
              {/* 3. PORTAL ADMINISTRATIVO MODULAR (FASES F.3 + F.4 — DEMO_ISOLATED)        */}
              {/* ========================================================================= */}
              {selectedRole === 'ADMINISTRATIVO' && (
                <AdministrativePortalView
                  session={session}
                  activeTab={activeMenuAdmin}
                  onNavigate={(tab) => {
                    setActiveMenuAdmin(tab);
                    setStudentMobileMenuOpen(false);
                    onSubTabChange?.('ADMINISTRATIVO', tab);
                  }}
                  onRefreshData={onRefreshData}
                />
              )}

              {/* ========================================================================= */}
              {/* 4. PORTAL DE COORDINACIÓN INTEGRAL (FASE E — DEMO_ISOLATED)               */}
              {/* ========================================================================= */}
              {selectedRole === 'COORDINADOR' && (
                <CoordinationPortalView
                  session={session}
                  activeTab={activeMenuCoord}
                  onNavigate={(tab) => {
                    setActiveMenuCoord(tab);
                    onSubTabChange?.('COORDINADOR', tab);
                  }}
                  onRefreshData={onRefreshData}
                />
              )}



              {/* Constancias (Alumno únicamente; Administrativo usa módulo 10 en AdministrativePortalView) */}
              {selectedRole === 'ALUMNO' && !isRemoteSession && activeMenuAlumno === 'constancias' && (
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

      </div>
    </div>
  );
};
