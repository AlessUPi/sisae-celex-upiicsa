import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { AuthConfigInput } from '../../layer2_business/auth/authContracts';
import {
  getConfiguredAuthMode,
  setAuthConfigInputOverrideForTests,
} from '../../layer2_business/authModeConfig';
import { authService } from '../../layer2_business/authService';
import { loginWithIndividualTestCredential } from '../helpers/testAuthHelper';
import { dbRepository, ModeBlockedRepositoryError } from '../../layer3_data/dbRepository';
import {
  isDisallowedExternalQrUrl,
  resolveReceiptQrDisplay,
} from '../../layer2_business/qrContainment';
import { enrollmentService } from '../../layer2_business/enrollmentService';
import { adminPortalService } from '../../layer2_business/adminPortalService';
import type { Enrollment, PreRegistrationRequest } from '../../types';

const DEMO_INPUT: AuthConfigInput = {
  rawMode: 'DEMO_ISOLATED',
  rawSupabaseUrl: undefined,
  rawSupabaseKey: undefined,
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
};

const SUPABASE_INPUT: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'http://127.0.0.1:54321',
  rawSupabaseKey: 'sb_publishable_synthetic_sandbox_test_key_003',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
};

const CONFIG_ERROR_INPUT: AuthConfigInput = {
  rawMode: 'TYPO_MODE',
  rawSupabaseUrl: undefined,
  rawSupabaseKey: undefined,
  isBuildCommand: true,
  prod: true,
  dev: false,
  viteMode: 'production',
  nodeEnv: 'production',
};

function installMockLocalStorage(): Map<string, string> {
  const backing = new Map<string, string>();
  const mockStorage = {
    get length() {
      return backing.size;
    },
    clear: () => backing.clear(),
    getItem: (k: string) => (backing.has(k) ? backing.get(k)! : null),
    key: (idx: number) => Array.from(backing.keys())[idx] ?? null,
    removeItem: (k: string) => {
      backing.delete(k);
    },
    setItem: (k: string, v: string) => {
      backing.set(k, String(v));
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  return backing;
}

describe('B.3.3 — Separación estricta de modos y barreras de repositorio', () => {
  beforeEach(() => {
    installMockLocalStorage();
    setAuthConfigInputOverrideForTests(DEMO_INPUT);
  });

  afterEach(() => {
    setAuthConfigInputOverrideForTests(null);
  });

  it('[B3-UT-18] En SUPABASE_AUTH se bloquea autenticación simulada y contraseñas genéricas sin fallback a demo', () => {
    setAuthConfigInputOverrideForTests(SUPABASE_INPUT);
    expect(getConfiguredAuthMode()).toBe('SUPABASE_AUTH');

    const coordAttempt = authService.login('coordinador', 'admin123');
    expect(coordAttempt.success).toBe(false);
    expect(authService.getSession().isAuthenticated).toBe(false);

    const studentAttempt = authService.login('2023600123');
    expect(studentAttempt.success).toBe(false);
    expect(authService.getSession().isAuthenticated).toBe(false);

    authService.quickDemoLogin('ALUMNO');
    expect(authService.getSession().isAuthenticated).toBe(false);

    const regAttempt = authService.registerStudent({
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026609999',
      rfc: 'TEST990101XX1',
      nombreCompleto: 'Usuario Sintético',
      correo: 'sintetico@example.test',
      telefono: '5500000000',
      carrera: 'Ingeniería en Informática',
      semestre: 4,
      turno: 'Matutino',
    });
    expect(regAttempt.success).toBe(false);
  });

  it('[B3-UT-19] En CONFIG_ERROR no se autentica ningún usuario ni se revelan secretos', () => {
    setAuthConfigInputOverrideForTests(CONFIG_ERROR_INPUT);
    expect(getConfiguredAuthMode()).toBeNull();

    const attempt = authService.login('coordinador', 'admin123');
    expect(attempt.success).toBe(false);
    expect(authService.getSession().isAuthenticated).toBe(false);
    expect(attempt.message).not.toContain('sb_secret');
    expect(attempt.message).not.toContain('service_role');
  });

  it('[B3-UT-20] Repositorio heredado dbRepository queda bloqueado en SUPABASE_AUTH y CONFIG_ERROR sin fallback a seeds', async () => {
    for (const input of [SUPABASE_INPUT, CONFIG_ERROR_INPUT]) {
      setAuthConfigInputOverrideForTests(input);

      expect(dbRepository.getStudents()).toEqual([]);
      expect(dbRepository.getTeachers()).toEqual([]);
      expect(dbRepository.getActivities()).toEqual([]);
      expect(dbRepository.getRequests()).toEqual([]);
      expect(dbRepository.getEnrollments()).toEqual([]);
      expect(dbRepository.getAnnouncements()).toEqual([]);
      expect(dbRepository.getAuditLogs()).toEqual([]);
      expect(dbRepository.getSupportTickets()).toEqual([]);

      await expect(dbRepository.syncFromSupabase()).rejects.toBeInstanceOf(ModeBlockedRepositoryError);
      expect(() =>
        dbRepository.addAuditLog({
          usuario: 'Test',
          rol: 'ALUMNO',
          accion: 'TEST',
          ipOrigen: '127.0.0.1',
          detalles: 'Test',
          modulo: 'CELEX',
          nivelSeguridad: 'INFO',
        })
      ).toThrow(ModeBlockedRepositoryError);
    }
  });

  it('[B3-UT-21] En DEMO_ISOLATED se preservan funcionalidades locales y el registro histórico de soporte intacto', async () => {
    const store = installMockLocalStorage();
    const preservedSupport = JSON.stringify([
      {
        id: 'sop-hist-1',
        folio: 'SISAE-SOP-2026-491373',
        studentId: 'alu-hist',
        category: 'OTRO',
        subject: 'Reporte preservado',
        description: 'Registro histórico',
        status: 'REGISTRADA',
      },
    ]);
    store.set('sisae_celex_soporte_v1', preservedSupport);
    setAuthConfigInputOverrideForTests(DEMO_INPUT);

    await expect(dbRepository.syncFromSupabase()).resolves.toBeUndefined();
    dbRepository.initDatabase(true);

    expect(dbRepository.getActivities().length).toBeGreaterThan(0);
    expect(store.get('sisae_celex_soporte_v1')).toBe(preservedSupport);
    expect(dbRepository.getSupportTickets()[0]?.folio).toBe('SISAE-SOP-2026-491373');
  });
});

describe('B.3.7 — Contención inmediata de QR externo (RB2-13, TC-B-52 unidad)', () => {
  beforeEach(() => {
    installMockLocalStorage();
    setAuthConfigInputOverrideForTests(DEMO_INPUT);
    dbRepository.initDatabase(true);
  });

  afterEach(() => {
    setAuthConfigInputOverrideForTests(null);
  });

  it('[B3-UT-22 / TC-B-52 unidad] Bloquea URLs QR externas nuevas y persistidas sin borrar ni mutar registros históricos', () => {
    const persistedExternalQr =
      'https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=SISAE-CELEX-IPN%7CFOLIO%3ASYN-001';

    expect(isDisallowedExternalQrUrl(persistedExternalQr)).toBe(true);
    expect(isDisallowedExternalQrUrl('http://api.qrserver.com/v1/create-qr-code/?data=x')).toBe(true);
    expect(isDisallowedExternalQrUrl('https://otro-proveedor-qr.example/qr?data=x')).toBe(true);
    expect(isDisallowedExternalQrUrl('//api.qrserver.com/v1/create-qr-code/')).toBe(true);
    expect(isDisallowedExternalQrUrl(undefined)).toBe(false);
    expect(isDisallowedExternalQrUrl('')).toBe(false);

    const historicalEnrollment: Enrollment = {
      id: 'enr-hist-001',
      folio: 'CELEX-SYN-2026-001',
      alumnoId: 'alu-syn-1',
      alumnoBoleta: '2026600001',
      alumnoNombre: 'Estudiante Sintético',
      alumnoTipo: 'INTERNO_IPN',
      alumnoCarrera: 'Ingeniería en Informática',
      actividadId: 'act-1',
      actividadNombre: 'Inglés Básico 1',
      actividadCategoria: 'Inglés',
      idioma: 'Inglés',
      nivel: 'Básico 1',
      grupo: '1CE01',
      profesorNombre: 'Docente Sintético',
      horarioTexto: 'Lunes y Miércoles 10:00-12:00',
      salon: 'Lab 1',
      fechaInscripcion: '2026-12-02',
      estado: 'INSCRITO',
      porcentajeAsistencia: 100,
      referenciaBancariaValidada: 'REF-SYN-001',
      montoPagado: 850,
      qrCodeUrl: persistedExternalQr,
    };

    const resolution = resolveReceiptQrDisplay(historicalEnrollment);
    expect(resolution.mode).toBe('LOCAL_CONTAINED_PLACEHOLDER');
    expect(resolution.renderExternalImage).toBe(false);
    expect(resolution.blockedPersistedExternalUrl).toBe(true);
    expect(resolution.validationFolio).toBe('CELEX-SYN-2026-001');

    // Registro histórico preservado intacto (no borrado ni mutado)
    expect(historicalEnrollment.qrCodeUrl).toBe(persistedExternalQr);
  });

  it('[B3-UT-23 / TC-B-52 unidad] confirmación endurecida (F.2) ya no construye URLs hacia api.qrserver.com', () => {
    const baseCourse = dbRepository.getActivities()[0];
    // F.3-OBS-02: garantizar vigencia temporal en memoria para la prueba sintética de contención QR
    const course = { ...baseCourse, fechaFin: '18/12/2026' };
    dbRepository.saveActivity(course);
    expect(course).toBeDefined();

    // Actualización legítima de contrato (F.2 + P0 Tramo A): requiere sesión ADMINISTRATIVO
    // con credencial individual, expediente Student.id resoluble y separación revisión -> aprobación -> confirmación.
    const adminLogin = loginWithIndividualTestCredential('ventanilla.celex@ipn.mx');
    expect(adminLogin.success).toBe(true);

    dbRepository.saveStudent({
      id: 'alu-syn-qr-001',
      boleta: '2026600999',
      rfc: 'TEST990101XX1',
      nombreCompleto: 'Aspirante Sintético Prueba',
      correo: 'aspirante.syn@example.test',
      telefono: '5511223344',
      tipoAspirante: 'INTERNO_IPN',
      carrera: 'Ingeniería en Informática',
      semestre: 4,
      turno: 'Matutino',
      creditosAcumulados: 0,
      fechaRegistro: '2026-12-02',
    });

    const syntheticReq: PreRegistrationRequest = {
      id: 'req-syn-qr-001',
      folio: 'PRG-SYN-2026-999',
      alumnoId: 'alu-syn-qr-001',
      aspiranteNombre: 'Aspirante Sintético Prueba',
      tipoAspirante: 'INTERNO_IPN',
      identificador: '2026600999',
      boleta: '2026600999',
      rfc: 'TEST990101XX1',
      correo: 'aspirante.syn@example.test',
      telefono: '5511223344',
      carrera: 'Ingeniería en Informática',
      cursoId: course.id,
      cursoNombre: course.nombre,
      idioma: course.idioma,
      nivel: course.nivel,
      modalidad: course.modalidad,
      horarioDeseado: 'Matutino',
      numeroReferenciaPago: '9988776655',
      montoPago: 850,
      bancoConvenio: 'BBVA',
      comprobantePagoUrl: 'archivo-local://synthetic-voucher.pdf',
      identificacionUrl: 'archivo-local://synthetic-id.png',
      fechaRegistro: '2026-12-02',
      estado: 'REGISTRADA',
    };
    dbRepository.createRequest(syntheticReq);

    const reviewed = enrollmentService.startReview(syntheticReq.id);
    expect(reviewed.success).toBe(true);
    // Actualización de contrato F.2-R2 (OBS-21/OBS-22): revisiones explícitas obligatorias antes de aprobar
    expect(adminPortalService.recordDocumentReviewDemo(syntheticReq.id).success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo(syntheticReq.id).success).toBe(true);

    const approved = enrollmentService.approveAndAssignRequest(syntheticReq.id, {
      grupo: '1CE99',
      salon: 'A-101',
      horarioTexto: 'Martes y Jueves 09:00-11:00',
      dias: ['Martes', 'Jueves'],
    });
    expect(approved.success).toBe(true);
    expect(approved.enrollment).toBeUndefined();

    const confirmed = enrollmentService.confirmEnrollment(syntheticReq.id, {
      grupo: '1CE99',
      salon: 'A-101',
      horarioTexto: 'Martes y Jueves 09:00-11:00',
      dias: ['Martes', 'Jueves'],
    });

    expect(confirmed.success).toBe(true);
    expect(confirmed.enrollment).toBeDefined();
    expect(confirmed.enrollment?.qrCodeUrl).toBeUndefined();
    expect(JSON.stringify(confirmed.enrollment)).not.toContain('api.qrserver.com');
  });
});

describe('B.3.6 — Verificación estática de RC-B21-06, CSP, loopback y ausencia de endpoints remotos', () => {
  const repoRoot = process.cwd();

  it('[B3-UT-24] index.html y vercel.json eliminan *.supabase.co y api.qrserver.com y restringen connect-src/form-action', () => {
    const indexHtml = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
    const vercelRaw = fs.readFileSync(path.join(repoRoot, 'vercel.json'), 'utf8');
    const vercelParsed = JSON.parse(vercelRaw) as {
      headers: Array<{ headers: Array<{ key: string; value: string }> }>;
    };
    const metaMatch = indexHtml.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/);
    expect(metaMatch).not.toBeNull();
    const indexCsp = metaMatch![1];

    const vercelCspHeader = vercelParsed.headers[0]?.headers.find(
      (h) => h.key === 'Content-Security-Policy'
    );
    expect(vercelCspHeader).toBeDefined();
    const vercelCsp = vercelCspHeader!.value;

    for (const csp of [indexCsp, vercelCsp]) {
      expect(csp).not.toContain('*.supabase.co');
      expect(csp).not.toContain('api.qrserver.com');
      expect(csp).toContain('http://127.0.0.1:54321');
      expect(csp).toContain('ws://127.0.0.1:54321');
      expect(csp).toContain("form-action 'self'");
    }
  });

  it('[B3-UT-25] vite.config.ts restringe dev/preview a loopback 127.0.0.1 e inyecta __SISAE_IS_BUILD_COMMAND__', () => {
    const viteCfg = fs.readFileSync(path.join(repoRoot, 'vite.config.ts'), 'utf8');
    expect(viteCfg).toContain('__SISAE_IS_BUILD_COMMAND__');
    expect(viteCfg).toContain("host: '127.0.0.1'");
    expect(viteCfg).not.toContain('host: true');
    expect(viteCfg).not.toContain('allowedHosts: true');
  });

  it('[B3-UT-26] Caminos ejecutables carecen de endpoints supabase.co embebidos y de construcción de api.qrserver.com', () => {
    const supabaseClientSrc = fs.readFileSync(
      path.join(repoRoot, 'src/layer3_data/supabaseClient.ts'),
      'utf8'
    );
    const receiptModalSrc = fs.readFileSync(
      path.join(repoRoot, 'src/layer1_presentation/components/EnrollmentReceiptModal.tsx'),
      'utf8'
    );
    const enrollmentServiceSrc = fs.readFileSync(
      path.join(repoRoot, 'src/layer2_business/enrollmentService.ts'),
      'utf8'
    );

    expect(supabaseClientSrc).not.toContain('supabase.co');
    expect(supabaseClientSrc).not.toContain('createClient(');
    expect(receiptModalSrc).not.toContain('api.qrserver.com');
    expect(enrollmentServiceSrc).not.toContain('https://api.qrserver.com');
  });
});
