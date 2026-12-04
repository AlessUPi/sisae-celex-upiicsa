// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CONTRATOS DE CONFIGURACIÓN, SALUD DE STORAGE Y CICLO DE ÉPOCA
// (FASE 17.4.2.2-B.3 / B.3-R1 / B.3-R2)
// ============================================================================
// Alineado a B.2.1 Sec. 8.1–8.2, RB3-01..RB3-12 y R1-A01..R1-A08.
// ============================================================================

import type { SupportedStorage } from '@supabase/supabase-js';

export type AuthMode = 'DEMO_ISOLATED' | 'SUPABASE_AUTH';

export type AuthEnvScope = 'demo' | 'sandbox_local' | 'remote_authorized';

export type SupabaseKeyCategory =
  | 'PUBLISHABLE_MODERN'
  | 'ANON_JWT_LEGACY'
  | 'FORBIDDEN_SERVICE_ROLE_JWT'
  | 'FORBIDDEN_SECRET_MODERN'
  | 'UNKNOWN_OR_MALFORMED';

export type AuthConfigErrorCode =
  | 'CONFIG_MISSING_MODE_IN_BUILD'
  | 'CONFIG_EMPTY_OR_UNKNOWN_MODE'
  | 'CONFIG_CONTRADICTORY_BUILD_FLAGS'
  | 'CONFIG_MISSING_SUPABASE_ENV'
  | 'CONFIG_INVALID_URL'
  | 'CONFIG_UNAUTHORIZED_TARGET'
  | 'CONFIG_FORBIDDEN_PRIVILEGED_KEY'
  | 'CONFIG_INVALID_SUPABASE_KEY';

export interface AuthError {
  readonly code: AuthConfigErrorCode;
  readonly userMessage: string;
  readonly retryable: boolean;
}

export interface AuthConfiguration {
  readonly mode: AuthMode;
  readonly envScope: AuthEnvScope;
  readonly namespace: string;
  readonly supabaseOrigin: string | null;
  readonly supabaseKeyCategory: SupabaseKeyCategory | null;
  readonly storageKey: string;
  readonly callbackPath: '/auth/callback';
  readonly inactivityWarningMs: 480_000;
  readonly inactivityTimeoutMs: 600_000;
  readonly roleRevalidationIntervalMs: 300_000;
  readonly implicitDemoDefaultUsed: boolean;
}

export type AuthConfigurationResult =
  | { readonly ok: true; readonly config: AuthConfiguration }
  | { readonly ok: false; readonly error: AuthError };

export interface AuthConfigInput {
  readonly rawMode: string | undefined;
  readonly rawSupabaseUrl: string | undefined;
  readonly rawSupabaseKey: string | undefined;
  readonly isBuildCommand: unknown;
  readonly prod: unknown;
  readonly dev: unknown;
  readonly viteMode: string | undefined;
  readonly nodeEnv?: string | undefined;
  readonly hostname?: string | undefined;
  readonly authorizedOrigins?: readonly string[];
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type EpochStorageBlockedReason =
  | 'LATE_WRITE_BLOCKED'
  | 'LATE_REMOVE_BLOCKED'
  | 'OUT_OF_NAMESPACE_KEY'
  | 'STORAGE_ERROR'
  | 'STORAGE_UNAVAILABLE';

export interface EpochStorageBlockEvent {
  readonly epochId: number;
  readonly namespace: string;
  readonly operation: 'getItem' | 'setItem' | 'removeItem';
  readonly reason: EpochStorageBlockedReason;
}

export type StorageHealthState =
  | 'HEALTHY'
  | 'DEGRADED_READ_FAILURE'
  | 'COMPROMISED_WRITE_FAILURE'
  | 'COMPROMISED_REMOVE_FAILURE'
  | 'STORAGE_UNAVAILABLE';

export type StorageOperationOutcome =
  | 'OK'
  | 'NOT_FOUND'
  | 'BLOCKED_SEALED'
  | 'BLOCKED_NAMESPACE'
  | 'FAILED';

export interface StorageFailureRecord {
  readonly operation: 'getItem' | 'setItem' | 'removeItem';
  readonly reason: EpochStorageBlockedReason;
  readonly errorName: string;
  readonly timestamp: number;
}

export interface EpochStorageHealthSnapshot {
  readonly epochId: number;
  readonly namespace: string;
  readonly status: StorageHealthState;
  readonly isHealthy: boolean;
  readonly isSealed: boolean;
  readonly failureCount: number;
  readonly lastFailure: StorageFailureRecord | null;
  readonly lastOperationOutcome: StorageOperationOutcome | null;
}

export interface StorageReadResult {
  readonly outcome: StorageOperationOutcome;
  readonly value: string | null;
}

export interface EpochStorageAdapter extends SupportedStorage {
  readonly epochId: number;
  readonly namespace: string;
  isSealed(): boolean;
  sealPermanently(): void;
  isHealthy(): boolean;
  getHealth(): EpochStorageHealthSnapshot;
  verifyAvailability(): EpochStorageHealthSnapshot;
  readItemWithStatus(key: string): StorageReadResult;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type ClientEpochState =
  | 'ACTIVE'
  | 'SEALED'
  | 'RETIRING'
  | 'RETIRED'
  | 'INCOMPLETE_RETIREMENT';

export type TeardownStageStatus =
  | 'CONFIRMED'
  | 'FAILED'
  | 'UNKNOWN'
  | 'UNSUPPORTED'
  | 'NOT_REQUIRED';

export interface RetirementBarrierSnapshot {
  readonly blocked: boolean;
  readonly blockedByEpochId: number | null;
  readonly reason:
    | 'INCOMPLETE_RETIREMENT'
    | 'UNCERTAIN_SDK_CONSTRUCTION'
    | 'SEALED_PENDING_RETIREMENT'
    | 'RETIREMENT_IN_PROGRESS'
    | null;
  readonly errorCodes: readonly string[];
}

export interface ClientRetirementResult {
  readonly epochId: number;
  readonly finalState: 'RETIRED' | 'INCOMPLETE_RETIREMENT';
  readonly storageSealed: boolean;
  readonly autoRefreshStopped: TeardownStageStatus;
  readonly authDisposed: TeardownStageStatus;
  readonly appSubscriptionsCleared: 'CONFIRMED' | 'FAILED' | 'NOT_REQUIRED';
  readonly realtimeChannelsRemoved: TeardownStageStatus;
  readonly realtimeDisconnected: TeardownStageStatus;
  readonly requestsAborted: boolean;
  readonly inFlightRequestsNote: 'CLIENT_ABORT_DOES_NOT_CANCEL_SERVER_PROCESSING_OR_REVOKE_JWT';
  readonly errors: readonly string[];
}
