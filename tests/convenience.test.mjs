import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { sealDraft, openDraft, saveDraft, loadDraft, removeDraft } from '../lib/local/drafts.ts';
import { authCookieOptions, LOGIN_COOKIE_SECONDS } from '../lib/security/login-preference.ts';
import { safeReturnPath } from '../lib/security/return-path.ts';
import { normalizeOtp } from '../lib/form-feedback.ts';

const newKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
const draft = { fields: { memo: ['private draft memo'], quantity: ['17.1234'] }, savedAt: '2026-09-24T00:00:00.000Z' };

test('draft ciphertext is bound to the company, user, vault key and form', async () => {
  const key = await newKey();
  const scope = 'company:user:vault:inventory';
  const sealed = await sealDraft(scope, key, draft);
  assert.ok(!JSON.stringify(sealed).includes('private draft memo'));
  assert.deepEqual(await openDraft(scope, key, sealed), draft);
  await assert.rejects(openDraft('other-company:user:vault:inventory', key, sealed));
  await assert.rejects(openDraft('company:other-user:vault:inventory', key, sealed));
  await assert.rejects(openDraft('company:user:vault:items', key, sealed));
  await assert.rejects(openDraft(scope, await newKey(), sealed));
  const corrupted = { ...sealed, ciphertext: (sealed.ciphertext[0] === 'A' ? 'B' : 'A') + sealed.ciphertext.slice(1) };
  await assert.rejects(openDraft(scope, key, corrupted));
});

test('rapid draft save/delete/remount ordering cannot resurrect a registered draft', async () => {
  const key = await newKey();
  const scope = 'draft-order';
  const a = saveDraft(scope, key, draft);
  const b = saveDraft(scope, key, { ...draft, fields: { memo: ['newer text'] } });
  const c = removeDraft(scope);
  await Promise.all([a, b, c]);
  assert.equal(await loadDraft(scope, key), null);
  await saveDraft(scope, key, draft);
  assert.deepEqual(await loadDraft(scope, key), draft);
  assert.equal(await loadDraft('another-user', key), null);
  await removeDraft(scope);
});

test('a rejected draft does not block later saves and oversized drafts fail', async () => {
  const key = await newKey();
  const scope = 'draft-failure';
  await assert.rejects(saveDraft(scope, key, { ...draft, fields: { memo: ['a'.repeat(4001)] } }));
  await saveDraft(scope, key, draft);
  assert.deepEqual(await loadDraft(scope, key), draft);
  await assert.rejects(sealDraft(scope, key, { ...draft, fields: { memo: Array(30).fill('한'.repeat(4000)) } }));
  await removeDraft(scope);
});

test('login persistence makes only explicitly opted-in cookies persistent and preserves deletion', () => {
  const base = { path: '/', sameSite: 'lax', secure: true, maxAge: 400 * 86400, expires: new Date('2099-01-01') };
  const session = authCookieOptions(base, false);
  assert.equal(session.maxAge, undefined); assert.equal(session.expires, undefined);
  assert.equal(session.secure, true); assert.equal(session.sameSite, 'lax');
  assert.equal(authCookieOptions(base, true).maxAge, LOGIN_COOKIE_SECONDS);
  const removal = { ...base, maxAge: 0 };
  assert.deepEqual(authCookieOptions(removal, true), removal);
  assert.deepEqual(authCookieOptions(removal, false), removal);
});

test('return paths reject external and privileged API redirects and retain only known filters', () => {
  for (const path of ['https://evil.test', '//evil.test', '/\\evil.test', '/%2f%2fevil.test', '/api/workspace', '/login', '/unknown', '/dashboard\n', null, 4]) assert.equal(safeReturnPath(path), null);
  assert.equal(safeReturnPath('/inventory?token=private#secret'), '/inventory');
  assert.equal(safeReturnPath('/deliveries?confirmation=pending&from=2026-09-24&private=x'), '/deliveries?confirmation=pending&from=2026-09-24');
  assert.equal(safeReturnPath('/deliveries?confirmation=invalid&to=unsafe'), '/deliveries');
});

test('OTP paste removes presentation separators without truncating or accepting unrelated text', () => {
  assert.equal(normalizeOtp(' 123 456\n'), '123456');
  assert.equal(normalizeOtp('\u200b123-456\ufeff'), '123456');
  assert.equal(normalizeOtp('1234567'), '1234567');
  assert.equal(normalizeOtp('code: 123456'), 'code:123456');
});
