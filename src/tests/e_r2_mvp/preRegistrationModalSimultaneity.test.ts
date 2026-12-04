// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// PRUEBAS DE COMPONENTE EN ENTORNO NODE — MICROCERRADO INC-IDM-001
// (OBS-IDM-01: SIMULTANEIDAD EN PreRegistrationModal + OBS-IDM-02: StudentAcademicOfferView)
// ============================================================================
// Clasificación: Prueba de componente React ejecutada en Vitest (environment: node)
// mediante harness determinista de hooks sobre los componentes reales:
// - PreRegistrationModal.tsx (los 16 criterios de OBS-IDM-01)
// - StudentAcademicOfferView.tsx (ficha interna reactiva de OBS-IDM-02)
// Sin modificar package.json, package-lock.json, authService ni archivos protegidos.
// Consume los servicios y repositorios reales de Capa 2 y Capa 3 en memoria aislada.
// ============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthSession, CelexCourse } from '../../types';
import { loginWithIndividualTestCredential } from '../helpers/testAuthHelper';

class IsolatedMemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

const DEMO_INPUT = {
  rawMode: 'DEMO_ISOLATED',
  rawSupabaseUrl: undefined,
  rawSupabaseKey: undefined,
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
} as const;

// ---------------------------------------------------------------------------
// Harness ligero y determinista de hooks React (sin jsdom ni cambios a deps)
// ---------------------------------------------------------------------------
interface ElementNode {
  type: unknown;
  props: Record<string, unknown>;
}

function isElementNode(node: unknown): node is ElementNode {
  return (
    typeof node === 'object' &&
    node !== null &&
    'type' in node &&
    'props' in node &&
    typeof (node as ElementNode).props === 'object' &&
    (node as ElementNode).props !== null
  );
}

function extractText(node: unknown): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join(' ');
  if (isElementNode(node)) {
    return extractText(node.props.children);
  }
  return '';
}

function findElements(
  node: unknown,
  predicate: (el: ElementNode) => boolean,
  acc: ElementNode[] = []
): ElementNode[] {
  if (node === null || node === undefined || typeof node === 'boolean') return acc;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, acc);
    return acc;
  }
  if (isElementNode(node)) {
    if (predicate(node)) acc.push(node);
    if ('children' in node.props) {
      findElements(node.props.children, predicate, acc);
    }
  }
  return acc;
}

function depsChanged(prev: unknown[] | undefined, next: unknown[] | undefined): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  for (let i = 0; i < next.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

interface EffectEntry {
  deps?: unknown[];
  cleanup?: (() => void) | void;
  pendingRun?: () => (() => void) | void;
}

function createReactHookHarness() {
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const memos: Array<{ deps?: unknown[]; value: unknown }> = [];
  const effects: EffectEntry[] = [];

  let stateIdx = 0;
  let refIdx = 0;
  let memoIdx = 0;
  let effectIdx = 0;
  let dirty = false;
  let renderFn: (() => unknown) | null = null;
  let lastTree: unknown = null;
  let isFlushing = false;

  const flush = (): unknown => {
    if (!renderFn) return null;
    if (isFlushing) return lastTree;
    isFlushing = true;
    try {
      let guard = 0;
      do {
        dirty = false;
        stateIdx = 0;
        refIdx = 0;
        memoIdx = 0;
        effectIdx = 0;
        lastTree = renderFn();

        // Ejecutar efectos pendientes tras el render (equivalente al commit de React)
        for (const eff of effects) {
          if (eff.pendingRun) {
            const run = eff.pendingRun;
            eff.pendingRun = undefined;
            if (typeof eff.cleanup === 'function') {
              eff.cleanup();
              eff.cleanup = undefined;
            }
            eff.cleanup = run();
          }
        }
        guard += 1;
        if (guard > 30) {
          throw new Error('Ciclo excesivo de re-renders en el harness de hooks React.');
        }
      } while (dirty);
      return lastTree;
    } finally {
      isFlushing = false;
    }
  };

  const reactMock = {
    useState: <T,>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] => {
      const idx = stateIdx++;
      if (!(idx in states)) {
        states[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setter = (next: T | ((prev: T) => T)) => {
        const prevVal = states[idx] as T;
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prevVal) : next;
        if (!Object.is(prevVal, resolved)) {
          states[idx] = resolved;
          dirty = true;
          if (!isFlushing) {
            flush();
          }
        }
      };
      return [states[idx] as T, setter];
    },
    useRef: <T,>(initial: T) => {
      const idx = refIdx++;
      if (!(idx in refs)) {
        refs[idx] = { current: initial };
      }
      return refs[idx] as { current: T };
    },
    useMemo: <T,>(factory: () => T, deps?: unknown[]): T => {
      const idx = memoIdx++;
      const prev = memos[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        const value = factory();
        memos[idx] = { deps: deps ? [...deps] : undefined, value };
        return value;
      }
      return prev.value as T;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: unknown[]): T => {
      return reactMock.useMemo(() => fn, deps);
    },
    useEffect: (effect: () => (() => void) | void, deps?: unknown[]) => {
      const idx = effectIdx++;
      const prev = effects[idx];
      if (!prev) {
        effects[idx] = {
          deps: deps ? [...deps] : undefined,
          pendingRun: effect,
        };
      } else if (deps === undefined || depsChanged(prev.deps, deps)) {
        prev.deps = deps ? [...deps] : undefined;
        prev.pendingRun = effect;
      }
    },
  };

  return {
    reactMock,
    mount: (fn: () => unknown) => {
      renderFn = fn;
      return flush();
    },
    rerender: () => flush(),
    getTree: () => lastTree,
    unmount: () => {
      for (const eff of effects) {
        if (typeof eff.cleanup === 'function') {
          eff.cleanup();
          eff.cleanup = undefined;
        }
      }
      renderFn = null;
    },
  };
}

function createFakeWindow() {
  const listeners = new Map<string, Set<(e: unknown) => void>>();
  return {
    listeners,
    addEventListener: vi.fn((type: string, cb: (e: unknown) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(cb);
    }),
    removeEventListener: vi.fn((type: string, cb: (e: unknown) => void) => {
      listeners.get(type)?.delete(cb);
    }),
    dispatchStorageEvent: (key: string | null) => {
      const handlers = listeners.get('storage');
      if (!handlers) return;
      for (const cb of [...handlers]) {
        cb({ key } as StorageEvent);
      }
    },
    countListeners: (type?: string): number => {
      if (type) return listeners.get(type)?.size ?? 0;
      let total = 0;
      for (const set of listeners.values()) total += set.size;
      return total;
    },
  };
}

function makeValidPdfFile(name: string, bodyText: string): File {
  return new File([`%PDF-1.4\n% ${bodyText}\n%%EOF\n`], name, {
    type: 'application/pdf',
  });
}

async function loadUnifiedRuntimeModules(harness: ReturnType<typeof createReactHookHarness>) {
  const actualReact = await vi.importActual<typeof import('react')>('react');
  vi.resetModules();
  vi.doMock('react', () => ({
    ...actualReact,
    default: { ...actualReact, ...harness.reactMock },
    ...harness.reactMock,
  }));
  vi.doMock('canvas-confetti', () => ({ default: vi.fn() }));

  const [
    authModeConfigMod,
    authServiceMod,
    coordinationMod,
    enrollmentMod,
    dbRepoMod,
    langRepoMod,
    preRegModalMod,
    offerViewMod,
  ] = await Promise.all([
    import('../../layer2_business/authModeConfig'),
    import('../../layer2_business/authService'),
    import('../../layer2_business/coordinationService'),
    import('../../layer2_business/enrollmentService'),
    import('../../layer3_data/dbRepository'),
    import('../../layer3_data/languageCatalogRepository'),
    import('../../layer1_presentation/components/PreRegistrationModal'),
    import('../../layer1_presentation/components/StudentAcademicOfferView'),
  ]);

  authModeConfigMod.setAuthConfigInputOverrideForTests(DEMO_INPUT);
  dbRepoMod.dbRepository.initDatabase(true);
  langRepoMod.languageCatalogRepository.ensureInitialized();

  // Sembrar Chino mandarín + docente + grupo CHI-B1-01 usando el flujo real de Coordinación
  expect(loginWithIndividualTestCredential('coordinador', authServiceMod.authService).success).toBe(true);
  const langRes = coordinationMod.coordinationService.createLanguage({
    nombre: 'Chino mandarín',
    codigo: 'CHI',
    descripcion: 'Idioma de prueba para verificación de simultaneidad INC-IDM-001.',
  });
  expect(langRes.ok).toBe(true);
  const languageId = (langRes as { ok: true; data: { id: string } }).data.id;

  const teacherRes = coordinationMod.coordinationService.createTeacher({
    nombreCompleto: 'Mtra. Mei Lin Zhou',
    especialidad: 'Chino mandarín HSK 6',
    idiomas: ['Chino mandarín'],
    certificaciones: 'HSK 6',
    correo: 'mzhou.sim@ipn.mx',
    telefono: '5512349876',
    semblanza: 'Docente ficticia para prueba de componente.',
  });
  expect(teacherRes.ok).toBe(true);
  const teacherId = (teacherRes as { ok: true; data: { id: string } }).data.id;

  const groupRes = coordinationMod.coordinationService.createGroup({
    nombre: 'Chino mandarín Básico 1',
    idioma: 'Chino mandarín',
    nivel: 'Básico',
    codigoGrupo: 'CHI-B1-01',
    modalidad: 'Regular',
    turno: 'Matutino',
    semestrePeriodo: '2026-2',
    cupoMaximo: 25,
    salonOEspacio: 'Edificio CELEX - Aula 305',
    dias: ['Lunes', 'Miércoles'],
    horaInicio: '11:00',
    horaFin: '13:00',
    fechaInicio: '2026-11-01',
    fechaFin: '2026-12-20',
    profesorId: teacherId,
    requireDates: true,
  });
  expect(groupRes.ok).toBe(true);
  const groupId = (groupRes as { ok: true; data: { groupId: string } }).data.groupId;
  const chineseCourse: CelexCourse = dbRepoMod.dbRepository.getActivityById(groupId)!;

  authServiceMod.authService.logout('MANUAL');

  return {
    languageId,
    chineseCourse,
    setAuthConfigInputOverrideForTests: authModeConfigMod.setAuthConfigInputOverrideForTests,
    authService: authServiceMod.authService,
    enrollmentService: enrollmentMod.enrollmentService,
    LANGUAGE_INACTIVE_PREREG_MESSAGE: enrollmentMod.LANGUAGE_INACTIVE_PREREG_MESSAGE,
    dbRepository: dbRepoMod.dbRepository,
    languageCatalogRepository: langRepoMod.languageCatalogRepository,
    LANGUAGES_STORAGE_KEY: langRepoMod.LANGUAGES_STORAGE_KEY,
    PreRegistrationModal: preRegModalMod.PreRegistrationModal,
    StudentAcademicOfferView: offerViewMod.StudentAcademicOfferView,
  };
}

describe('INC-IDM-001 Microcierre — Pruebas de componente React (OBS-IDM-01 y OBS-IDM-02)', () => {
  const originalWindow = globalThis.window;
  let cleanupAuthOverride: (() => void) | null = null;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: new IsolatedMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    if (cleanupAuthOverride) {
      cleanupAuthOverride();
      cleanupAuthOverride = null;
    }
    vi.doUnmock('react');
    vi.doUnmock('canvas-confetti');
    vi.resetModules();
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
  });

  it('[OBS-IDM-01] PreRegistrationModal real: Paso 1 -> Paso 2 -> Paso 3 con archivos -> desactivación en vivo -> invalidación, conservación Paso 1, limpieza pago/docs, revocación blob:, regreso Paso 2, bloqueo envío, otros cursos disponibles y limpieza al desmontar', async () => {
    const fakeWin = createFakeWindow();
    Object.defineProperty(globalThis, 'window', {
      value: fakeWin,
      configurable: true,
      writable: true,
    });

    // Espiar URL.createObjectURL / URL.revokeObjectURL reales
    let blobSeq = 0;
    const createdBlobUrls: string[] = [];
    const revokedBlobUrls: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      blobSeq += 1;
      const url = `blob:sisae-test-${blobSeq}`;
      createdBlobUrls.push(url);
      return url;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
      revokedBlobUrls.push(url);
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const harness = createReactHookHarness();
    const rt = await loadUnifiedRuntimeModules(harness);
    cleanupAuthOverride = () => {
      rt.authService.logout('MANUAL');
      rt.setAuthConfigInputOverrideForTests(null);
    };

    const onClose = vi.fn();
    const onSuccess = vi.fn();
    const publicSession: AuthSession = {
      isAuthenticated: false,
      user: null,
      authMode: 'DEMO_ISOLATED',
    };

    const storageBeforeMount = fakeWin.countListeners('storage');
    const keydownBeforeMount = fakeWin.countListeners('keydown');

    // 1. Apertura del formulario con idioma activo (incluso recibiendo lista completa sin filtrar)
    harness.mount(() =>
      rt.PreRegistrationModal({
        isOpen: true,
        onClose,
        preSelectedCourse: null,
        courses: rt.dbRepository.getActivities(),
        session: publicSession,
        onSuccess,
      })
    );

    expect(fakeWin.countListeners('storage')).toBeGreaterThan(storageBeforeMount);
    expect(fakeWin.countListeners('keydown')).toBe(keydownBeforeMount + 1);

    // 2. Captura de datos del aspirante en Paso 1
    const findInputByPlaceholder = (needle: string): ElementNode => {
      const found = findElements(
        harness.getTree(),
        (el) =>
          el.type === 'input' &&
          typeof el.props.placeholder === 'string' &&
          el.props.placeholder.includes(needle)
      );
      expect(found.length, `Input con placeholder "${needle}" debe existir`).toBeGreaterThan(0);
      return found[0];
    };

    (findInputByPlaceholder('2023600123').props.onChange as (e: unknown) => void)({
      target: { value: '2026991234' },
    });
    (findInputByPlaceholder('HERA030415XX8').props.onChange as (e: unknown) => void)({
      target: { value: 'PRUE010203AB1' },
    });
    (findInputByPlaceholder('Nombre(s) y apellidos').props.onChange as (e: unknown) => void)({
      target: { value: 'Aspirante Prueba Simultánea' },
    });
    (findInputByPlaceholder('correo@ejemplo.mx').props.onChange as (e: unknown) => void)({
      target: { value: 'aspirante.sim@alumno.ipn.mx' },
    });
    (findInputByPlaceholder('55 1234 5678').props.onChange as (e: unknown) => void)({
      target: { value: '5511223344' },
    });

    const careerSelect = findElements(harness.getTree(), (el) => el.type === 'select')[0];
    expect(careerSelect).toBeDefined();
    (careerSelect.props.onChange as (e: unknown) => void)({
      target: { value: 'Ingeniería en Inteligencia Artificial' },
    });

    // Enviar Paso 1 -> avanzar a Paso 2
    const step1Form = findElements(harness.getTree(), (el) => el.type === 'form')[0];
    expect(step1Form).toBeDefined();
    (step1Form.props.onSubmit as (e: { preventDefault: () => void }) => void)({
      preventDefault: vi.fn(),
    });

    expect(extractText(harness.getTree())).toContain('Chino mandarín Básico 1');
    expect(extractText(harness.getTree())).toContain('Inglés Básico 1 (Regular)');

    // 3. Selección del curso de Chino mandarín en Paso 2 (tarjeta más interna con onClick)
    const chineseCard = findElements(
      harness.getTree(),
      (el) =>
        el.type === 'div' &&
        typeof el.props.onClick === 'function' &&
        extractText(el).includes('Chino mandarín Básico 1')
    ).at(-1);
    expect(chineseCard).toBeDefined();
    (chineseCard!.props.onClick as () => void)();

    // 4. Avance hasta Paso 3 (pago y documentos)
    const nextStep2Btn = findElements(
      harness.getTree(),
      (el) =>
        el.type === 'button' &&
        extractText(el).includes('Continuar a Validación de Pago')
    )[0];
    expect(nextStep2Btn).toBeDefined();
    expect(nextStep2Btn.props.disabled).toBe(false);
    (nextStep2Btn.props.onClick as () => void)();

    expect(extractText(harness.getTree())).toContain('Depósito Bancario Obligatorio');

    // 5. Captura de referencia bancaria y documentos PDF ficticios válidos
    const refInput = findInputByPlaceholder('BBVA-AUT-904128');
    (refInput.props.onChange as (e: unknown) => void)({
      target: { value: 'BBVA-CHI-SIM-999' },
    });

    const fileInputs = findElements(
      harness.getTree(),
      (el) => el.type === 'input' && el.props.type === 'file'
    );
    expect(fileInputs).toHaveLength(2);

    const voucherFile = makeValidPdfFile('voucher_chi.pdf', 'VOUCHER_CHINO');
    const idFile = makeValidPdfFile('ine_chi.pdf', 'INE_CHINO');

    await (fileInputs[0].props.onChange as (e: unknown) => Promise<void>)({
      target: { files: [voucherFile], value: 'voucher_chi.pdf' },
    });
    await (fileInputs[1].props.onChange as (e: unknown) => Promise<void>)({
      target: { files: [idFile], value: 'ine_chi.pdf' },
    });
    harness.rerender();

    const step3TextBeforeDeactivation = extractText(harness.getTree());
    expect(step3TextBeforeDeactivation).toContain('voucher_chi.pdf');
    expect(step3TextBeforeDeactivation).toContain('ine_chi.pdf');
    expect(createdBlobUrls).toEqual(['blob:sisae-test-1', 'blob:sisae-test-2']);

    const requestsCountBefore = rt.dbRepository.getRequests().length;
    const foliosBefore = rt.dbRepository.getRequests().map((r) => r.folio);

    // 6. Desactivación del idioma en el catálogo (persistencia + evento storage sin alterar sesión)
    const currentLangs = rt.languageCatalogRepository.getAll();
    const updatedLangs = currentLangs.map((lang) =>
      lang.id === rt.languageId ? { ...lang, activo: false } : lang
    );
    localStorage.setItem(rt.LANGUAGES_STORAGE_KEY, JSON.stringify(updatedLangs));
    fakeWin.dispatchStorageEvent(rt.LANGUAGES_STORAGE_KEY);

    // 7, 8, 11 y 12. Detección sin recargar, invalidación del curso, revocación de blob:, regreso automático a Paso 2 y mensaje claro
    const step2AfterDeactivationText = extractText(harness.getTree());
    expect(step2AfterDeactivationText).toContain(rt.LANGUAGE_INACTIVE_PREREG_MESSAGE);
    expect(step2AfterDeactivationText).toContain(
      'Selecciona el curso de lengua extranjera a pre-registrarte:'
    );
    expect(step2AfterDeactivationText).not.toContain('Chino mandarín Básico 1');
    expect(step2AfterDeactivationText).not.toContain('Depósito Bancario Obligatorio');

    // Revocación efectiva de las 2 URLs blob: de voucher e identificación
    expect(revokedBlobUrls).toContain('blob:sisae-test-1');
    expect(revokedBlobUrls).toContain('blob:sisae-test-2');

    // Botón continuar deshabilitado al invalidarse la selección
    const nextStep2AfterBtn = findElements(
      harness.getTree(),
      (el) =>
        el.type === 'button' &&
        extractText(el).includes('Continuar a Validación de Pago')
    )[0];
    expect(nextStep2AfterBtn).toBeDefined();
    expect(nextStep2AfterBtn.props.disabled).toBe(true);

    // 9. Regresar al Paso 1 y confirmar conservación íntegra de datos reutilizables del aspirante
    const backToStep1Btn = findElements(
      harness.getTree(),
      (el) => el.type === 'button' && extractText(el).includes('Regresar')
    )[0];
    expect(backToStep1Btn).toBeDefined();
    (backToStep1Btn.props.onClick as () => void)();

    expect(findInputByPlaceholder('2023600123').props.value).toBe('2026991234');
    expect(findInputByPlaceholder('HERA030415XX8').props.value).toBe('PRUE010203AB1');
    expect(findInputByPlaceholder('Nombre(s) y apellidos').props.value).toBe(
      'Aspirante Prueba Simultánea'
    );
    expect(findInputByPlaceholder('correo@ejemplo.mx').props.value).toBe(
      'aspirante.sim@alumno.ipn.mx'
    );
    expect(findInputByPlaceholder('55 1234 5678').props.value).toBe('5511223344');
    const careerAfter = findElements(harness.getTree(), (el) => el.type === 'select')[0];
    expect(careerAfter.props.value).toBe('Ingeniería en Inteligencia Artificial');

    // Volver al Paso 2 para comprobar disponibilidad de otros cursos y limpieza de Paso 3
    const formAgain = findElements(harness.getTree(), (el) => el.type === 'form')[0];
    (formAgain.props.onSubmit as (e: { preventDefault: () => void }) => void)({
      preventDefault: vi.fn(),
    });

    // 15. Otros cursos elegibles (Inglés Básico 1) siguen disponibles y seleccionables
    const englishCard = findElements(
      harness.getTree(),
      (el) =>
        el.type === 'div' &&
        typeof el.props.onClick === 'function' &&
        extractText(el).includes('Inglés Básico 1 (Regular)')
    ).at(-1);
    expect(englishCard).toBeDefined();
    (englishCard!.props.onClick as () => void)();

    const continueToStep3EnglishBtn = findElements(
      harness.getTree(),
      (el) =>
        el.type === 'button' &&
        extractText(el).includes('Continuar a Validación de Pago')
    )[0];
    expect(continueToStep3EnglishBtn.props.disabled).toBe(false);
    (continueToStep3EnglishBtn.props.onClick as () => void)();

    // 10. Confirmar limpieza total de referencia bancaria y documentos específicos del curso previo
    const cleanRefInput = findInputByPlaceholder('BBVA-AUT-904128');
    expect(cleanRefInput.props.value).toBe('');
    const cleanStep3Text = extractText(harness.getTree());
    expect(cleanStep3Text).not.toContain('voucher_chi.pdf');
    expect(cleanStep3Text).not.toContain('ine_chi.pdf');
    expect(cleanStep3Text).toContain('Selecciona un comprobante de pago');
    expect(cleanStep3Text).toContain('Selecciona un documento de identificación');

    // 13 y 14. Bloqueo del envío directo en Capa 2 y ausencia de nuevos folios/solicitudes parciales o duplicadas
    const directBlocked = rt.enrollmentService.submitPreRegistration({
      aspiranteNombre: 'Aspirante Prueba Simultánea',
      tipoAspirante: 'INTERNO_IPN',
      identificador: '2026991234',
      rfc: 'PRUE010203AB1',
      correo: 'aspirante.sim@alumno.ipn.mx',
      telefono: '5511223344',
      carrera: 'Ingeniería en Inteligencia Artificial',
      cursoId: rt.chineseCourse.id,
      numeroReferenciaPago: 'BBVA-CHI-SIM-999',
    });
    expect(directBlocked.success).toBe(false);
    expect(directBlocked.code).toBe('LANGUAGE_INACTIVE');
    expect(onSuccess).not.toHaveBeenCalled();
    expect(rt.dbRepository.getRequests().length).toBe(requestsCountBefore);
    expect(rt.dbRepository.getRequests().map((r) => r.folio)).toEqual(foliosBefore);

    // 16. Limpieza total de suscripciones y listeners registrados por el componente al desmontar
    harness.unmount();
    expect(fakeWin.countListeners('keydown')).toBe(keydownBeforeMount);
    expect(fakeWin.countListeners('storage')).toBe(storageBeforeMount);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('[OBS-IDM-02] StudentAcademicOfferView real: ficha interna abierta detecta desactivación sin cerrar ni recargar, deshabilita botón, muestra alerta, conserva info académica y restablece elegibilidad al reactivar', async () => {
    const fakeWin = createFakeWindow();
    Object.defineProperty(globalThis, 'window', {
      value: fakeWin,
      configurable: true,
      writable: true,
    });

    const harness = createReactHookHarness();
    const rt = await loadUnifiedRuntimeModules(harness);
    cleanupAuthOverride = () => {
      rt.authService.logout('MANUAL');
      rt.setAuthConfigInputOverrideForTests(null);
    };

    const onOpenPreRegister = vi.fn();
    const studentSession: AuthSession = {
      isAuthenticated: true,
      authMode: 'DEMO_ISOLATED',
      user: {
        id: 'alu-obs2-test',
        identificador: '2026998877',
        boleta: '2026998877',
        rfc: 'ALOB010203CD4',
        nombre: 'Alumno Prueba Oferta',
        correo: 'oferta.test@alumno.ipn.mx',
        rol: 'ALUMNO',
        tipoAspirante: 'INTERNO_IPN',
        carrera: 'Ingeniería en Informática',
      },
    };

    const storageBeforeMount = fakeWin.countListeners('storage');
    const keydownBeforeMount = fakeWin.countListeners('keydown');

    harness.mount(() =>
      rt.StudentAcademicOfferView({
        session: studentSession,
        activities: rt.dbRepository.getActivities(),
        enrollments: rt.dbRepository.getEnrollments(),
        requests: rt.dbRepository.getRequests(),
        onOpenPreRegister,
      })
    );

    expect(fakeWin.countListeners('storage')).toBeGreaterThan(storageBeforeMount);

    // Abrir la ficha interna de Chino mandarín Básico 1
    const chineseArticle = findElements(
      harness.getTree(),
      (el) => el.type === 'article' && extractText(el).includes('Chino mandarín Básico 1')
    )[0];
    expect(chineseArticle).toBeDefined();

    const detailBtn = findElements(
      chineseArticle,
      (el) => el.type === 'button' && extractText(el).includes('Ver detalles')
    )[0];
    expect(detailBtn).toBeDefined();
    (detailBtn.props.onClick as () => void)();

    // Confirmar ficha abierta y botón habilitado mientras el idioma está activo
    const getDetailDialog = () =>
      findElements(harness.getTree(), (el) => el.props.role === 'dialog')[0];
    const dialogActive = getDetailDialog();
    expect(dialogActive).toBeDefined();
    expect(extractText(dialogActive)).toContain('Chino mandarín Básico 1');

    const getDialogStartBtn = (dialog: ElementNode) =>
      findElements(
        dialog,
        (el) => el.type === 'button' && !extractText(el).includes('Cerrar')
      ).at(-1)!;

    const btnWhileActive = getDialogStartBtn(dialogActive);
    expect(btnWhileActive.props.disabled).toBe(false);
    expect(extractText(btnWhileActive)).toContain('Iniciar prerregistro');

    // Desactivar Chino mandarín sin cerrar la ficha ni recargar la vista
    const langsBefore = rt.languageCatalogRepository.getAll();
    localStorage.setItem(
      rt.LANGUAGES_STORAGE_KEY,
      JSON.stringify(
        langsBefore.map((l) => (l.id === rt.languageId ? { ...l, activo: false } : l))
      )
    );
    fakeWin.dispatchStorageEvent(rt.LANGUAGES_STORAGE_KEY);

    // Ficha sigue abierta mostrando la información académica, pero botón deshabilitado + alerta clara
    const dialogInactive = getDetailDialog();
    expect(dialogInactive).toBeDefined();
    expect(extractText(dialogInactive)).toContain('Chino mandarín Básico 1');
    expect(extractText(dialogInactive)).toContain(rt.chineseCourse.salonOEspacio);

    const alertBanner = findElements(dialogInactive, (el) => el.props.role === 'alert')[0];
    expect(alertBanner).toBeDefined();
    expect(extractText(alertBanner)).toContain(rt.LANGUAGE_INACTIVE_PREREG_MESSAGE);

    const btnWhileInactive = getDialogStartBtn(dialogInactive);
    expect(btnWhileInactive.props.disabled).toBe(true);
    expect(extractText(btnWhileInactive)).toContain('Idioma no disponible');

    // Invocar defensivamente onClick no dispara onOpenPreRegister
    (btnWhileInactive.props.onClick as () => void)();
    expect(onOpenPreRegister).not.toHaveBeenCalled();

    // Reactivar Chino mandarín: elegibilidad se restablece automáticamente sin recargar
    const langsInactive = rt.languageCatalogRepository.getAll();
    localStorage.setItem(
      rt.LANGUAGES_STORAGE_KEY,
      JSON.stringify(
        langsInactive.map((l) => (l.id === rt.languageId ? { ...l, activo: true } : l))
      )
    );
    fakeWin.dispatchStorageEvent(rt.LANGUAGES_STORAGE_KEY);

    const dialogReactivated = getDetailDialog();
    expect(dialogReactivated).toBeDefined();
    expect(findElements(dialogReactivated, (el) => el.props.role === 'alert')).toHaveLength(0);

    const btnAfterReactivation = getDialogStartBtn(dialogReactivated);
    expect(btnAfterReactivation.props.disabled).toBe(false);
    expect(extractText(btnAfterReactivation)).toContain('Iniciar prerregistro');
    (btnAfterReactivation.props.onClick as () => void)();
    expect(onOpenPreRegister).toHaveBeenCalledTimes(1);
    expect(onOpenPreRegister.mock.calls[0][0].id).toBe(rt.chineseCourse.id);

    // Limpieza total de suscripciones y listeners registrados por el componente al desmontar
    harness.unmount();
    expect(fakeWin.countListeners('keydown')).toBe(keydownBeforeMount);
    expect(fakeWin.countListeners('storage')).toBe(storageBeforeMount);
  });
});
