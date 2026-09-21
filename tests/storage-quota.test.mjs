import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assessStorageQuota,
  canStoreBytes,
  formatBytes,
  parseByteString,
} from '../lib/local/storage-quota.ts';
import { fetchGoogleDriveQuota, fetchOneDriveQuota } from '../lib/local/cloud-quota.ts';

const GiB = 1024 ** 3;
const measuredAt = '2026-09-21T00:00:00.000Z';

test('storage quota policy warns before a customer-owned target is full', () => {
  const normal = assessStorageQuota({ provider:'browser', usedBytes:5*GiB, limitBytes:100*GiB, remainingBytes:95*GiB, measuredAt });
  assert.equal(normal.health, 'normal');
  assert.equal(normal.usedPercent, 5);

  const nearing = assessStorageQuota({ provider:'google_drive', usedBytes:91*GiB, limitBytes:100*GiB, remainingBytes:9*GiB, measuredAt });
  assert.equal(nearing.health, 'nearing');

  const critical = assessStorageQuota({ provider:'onedrive', usedBytes:99.5*GiB, limitBytes:100*GiB, remainingBytes:0.5*GiB, measuredAt });
  assert.equal(critical.health, 'critical');

  const projected = assessStorageQuota({ provider:'company_folder', usedBytes:20*GiB, limitBytes:100*GiB, remainingBytes:80*GiB, measuredAt }, 50*GiB);
  assert.equal(projected.health, 'nearing');
  assert.equal(projected.runwayMonths, 1.6);

  const full = assessStorageQuota({ provider:'onedrive', usedBytes:100*GiB, limitBytes:100*GiB, remainingBytes:0, providerState:'full', measuredAt });
  assert.equal(full.health, 'full');
  assert.equal(canStoreBytes(full, 1), false);
  assert.equal(canStoreBytes(normal, 1*GiB, 1*GiB), true);
});

test('quota byte values fail closed on malformed or unsafe provider responses', () => {
  assert.equal(parseByteString('1073741824', 'test'), GiB);
  assert.throws(() => parseByteString('-1', 'test'));
  assert.throws(() => parseByteString(String(BigInt(Number.MAX_SAFE_INTEGER) + 1n), 'test'));
  assert.throws(() => assessStorageQuota({ provider:'browser', usedBytes:-1, limitBytes:1, remainingBytes:1, measuredAt }));
  assert.equal(formatBytes(GiB), '1 GB');
});

test('Google Drive quota adapter uses only the fixed official endpoint', async () => {
  let request;
  const quota = await fetchGoogleDriveQuota('a'.repeat(40), async (url, init) => {
    request = { url:String(url), init };
    return new Response(JSON.stringify({ storageQuota:{ limit:String(15*GiB), usage:String(12*GiB) } }), { status:200 });
  });
  assert.equal(request.url, 'https://www.googleapis.com/drive/v3/about?fields=storageQuota(limit%2Cusage)');
  assert.equal(request.init.headers.Authorization, `Bearer ${'a'.repeat(40)}`);
  assert.equal(quota.remainingBytes, 3*GiB);
  assert.equal(assessStorageQuota(quota).health, 'normal');

  const unlimited = await fetchGoogleDriveQuota('b'.repeat(40), async () => new Response(
    JSON.stringify({ storageQuota:{ usage:'100' } }), { status:200 },
  ));
  assert.equal(unlimited.limitBytes, null);
  assert.equal(assessStorageQuota(unlimited).health, 'unknown');
});

test('OneDrive quota adapter respects provider state and rejects error bodies', async () => {
  const quota = await fetchOneDriveQuota('c'.repeat(40), async (url) => {
    assert.equal(String(url), 'https://graph.microsoft.com/v1.0/me/drive?$select=quota');
    const remaining = 40 * 1024 * 1024;
    return new Response(JSON.stringify({ quota:{ total:5*GiB, used:5*GiB-remaining, remaining, state:'critical' } }), { status:200 });
  });
  assert.equal(quota.providerState, 'critical');
  assert.equal(assessStorageQuota(quota).health, 'critical');
  await assert.rejects(() => fetchOneDriveQuota('c'.repeat(40), async () => new Response('{}', { status:401 })));
  await assert.rejects(() => fetchGoogleDriveQuota('short', async () => new Response('{}', { status:200 })));
});
