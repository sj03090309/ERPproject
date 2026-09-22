import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { heartbeatConfig,runSupabaseHeartbeat } from '../scripts/supabase-heartbeat.mjs';
import { testDatabase } from './helpers/database.mjs';

const validEnvironment={
  SUPABASE_HEARTBEAT_URL:'https://abcdefghijklmnopqrst.supabase.co',
  SUPABASE_HEARTBEAT_PUBLISHABLE_KEY:'sb_publishable_test_value_1234567890',
};

test('Supabase heartbeat uses only the project API endpoint and a publishable key',async()=>{
  const config=heartbeatConfig(validEnvironment);
  const requests=[];
  const value=await runSupabaseHeartbeat(config,{fetchImpl:async(url,init)=>{
    requests.push({url,init});
    return new Response(JSON.stringify({status:'ok'}),{status:200,headers:{'Content-Type':'application/json'}});
  }});
  assert.deepEqual(value,{status:'ok'});
  assert.equal(requests.length,1);
  assert.equal(requests[0].url,'https://abcdefghijklmnopqrst.supabase.co/rest/v1/rpc/platform_heartbeat');
  assert.equal(requests[0].init.method,'POST');
  assert.equal(requests[0].init.body,'{}');
  assert.equal(requests[0].init.headers.apikey,validEnvironment.SUPABASE_HEARTBEAT_PUBLISHABLE_KEY);
  assert.equal(requests[0].init.headers.Authorization,`Bearer ${validEnvironment.SUPABASE_HEARTBEAT_PUBLISHABLE_KEY}`);
  assert.equal('X-Gateway-Key' in requests[0].init.headers,false);
});

test('Supabase heartbeat refuses arbitrary hosts and privileged keys',()=>{
  assert.throws(()=>heartbeatConfig({...validEnvironment,SUPABASE_HEARTBEAT_URL:'http://abcdefghijklmnopqrst.supabase.co'}));
  assert.throws(()=>heartbeatConfig({...validEnvironment,SUPABASE_HEARTBEAT_URL:'https://example.com'}));
  assert.throws(()=>heartbeatConfig({...validEnvironment,SUPABASE_HEARTBEAT_PUBLISHABLE_KEY:['sb','secret_never_use_this_here_1234567890'].join('_')}));
});

test('Supabase heartbeat reports a paused project without exposing response data',async()=>{
  await assert.rejects(
    ()=>runSupabaseHeartbeat(heartbeatConfig(validEnvironment),{fetchImpl:async()=>new Response('',{status:540})}),
    /일시 중지되었습니다\(HTTP 540\)/,
  );
});

test('database heartbeat is public, read-only, and discloses no application data',async()=>{
  const db=await testDatabase();
  try{
    for(const role of ['anon','authenticated']){
      await db.exec(`reset role; set role ${role}`);
      assert.deepEqual((await db.query('select public.platform_heartbeat() value')).rows[0].value,{status:'ok'});
    }
    await db.exec('reset role; set role service_role');
    await assert.rejects(()=>db.query('select public.platform_heartbeat()'));
  }finally{await db.close();}
});

test('daily GitHub workflow invokes only the heartbeat script with repository secrets',async()=>{
  const workflow=await readFile('.github/workflows/supabase-heartbeat.yml','utf8');
  assert.match(workflow,/cron: '17 2 \* \* \*'/);
  assert.match(workflow,/SUPABASE_HEARTBEAT_URL: \$\{\{ secrets\.SUPABASE_HEARTBEAT_URL \}\}/);
  assert.match(workflow,/SUPABASE_HEARTBEAT_PUBLISHABLE_KEY: \$\{\{ secrets\.SUPABASE_HEARTBEAT_PUBLISHABLE_KEY \}\}/);
  assert.match(workflow,/node scripts\/supabase-heartbeat\.mjs/);
  assert.doesNotMatch(workflow,/service_role|sb_secret_/i);
});
