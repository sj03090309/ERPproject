import { fileURLToPath } from 'node:url';

const projectHostPattern=/^[a-z0-9-]+\.supabase\.co$/i;

export class SupabaseHeartbeatError extends Error {}

function required(env,names){
  for(const name of names){
    const value=env[name]?.trim();
    if(value)return value;
  }
  throw new SupabaseHeartbeatError(`${names[0]} 환경변수가 필요합니다.`);
}

export function heartbeatConfig(env=process.env){
  const rawUrl=required(env,['SUPABASE_HEARTBEAT_URL','NEXT_PUBLIC_SUPABASE_URL']);
  const apiKey=required(env,['SUPABASE_HEARTBEAT_PUBLISHABLE_KEY','NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY']);
  let project;
  try{project=new URL(rawUrl);}catch{throw new SupabaseHeartbeatError('Supabase 주소 형식이 올바르지 않습니다.');}
  if(
    project.protocol!=='https:'||project.username||project.password||project.port||
    project.pathname!=='/'||project.search||project.hash||!projectHostPattern.test(project.hostname)
  )throw new SupabaseHeartbeatError('Supabase 주소는 경로 없는 https://<project-ref>.supabase.co 형식이어야 합니다.');
  if(apiKey.length<20||/service[_-]?role|sb_secret_/i.test(apiKey)){
    throw new SupabaseHeartbeatError('publishable key만 사용할 수 있습니다. service_role 또는 secret 키는 허용하지 않습니다.');
  }
  return { origin:project.origin,apiKey };
}

export async function runSupabaseHeartbeat(config,{fetchImpl=fetch,timeoutMs=10_000}={}){
  let response;
  try{
    response=await fetchImpl(`${config.origin}/rest/v1/rpc/platform_heartbeat`,{
      method:'POST',
      headers:{
        apikey:config.apiKey,
        Authorization:`Bearer ${config.apiKey}`,
        'Content-Type':'application/json',
        Accept:'application/json',
        Prefer:'return=representation',
      },
      body:'{}',
      cache:'no-store',
      redirect:'error',
      signal:AbortSignal.timeout(timeoutMs),
    });
  }catch(error){
    throw new SupabaseHeartbeatError('Supabase 연결에 실패했습니다. 네트워크와 프로젝트 상태를 확인하세요.',{cause:error});
  }
  if(response.status===540){
    throw new SupabaseHeartbeatError('Supabase 프로젝트가 일시 중지되었습니다(HTTP 540). Dashboard에서 Resume project를 실행하세요.');
  }
  if(response.status===404){
    throw new SupabaseHeartbeatError('heartbeat DB 함수가 없습니다. 0058_public_database_heartbeat.sql을 먼저 적용하세요.');
  }
  if(!response.ok){
    throw new SupabaseHeartbeatError(`Supabase heartbeat 요청이 거부되었습니다(HTTP ${response.status}).`);
  }
  let payload;
  try{payload=await response.json();}catch{throw new SupabaseHeartbeatError('Supabase heartbeat 응답 형식이 올바르지 않습니다.');}
  if(payload?.status!=='ok')throw new SupabaseHeartbeatError('Supabase heartbeat 응답을 확인하지 못했습니다.');
  return {status:'ok'};
}

export async function main(env=process.env){
  const config=heartbeatConfig(env);
  await runSupabaseHeartbeat(config);
  process.stdout.write(`Supabase database heartbeat completed: ${new URL(config.origin).hostname}\n`);
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  main().catch(error=>{
    process.stderr.write(`${error instanceof Error?error.message:'Supabase heartbeat failed'}\n`);
    process.exitCode=1;
  });
}
