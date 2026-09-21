import { z } from 'zod';
import { parseByteString, quotaSnapshot, type StorageQuotaSnapshot } from './storage-quota.ts';

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const googleResponseSchema = z.object({
  storageQuota: z.object({
    limit: z.string().regex(/^\d+$/).optional(),
    usage: z.string().regex(/^\d+$/),
  }).strict(),
}).strict();

const oneDriveResponseSchema = z.object({
  quota: z.object({
    total: z.number().int().nonnegative(),
    used: z.number().int().nonnegative(),
    remaining: z.number().int().nonnegative(),
    state: z.enum(['normal', 'nearing', 'critical', 'exceeded']).optional(),
  }).passthrough(),
}).passthrough();

function requireAccessToken(token: string): string {
  const value = token.trim();
  if (value.length < 20 || /[\r\n]/.test(value)) throw new Error('클라우드 연결 토큰이 올바르지 않습니다.');
  return value;
}

async function requestJson(url: string, token: string, fetcher: FetchLike): Promise<unknown> {
  const response = await fetcher(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${requireAccessToken(token)}`, Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`저장공간 제공자가 응답하지 않았습니다 (${response.status}).`);
  return response.json();
}

export async function fetchGoogleDriveQuota(
  accessToken: string,
  fetcher: FetchLike = fetch,
): Promise<StorageQuotaSnapshot> {
  const parsed = googleResponseSchema.parse(await requestJson(
    'https://www.googleapis.com/drive/v3/about?fields=storageQuota(limit%2Cusage)',
    accessToken,
    fetcher,
  ));
  const usedBytes = parseByteString(parsed.storageQuota.usage, 'Google Drive 사용량');
  const limitBytes = parsed.storageQuota.limit
    ? parseByteString(parsed.storageQuota.limit, 'Google Drive 전체 용량')
    : null;
  return quotaSnapshot({
    provider: 'google_drive',
    usedBytes,
    limitBytes,
    remainingBytes: limitBytes === null ? null : Math.max(0, limitBytes - usedBytes),
    measuredAt: new Date().toISOString(),
  });
}

export async function fetchOneDriveQuota(
  accessToken: string,
  fetcher: FetchLike = fetch,
): Promise<StorageQuotaSnapshot> {
  const parsed = oneDriveResponseSchema.parse(await requestJson(
    'https://graph.microsoft.com/v1.0/me/drive?$select=quota',
    accessToken,
    fetcher,
  ));
  const state = parsed.quota.state === 'exceeded' ? 'full' : parsed.quota.state;
  return quotaSnapshot({
    provider: 'onedrive',
    usedBytes: parsed.quota.used,
    limitBytes: parsed.quota.total,
    remainingBytes: parsed.quota.remaining,
    providerState: state,
    measuredAt: new Date().toISOString(),
  });
}
