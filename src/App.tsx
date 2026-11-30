import { useState, useEffect } from 'react';
import { Navbar } from './layer1_presentation/components/Navbar';
import { Footer } from './layer1_presentation/components/Footer';
import { HomePage } from './layer1_presentation/pages/HomePage';
import { StudentDashboard } from './layer1_presentation/pages/StudentDashboard';
import { AdminDashboard } from './layer1_presentation/pages/AdminDashboard';
import { TeacherDashboard } from './layer1_presentation/pages/TeacherDashboard';
import { SaesPortalView } from './layer1_presentation/pages/SaesPortalView';
import { UnifiedPortalsView } from './layer1_presentation/pages/UnifiedPortalsView';
import { CalendarPage } from './layer1_presentation/pages/CalendarPage';
import { AuthModal } from './layer1_presentation/components/AuthModal';
import { ActivityDetailModal } from './layer1_presentation/components/ActivityDetailModal';
import { PreRegistrationModal } from './layer1_presentation/components/PreRegistrationModal';
import { EnrollmentReceiptModal } from './layer1_presentation/components/EnrollmentReceiptModal';
import { LayerInspectorModal } from './layer1_presentation/components/LayerInspectorModal';
import { AcademicCalendarModal } from './layer1_presentation/components/AcademicCalendarModal';
import { UserManualModal } from './layer1_presentation/components/UserManualModal';
import { PrivacyPolicyModal } from './layer1_presentation/components/PrivacyPolicyModal';
import { AnnouncementsSection } from './layer1_presentation/components/AnnouncementsSection';
import { WeeklyScheduleView } from './layer1_presentation/components/WeeklyScheduleView';

import { authService } from './layer2_business/authService';
import { activityService } from './layer2_business/activityService';
import { announcementService } from './layer2_business/announcementService';
import { dbRepository } from './layer3_data/dbRepository';
import type { 
  AuthSession, 
  CelexCourse, 
  Enrollment, 
  Announcement, 
  Teacher, 
  Student, 
  PreRegistrationRequest 
} from './types';

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('sisae_theme');
      if (saved) return saved === 'dark';
      return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });
  const [session, setSession] = useState<AuthSession>(authService.getSession());
  const [activeTab, setActiveTab] = useState<string>('inicio');

  // Datos reactivos de Capa 3 (Repositorio)
  const [activities, setActivities] = useState<CelexCourse[]>(activityService.getAllActivities());
  const [teachers, setTeachers] = useState<Teacher[]>(dbRepository.getTeachers());
  const [students, setStudents] = useState<Student[]>(dbRepository.getStudents());
  const [enrollments, setEnrollments] = useState<Enrollment[]>(dbRepository.getEnrollments());
  const [announcements, setAnnouncements] = useState<Announcement[]>(announcementService.getAllAnnouncements());
  const [requests, setRequests] = useState<PreRegistrationRequest[]>(dbRepository.getRequests());

  // Estados de Modales
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isPreRegisterModalOpen, setIsPreRegisterModalOpen] = useState(false);
  const [isLayerInspectorOpen, setIsLayerInspectorOpen] = useState(false);
  const [isCalendarModalOpen, setIsCalendarModalOpen] = useState(false);
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [isPrivacyModalOpen, setIsPrivacyModalOpen] = useState(false);
  const [selectedActivity, setSelectedActivity] = useState<CelexCourse | null>(null);
  const [receiptEnrollment, setReceiptEnrollment] = useState<Enrollment | null>(null);
  const [portalInitialSubTab, setPortalInitialSubTab] = useState<string | undefined>(undefined);

  // Protección de rutas: impide el acceso a portales y paneles privados sin sesión activa
  useEffect(() => {
    const protectedTabs = ['alumno', 'portales', 'admin', 'docente', 'administrativo', 'coordinador', 'saes'];
    if (protectedTabs.includes(activeTab) && !session.isAuthenticated) {
      setActiveTab('inicio');
      setIsAuthModalOpen(true);
    }
  }, [activeTab, session.isAuthenticated]);

  // Subscripciones a servicios y sincronización de URL celex
  useEffect(() => {
    // Sincronizar ruta inicial si contiene /celex/ o hash
    const path = window.location.pathname.toLowerCase();
    const hash = window.location.hash.toLowerCase().replace('#', '');
    
    if (hash === 'alumno' || path.endsWith('/alumno')) {
      setActiveTab('alumno');
    } else if (hash === 'saes' || path.endsWith('/saes')) {
      setActiveTab('saes');
    } else if (hash === 'portales' || path.endsWith('/portales')) {
      setActiveTab('portales');
    } else if (hash === 'administrativo' || path.endsWith('/administrativo')) {
      setActiveTab('administrativo');
    } else if (hash === 'coordinador' || path.endsWith('/coordinador')) {
      setActiveTab('coordinador');
    } else if (hash === 'docente' || path.endsWith('/docente')) {
      setActiveTab('docente');
    } else if (hash === 'admin' || path.endsWith('/admin')) {
      setActiveTab('admin');
    } else if (hash === 'horarios' || path.endsWith('/horarios')) {
      setActiveTab('horarios');
    } else if (hash === 'convocatorias' || path.endsWith('/convocatorias')) {
      setActiveTab('convocatorias');
    } else if (hash === 'registro' || path.endsWith('/registro')) {
      setIsPreRegisterModalOpen(true);
    }

    const unsubAuth = authService.subscribe(setSession);
    const unsubDb = dbRepository.subscribe(() => {
      setActivities(activityService.getAllActivities());
      setTeachers(dbRepository.getTeachers());
      setStudents(dbRepository.getStudents());
      setEnrollments(dbRepository.getEnrollments());
      setAnnouncements(announcementService.getAllAnnouncements());
      setRequests(dbRepository.getRequests());
    });

    const handlePopState = () => {
      const h = window.location.hash.toLowerCase().replace('#', '');
      if (h) setActiveTab(h);
    };
    window.addEventListener('popstate', handlePopState);

    return () => {
      unsubAuth();
      unsubDb();
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  // Sincronización de clase en <html> y <body> para Modo Oscuro sin parpadeos
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark-theme');
      document.body.classList.add('dark-theme');
      try {
        localStorage.setItem('sisae_theme', 'dark');
      } catch {
        // Ignorar restricciones en sandbox
      }
    } else {
      document.documentElement.classList.remove('dark-theme');
      document.body.classList.remove('dark-theme');
      try {
        localStorage.setItem('sisae_theme', 'light');
      } catch {
        // Ignorar restricciones en sandbox
      }
    }
  }, [darkMode]);

  const refreshData = () => {
    setActivities(activityService.getAllActivities());
    setTeachers(dbRepository.getTeachers());
    setStudents(dbRepository.getStudents());
    setEnrollments(dbRepository.getEnrollments());
    setAnnouncements(announcementService.getAllAnnouncements());
    setRequests(dbRepository.getRequests());
  };

  // Manejo de Pre-registro directo desde catálogo
  const handleStartPreRegister = (course?: CelexCourse) => {
    setSelectedActivity(course || null);
    setIsPreRegisterModalOpen(true);
  };

  const handleLogout = () => {
    authService.logout();
    setActiveTab('inicio');
    setPortalInitialSubTab(undefined);
  };

  const handleOpenProfile = () => {
    if (!session.isAuthenticated) {
      setIsAuthModalOpen(true);
      return;
    }
    setPortalInitialSubTab('perfil');
    setActiveTab('portales');
  };

  const handleQuickDemoStudent = () => {
    authService.quickDemoLogin('ALUMNO_INTERNO');
    setActiveTab('alumno');
  };

  const handleQuickDemoExterno = () => {
    authService.quickDemoLogin('ALUMNO_EXTERNO');
    setActiveTab('alumno');
  };

  const handleQuickDemoAdmin = () => {
    authService.quickDemoLogin('ADMIN');
    setActiveTab('admin');
  };

  // IDs de actividades en las que el usuario actual está inscrito
  const myEnrolledIds = session.user?.rol === 'ALUMNO'
    ? enrollments
        .filter(e => e.alumnoBoleta === session.user?.identificador && e.estado !== 'CANCELADO')
        .map(e => e.actividadId)
    : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      {/* Barra de Navegación Institucional */}
      <Navbar
        session={session}
        darkMode={darkMode}
        setDarkMode={setDarkMode}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenAuth={() => setIsAuthModalOpen(true)}
        onOpenPreRegister={() => handleStartPreRegister()}
        onOpenCalendar={() => setIsCalendarModalOpen(true)}
        onOpenProfile={handleOpenProfile}
        onLogout={handleLogout}
      />

      {/* Franja Institucional de Avisos Académicos Vigentes (Conforme a Propuesta SISAE) */}
      <div 
        onClick={() => {
          if (activeTab !== 'inicio') setActiveTab('inicio');
          setTimeout(() => {
            document.getElementById('convocatorias')?.scrollIntoView({ behavior: 'smooth' });
          }, 120);
        }}
        style={{
          backgroundColor: 'var(--ipn-guinda)',
          color: '#ffffff',
          padding: '0.35rem 0.75rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '0.4rem',
          fontSize: 'clamp(0.72rem, 2vw, 0.85rem)',
          cursor: 'pointer',
          borderBottom: '1px solid var(--ipn-guinda-dark)',
          zIndex: 40,
          textAlign: 'center'
        }}
        title="Consultar convocatorias oficiales y fechas del semestre 2026-2"
      >
        <span>Consulta las convocatorias y fechas del periodo escolar vigente</span>
        <span style={{ fontSize: '0.8rem', opacity: 0.85 }}>↓</span>
      </div>

      {/* Contenido Principal según la pestaña activa */}
      <main style={{ flexGrow: 1 }}>
        {activeTab === 'inicio' && (
          <HomePage
            session={session}
            activities={activities}
            announcements={announcements}
            totalRequests={requests.length}
            onViewActivityDetails={(act) => setSelectedActivity(act)}
            onEnrollDirectly={(act) => handleStartPreRegister(act)}
            onOpenPreRegister={() => handleStartPreRegister()}
            onOpenPortales={() => setActiveTab('portales')}
            onSelectRolePortal={(role) => {
              if (role === 'ADMINISTRATIVO') setActiveTab('administrativo');
              else if (role === 'COORDINADOR') setActiveTab('coordinador');
              else if (role === 'DOCENTE') setActiveTab('docente');
              else setActiveTab('portales');
            }}
            onOpenAuth={() => setIsAuthModalOpen(true)}
            onOpenCalendar={() => setIsCalendarModalOpen(true)}
            onOpenManual={() => setIsManualModalOpen(true)}
            onQuickDemoStudent={handleQuickDemoStudent}
            onQuickDemoExterno={handleQuickDemoExterno}
            onQuickDemoAdmin={handleQuickDemoAdmin}
            enrolledActivityIds={myEnrolledIds}
          />
        )}

        {activeTab === 'convocatorias' && (
          <div style={{ padding: '2rem 0' }}>
            <AnnouncementsSection announcements={announcements} />
          </div>
        )}

        {activeTab === 'horarios' && (
          <div style={{ padding: '3rem 0' }}>
            <div className="container">
              <div style={{ marginBottom: '2rem' }}>
                <h1 style={{ fontSize: '2rem', fontWeight: 800 }}>Horario Oficial de Lenguas Extranjeras (CELEX)</h1>
                <p style={{ color: 'var(--text-secondary)' }}>
                  Consulta los salones en el Edificio CELEX, laboratorios de cómputo y horarios para el semestre 2026-2 en la UPIICSA.
                </p>
              </div>
              <WeeklyScheduleView
                activities={activities}
                onSelectActivity={(act) => setSelectedActivity(act)}
              />
            </div>
          </div>
        )}

        {activeTab === 'alumno' && (
          <StudentDashboard
            session={session}
            activities={activities}
            enrollments={enrollments}
            onViewActivityDetails={(act) => setSelectedActivity(act)}
            onRefreshData={refreshData}
            onOpenPreRegister={() => handleStartPreRegister()}
            onOpenSaes={() => setActiveTab('saes')}
          />
        )}

        {activeTab === 'saes' && (
          <SaesPortalView
            session={session}
            enrollments={enrollments}
            students={students}
            onBackToSisae={() => setActiveTab('alumno')}
            onSelectCourseDetails={(courseId) => {
              const act = activities.find(a => a.id === courseId);
              if (act) setSelectedActivity(act);
            }}
          />
        )}

        {activeTab === 'calendario' && (
          <CalendarPage
            onBack={() => setActiveTab('inicio')}
            onOpenPreRegister={() => handleStartPreRegister()}
          />
        )}

        {activeTab === 'docente' && (
          <TeacherDashboard
            session={session}
            activities={activities}
            enrollments={enrollments}
            onRefreshData={refreshData}
          />
        )}

        {activeTab === 'admin' && (
          <AdminDashboard
            activities={activities}
            teachers={teachers}
            students={students}
            enrollments={enrollments}
            announcements={announcements}
            onRefreshData={refreshData}
            onOpenLayerInspector={() => setIsLayerInspectorOpen(true)}
          />
        )}

        {(activeTab === 'portales' || activeTab === 'administrativo' || activeTab === 'coordinador') && (
          <UnifiedPortalsView
            session={session}
            activities={activities}
            teachers={teachers}
            students={students}
            enrollments={enrollments}
            announcements={announcements}
            requests={requests}
            onRefreshData={refreshData}
            onOpenPreRegister={(course) => handleStartPreRegister(course)}
            onOpenSaes={() => setActiveTab('saes')}
            onOpenLayerInspector={() => setIsLayerInspectorOpen(true)}
            onLogout={handleLogout}
            initialStudentTab={portalInitialSubTab as any}
            defaultRole={
              activeTab === 'administrativo' 
                ? 'ADMINISTRATIVO' 
                : (activeTab === 'coordinador' ? 'COORDINADOR' : undefined)
            }
          />
        )}
      </main>

      {/* Pie de Página Institucional */}
      <Footer
        onOpenPrivacy={() => setIsPrivacyModalOpen(true)}
        onOpenManual={() => setIsManualModalOpen(true)}
        onOpenCalendar={() => setIsCalendarModalOpen(true)}
        onOpenLayerInspector={() => setIsLayerInspectorOpen(true)}
      />

      {/* MODAL DE CALENDARIO ESCOLAR OFICIAL */}
      <AcademicCalendarModal
        isOpen={isCalendarModalOpen}
        onClose={() => setIsCalendarModalOpen(false)}
      />

      {/* MODAL DE MANUAL DE USUARIO Y GUÍA DE TRÁMITES */}
      <UserManualModal
        isOpen={isManualModalOpen}
        onClose={() => setIsManualModalOpen(false)}
      />

      {/* MODAL DE AVISO DE PRIVACIDAD INTEGRAL IPN */}
      <PrivacyPolicyModal
        isOpen={isPrivacyModalOpen}
        onClose={() => setIsPrivacyModalOpen(false)}
      />

      {/* MODAL DE AUTENTICACIÓN Y REGISTRO (UN SOLO PUNTO DE ENTRADA INTELIGENTE) */}
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        onSuccess={() => {
          const sess = authService.getSession();
          // Redirección inteligente al portal correspondiente según el rol identificado
          if (sess.user?.rol === 'COORDINADOR' || sess.user?.rol === 'ADMIN') {
            setActiveTab('portales');
          } else if (sess.user?.rol === 'ADMINISTRATIVO') {
            setActiveTab('portales');
          } else if (sess.user?.rol === 'DOCENTE') {
            setActiveTab('portales');
          } else if (sess.user?.rol === 'ALUMNO') {
            setActiveTab('portales');
          }
        }}
      />

      {/* MODAL DE PRE-REGISTRO EN LÍNEA (4 PASOS CON VALIDACIÓN BANCARIA) */}
      <PreRegistrationModal
        isOpen={isPreRegisterModalOpen}
        onClose={() => setIsPreRegisterModalOpen(false)}
        preSelectedCourse={selectedActivity}
        courses={activities}
        session={session}
        onSuccess={() => {
          refreshData();
          if (session.isAuthenticated) {
            setActiveTab('alumno');
          }
        }}
      />

      {/* MODAL DE DETALLES DEL CURSO DE IDIOMA */}
      <ActivityDetailModal
        activity={selectedActivity}
        session={session}
        isEnrolled={selectedActivity ? myEnrolledIds.includes(selectedActivity.id) : false}
        onClose={() => setSelectedActivity(null)}
        onStartPreRegister={(course) => handleStartPreRegister(course)}
        onOpenAuth={() => {
          setSelectedActivity(null);
          setIsAuthModalOpen(true);
        }}
      />

      {/* MODAL DE FICHA OFICIAL CON CÓDIGO QR */}
      <EnrollmentReceiptModal
        enrollment={receiptEnrollment}
        onClose={() => setReceiptEnrollment(null)}
      />

      {/* MODAL INSPECTOR DE ARQUITECTURA SISAE Y ESTÁNDARES UDI */}
      <LayerInspectorModal
        isOpen={isLayerInspectorOpen}
        onClose={() => setIsLayerInspectorOpen(false)}
      />
    </div>
  );
}
