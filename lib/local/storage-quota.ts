export type StorageProvider = 'browser' | 'company_folder' | 'google_drive' | 'onedrive';
export type StorageHealth = 'normal' | 'nearing' | 'critical' | 'full' | 'unknown';

export interface StorageQuotaSnapshot {
  provider: StorageProvider;
  usedBytes: number;
  limitBytes: number | null;
  remainingBytes: number | null;
  providerState?: StorageHealth;
  measuredAt: string;
}

export interface StorageQuotaAssessment extends StorageQuotaSnapshot {
  health: StorageHealth;
  usedPercent: number | null;
  runwayMonths: number | null;
}

function safeBytes(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${name} 값이 올바르지 않습니다.`);
  return value;
}

export function quotaSnapshot(input: StorageQuotaSnapshot): StorageQuotaSnapshot {
  const usedBytes = safeBytes(input.usedBytes, '사용량');
  const limitBytes = input.limitBytes === null ? null : safeBytes(input.limitBytes, '전체 용량');
  const remainingBytes = input.remainingBytes === null ? null : safeBytes(input.remainingBytes, '남은 용량');
  if (limitBytes !== null && usedBytes > limitBytes && remainingBytes !== 0) {
    throw new Error('저장공간 사용량이 전체 용량보다 큽니다.');
  }
  if (limitBytes !== null && remainingBytes !== null && remainingBytes > limitBytes) {
    throw new Error('남은 저장공간이 전체 용량보다 큽니다.');
  }
  if (!Number.isFinite(Date.parse(input.measuredAt))) throw new Error('저장공간 확인 시각이 올바르지 않습니다.');
  return { ...input, usedBytes, limitBytes, remainingBytes };
}

const severity: Record<StorageHealth, number> = {
  unknown: 0,
  normal: 1,
  nearing: 2,
  critical: 3,
  full: 4,
};

function moreSevere(left: StorageHealth, right: StorageHealth): StorageHealth {
  return severity[left] >= severity[right] ? left : right;
}

/**
 * Common policy for every customer-owned storage target.
 * - provider-reported failures always win
 * - <=10% remaining warns, <=1% is critical
 * - projected <3 months warns, <1 month is critical
 */
export function assessStorageQuota(
  raw: StorageQuotaSnapshot,
  monthlyGrowthBytes = 0,
): StorageQuotaAssessment {
  const snapshot = quotaSnapshot(raw);
  safeBytes(monthlyGrowthBytes, '월 증가량');

  const { limitBytes, remainingBytes, usedBytes } = snapshot;
  const usedPercent = limitBytes && limitBytes > 0 ? Math.min(100, (usedBytes / limitBytes) * 100) : null;
  const runwayMonths = remainingBytes !== null && monthlyGrowthBytes > 0
    ? remainingBytes / monthlyGrowthBytes
    : null;

  let health: StorageHealth = limitBytes === null || remainingBytes === null ? 'unknown' : 'normal';
  if (remainingBytes !== null && remainingBytes <= 0) health = 'full';
  else if (usedPercent !== null && usedPercent >= 99) health = 'critical';
  else if (usedPercent !== null && usedPercent >= 90) health = 'nearing';

  if (runwayMonths !== null && runwayMonths < 1) health = moreSevere(health, 'critical');
  else if (runwayMonths !== null && runwayMonths < 3) health = moreSevere(health, 'nearing');

  if (snapshot.providerState) health = moreSevere(health, snapshot.providerState);
  return { ...snapshot, health, usedPercent, runwayMonths };
}

export function canStoreBytes(
  raw: StorageQuotaSnapshot,
  requiredBytes: number,
  reserveBytes = 100 * 1024 * 1024,
): boolean {
  const snapshot = quotaSnapshot(raw);
  safeBytes(requiredBytes, '저장할 파일 크기');
  safeBytes(reserveBytes, '안전 여유 공간');
  if (snapshot.remainingBytes === null) return false;
  return snapshot.remainingBytes >= requiredBytes + reserveBytes;
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return '확인 불가';
  safeBytes(bytes, '용량');
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${new Intl.NumberFormat('ko-KR', { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(value)} ${units[unit]}`;
}

export function parseByteString(value: string, name: string): number {
  if (!/^\d+$/.test(value)) throw new Error(`${name} 응답이 올바르지 않습니다.`);
  const parsed = BigInt(value);
  if (parsed > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`${name} 값이 안전 범위를 넘습니다.`);
  return Number(parsed);
}
