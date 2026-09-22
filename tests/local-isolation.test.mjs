import assert from 'node:assert/strict';
import { test } from 'node:test';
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
