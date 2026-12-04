// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// ADAPTADOR DE ALMACENAMIENTO POR ÉPOCA CON SALUD OBLIGATORIA
// (FASE 17.4.2.2-B.3.5 / B.3-R1 RB3-05 / B.3-R2 R1-A02)
// ============================================================================
// - Implementa SupportedStorage público de @supabase/auth-js@2.119.2.
// - Valida disponibilidad real mediante sonda aislada `verifyAvailability()`
//   sobre clave temporal propia (`${namespace}:__health_probe__`) sin tocar
//   claves de autenticación ni registros históricos.
// - Distingue expresamente los 6 estados: saludable, no disponible, fallo de
//   lectura, fallo de escritura, fallo de eliminación y época sellada.
// - Nunca interpreta un fallo de lectura como ausencia legítima de sesión.
// ============================================================================

import type {
  EpochStorageAdapter,
  EpochStorageBlockEvent,
  EpochStorageBlockedReason,
  EpochStorageHealthSnapshot,
  StorageFailureRecord,
  StorageHealthState,
  StorageLike,
  StorageOperationOutcome,
  StorageReadResult,
} from '../../layer2_business/auth/authContracts';

const VALID_NAMESPACE_PATTERN =
  /^sisae:(DEMO_ISOLATED|SUPABASE_AUTH):[a-z_]+:[a-z0-9_]+:v\d+$/;

export class EpochStorageFailureError extends Error {
  public readonly epochId: number;
  public readonly operation: 'getItem' | 'setItem' | 'removeItem';
  public readonly reason: EpochStorageBlockedReason;

  constructor(
    epochId: number,
    operation: 'getItem' | 'setItem' | 'removeItem',
    reason: EpochStorageBlockedReason
  ) {
    super(`Fallo crítico de almacenamiento en época ${epochId} durante ${operation} (${reason}).`);
    this.name = 'EpochStorageFailureError';
    this.epochId = epochId;
    this.operation = operation;
    this.reason = reason;
  }
}

export interface EpochStorageAdapterOptions {
  readonly epochId: number;
  readonly namespace: string;
  readonly storage?: StorageLike | null;
  readonly onBlockedOperation?: (event: EpochStorageBlockEvent) => void;
  readonly onHealthDegraded?: (snapshot: EpochStorageHealthSnapshot) => void;
  readonly throwOnCriticalFailure?: boolean;
}

function getDefaultBrowserStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Almacenamiento bloqueado por el navegador (p. ej. SecurityError)
  }
  return null;
}

function extractSafeErrorName(err: unknown): string {
  if (err && typeof err === 'object' && 'name' in err && typeof err.name === 'string' && err.name.length > 0) {
    return err.name.slice(0, 48);
  }
  return 'StorageError';
}

export class ClientEpochStorageAdapter implements EpochStorageAdapter {
  public readonly epochId: number;
  public readonly namespace: string;
  private sealed = false;
  private healthState: StorageHealthState;
  private failureCount = 0;
  private lastFailure: StorageFailureRecord | null = null;
  private lastOperationOutcome: StorageOperationOutcome | null = null;
  private readonly storage: StorageLike | null;
  private readonly onBlockedOperation?: (event: EpochStorageBlockEvent) => void;
  private readonly onHealthDegraded?: (snapshot: EpochStorageHealthSnapshot) => void;
  private readonly throwOnCriticalFailure: boolean;

  constructor(options: EpochStorageAdapterOptions) {
    if (!Number.isSafeInteger(options.epochId) || options.epochId < 1) {
      throw new Error('EpochStorageAdapter requiere un epochId entero positivo.');
    }
    if (typeof options.namespace !== 'string' || !VALID_NAMESPACE_PATTERN.test(options.namespace)) {
      throw new Error('EpochStorageAdapter requiere un namespace válido y normalizado.');
    }

    this.epochId = options.epochId;
    this.namespace = options.namespace;
    this.storage = options.storage === undefined ? getDefaultBrowserStorage() : options.storage;
    this.onBlockedOperation = options.onBlockedOperation;
    this.onHealthDegraded = options.onHealthDegraded;
    this.throwOnCriticalFailure = options.throwOnCriticalFailure === true;
    this.healthState = this.storage === null ? 'STORAGE_UNAVAILABLE' : 'HEALTHY';
  }

  public isSealed(): boolean {
    return this.sealed;
  }

  public sealPermanently(): void {
    this.sealed = true;
  }

  public isHealthy(): boolean {
    return !this.sealed && this.healthState === 'HEALTHY';
  }

  public getHealth(): EpochStorageHealthSnapshot {
    return {
      epochId: this.epochId,
      namespace: this.namespace,
      status: this.healthState,
      isHealthy: this.isHealthy(),
      isSealed: this.sealed,
      failureCount: this.failureCount,
      lastFailure: this.lastFailure,
      lastOperationOutcome: this.lastOperationOutcome,
    };
  }

  /**
   * Comprobación inicial obligatoria de disponibilidad (R1-A02):
   * Usa una clave temporal aislada dentro del namespace propio (`__health_probe__`)
   * sin escribir sobre claves reales de autenticación ni alterar claves ajenas,
   * y limpia dicha clave antes de concluir.
   */
  public verifyAvailability(): EpochStorageHealthSnapshot {
    if (this.sealed) {
      this.lastOperationOutcome = 'BLOCKED_SEALED';
      return this.getHealth();
    }
    if (!this.storage) {
      this.recordFailure('getItem', 'STORAGE_UNAVAILABLE', 'StorageUnavailable', false);
      return this.getHealth();
    }

    const probeKey = `${this.namespace}:__health_probe__:${this.epochId}`;
    const probeValue = `probe_${this.epochId}`;

    try {
      this.storage.setItem(probeKey, probeValue);
    } catch (err) {
      this.recordFailure('setItem', 'STORAGE_ERROR', extractSafeErrorName(err), false);
      return this.getHealth();
    }

    let readBack: string | null = null;
    try {
      readBack = this.storage.getItem(probeKey);
    } catch (err) {
      this.recordFailure('getItem', 'STORAGE_ERROR', extractSafeErrorName(err), false);
      try {
        this.storage.removeItem(probeKey);
      } catch {
        // mejor esfuerzo al limpiar sonda tras fallo de lectura
      }
      return this.getHealth();
    }

    try {
      this.storage.removeItem(probeKey);
    } catch (err) {
      this.recordFailure('removeItem', 'STORAGE_ERROR', extractSafeErrorName(err), false);
      return this.getHealth();
    }

    if (readBack !== probeValue) {
      this.recordFailure('getItem', 'STORAGE_ERROR', 'StorageProbeMismatch', false);
      return this.getHealth();
    }

    this.lastOperationOutcome = 'OK';
    return this.getHealth();
  }

  private isKeyWithinNamespace(key: string): boolean {
    return typeof key === 'string' && key.startsWith(`${this.namespace}:`);
  }

  private emitBlockedSafe(
    operation: EpochStorageBlockEvent['operation'],
    reason: EpochStorageBlockedReason
  ): void {
    if (this.onBlockedOperation) {
      try {
        this.onBlockedOperation({
          epochId: this.epochId,
          namespace: this.namespace,
          operation,
          reason,
        });
      } catch {
        // Un callback de diagnóstico defectuoso jamás oculta el fallo ni derriba el adaptador
      }
    }
  }

  private recordFailure(
    operation: 'getItem' | 'setItem' | 'removeItem',
    reason: EpochStorageBlockedReason,
    errorName: string,
    allowThrow: boolean = true
  ): void {
    this.failureCount += 1;
    this.lastOperationOutcome = 'FAILED';
    this.lastFailure = {
      operation,
      reason,
      errorName,
      timestamp: Date.now(),
    };

    if (reason === 'STORAGE_UNAVAILABLE') {
      this.healthState = 'STORAGE_UNAVAILABLE';
    } else if (operation === 'setItem') {
      this.healthState = 'COMPROMISED_WRITE_FAILURE';
    } else if (operation === 'removeItem') {
      this.healthState = 'COMPROMISED_REMOVE_FAILURE';
    } else if (this.healthState === 'HEALTHY') {
      this.healthState = 'DEGRADED_READ_FAILURE';
    }

    this.emitBlockedSafe(operation, reason);

    if (this.onHealthDegraded) {
      try {
        this.onHealthDegraded(this.getHealth());
      } catch {
        // Protegido contra callbacks defectuosos
      }
    }

    if (allowThrow && this.throwOnCriticalFailure) {
      throw new EpochStorageFailureError(this.epochId, operation, reason);
    }
  }

  /**
   * Lectura explícita que distingue ausencia legítima de una clave (`NOT_FOUND`)
   * frente a imposibilidad de leer almacenamiento (`FAILED`) o bloqueo de época.
   */
  public readItemWithStatus(key: string): StorageReadResult {
    if (this.sealed) {
      this.lastOperationOutcome = 'BLOCKED_SEALED';
      return { outcome: 'BLOCKED_SEALED', value: null };
    }
    if (!this.isKeyWithinNamespace(key)) {
      this.lastOperationOutcome = 'BLOCKED_NAMESPACE';
      this.emitBlockedSafe('getItem', 'OUT_OF_NAMESPACE_KEY');
      return { outcome: 'BLOCKED_NAMESPACE', value: null };
    }
    if (!this.storage) {
      this.recordFailure('getItem', 'STORAGE_UNAVAILABLE', 'StorageUnavailable');
      return { outcome: 'FAILED', value: null };
    }
    try {
      const value = this.storage.getItem(key);
      if (value === null) {
        this.lastOperationOutcome = 'NOT_FOUND';
        return { outcome: 'NOT_FOUND', value: null };
      }
      this.lastOperationOutcome = 'OK';
      return { outcome: 'OK', value };
    } catch (err) {
      this.recordFailure('getItem', 'STORAGE_ERROR', extractSafeErrorName(err));
      return { outcome: 'FAILED', value: null };
    }
  }

  public getItem(key: string): string | null {
    return this.readItemWithStatus(key).value;
  }

  public setItem(key: string, value: string): void {
    if (this.sealed) {
      this.lastOperationOutcome = 'BLOCKED_SEALED';
      this.emitBlockedSafe('setItem', 'LATE_WRITE_BLOCKED');
      return;
    }
    if (!this.isKeyWithinNamespace(key)) {
      this.lastOperationOutcome = 'BLOCKED_NAMESPACE';
      this.emitBlockedSafe('setItem', 'OUT_OF_NAMESPACE_KEY');
      return;
    }
    if (!this.storage) {
      this.recordFailure('setItem', 'STORAGE_UNAVAILABLE', 'StorageUnavailable');
      return;
    }
    try {
      this.storage.setItem(key, value);
      this.lastOperationOutcome = 'OK';
    } catch (err) {
      this.recordFailure('setItem', 'STORAGE_ERROR', extractSafeErrorName(err));
    }
  }

  public removeItem(key: string): void {
    if (this.sealed) {
      this.lastOperationOutcome = 'BLOCKED_SEALED';
      this.emitBlockedSafe('removeItem', 'LATE_REMOVE_BLOCKED');
      return;
    }
    if (!this.isKeyWithinNamespace(key)) {
      this.lastOperationOutcome = 'BLOCKED_NAMESPACE';
      this.emitBlockedSafe('removeItem', 'OUT_OF_NAMESPACE_KEY');
      return;
    }
    if (!this.storage) {
      this.recordFailure('removeItem', 'STORAGE_UNAVAILABLE', 'StorageUnavailable');
      return;
    }
    try {
      this.storage.removeItem(key);
      this.lastOperationOutcome = 'OK';
    } catch (err) {
      this.recordFailure('removeItem', 'STORAGE_ERROR', extractSafeErrorName(err));
    }
  }
}

export function createEpochStorageAdapter(
  options: EpochStorageAdapterOptions
): EpochStorageAdapter {
  return new ClientEpochStorageAdapter(options);
}
