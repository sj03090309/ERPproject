import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { assertDistinctSupabase } from '../scripts/lib/local-isolation.mjs';

test('local server refuses a shared production Supabase project', () => {
  assert.throws(
    () => assertDistinctSupabase('https://shared.supabase.co', 'https://shared.supabase.co/'),
    /같은 Supabase 프로젝트/,
  );
  assert.doesNotThrow(() => assertDistinctSupabase(
    'https://staging.supabase.co', 'https://production.supabase.co',
  ));
});

test('deployment excludes local secrets and locates services beside the production database', () => {
  const dockerIgnore=readFileSync(new URL('../.dockerignore',import.meta.url),'utf8').split('\n');
  for(const privatePath of ['.vercel','.napum-local','**/.env*','**/*.local.sql'])assert.ok(dockerIgnore.includes(privatePath),`Docker context must exclude ${privatePath}`);
  const vercelIgnore=readFileSync(new URL('../.vercelignore',import.meta.url),'utf8').split('\n');
  assert.ok(vercelIgnore.includes('.napum-local'),'Private backups must not be deployed');
  const vercelConfig=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url),'utf8'));
  assert.deepEqual(vercelConfig.regions,['icn1']);
  assert.equal(vercelConfig.services.web.bindings[0].service,'security-gateway');
  assert.ok(vercelConfig.rewrites.every(rule=>rule.destination.service==='web'),'Gateway must remain private');
});
