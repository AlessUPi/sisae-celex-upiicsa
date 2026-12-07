// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// FÁBRICA LAZY, CICLO DE VIDA Y BARRERA PERSISTENTE DE RETIRO POR ÉPOCA
// (FASE 17.4.2.2-B.3 / B.3-R1 / B.3-R2 / B.3-R3 — R3-A01 & R3-A02)
// ============================================================================
// Invariantes consolidadas:
// - R3-A01 (Barrera persistente fail-closed): Si el retiro de cualquier época
//   resulta incompleto, incierto o no verificable (`INCOMPLETE_RETIREMENT`), la
//   instancia de fábrica queda bloqueada de forma persistente para TODAS las vías
//   de creación, recuperación y sustitución (`createClientForEpoch`,
//   `getOrCreateClient`, `replaceActiveEpoch`, `getActiveEpochHandle` y vías
//   indirectas como `getLazySupabaseClient`). Sin desbloqueo automático ni API
//   pública de evasión; alcance estrictamente limitado a la instancia en memoria
//   (no sobrevive recargas ni coordina pestañas — reservado a fases posteriores).
// - R3-A02 (Sellado != Retiro completo): `sealEpoch()` transita `ACTIVE -> SEALED`,
//   sella almacenamiento y aborta solicitudes de inmediato SIN declarar `RETIRED`,
//   conserva la referencia interna para ejecutar `retireEpoch()` posterior y
//   bloquea nuevas creaciones hasta confirmar el retiro completo.
// - Clasificación estricta de etapas de limpieza: `CONFIRMED | FAILED | UNKNOWN |
//   UNSUPPORTED | NOT_REQUIRED`. Cualquier etapa obligatoria `FAILED`, `UNKNOWN`
//   o `UNSUPPORTED` produce `INCOMPLETE_RETIREMENT` y arma la barrera R3-A01.
// - El retiro local NO equivale a revocación remota de sesión o JWT (B.9).
// ============================================================================

import {
  createClient,
  type SupabaseClient,
  type SupabaseClientOptions,
} from '@supabase/supabase-js';
import type {
  AuthConfigInput,
  AuthConfiguration,
  ClientEpochState,
  ClientRetirementResult,
  EpochStorageAdapter,
  EpochStorageBlockEvent,
  EpochStorageHealthSnapshot,
  RetirementBarrierSnapshot,
  StorageLike,
  TeardownStageStatus,
} from '../../layer2_business/auth/authContracts';
import {
  ALL_AUTHORIZED_SUPABASE_WS_ORIGINS,
  deriveAuthorizedWsOriginFromHttpOrigin,
  resolveAuthConfiguration,
} from '../../layer2_business/auth/authConfigResolver';
import { getActiveAuthConfigInput } from '../../layer2_business/authModeConfig';
import {
  EpochStorageFailureError,
  createEpochStorageAdapter,
} from './epochStorageAdapter';
import {
  createAuthorizedSupabaseFetch,
  createAuthorizedWebSocketTransport,
  type FetchLike,
  type WebSocketTransportConstructor,
} from './networkGuard';

export const DEFAULT_TEARDOWN_TIMEOUT_MS = 5_000;

export type EpochLifecycleErrorCode =
  | 'EPOCH_INVALID_ID'
  | 'EPOCH_FACTORY_LOCKED_INCOMPLETE_RETIREMENT'
  | 'EPOCH_RETIREMENT_IN_PROGRESS'
  | 'EPOCH_SEALED_PENDING_RETIREMENT'
  | 'EPOCH_ALREADY_ACTIVE'
  | 'EPOCH_REPLACEMENT_CONCURRENT'
  | 'EPOCH_ALREADY_RETIRED_OR_SEALED'
  | 'EPOCH_NON_MONOTONIC';

/**
 * Error tipado y sanitizado de ciclo de vida de épocas (R3-A01 / R3-A02).
 * Nunca incluye llaves, tokens, URLs con query ni información personal.
 */
export class EpochLifecycleError extends Error {
  public readonly code: EpochLifecycleErrorCode;
  public readonly epochId: number | null;

  constructor(code: EpochLifecycleErrorCode, message: string, epochId: number | null = null) {
    super(`${code}: ${message}`);
    this.name = 'EpochLifecycleError';
    this.code = code;
    this.epochId = epochId;
  }
}

export type CreateClientFn = (
  supabaseUrl: string,
  supabaseKey: string,
  options?: SupabaseClientOptions<'public'>
) => SupabaseClient;

export interface EpochClientHandle {
  readonly epochId: number;
  readonly namespace: string;
  readonly supabaseOrigin: string;
  readonly client: SupabaseClient;
  readonly storageAdapter: EpochStorageAdapter;
  readonly abortSignal: AbortSignal;
  getState(): ClientEpochState;
  isOperational(): boolean;
}

export interface CreateEpochClientOptions {
  readonly configInput?: AuthConfigInput;
  readonly storage?: StorageLike | null;
  readonly baseFetch?: FetchLike;
  readonly baseWebSocketTransport?: WebSocketTransportConstructor;
  readonly createClientFn?: CreateClientFn;
  readonly onBlockedStorageOperation?: (event: EpochStorageBlockEvent) => void;
  readonly onStorageHealthDegraded?: (snapshot: EpochStorageHealthSnapshot) => void;
  readonly teardownTimeoutMs?: number;
}

export interface ReplaceEpochResult {
  readonly previousRetirement: ClientRetirementResult | null;
  readonly handle: EpochClientHandle | null;
}

interface InternalEpochRecord {
  readonly handle: EpochClientHandle;
  readonly abortController: AbortController;
  readonly appUnsubscribers: Set<() => void>;
  readonly teardownTimeoutMs: number;
  state: ClientEpochState;
  retirementPromise: Promise<ClientRetirementResult> | null;
  retirementResult: ClientRetirementResult | null;
}

interface PersistentLockRecord {
  readonly epochId: number;
  readonly reason: 'INCOMPLETE_RETIREMENT' | 'UNCERTAIN_SDK_CONSTRUCTION';
  readonly errorCodes: readonly string[];
}

type OptionalTeardownClient = {
  auth?: {
    stopAutoRefresh?: () => Promise<void> | void;
    dispose?: () => Promise<void> | void;
  };
  getChannels?: () => unknown[];
  removeAllChannels?: () => Promise<unknown>;
  realtime?: {
    getChannels?: () => unknown[];
    isConnected?: () => boolean;
    isConnecting?: () => boolean;
    isDisconnecting?: () => boolean;
    connectionState?: () => string;
    reconnectTimer?: { timer?: unknown } | null;
    disconnect?: (code?: number, reason?: string) => Promise<unknown> | unknown;
  };
};

type TimedOutcome<T> =
  | { readonly kind: 'RESOLVED'; readonly value: T }
  | { readonly kind: 'TIMEOUT' }
  | { readonly kind: 'REJECTED' };

async function awaitBounded<T>(promise: Promise<T>, timeoutMs: number): Promise<TimedOutcome<T>> {
  let timerId: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<TimedOutcome<T>>((resolve) => {
      timerId = setTimeout(() => resolve({ kind: 'TIMEOUT' }), timeoutMs);
    });
    const workPromise = promise.then(
      (value): TimedOutcome<T> => ({ kind: 'RESOLVED', value }),
      (): TimedOutcome<T> => ({ kind: 'REJECTED' })
    );
    return await Promise.race([workPromise, timeoutPromise]);
  } finally {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
  }
}

function isMandatoryStageSatisfied(status: TeardownStageStatus): boolean {
  return status === 'CONFIRMED' || status === 'NOT_REQUIRED';
}

export class AuthClientFactory {
  private activeEpochId: number | null = null;
  private highestEpochId = 0;
  private replacementInProgress = false;
  private persistentLock: PersistentLockRecord | null = null;
  private readonly epochs = new Map<number, InternalEpochRecord>();
  private readonly sealedEpochs = new Set<number>();

  private armPersistentLock(
    epochId: number,
    errorCodes: readonly string[],
    reason: 'INCOMPLETE_RETIREMENT' | 'UNCERTAIN_SDK_CONSTRUCTION' = 'INCOMPLETE_RETIREMENT'
  ): void {
    if (this.persistentLock !== null) {
      return;
    }
    this.persistentLock = Object.freeze({
      epochId,
      reason,
      errorCodes: Object.freeze([...errorCodes]),
    });
  }

  private findRetiringEpoch(): InternalEpochRecord | null {
    for (const rec of this.epochs.values()) {
      if (rec.state === 'RETIRING') {
        return rec;
      }
    }
    return null;
  }

  private findUnretiredSealedEpoch(): InternalEpochRecord | null {
    for (const rec of this.epochs.values()) {
      if (rec.state === 'SEALED') {
        return rec;
      }
    }
    return null;
  }

  /**
   * Barrera centralizada R3-A01 / R3-A02 aplicada a toda creación de nueva época.
   * La ausencia de una época activa nunca implica por sí sola que sea seguro crear otra.
   */
  private assertCanCreateNewEpoch(nextEpochId: number): void {
    if (this.persistentLock !== null) {
      throw new EpochLifecycleError(
        'EPOCH_FACTORY_LOCKED_INCOMPLETE_RETIREMENT',
        `la fábrica permanece bloqueada en modo fail-closed porque el retiro de la época ${this.persistentLock.epochId} resultó incompleto o no verificable.`,
        this.persistentLock.epochId
      );
    }

    const retiringRec = this.findRetiringEpoch();
    if (retiringRec !== null) {
      throw new EpochLifecycleError(
        'EPOCH_RETIREMENT_IN_PROGRESS',
        `no se puede crear una nueva época mientras el retiro de la época ${retiringRec.handle.epochId} sigue en curso.`,
        retiringRec.handle.epochId
      );
    }

    const sealedRec = this.findUnretiredSealedEpoch();
    if (sealedRec !== null) {
      throw new EpochLifecycleError(
        'EPOCH_SEALED_PENDING_RETIREMENT',
        `la época ${sealedRec.handle.epochId} está sellada pero su retiro completo (retireEpoch) aún no se ha confirmado.`,
        sealedRec.handle.epochId
      );
    }

    if (this.activeEpochId !== null) {
      const activeRec = this.epochs.get(this.activeEpochId);
      if (activeRec && activeRec.state === 'ACTIVE') {
        throw new EpochLifecycleError(
          'EPOCH_ALREADY_ACTIVE',
          `la época ${this.activeEpochId} sigue activa; ejecute retireEpoch(${this.activeEpochId}) o replaceActiveEpoch() antes de crear la época ${nextEpochId}.`,
          this.activeEpochId
        );
      }
    }

    if (this.sealedEpochs.has(nextEpochId) || this.epochs.has(nextEpochId)) {
      throw new EpochLifecycleError(
        'EPOCH_ALREADY_RETIRED_OR_SEALED',
        'no es posible reinstanciar una época de cliente previamente sellada o retirada.',
        nextEpochId
      );
    }

    if (nextEpochId <= this.highestEpochId) {
      throw new EpochLifecycleError(
        'EPOCH_NON_MONOTONIC',
        'epochId debe ser estrictamente monotónico respecto a épocas anteriores.',
        nextEpochId
      );
    }
  }

  public getRetirementBarrierState(): RetirementBarrierSnapshot {
    if (this.persistentLock !== null) {
      return {
        blocked: true,
        blockedByEpochId: this.persistentLock.epochId,
        reason: this.persistentLock.reason,
        errorCodes: this.persistentLock.errorCodes,
      };
    }
    const retiringRec = this.findRetiringEpoch();
    if (retiringRec !== null) {
      return {
        blocked: true,
        blockedByEpochId: retiringRec.handle.epochId,
        reason: 'RETIREMENT_IN_PROGRESS',
        errorCodes: [],
      };
    }
    const sealedRec = this.findUnretiredSealedEpoch();
    if (sealedRec !== null) {
      return {
        blocked: true,
        blockedByEpochId: sealedRec.handle.epochId,
        reason: 'SEALED_PENDING_RETIREMENT',
        errorCodes: [],
      };
    }
    return {
      blocked: false,
      blockedByEpochId: null,
      reason: null,
      errorCodes: [],
    };
  }

  public resolveConfig(configInput?: AuthConfigInput): AuthConfiguration | null {
    const resolved = resolveAuthConfiguration(configInput ?? getActiveAuthConfigInput());
    return resolved.ok ? resolved.config : null;
  }

  public getEpochState(epochId: number): ClientEpochState | null {
    return this.epochs.get(epochId)?.state ?? null;
  }

  public isEpochOperational(epochId: number): boolean {
    if (this.persistentLock !== null) {
      return false;
    }
    const rec = this.epochs.get(epochId);
    if (!rec) return false;
    return (
      this.activeEpochId === epochId &&
      rec.state === 'ACTIVE' &&
      !rec.handle.storageAdapter.isSealed() &&
      rec.handle.storageAdapter.isHealthy()
    );
  }

  public isCurrentEpoch(epochId: number): boolean {
    return this.isEpochOperational(epochId);
  }

  public registerEpochSubscription(epochId: number, unsubscribe: () => void): void {
    const rec = this.epochs.get(epochId);
    if (!rec || rec.state !== 'ACTIVE' || this.persistentLock !== null) {
      try {
        unsubscribe();
      } catch {
        // fail-closed
      }
      return;
    }
    rec.appUnsubscribers.add(unsubscribe);
  }

  /**
   * Crea perezosamente un cliente Supabase aislado para una época específica.
   * Sujeto a la barrera persistente R3-A01 y a la validación de salud R1-A02.
   * Retorna null en DEMO_ISOLATED o CONFIG_ERROR sin emitir peticiones de red.
   */
  public createClientForEpoch(
    epochId: number,
    options: CreateEpochClientOptions = {}
  ): EpochClientHandle | null {
    if (!Number.isSafeInteger(epochId) || epochId < 1) {
      throw new EpochLifecycleError(
        'EPOCH_INVALID_ID',
        'AuthClientFactory.createClientForEpoch requiere un epochId entero positivo.'
      );
    }

    const input = options.configInput ?? getActiveAuthConfigInput();
    const resolved = resolveAuthConfiguration(input);

    if (!resolved.ok || resolved.config.mode !== 'SUPABASE_AUTH' || !resolved.config.supabaseOrigin) {
      return null;
    }

    // Barrera centralizada R3-A01 / R3-A02 / R1-A01 antes de tocar almacenamiento o SDK
    this.assertCanCreateNewEpoch(epochId);

    const storageAdapter = createEpochStorageAdapter({
      epochId,
      namespace: resolved.config.namespace,
      storage: options.storage,
      onBlockedOperation: options.onBlockedStorageOperation,
      onHealthDegraded: options.onStorageHealthDegraded,
    });

    // Precondición obligatoria ANTES de invocar factoryFn (R1-A02)
    const preInitHealth = storageAdapter.verifyAvailability();
    if (!preInitHealth.isHealthy) {
      storageAdapter.sealPermanently();
      this.sealedEpochs.add(epochId);
      this.highestEpochId = Math.max(this.highestEpochId, epochId);
      throw new EpochStorageFailureError(
        epochId,
        preInitHealth.lastFailure?.operation ?? 'getItem',
        preInitHealth.lastFailure?.reason ?? 'STORAGE_UNAVAILABLE'
      );
    }

    const abortController = new AbortController();
    const checkEpochOperational = (): boolean => {
      if (this.persistentLock !== null) return false;
      const rec = this.epochs.get(epochId);
      if (!rec) return false;
      return rec.state === 'ACTIVE' && !storageAdapter.isSealed() && storageAdapter.isHealthy();
    };

    const guardedFetch = createAuthorizedSupabaseFetch({
      allowedOrigin: resolved.config.supabaseOrigin,
      baseFetch: options.baseFetch,
      isEpochActive: checkEpochOperational,
      epochSignal: abortController.signal,
    });

    const derivedWsOrigin = deriveAuthorizedWsOriginFromHttpOrigin(
      resolved.config.supabaseOrigin,
      ALL_AUTHORIZED_SUPABASE_WS_ORIGINS
    );
    if (!derivedWsOrigin) {
      storageAdapter.sealPermanently();
      abortController.abort();
      this.sealedEpochs.add(epochId);
      this.highestEpochId = Math.max(this.highestEpochId, epochId);
      throw new EpochLifecycleError(
        'EPOCH_INVALID_ID',
        'No se pudo derivar un origen WebSocket autorizado para el destino Supabase configurado.',
        epochId
      );
    }

    const guardedWsTransport = createAuthorizedWebSocketTransport({
      allowedWsOrigin: derivedWsOrigin,
      baseTransport: options.baseWebSocketTransport,
      isEpochActive: checkEpochOperational,
      requireRealtimePath: true,
    });

    const factoryFn = options.createClientFn ?? createClient;

    let client: SupabaseClient;
    try {
      client = factoryFn(
        resolved.config.supabaseOrigin,
        input.rawSupabaseKey as string,
        {
          auth: {
            flowType: 'pkce',
            detectSessionInUrl: false,
            persistSession: true,
            autoRefreshToken: true,
            storageKey: resolved.config.storageKey,
            storage: storageAdapter,
          },
          global: {
            fetch: guardedFetch,
          },
          realtime: {
            transport: guardedWsTransport,
          },
        }
      );
    } catch (err) {
      // OBS-R3-02: Una excepción durante la construcción del SDK puede ocurrir después de
      // haber iniciado recursos internos sobre los cuales no existe referencia ni evidencia
      // de liberación. Sellar almacenamiento, abortar operaciones controlables y armar la
      // barrera persistente en modo fail-closed.
      storageAdapter.sealPermanently();
      abortController.abort();
      this.sealedEpochs.add(epochId);
      this.highestEpochId = Math.max(this.highestEpochId, epochId);
      this.armPersistentLock(
        epochId,
        ['SDK_CONSTRUCTION_THREW_UNCERTAIN_CLEANUP'],
        'UNCERTAIN_SDK_CONSTRUCTION'
      );
      throw err;
    }

    const handle: EpochClientHandle = {
      epochId,
      namespace: resolved.config.namespace,
      supabaseOrigin: resolved.config.supabaseOrigin,
      client,
      storageAdapter,
      abortSignal: abortController.signal,
      getState: () => this.epochs.get(epochId)?.state ?? 'RETIRED',
      isOperational: () => this.isEpochOperational(epochId),
    };

    const record: InternalEpochRecord = {
      handle,
      abortController,
      appUnsubscribers: new Set(),
      teardownTimeoutMs: options.teardownTimeoutMs ?? DEFAULT_TEARDOWN_TIMEOUT_MS,
      state: 'ACTIVE',
      retirementPromise: null,
      retirementResult: null,
    };

    this.epochs.set(epochId, record);
    this.highestEpochId = epochId;

    // Comprobación posterior a la creación del SDK (R1-A02 / R3-A01):
    // Si la inicialización comprometió la salud del almacenamiento, iniciar de inmediato
    // `retireEpoch(epochId)` (transita síncronamente a RETIRING; si termina incompleto
    // armará `persistentLock` bloqueando toda creación futura).
    if (!storageAdapter.isHealthy()) {
      const postHealth = storageAdapter.getHealth();
      void this.retireEpoch(epochId).catch(() => undefined);
      throw new EpochStorageFailureError(
        epochId,
        postHealth.lastFailure?.operation ?? 'setItem',
        postHealth.lastFailure?.reason ?? 'STORAGE_ERROR'
      );
    }

    this.activeEpochId = epochId;
    return handle;
  }

  /**
   * Operación explícita y segura de sustitución de época (R1-A01 / R3-A01 / R3-A02):
   * Respeta la barrera persistente, espera el retiro completo de cualquier época
   * activa, en retiro o sellada, y solo crea la nueva época si el retiro fue
   * confirmado como `RETIRED`.
   */
  public async replaceActiveEpoch(
    nextEpochId: number,
    options: CreateEpochClientOptions = {}
  ): Promise<ReplaceEpochResult> {
    if (this.replacementInProgress) {
      throw new EpochLifecycleError(
        'EPOCH_REPLACEMENT_CONCURRENT',
        'ya existe una sustitución de época en progreso.'
      );
    }

    if (this.persistentLock !== null) {
      throw new EpochLifecycleError(
        'EPOCH_FACTORY_LOCKED_INCOMPLETE_RETIREMENT',
        `no se puede sustituir hacia la época ${nextEpochId}: la fábrica está bloqueada por retiro incompleto de la época ${this.persistentLock.epochId}.`,
        this.persistentLock.epochId
      );
    }

    this.replacementInProgress = true;
    try {
      let previousRetirement: ClientRetirementResult | null = null;

      if (this.activeEpochId !== null) {
        previousRetirement = await this.retireEpoch(this.activeEpochId);
      } else {
        const retiringRec = this.findRetiringEpoch();
        if (retiringRec !== null) {
          previousRetirement = await this.retireEpoch(retiringRec.handle.epochId);
        } else {
          const sealedRec = this.findUnretiredSealedEpoch();
          if (sealedRec !== null) {
            previousRetirement = await this.retireEpoch(sealedRec.handle.epochId);
          }
        }
      }

      if (
        previousRetirement &&
        (!previousRetirement.storageSealed || previousRetirement.finalState !== 'RETIRED')
      ) {
        this.armPersistentLock(previousRetirement.epochId, previousRetirement.errors);
        throw new EpochLifecycleError(
          'EPOCH_FACTORY_LOCKED_INCOMPLETE_RETIREMENT',
          `EPOCH_REPLACEMENT_BLOCKED_INCOMPLETE_RETIREMENT: la época ${previousRetirement.epochId} terminó en ${previousRetirement.finalState} y no se creará la época ${nextEpochId}.`,
          previousRetirement.epochId
        );
      }

      const handle = this.createClientForEpoch(nextEpochId, options);
      return { previousRetirement, handle };
    } finally {
      this.replacementInProgress = false;
    }
  }

  public getActiveEpochHandle(): EpochClientHandle | null {
    if (this.persistentLock !== null || this.activeEpochId === null) {
      return null;
    }
    const rec = this.epochs.get(this.activeEpochId);
    if (!rec || !this.isEpochOperational(this.activeEpochId)) {
      return null;
    }
    return rec.handle;
  }

  /**
   * Obtiene el cliente activo saludable o crea la época siguiente de manera perezosa
   * exclusivamente cuando la modalidad validada es SUPABASE_AUTH y la barrera R3-A01
   * está completamente despejada (sin bloqueo persistente, sin retiros en curso y sin
   * épocas selladas pendientes de retiro).
   */
  public getOrCreateClient(options: CreateEpochClientOptions = {}): SupabaseClient | null {
    const input = options.configInput ?? getActiveAuthConfigInput();
    const resolved = resolveAuthConfiguration(input);
    if (!resolved.ok || resolved.config.mode !== 'SUPABASE_AUTH') {
      return null;
    }

    // Barrera centralizada R3-A01 / R3-A02 (fail-closed):
    // Nunca crear ni devolver clientes si existe bloqueo persistente, retiro en curso o época SEALED pendiente.
    if (
      this.persistentLock !== null ||
      this.replacementInProgress ||
      this.findRetiringEpoch() !== null ||
      this.findUnretiredSealedEpoch() !== null
    ) {
      return null;
    }

    if (this.activeEpochId !== null) {
      const rec = this.epochs.get(this.activeEpochId);
      if (
        rec &&
        this.isEpochOperational(this.activeEpochId) &&
        rec.handle.namespace === resolved.config.namespace
      ) {
        return rec.handle.client;
      }
      return null;
    }

    const nextEpochId = this.highestEpochId + 1;
    const handle = this.createClientForEpoch(nextEpochId, {
      ...options,
      configInput: input,
    });
    return handle ? handle.client : null;
  }

  /**
   * Sella síncronamente el almacenamiento de la época y aborta señales locales (R3-A02).
   * - Transita `ACTIVE -> SEALED` (NO `RETIRED`).
   * - Conserva la referencia interna en `epochs` para ejecutar `retireEpoch()` posterior.
   * - Bloquea la creación de nuevas épocas hasta confirmar el retiro completo.
   */
  public sealEpoch(epochId: number): boolean {
    this.sealedEpochs.add(epochId);
    const rec = this.epochs.get(epochId);
    if (rec) {
      rec.handle.storageAdapter.sealPermanently();
      rec.abortController.abort();
      if (rec.state === 'ACTIVE') {
        rec.state = 'SEALED';
      }
      if (this.activeEpochId === epochId) {
        this.activeEpochId = null;
      }
      return true;
    }
    return false;
  }

  /**
   * Retiro seguro, acotado en tiempo e idempotente de un cliente por época (R3-A01 / R3-A02).
   * - Opera tanto sobre épocas `ACTIVE` como sobre épocas previamente `SEALED`.
   * - Clasifica cada etapa en `CONFIRMED | FAILED | UNKNOWN | UNSUPPORTED | NOT_REQUIRED`.
   * - Solo declara `RETIRED` cuando TODAS las etapas obligatorias están confirmadas o
   *   respaldadas como `NOT_REQUIRED` por evidencia suficiente del SDK y el almacenamiento está sellado.
   * - Cualquier etapa `FAILED`, `UNKNOWN` (timeout/retorno no reconocido) o `UNSUPPORTED`
   *   produce `INCOMPLETE_RETIREMENT` y arma permanentemente la barrera R3-A01.
   * - Nunca declara revocación remota de JWT ni ejecuta signOut() (B.9).
   */
  public async retireEpoch(
    epochId: number,
    options: { readonly teardownTimeoutMs?: number } = {}
  ): Promise<ClientRetirementResult> {
    const rec = this.epochs.get(epochId);
    if (!rec) {
      this.sealedEpochs.add(epochId);
      return {
        epochId,
        finalState: 'RETIRED',
        storageSealed: true,
        autoRefreshStopped: 'NOT_REQUIRED',
        authDisposed: 'NOT_REQUIRED',
        appSubscriptionsCleared: 'NOT_REQUIRED',
        realtimeChannelsRemoved: 'NOT_REQUIRED',
        realtimeDisconnected: 'NOT_REQUIRED',
        requestsAborted: true,
        inFlightRequestsNote: 'CLIENT_ABORT_DOES_NOT_CANCEL_SERVER_PROCESSING_OR_REVOKE_JWT',
        errors: [],
      };
    }

    if (rec.retirementResult) {
      return rec.retirementResult;
    }
    if (rec.retirementPromise) {
      return rec.retirementPromise;
    }

    // 1. Barrera síncrona irreversible antes de cualquier await
    rec.state = 'RETIRING';
    this.sealedEpochs.add(epochId);
    if (this.activeEpochId === epochId) {
      this.activeEpochId = null;
    }
    rec.handle.storageAdapter.sealPermanently();
    rec.abortController.abort();

    const timeoutMs = options.teardownTimeoutMs ?? rec.teardownTimeoutMs;

    const runRetirement = async (): Promise<ClientRetirementResult> => {
      const errors: string[] = [];
      const client = rec.handle.client as unknown as OptionalTeardownClient;

      // 2. Suscripciones administradas por la aplicación
      let appSubscriptionsCleared: 'CONFIRMED' | 'FAILED' | 'NOT_REQUIRED' =
        rec.appUnsubscribers.size === 0 ? 'NOT_REQUIRED' : 'CONFIRMED';
      for (const unsub of rec.appUnsubscribers) {
        try {
          unsub();
        } catch {
          appSubscriptionsCleared = 'FAILED';
          errors.push('APP_SUBSCRIPTION_CLEANUP_FAILED');
        }
      }
      rec.appUnsubscribers.clear();

      // 3. GoTrueClient.stopAutoRefresh() (API pública obligatoria)
      let autoRefreshStopped: TeardownStageStatus = 'UNSUPPORTED';
      if (typeof client.auth?.stopAutoRefresh === 'function') {
        const out = await awaitBounded(
          Promise.resolve().then(() => client.auth!.stopAutoRefresh!()),
          timeoutMs
        );
        if (out.kind === 'RESOLVED') {
          autoRefreshStopped = 'CONFIRMED';
        } else if (out.kind === 'TIMEOUT') {
          autoRefreshStopped = 'UNKNOWN';
          errors.push('STOP_AUTO_REFRESH_TIMEOUT');
        } else {
          autoRefreshStopped = 'FAILED';
          errors.push('STOP_AUTO_REFRESH_FAILED');
        }
      } else {
        errors.push('STOP_AUTO_REFRESH_UNSUPPORTED');
      }

      // 4. GoTrueClient.dispose() (API pública obligatoria)
      let authDisposed: TeardownStageStatus = 'UNSUPPORTED';
      if (typeof client.auth?.dispose === 'function') {
        const out = await awaitBounded(
          Promise.resolve().then(() => client.auth!.dispose!()),
          timeoutMs
        );
        if (out.kind === 'RESOLVED') {
          authDisposed = 'CONFIRMED';
        } else if (out.kind === 'TIMEOUT') {
          authDisposed = 'UNKNOWN';
          errors.push('AUTH_DISPOSE_TIMEOUT');
        } else {
          authDisposed = 'FAILED';
          errors.push('AUTH_DISPOSE_FAILED');
        }
      } else {
        errors.push('AUTH_DISPOSE_UNSUPPORTED');
      }

      // 5. SupabaseClient.removeAllChannels() (evidencia explícita getChannels() -> NOT_REQUIRED)
      let knownChannelCount: number | null = null;
      const getChannelsFn =
        typeof client.getChannels === 'function'
          ? () => client.getChannels!()
          : typeof client.realtime?.getChannels === 'function'
            ? () => client.realtime!.getChannels!()
            : null;
      if (getChannelsFn) {
        try {
          const ch = getChannelsFn();
          if (Array.isArray(ch)) {
            knownChannelCount = ch.length;
          }
        } catch {
          knownChannelCount = null;
        }
      }

      let realtimeChannelsRemoved: TeardownStageStatus = 'UNSUPPORTED';
      if (knownChannelCount === 0) {
        realtimeChannelsRemoved = 'NOT_REQUIRED';
      } else if (typeof client.removeAllChannels === 'function') {
        const out = await awaitBounded(
          Promise.resolve().then(() => client.removeAllChannels!()),
          timeoutMs
        );
        if (out.kind === 'REJECTED') {
          realtimeChannelsRemoved = 'FAILED';
          errors.push('REALTIME_REMOVE_CHANNELS_REJECTED');
        } else if (out.kind === 'TIMEOUT') {
          realtimeChannelsRemoved = 'UNKNOWN';
          errors.push('REALTIME_REMOVE_CHANNELS_TIMEOUT');
        } else if (!Array.isArray(out.value)) {
          realtimeChannelsRemoved = 'UNKNOWN';
          errors.push('REALTIME_REMOVE_CHANNELS_UNKNOWN_RETURN');
        } else if (out.value.length === 0) {
          realtimeChannelsRemoved = 'NOT_REQUIRED';
        } else {
          const responses = out.value as unknown[];
          if (responses.some((r) => r === 'error')) {
            realtimeChannelsRemoved = 'FAILED';
            errors.push('REALTIME_REMOVE_CHANNELS_ERROR_STATUS');
          } else if (responses.some((r) => r === 'timed out')) {
            realtimeChannelsRemoved = 'UNKNOWN';
            errors.push('REALTIME_REMOVE_CHANNELS_TIMED_OUT_STATUS');
          } else if (responses.every((r) => r === 'ok')) {
            realtimeChannelsRemoved = 'CONFIRMED';
          } else {
            realtimeChannelsRemoved = 'UNKNOWN';
            errors.push('REALTIME_REMOVE_CHANNELS_UNRECOGNIZED_STATUS');
          }
        }
      } else {
        errors.push('REALTIME_REMOVE_CHANNELS_UNSUPPORTED');
      }

      // 6. RealtimeClient.disconnect() (OBS-R3-03 — tratamiento conservador verificable):
      // En @supabase/realtime-js@2.119.2, isConnected()===false NO descarta una conexión
      // en apertura (`isConnecting()` / `connectionState()==='connecting'`), cierre en curso
      // (`isDisconnecting()` / `'closing'`) ni un `reconnectTimer` pendiente.
      // Por ello, si `realtime.disconnect` está soportado se ejecuta SIEMPRE y se clasifica
      // estrictamente su resultado; únicamente si `disconnect` no existe se acepta `NOT_REQUIRED`
      // cuando existe evidencia explícita de estado cerrado sin conexión ni reconexión pendiente.
      let realtimeHasPendingActivity = false;
      try {
        if (typeof client.realtime?.isConnecting === 'function' && client.realtime.isConnecting()) {
          realtimeHasPendingActivity = true;
        }
        if (typeof client.realtime?.isDisconnecting === 'function' && client.realtime.isDisconnecting()) {
          realtimeHasPendingActivity = true;
        }
        if (typeof client.realtime?.connectionState === 'function') {
          const state = String(client.realtime.connectionState() || '').toLowerCase();
          if (state !== '' && state !== 'closed') {
            realtimeHasPendingActivity = true;
          }
        }
        if (client.realtime?.reconnectTimer && Boolean(client.realtime.reconnectTimer.timer)) {
          realtimeHasPendingActivity = true;
        }
      } catch {
        realtimeHasPendingActivity = true;
      }

      let realtimeKnownDisconnected = false;
      if (typeof client.realtime?.isConnected === 'function') {
        try {
          realtimeKnownDisconnected = client.realtime.isConnected() === false;
        } catch {
          realtimeKnownDisconnected = false;
        }
      }

      let realtimeDisconnected: TeardownStageStatus = 'UNSUPPORTED';
      if (typeof client.realtime?.disconnect === 'function') {
        const out = await awaitBounded(
          Promise.resolve().then(() => client.realtime!.disconnect!()),
          timeoutMs
        );
        if (out.kind === 'REJECTED') {
          realtimeDisconnected = 'FAILED';
          errors.push('REALTIME_DISCONNECT_REJECTED');
        } else if (out.kind === 'TIMEOUT') {
          realtimeDisconnected = 'UNKNOWN';
          errors.push('REALTIME_DISCONNECT_TIMEOUT');
        } else if (out.value === 'ok') {
          realtimeDisconnected = 'CONFIRMED';
        } else if (out.value === 'timeout') {
          realtimeDisconnected = 'UNKNOWN';
          errors.push('REALTIME_DISCONNECT_RETURNED_TIMEOUT');
        } else {
          realtimeDisconnected = 'UNKNOWN';
          errors.push('REALTIME_DISCONNECT_UNKNOWN_RETURN');
        }
      } else if (
        realtimeKnownDisconnected &&
        !realtimeHasPendingActivity &&
        realtimeChannelsRemoved === 'NOT_REQUIRED'
      ) {
        realtimeDisconnected = 'NOT_REQUIRED';
      } else {
        errors.push(
          realtimeHasPendingActivity
            ? 'REALTIME_PENDING_ACTIVITY_WITHOUT_DISCONNECT_API'
            : 'REALTIME_DISCONNECT_UNSUPPORTED'
        );
      }

      const storageSealed = rec.handle.storageAdapter.isSealed();
      const allMandatoryStagesSatisfied =
        storageSealed &&
        appSubscriptionsCleared !== 'FAILED' &&
        isMandatoryStageSatisfied(autoRefreshStopped) &&
        isMandatoryStageSatisfied(authDisposed) &&
        isMandatoryStageSatisfied(realtimeChannelsRemoved) &&
        isMandatoryStageSatisfied(realtimeDisconnected);

      const finalState: 'RETIRED' | 'INCOMPLETE_RETIREMENT' = allMandatoryStagesSatisfied
        ? 'RETIRED'
        : 'INCOMPLETE_RETIREMENT';

      if (finalState !== 'RETIRED') {
        this.armPersistentLock(epochId, errors);
      }

      rec.state = finalState;
      const result: ClientRetirementResult = {
        epochId,
        finalState,
        storageSealed,
        autoRefreshStopped,
        authDisposed,
        appSubscriptionsCleared,
        realtimeChannelsRemoved,
        realtimeDisconnected,
        requestsAborted: rec.abortController.signal.aborted,
        inFlightRequestsNote: 'CLIENT_ABORT_DOES_NOT_CANCEL_SERVER_PROCESSING_OR_REVOKE_JWT',
        errors,
      };
      rec.retirementResult = result;
      rec.retirementPromise = null;
      return result;
    };

    rec.retirementPromise = runRetirement();
    return rec.retirementPromise;
  }
}

export const authClientFactory = new AuthClientFactory();
