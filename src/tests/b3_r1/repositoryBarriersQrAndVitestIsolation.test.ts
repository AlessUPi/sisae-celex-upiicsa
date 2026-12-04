import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadEnv } from 'vite';
import { describe, it, expect, beforeEach } from 'vitest';
import type { AuthConfigInput } from '../../layer2_business/auth/authContracts';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { dbRepository, ModeBlockedRepositoryError } from '../../layer3_data/dbRepository';
import {
  mergeRemoteWithUserCache,
  readUserSupportCache,
  supportRemoteRepository,
} from '../../layer3_data/supportRemoteRepository';
import { notificationRepository } from '../../layer3_data/notificationRepository';
import { activityService } from '../../layer2_business/activityService';
import { announcementService } from '../../layer2_business/announcementService';
import { gradesService } from '../../layer2_business/gradesService';
import { notificationService } from '../../layer2_business/notificationService';
import {
  isDisallowedExternalQrUrl,
  resolveReceiptQrDisplay,
} from '../../layer2_business/qrContainment';
import type {
  Announcement,
  CelexCourse,
  Enrollment,
  PreRegistrationRequest,
  Student,
  SupportTicket,
  Teacher,
} from '../../types';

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
  rawSupabaseKey: 'sb_publishable_synthetic_b3r1_repo_key_003',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
};

const CONFIG_ERROR_INPUT: AuthConfigInput = {
  rawMode: 'INVALID_CONFIG_MODE',
  rawSupabaseUrl: undefined,
  rawSupabaseKey: undefined,
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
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

describe('B.3-R1 — RB3-08: Cobertura integral de barreras de repositorios y servicios indirectos', () => {
  beforeEach(() => {
    installMockLocalStorage();
  });

  it('[B3R1-UT-13] dbRepository bloquea todas las operaciones públicas sensibles en SUPABASE_AUTH y CONFIG_ERROR sin alterar datos históricos', async () => {
    const store = installMockLocalStorage();
    const preservedSupport = JSON.stringify([{ id: 'sop-1', folio: 'SISAE-SOP-2026-491373' }]);
    store.set('sisae_celex_soporte_v1', preservedSupport);

    const dummyStudent = { id: 'alu-x', boleta: '2026600000' } as Student;
    const dummyTeacher = { id: 'prof-x', nombreCompleto: 'Docente X' } as Teacher;
    const dummyCourse = { id: 'act-x', nombre: 'Curso X' } as CelexCourse;
    const dummyReq = { id: 'req-x', folio: 'PRG-X' } as PreRegistrationRequest;
    const dummyEnr = { id: 'enr-x', folio: 'CELEX-X' } as Enrollment;
    const dummyAnn = { id: 'ann-x', titulo: 'Aviso X' } as Announcement;
    const dummyTicket = { id: 'tik-x', folio: 'SOP-X' } as SupportTicket;

    for (const modeInput of [SUPABASE_INPUT, CONFIG_ERROR_INPUT]) {
      setAuthConfigInputOverrideForTests(modeInput);

      // Inicialización no siembra nada
      dbRepository.initDatabase(true);
      expect(store.has('sisae_celex_initialized_v3')).toBe(false);

      // Todas las lecturas retornan vacío / undefined sin fallback a SEED_*
      expect(dbRepository.getStudents()).toEqual([]);
      expect(dbRepository.getStudentByBoleta('2023600123')).toBeUndefined();
      expect(dbRepository.getStudentById('alu-1')).toBeUndefined();
      expect(dbRepository.getTeachers()).toEqual([]);
      expect(dbRepository.getTeacherById('prof-1')).toBeUndefined();
      expect(dbRepository.getActivities()).toEqual([]);
      expect(dbRepository.getActivityById('act-1')).toBeUndefined();
      expect(dbRepository.getRequests()).toEqual([]);
      expect(dbRepository.getRequestById('req-1')).toBeUndefined();
      expect(dbRepository.getRequestByFolio('PRG-1')).toBeUndefined();
      expect(dbRepository.getRequestsForApplicant('2023600123')).toEqual([]);
      expect(dbRepository.getEnrollments()).toEqual([]);
      expect(dbRepository.getEnrollmentsByStudent('2023600123')).toEqual([]);
      expect(dbRepository.getEnrollmentById('enr-1')).toBeUndefined();
      expect(dbRepository.getEnrollmentByFolio('CELEX-1')).toBeUndefined();
      expect(dbRepository.getAnnouncements()).toEqual([]);
      expect(dbRepository.getAuditLogs()).toEqual([]);
      expect(dbRepository.getSupportTickets()).toEqual([]);
      expect(dbRepository.getSupportTicketById('sop-1')).toBeUndefined();
      expect(dbRepository.getSupportTicketByFolio('SISAE-SOP-2026-491373')).toBeUndefined();

      // Todas las escrituras / eliminaciones / sincronizaciones lanzan ModeBlockedRepositoryError
      await expect(dbRepository.syncFromSupabase()).rejects.toBeInstanceOf(ModeBlockedRepositoryError);
      expect(() => dbRepository.saveStudent(dummyStudent)).toThrow(ModeBlockedRepositoryError);
      expect(() => dbRepository.saveTeacher(dummyTeacher)).toThrow(ModeBlockedRepositoryError);
      expect(() => dbRepository.deleteTeacher('prof-x')).toThrow(ModeBlockedRepositoryError);
      expect(() => dbRepository.saveActivity(dummyCourse)).toThrow(ModeBlockedRepositoryError);
      expect(() => dbRepository.deleteActivity('act-x')).toThrow(ModeBlockedRepositoryError);
      expect(() => dbRepository.createRequest(dummyReq)).toThrow(ModeBlockedRepositoryError);
      expect(() => dbRepository.updateRequest(dummyReq)).toThrow(ModeBlockedRepositoryError);
      expect(() => dbRepository.saveRequest(dummyReq)).toThrow(ModeBlockedRepositoryError);
      expect(() => dbRepository.deleteRequest('req-x')).toThrow(ModeBlockedRepositoryError);
      expect(() => dbRepository.saveEnrollment(dummyEnr)).toThrow(ModeBlockedRepositoryError);
      expect(() => dbRepository.updateEnrollmentEvaluation('enr-x', { publicada: false, oportunidad: 1, fechaEvaluacion: '2026-12-02' })).toThrow(ModeBlockedRepositoryError);
      expect(() => dbRepository.publishEnrollmentsByGroup('1CE01', true)).toThrow(ModeBlockedRepositoryError);
      expect(() => dbRepository.deleteEnrollment('enr-x')).toThrow(ModeBlockedRepositoryError);
      expect(() => dbRepository.saveAnnouncement(dummyAnn)).toThrow(ModeBlockedRepositoryError);
      expect(() => dbRepository.deleteAnnouncement('ann-x')).toThrow(ModeBlockedRepositoryError);
      expect(() => dbRepository.createSupportTicket(dummyTicket)).toThrow(ModeBlockedRepositoryError);
      expect(() => dbRepository.updateSupportTicket(dummyTicket)).toThrow(ModeBlockedRepositoryError);

      // Registro histórico preservado intacto
      expect(store.get('sisae_celex_soporte_v1')).toBe(preservedSupport);
    }
  });

  it('[B3R1-UT-14] supportRemoteRepository, notificationRepository y servicios indirectos respetan las fronteras de modo', async () => {
    const store = installMockLocalStorage();

    // 1. En DEMO_ISOLATED y CONFIG_ERROR, supportRemoteRepository bloquea remoto Y cachés remotas
    for (const nonRemoteInput of [DEMO_INPUT, CONFIG_ERROR_INPUT]) {
      setAuthConfigInputOverrideForTests(nonRemoteInput);

      const fetchRes = await supportRemoteRepository.fetchStudentTicketsRemote(null);
      expect(fetchRes.ok).toBe(false);
      expect(fetchRes.errorKind).toBe('MODE_DISABLED');

      const createRes = await supportRemoteRepository.createSupportTicketRemote(null, {
        category: 'OTROS',
        subject: 'Asunto',
        description: 'Descripción',
        idempotencyKey: 'idem_12345678',
      });
      expect(createRes.ok).toBe(false);
      expect(createRes.errorKind).toBe('MODE_DISABLED');

      const replyRes = await supportRemoteRepository.replySupportTicketRemote(null, 't-1', 'hola', 'idem_12345678');
      expect(replyRes.ok).toBe(false);
      expect(replyRes.errorKind).toBe('MODE_DISABLED');

      expect(mergeRemoteWithUserCache('alu-1', [])).toEqual([]);
      expect(readUserSupportCache('alu-1')).toBeNull();
      expect(store.has('sisae_celex_support_cache_alu-1')).toBe(false);
    }

    // 2. En SUPABASE_AUTH y CONFIG_ERROR, notificationRepository y servicios indirectos no cargan seeds demo
    for (const blockedDemoInput of [SUPABASE_INPUT, CONFIG_ERROR_INPUT]) {
      setAuthConfigInputOverrideForTests(blockedDemoInput);

      expect(notificationRepository.getByRecipient('2023600123')).toEqual([]);
      expect(store.has('sisae_celex_notifications_by_user_v1')).toBe(false);
      expect(() => notificationRepository.saveForRecipient('2023600123', [])).toThrow(ModeBlockedRepositoryError);

      expect(activityService.getAllActivities()).toEqual([]);
      expect(announcementService.getAllAnnouncements()).toEqual([]);
      expect(gradesService.getTeacherGroups('prof-1')).toEqual([]);
      expect(notificationService.getNotificationsForCurrentUser().notifications).toEqual([]);
    }
  });
});

describe('B.3-R1 — RB3-09: Regresión integral de contención QR externa', () => {
  it('[B3R1-UT-15] Bloquea variantes HTTP/HTTPS/protocol-relative/mayúsculas/terceros y preserva datos históricos en ambos modos', () => {
    const disallowedSamples = [
      'https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=FOLIO',
      'http://api.qrserver.com/v1/create-qr-code/?data=FOLIO',
      '//api.qrserver.com/v1/create-qr-code/?data=FOLIO',
      'HTTPS://API.QRSERVER.COM/v1/create-qr-code/?data=FOLIO',
      'https://chart.googleapis.com/chart?cht=qr&chl=FOLIO',
      'http://other-qr.example/gen?d=123',
    ];
    for (const url of disallowedSamples) {
      expect(isDisallowedExternalQrUrl(url), `Debió bloquear: ${url}`).toBe(true);
    }

    // Valores vacíos, nulos o malformados no-HTTP
    expect(isDisallowedExternalQrUrl(undefined)).toBe(false);
    expect(isDisallowedExternalQrUrl(null)).toBe(false);
    expect(isDisallowedExternalQrUrl('')).toBe(false);
    expect(isDisallowedExternalQrUrl('   ')).toBe(false);
    expect(isDisallowedExternalQrUrl('not a valid url')).toBe(false);

    // Verifica comportamiento idéntico en DEMO_ISOLATED y SUPABASE_AUTH sin mutar registros históricos
    for (const modeInput of [DEMO_INPUT, SUPABASE_INPUT]) {
      setAuthConfigInputOverrideForTests(modeInput);

      const persistedRecord = {
        folio: 'CELEX-HIST-2026-01',
        qrCodeUrl: 'HTTPS://API.QRSERVER.COM/v1/create-qr-code/?size=160x160&data=HIST',
      };
      const resPersisted = resolveReceiptQrDisplay(persistedRecord);
      expect(resPersisted.renderExternalImage).toBe(false);
      expect(resPersisted.blockedPersistedExternalUrl).toBe(true);
      expect(persistedRecord.qrCodeUrl).toBe('HTTPS://API.QRSERVER.COM/v1/create-qr-code/?size=160x160&data=HIST');

      const recordWithoutQr = { folio: 'CELEX-NOQR-2026-02' };
      const resNoQr = resolveReceiptQrDisplay(recordWithoutQr);
      expect(resNoQr.renderExternalImage).toBe(false);
      expect(resNoQr.blockedPersistedExternalUrl).toBe(false);
    }
  });
});

describe('B.3-R1 — RB3-11: Aislamiento efectivo del entorno Vitest con señuelos sintéticos temporales', () => {
  it('[B3R1-UT-16] vitest.config.ts usa envDir dedicado, no carga señuelos de directorios ajenos y bloquea red por defecto', async () => {
    const repoRoot = process.cwd();
    const isolatedEnvDir = path.resolve(repoRoot, 'src/tests/env');
    const vitestCfg = fs.readFileSync(path.join(repoRoot, 'vitest.config.ts'), 'utf8');

    expect(vitestCfg).toContain("src/tests/env");
    expect(vitestCfg).toContain('envDir');
    expect(vitestCfg).toContain('testIsolationSetup.ts');

    // El directorio envDir dedicado no contiene ningún archivo .env
    const entriesInEnvDir = fs.readdirSync(isolatedEnvDir);
    expect(entriesInEnvDir.some((name) => name.startsWith('.env'))).toBe(false);

    // Crear un directorio temporal externo con un archivo .env.test señuelo sintético (sin tocar .env reales)
    const decoyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sisae-b3r1-decoy-'));
    try {
      fs.writeFileSync(
        path.join(decoyDir, '.env.test'),
        'VITE_SISAE_AUTH_MODE=SUPABASE_AUTH\nVITE_DECOY_SENTINEL=DECOY_ONLY_VALUE\n',
        'utf8'
      );

      // Verificar que loadEnv sobre el directorio señuelo sí vería el señuelo,
      // mientras loadEnv sobre el envDir aislado de Vitest carga 0 variables
      const fromDecoy = loadEnv('test', decoyDir, 'VITE_');
      expect(fromDecoy.VITE_DECOY_SENTINEL).toBe('DECOY_ONLY_VALUE');

      const fromIsolated = loadEnv('test', isolatedEnvDir, 'VITE_');
      expect(Object.keys(fromIsolated)).toEqual([]);
      expect(fromIsolated.VITE_DECOY_SENTINEL).toBeUndefined();
      expect(fromIsolated.VITE_SISAE_AUTH_MODE).toBeUndefined();
    } finally {
      fs.rmSync(decoyDir, { recursive: true, force: true });
    }

    // Verificar que import.meta.env no expone VITE_SISAE_AUTH_MODE ni secretos reales
    const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> }).env ?? {};
    expect(metaEnv.VITE_SISAE_AUTH_MODE).toBeUndefined();
    expect(metaEnv.VITE_SUPABASE_URL).toBeUndefined();
    expect(metaEnv.VITE_SUPABASE_ANON_KEY).toBeUndefined();
    expect(metaEnv.VERCEL_OIDC_TOKEN).toBeUndefined();

    // Verificar que fetch y WebSocket globales están bloqueados por defecto en el entorno de pruebas
    await expect(globalThis.fetch('http://127.0.0.1:54321/auth/v1/user')).rejects.toThrow(/TEST_NETWORK_BLOCKED/);
    expect(() => new globalThis.WebSocket('ws://127.0.0.1:54321/realtime/v1')).toThrow(/TEST_NETWORK_BLOCKED/);
  });
});
