// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: ALMACÉN LOCAL DE CUENTAS GESTIONADAS (SOLO DEMO_ISOLATED)
// ============================================================================
// ADVERTENCIA DE ALCANCE:
//   Persistencia local demostrativa en localStorage (sin contraseñas en texto
//   plano y sin modificar dbSeed.ts). En producción se sustituye por Supabase
//   Auth + tabla celex_user_roles con políticas RLS en el servidor.
// ============================================================================

import { isDemoIsolatedMode } from './authModeConfig';

export const LOCAL_MANAGED_ACCOUNTS_STORAGE_KEY = 'sisae_celex_local_managed_accounts_v1';
export const LOCAL_DISABLED_ACCOUNTS_STORAGE_KEY = 'sisae_celex_local_disabled_accounts_v1';

export type ManagedStaffRole = 'ADMIN' | 'COORDINADOR' | 'ADMINISTRATIVO';

export interface LocalManagedAccount {
  id: string;
  rol: ManagedStaffRole;
  nombre: string;
  correo: string;
  identificador: string;
  telefono?: string;
  rfc?: string;
  cargo?: string;
  area?: string;
  aliases?: string[];
  activo: boolean;
  origen: 'BASELINE_DEMO' | 'BOOTSTRAP_LOCAL' | 'GESTION_USUARIOS';
  creadoEn: string;
  actualizadoEn: string;
  creadoPor?: string;
}

const BASELINE_STAFF_ACCOUNTS: readonly LocalManagedAccount[] = [
  {
    id: 'coord-udi-celex-01',
    rol: 'COORDINADOR',
    nombre: 'Ing. Mario Bizarro Moreno',
    correo: 'udi.celex.upiicsa@ipn.mx',
    identificador: 'coordinador',
    telefono: '5556242000',
    cargo: 'Coordinador General CELEX',
    area: 'Unidad de Desarrollo Institucional (UDI) · UPIICSA',
    aliases: ['coordinador', 'udi', 'udi.celex.upiicsa@ipn.mx', 'mario.bizarro@ipn.mx'],
    activo: true,
    origen: 'BASELINE_DEMO',
    creadoEn: '2026-01-10T09:00:00.000Z',
    actualizadoEn: '2026-01-10T09:00:00.000Z',
  },
  {
    id: 'admin-ventanilla-01',
    rol: 'ADMINISTRATIVO',
    nombre: 'Lic. Patricia Morales Estrada',
    correo: 'ventanilla.celex@ipn.mx',
    identificador: 'ventanilla',
    telefono: '5556242010',
    cargo: 'Responsable de Control Escolar y Ventanilla',
    area: 'Control Escolar CELEX · UPIICSA',
    aliases: ['ventanilla', 'administrativo', 'escolar', 'patricia.morales@ipn.mx', 'ventanilla.celex@ipn.mx'],
    activo: true,
    origen: 'BASELINE_DEMO',
    creadoEn: '2026-01-10T09:00:00.000Z',
    actualizadoEn: '2026-01-10T09:00:00.000Z',
  },
];

function cloneBaselineAccounts(): LocalManagedAccount[] {
  return BASELINE_STAFF_ACCOUNTS.map((acc) => ({
    ...acc,
    aliases: acc.aliases ? [...acc.aliases] : undefined,
  }));
}

export function readLocalManagedAccounts(): LocalManagedAccount[] {
  if (!isDemoIsolatedMode()) {
    return [];
  }
  if (typeof localStorage === 'undefined') {
    return cloneBaselineAccounts();
  }
  try {
    const raw = localStorage.getItem(LOCAL_MANAGED_ACCOUNTS_STORAGE_KEY);
    if (!raw) {
      return cloneBaselineAccounts();
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return cloneBaselineAccounts();
    }
    return parsed as LocalManagedAccount[];
  } catch {
    return cloneBaselineAccounts();
  }
}

export function writeLocalManagedAccounts(accounts: LocalManagedAccount[]): void {
  if (!isDemoIsolatedMode() || typeof localStorage === 'undefined') {
    return;
  }
  localStorage.setItem(LOCAL_MANAGED_ACCOUNTS_STORAGE_KEY, JSON.stringify(accounts));
}

export function findManagedAccountByIdentifier(identifier: string): LocalManagedAccount | undefined {
  const lower = (identifier || '').trim().toLowerCase();
  if (!lower) return undefined;
  return readLocalManagedAccounts().find((acc) => {
    if (acc.id.toLowerCase() === lower) return true;
    if (acc.correo.toLowerCase() === lower) return true;
    if (acc.identificador.toLowerCase() === lower) return true;
    if (acc.aliases?.some((a) => a.toLowerCase() === lower)) return true;
    return false;
  });
}

export function findManagedAccountById(id: string): LocalManagedAccount | undefined {
  const cleanId = (id || '').trim();
  if (!cleanId) return undefined;
  return readLocalManagedAccounts().find((acc) => acc.id === cleanId);
}

export function upsertLocalManagedAccount(account: LocalManagedAccount): LocalManagedAccount {
  const current = readLocalManagedAccounts();
  const idx = current.findIndex((a) => a.id === account.id);
  if (idx >= 0) {
    current[idx] = account;
  } else {
    current.push(account);
  }
  writeLocalManagedAccounts(current);
  return account;
}

export function readDisabledAccountMap(): Record<string, { disabledAt: string; updatedBy?: string }> {
  if (!isDemoIsolatedMode() || typeof localStorage === 'undefined') {
    return {};
  }
  try {
    const raw = localStorage.getItem(LOCAL_DISABLED_ACCOUNTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, { disabledAt: string; updatedBy?: string }>)
      : {};
  } catch {
    return {};
  }
}

export function isLocalAccountDisabled(accountKey: string): boolean {
  const map = readDisabledAccountMap();
  return Boolean(map[accountKey]);
}

export function setLocalAccountDisabled(
  accountKey: string,
  disabled: boolean,
  updatedBy?: string
): void {
  if (!isDemoIsolatedMode() || typeof localStorage === 'undefined') {
    return;
  }
  const map = readDisabledAccountMap();
  if (disabled) {
    map[accountKey] = {
      disabledAt: new Date().toISOString(),
      updatedBy,
    };
  } else {
    delete map[accountKey];
  }
  localStorage.setItem(LOCAL_DISABLED_ACCOUNTS_STORAGE_KEY, JSON.stringify(map));
}
