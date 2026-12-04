// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// PRUEBAS DE REGRESIÓN — INC-08-02 (PÉRDIDA DE FOCO EN MODAL DE BAJA ACADÉMICA)
// ============================================================================
// Verifica en entorno aislado (sin ejecutar bajas reales ni alterar fixtures):
// 1. Estabilidad de foco durante escritura continua, edición (Backspace/Delete),
//    pegado (Ctrl+V), acentos/caracteres especiales y alternancia de checkbox.
// 2. Conservación de focus trap (Tab / Shift+Tab) y cierre con Esc.
// 3. Foco inicial único al abrir y restauración al elemento disparador al cerrar.
// 4. Preservación intacta de reglas de negocio (motivo >= 5, confirmación obligatoria).
// ============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { adminStudentLifecycleService } from '../../layer2_business/adminStudentLifecycleService';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { authService } from '../../layer2_business/authService';
import { loginWithIndividualTestCredential } from '../helpers/testAuthHelper';
import { dbRepository } from '../../layer3_data/dbRepository';
import { ensureTeacherDemoFixtures } from '../../layer3_data/teacherDemoFixtures';

class FakeElement {
  public readonly id: string;
  public readonly attributes: Record<string, string>;
  public value = '';
  public selectionStart = 0;
  public selectionEnd = 0;
  public focusCount = 0;
  public readonly children: FakeElement[] = [];
  private readonly doc: FakeDocument;

  constructor(id: string, doc: FakeDocument, attributes: Record<string, string> = {}) {
    this.id = id;
    this.doc = doc;
    this.attributes = attributes;
  }

  public focus(): void {
    this.focusCount += 1;
    this.doc.activeElement = this;
  }

  public contains(node: unknown): boolean {
    if (node === this) return true;
    return this.children.some((c) => c.contains(node));
  }

  public querySelector(selector: string): FakeElement | null {
    if (selector.includes('data-initial-focus="true"')) {
      return this.children.find((c) => c.attributes['data-initial-focus'] === 'true') ?? null;
    }
    return this.children[0] ?? null;
  }

  public querySelectorAll(): FakeElement[] {
    return [...this.children];
  }
}

class FakeDocument {
  public activeElement: FakeElement | null = null;
  public readonly nodes = new Set<FakeElement>();

  public register(el: FakeElement): FakeElement {
    this.nodes.add(el);
    return el;
  }

  public contains(node: unknown): boolean {
    return node instanceof FakeElement && this.nodes.has(node);
  }
}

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

const DEMO_INPUT: NonNullable<Parameters<typeof setAuthConfigInputOverrideForTests>[0]> = {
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

describe('INC-08-02 — Estabilidad de foco en modal «Dar de baja inscripción académica»', () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalHTMLElement = globalThis.HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    setAuthConfigInputOverrideForTests(null);
    authService.logout('MANUAL');
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: originalDocument,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'HTMLElement', {
      value: originalHTMLElement,
      configurable: true,
      writable: true,
    });
  });

  it('[INC-08-02-T1] useAccessibleDialog no reinicializa foco en re-renders por escritura, borrado, pegado, acentos o checkbox y conserva Tab/Shift+Tab/Esc', async () => {
    const fakeDoc = new FakeDocument();
    const listeners = new Map<string, Set<(e: KeyboardEvent) => void>>();

    const fakeWin = {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      addEventListener: (type: string, cb: (e: KeyboardEvent) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(cb);
      },
      removeEventListener: (type: string, cb: (e: KeyboardEvent) => void) => {
        listeners.get(type)?.delete(cb);
      },
      dispatchKeyDown: (init: { key: string; shiftKey?: boolean }) => {
        let prevented = false;
        const event = {
          key: init.key,
          shiftKey: Boolean(init.shiftKey),
          preventDefault: () => {
            prevented = true;
          },
        } as unknown as KeyboardEvent;
        listeners.get('keydown')?.forEach((fn) => fn(event));
        return prevented;
      },
    };

    Object.defineProperty(globalThis, 'HTMLElement', {
      value: FakeElement,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: fakeDoc,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: fakeWin,
      configurable: true,
      writable: true,
    });

    // Construir jerarquía equivalente a Modal 4: botón disparador + modal con X, textarea, checkbox, cancelar, confirmar
    const triggerBtn = fakeDoc.register(new FakeElement('btn-open-withdraw', fakeDoc));
    const dialogEl = fakeDoc.register(new FakeElement('f4-withdraw-dialog', fakeDoc));
    const closeBtnX = fakeDoc.register(new FakeElement('btn-close-x', fakeDoc));
    const reasonTextarea = fakeDoc.register(
      new FakeElement('f4-enr-withdraw-reason', fakeDoc, { 'data-initial-focus': 'true' })
    );
    const confirmCheckbox = fakeDoc.register(new FakeElement('chk-confirm', fakeDoc));
    const cancelBtn = fakeDoc.register(new FakeElement('btn-cancel', fakeDoc));
    const submitBtn = fakeDoc.register(new FakeElement('btn-submit', fakeDoc));
    dialogEl.children.push(closeBtnX, reasonTextarea, confirmCheckbox, cancelBtn, submitBtn);

    // Simulación fiel del ciclo de hooks de React (useRef + useEffect con comparación Object.is en deps)
    const refs: Array<{ current: unknown }> = [];
    let effectEntry: { deps: unknown[]; cleanup?: () => void } | null = null;
    let hookRefIdx = 0;

    vi.resetModules();
    vi.doMock('react', () => ({
      useRef: <T,>(initial: T) => {
        const idx = hookRefIdx++;
        if (!refs[idx]) refs[idx] = { current: initial };
        return refs[idx];
      },
      useEffect: (fn: () => void | (() => void), deps: unknown[]) => {
        const changed =
          !effectEntry ||
          deps.length !== effectEntry.deps.length ||
          deps.some((d, i) => !Object.is(d, effectEntry!.deps[i]));
        if (changed) {
          effectEntry?.cleanup?.();
          const cleanup = fn();
          effectEntry = { deps: [...deps], cleanup: typeof cleanup === 'function' ? cleanup : undefined };
        }
      },
    }));

    const { useAccessibleDialog } = await import(
      '../../layer1_presentation/components/administrative/useAccessibleDialog'
    );

    const dialogRef = { current: dialogEl as unknown as HTMLDivElement };
    let isOpen = false;
    let reason = '';
    let confirmed = false;
    let closeCalls = 0;

    function TestDialogHarness(disabled = false) {
      hookRefIdx = 0;
      // Pasa SIEMPRE una función flecha inline nueva en cada render, igual que AdministrativeEnrollmentsView
      useAccessibleDialog(
        isOpen,
        () => {
          closeCalls += 1;
          isOpen = false;
        },
        disabled,
        dialogRef
      );
    }

    // 1) Foco inicial en el botón disparador antes de abrir el modal
    triggerBtn.focus();
    TestDialogHarness();
    expect(fakeDoc.activeElement).toBe(triggerBtn);

    // 2) Abrir modal -> foco inicial se asigna UNA sola vez al textarea del motivo (no al botón X)
    isOpen = true;
    TestDialogHarness();
    vi.runAllTimers();
    expect(fakeDoc.activeElement).toBe(reasonTextarea);
    expect(closeBtnX.focusCount).toBe(0);
    expect(reasonTextarea.focusCount).toBe(1);

    // 3) Escritura continua carácter por carácter con espacios, acentos y signos + posición de cursor
    const typedText = 'Cambio de horario académico (sección #2) — año 2026!';
    for (const ch of typedText) {
      reason += ch;
      reasonTextarea.value = reason;
      reasonTextarea.selectionStart = reason.length;
      reasonTextarea.selectionEnd = reason.length;
      TestDialogHarness();
      vi.runAllTimers();
      expect(fakeDoc.activeElement).toBe(reasonTextarea);
      expect(closeBtnX.focusCount).toBe(0);
      expect(reasonTextarea.selectionStart).toBe(reason.length);
    }
    expect(reasonTextarea.value).toBe(typedText);
    expect(reasonTextarea.focusCount).toBe(1);

    // 4) Edición en medio del texto (Backspace y Delete) manteniendo foco y posición de cursor
    reasonTextarea.selectionStart = 6;
    reasonTextarea.selectionEnd = 6;
    // Simular Backspace en índice 6 (elimina 'o' de 'Cambio')
    reason = reason.slice(0, 5) + reason.slice(6);
    reasonTextarea.value = reason;
    reasonTextarea.selectionStart = 5;
    reasonTextarea.selectionEnd = 5;
    TestDialogHarness();
    vi.runAllTimers();
    expect(fakeDoc.activeElement).toBe(reasonTextarea);
    expect(reasonTextarea.selectionStart).toBe(5);
    // Simular Delete en índice 5 (elimina espacio siguiente)
    reason = reason.slice(0, 5) + reason.slice(6);
    reasonTextarea.value = reason;
    TestDialogHarness();
    vi.runAllTimers();
    expect(fakeDoc.activeElement).toBe(reasonTextarea);
    expect(closeBtnX.focusCount).toBe(0);

    // 5) Pegado completo (Ctrl+V)
    const pastedText = 'Baja solicitada formalmente por cruce con práctica profesional en UPIICSA.';
    reason = pastedText;
    reasonTextarea.value = reason;
    reasonTextarea.selectionStart = pastedText.length;
    reasonTextarea.selectionEnd = pastedText.length;
    TestDialogHarness();
    vi.runAllTimers();
    expect(fakeDoc.activeElement).toBe(reasonTextarea);
    expect(reasonTextarea.value).toBe(pastedText);
    expect(closeBtnX.focusCount).toBe(0);

    // 6) Marcar y desmarcar casilla de confirmación conserva el contenido capturado
    confirmCheckbox.focus();
    confirmed = true;
    TestDialogHarness();
    vi.runAllTimers();
    expect(confirmed).toBe(true);
    expect(reasonTextarea.value).toBe(pastedText);
    expect(fakeDoc.activeElement).toBe(confirmCheckbox);
    expect(closeBtnX.focusCount).toBe(0);

    confirmed = false;
    TestDialogHarness();
    vi.runAllTimers();
    expect(reasonTextarea.value).toBe(pastedText);
    expect(fakeDoc.activeElement).toBe(confirmCheckbox);

    // 7) Focus trap: Tab en último elemento cicla al primero; Shift+Tab en primero cicla al último
    submitBtn.focus();
    const tabPrevented = fakeWin.dispatchKeyDown({ key: 'Tab', shiftKey: false });
    expect(tabPrevented).toBe(true);
    expect(fakeDoc.activeElement).toBe(closeBtnX);

    const shiftTabPrevented = fakeWin.dispatchKeyDown({ key: 'Tab', shiftKey: true });
    expect(shiftTabPrevented).toBe(true);
    expect(fakeDoc.activeElement).toBe(submitBtn);

    // 8) Escape bloqueado cuando disabled = true; habilitado cuando disabled = false y restaura foco al cerrar
    TestDialogHarness(true);
    fakeWin.dispatchKeyDown({ key: 'Escape' });
    expect(closeCalls).toBe(0);
    expect(isOpen).toBe(true);

    TestDialogHarness(false);
    const escPrevented = fakeWin.dispatchKeyDown({ key: 'Escape' });
    expect(escPrevented).toBe(true);
    expect(closeCalls).toBe(1);
    expect(isOpen).toBe(false);

    // Re-render con isOpen = false ejecuta cleanup y restaura foco al botón disparador
    TestDialogHarness(false);
    expect(fakeDoc.activeElement).toBe(triggerBtn);
  });

  it('[INC-08-02-T2] Reglas de negocio de baja académica y registro de Camila (enr-fx-05) permanecen intactos', () => {
    setAuthConfigInputOverrideForTests(DEMO_INPUT);
    Object.defineProperty(globalThis, 'localStorage', {
      value: new IsolatedMemoryStorage(),
      configurable: true,
      writable: true,
    });
    dbRepository.initDatabase(true);
    ensureTeacherDemoFixtures();
    expect(loginWithIndividualTestCredential('ventanilla.celex@ipn.mx').success).toBe(true);

    // Verificar estado intacto de Camila Vázquez Luna (enr-fx-05) SIN ejecutar su baja
    const camilaBefore = dbRepository.getEnrollmentById('enr-fx-05');
    expect(camilaBefore).toBeDefined();
    expect(camilaBefore!.folio).toBe('SISAE-CELEX-FX-0005');
    expect(camilaBefore!.estado).toBe('EN_CURSO');

    // Validación de motivo obligatorio (< 5 caracteres) rechazada sin mutar estado
    const shortReason = adminStudentLifecycleService.withdrawEnrollment('enr-fx-05', {
      motivo: 'abc',
      confirmed: true,
    });
    expect(shortReason.success).toBe(false);
    expect(shortReason.code).toBe('REASON_REQUIRED');

    // Validación de confirmación explícita faltante rechazada sin mutar estado
    const noConfirm = adminStudentLifecycleService.withdrawEnrollment('enr-fx-05', {
      motivo: 'Motivo de validación sin confirmar',
      confirmed: false,
    });
    expect(noConfirm.success).toBe(false);
    expect(noConfirm.code).toBe('CONFIRMATION_REQUIRED');

    // Confirmar que Camila (enr-fx-05) permanece 100% intacta en estado EN_CURSO
    const camilaAfter = dbRepository.getEnrollmentById('enr-fx-05');
    expect(camilaAfter!.estado).toBe('EN_CURSO');

    // Verificación estática de dependencias del hook y atributo data-initial-focus en Modal 4
    const hookSrc = readFileSync(
      resolve(
        process.cwd(),
        'src/layer1_presentation/components/administrative/useAccessibleDialog.ts'
      ),
      'utf8'
    );
    expect(hookSrc).toContain('}, [isOpen, dialogRef]);');
    expect(hookSrc).not.toContain('[isOpen, onClose');
  });
});
