// Test-only Supabase HTTP adapter backed by the real SQL migrations in PGlite.
// No real Supabase project is contacted. This does not certify hosted MFA/Storage.
import { createServer, request as httpRequest } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';
import { spawn } from 'node:child_process';
import { randomUUID,createHmac,timingSafeEqual } from 'node:crypto';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium, webkit, expect } from '@playwright/test';
import { unzipSync } from 'fflate';
import { testDatabase } from './helpers/database.mjs';
import { pdfBytes,officeBytes,hwpxBytes } from './helpers/documents.mjs';
import { resolveGoBinary } from '../scripts/lib/go-binary.mjs';
import { checkAdminNavigation, checkMobileUI } from './helpers/mobile-ui.mjs';
import { checkTransactionCharts } from './helpers/transaction-charts.mjs';
import { checkBulkConfirm, checkMfaConvenience, checkLoginConvenience, checkDraftAndTable, dropDocuments, checkTransactionConvenience } from './helpers/convenience.mjs';
import { checkWorkspaceLive } from './helpers/workspace-live.mjs';
import { checkDemo } from './helpers/demo.mjs';
import { isNavigationAbort, themeMotion } from './helpers/webkit.mjs';
import { companyBackupFilename,companyObjectFilename } from '../lib/local/company-folder.ts';

const db=await testDatabase();
const requestedBrowser=process.env.NAPUM_BROWSER_ENGINE??'chromium';
if(!['chromium','webkit'].includes(requestedBrowser))throw new Error('NAPUM_BROWSER_ENGINE must be chromium or webkit');
const browserType=requestedBrowser==='webkit'?webkit:chromium;
const productionBuild=process.env.NAPUM_BROWSER_PRODUCTION==='1';
const appBase=`${productionBuild?'https':'http'}://127.0.0.1:3109`;
const authBase=`${productionBuild?'https':'http'}://127.0.0.1:55329`;
const users={};const profiles={};const requests=[];let queue=Promise.resolve();
const signingKey='test-only-local-auth-signing-key';
const gatewayKey='test-only-local-gateway-key-32-characters';
for(const [label,number,type] of [['supplier','8881112222','supplier'],['buyer','9992223331','buyer']]){
  const id=randomUUID(),company=randomUUID(),email=`${label}@test.local`;
  users[label]={id,company,email,sessionId:randomUUID(),aud:'authenticated',role:'authenticated',email_confirmed_at:new Date().toISOString(),app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[id,email]);
  await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type,business_verified_at) values($1,$2,$3,'대표',$4,now())",[company,label,number,type]);
  await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,$3,$4,'admin')",[id,company,label,email]);
}
const staffId=randomUUID(),staffEmail='supplier-staff@test.local';
users.supplierStaff={id:staffId,company:users.supplier.company,email:staffEmail,sessionId:randomUUID(),aud:'authenticated',role:'authenticated',email_confirmed_at:new Date().toISOString(),app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[staffId,staffEmail]);
await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'공급기업 담당자',$3,'staff')",[staffId,users.supplier.company,staffEmail]);
const operatorId=randomUUID(),operatorEmail='operator@test.local';
users.operator={id:operatorId,email:operatorEmail,sessionId:randomUUID(),aud:'authenticated',role:'authenticated',email_confirmed_at:new Date().toISOString(),app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
await db.query('insert into auth.users(id,email,email_confirmed_at,is_anonymous) values($1,$2,now(),false)',[operatorId,operatorEmail]);
const mfaPending=new Set();
const mfaFactorId=randomUUID();
function jwt(user){const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');const data=`${encode({alg:'HS256',typ:'JWT'})}.${encode({sub:user.id,iss:`${authBase}/auth/v1`,aud:'authenticated',role:'authenticated',aal:mfaPending.has(user.id)?'aal1':'aal2',exp:Math.floor(Date.now()/1000)+3600,iat:Math.floor(Date.now()/1000),session_id:user.sessionId,amr:[{method:'password',timestamp:Math.floor(Date.now()/1000)},{method:'totp',timestamp:Math.floor(Date.now()/1000)}]})}`;return data+'.'+createHmac('sha256',signingKey).update(data).digest('base64url');}
for(const user of Object.values(users)){
  await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[user.sessionId,user.id]);
  await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:user.id,aal:'aal2',session_id:user.sessionId})]);
  await db.exec('set role authenticated');
  await db.query('select public.security_session_touch()');
  await db.exec('reset role');
  if(user.id===users.operator.id){profiles[user.id]=null;continue;}
  await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:user.id,aal:'aal2',session_id:user.sessionId})]);
  profiles[user.id]=(await db.query('select public.security_profile() value')).rows[0].value;
}
const invitationState=[{id:randomUUID(),email:'new-hire@company.test',role:'staff',created_at:new Date().toISOString(),expires_at:new Date(Date.now()+6*86_400_000).toISOString(),status:'pending'}];
const incidentState={
  held:false,
  changedAt:null,
  reasonCode:null,
  incidentReference:null,
  members:[
    {userId:users.supplier.id,name:'supplier',email:users.supplier.email,role:'admin',active:true,createdAt:users.supplier.created_at},
    {userId:users.supplierStaff.id,name:'공급기업 담당자',email:users.supplierStaff.email,role:'staff',active:true,createdAt:users.supplierStaff.created_at},
  ],
};
let legacyPlatformConsole=false;
function platformConsole(){const overview={platformAdminCount:1,securityEventCount24h:7,deniedSecurityEventCount24h:1,rateLimitedSecurityEventCount24h:0,lastSecurityEventAt:new Date().toISOString(),securityChainCheckedCount:7,securityChainRecentHealthy:true};return {...(legacyPlatformConsole?{}:{hardeningVersion:60}),overview:legacyPlatformConsole?overview:{...overview,activeCompanyHoldCount:incidentState.held?1:0},administrators:[{userId:users.operator.id,displayName:'플랫폼 운영자',email:users.operator.email,active:true,createdAt:users.operator.created_at,emailConfirmed:true}]};}
const noticeState={active:null,nextId:1};
const lockdownState={active:null};
const liveState={todayVisitors:9};
// 0065 사용 현황 DTO. 실제 SQL 은 tests/usage-dashboard.test.mjs 가 PGlite 로 확인하고, 여기서는 화면만 본다.
function platformDashboard(){
  const today=new Date(Date.now()+9*3_600_000);
  const daily=Array.from({length:30},(_,index)=>{
    const day=new Date(today.getTime()-(29-index)*86_400_000).toISOString().slice(0,10);
    const visitors=index===29?liveState.todayVisitors:(index*7)%11;
    return {day,pageViews:visitors*3,visitors,activeUsers:index%4,signedInVisits:(index%4)*2,newUsers:index%9===0?1:0,newCompanies:index===27?1:0,transactions:index%5};
  });
  return {generatedAt:new Date().toISOString(),today:daily.at(-1).day,
    totals:{companies:2,supplierCompanies:1,buyerCompanies:1,verifiedCompanies:2,users:3,activeAccounts:3,pendingInvitations:1,transactions:42},
    activity:{today:2,last7Days:3,last30Days:3,supplierLast7Days:2,buyerLast7Days:1},
    daily,pageViews7d:{home:12,auth:20,legal:3,workspace:31},businessVerification7d:{matched:2,mismatched:0,apiError:0},
    recentAdminActions:[{action:'platform.incident_target_read',occurredAt:new Date().toISOString(),actorName:'플랫폼 운영자',reasonCode:null,incidentReference:'SEC-BROWSER-001',active:null}],
    notice:noticeState.active};
}
function platformLive(){
  const slot=Math.floor(Date.now()/300_000)*300_000;
  return {...platformDashboard(),lockdown:lockdownState.active,security:{events24h:7,denied24h:1,rateLimited24h:0,activeHolds:incidentState.held?1:0,lastEventAt:new Date().toISOString(),
    recent:Array.from({length:12},(_,index)=>({at:new Date(slot-(11-index)*300_000).toISOString(),denied:index===11?1:0,rateLimited:0})),
    sources:[{companyKey:users.supplier.company,denied:1,rateLimited:0,lastAt:new Date().toISOString()}]}};
}
function platformIncidentTarget(){return {company:{id:users.supplier.company,name:'supplier',businessRegistrationNumber:'8881112222',companyType:'supplier',tier:null},access:{held:incidentState.held,changedAt:incidentState.changedAt,reasonCode:incidentState.reasonCode,incidentReference:incidentState.incidentReference},security:{deniedCount24h:1,rateLimitedCount24h:0,lastEventAt:new Date().toISOString()},members:incidentState.members,memberCount:incidentState.members.length,membersTruncated:false};}
// PGlite's wire adapter uses one underlying session, so only Go owns it after
// seeding. Auth/profile are fixture DTOs; business SQL and privilege tests are real.
await db.exec("create role napum_gateway_test login nosuperuser nocreatedb nocreaterole nobypassrls; grant napum_gateway to napum_gateway_test; set session authorization napum_gateway_test");
const socket=new PGLiteSocketServer({db,port:55330,host:'127.0.0.1'});await socket.start();
const buildDir=await mkdtemp(join(tmpdir(),'napum-gateway-'));
let tlsOptions;
let certificatePath;
if(productionBuild){
  certificatePath=join(buildDir,'test-ca.pem');
  await promisify(execFile)('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',join(buildDir,'test-key.pem'),'-out',certificatePath,'-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1']);
  tlsOptions={key:await readFile(join(buildDir,'test-key.pem')),cert:await readFile(certificatePath)};
  // Trust only this generated local certificate, without weakening app policy.
  setDefaultCACertificates([...getCACertificates('default'),tlsOptions.cert.toString()]);
}
await promisify(execFile)(await resolveGoBinary(),['build','-o',join(buildDir,'gateway'),'.'],{cwd:'services/security-gateway'});
let gatewayOutput='';
const gateway=spawn(join(buildDir,'gateway'),{env:{...process.env,...(certificatePath?{SSL_CERT_FILE:certificatePath}:{}),SUPABASE_URL:authBase,SUPABASE_PUBLISHABLE_KEY:'test-publishable-key',GATEWAY_SHARED_KEY:gatewayKey,GATEWAY_LISTEN:'127.0.0.1:55331',GATEWAY_DB_MAX_CONNS:'1',GATEWAY_DATABASE_URL:'postgres://napum_gateway_test@127.0.0.1:55330/postgres?sslmode=disable'},stdio:['ignore','pipe','pipe']});
gateway.stdout.on('data',c=>gatewayOutput+=c);gateway.stderr.on('data',c=>gatewayOutput+=c);
async function stopGateway(){if(gateway.exitCode!==null||gateway.signalCode!==null)return;const closed=new Promise(resolve=>gateway.once('close',resolve));gateway.kill('SIGTERM');await closed;}
const backendHandler=async(req,res)=>{
  res.setHeader('Access-Control-Allow-Origin',appBase);
  res.setHeader('Access-Control-Allow-Headers','authorization,apikey,content-type,x-client-info,x-supabase-api-version,content-profile,accept-profile,prefer,range,x-upsert');
  res.setHeader('Access-Control-Allow-Methods','GET,POST,DELETE,OPTIONS');res.setHeader('Content-Type','application/json');
  if(req.method==='OPTIONS'){res.end();return;}
  let raw='';for await(const chunk of req)raw+=chunk;
  const body=raw?JSON.parse(raw):{};
  const bearer=req.headers.authorization?.replace('Bearer ','');
  let claims={};try{const parts=bearer.split('.');const expected=createHmac('sha256',signingKey).update(parts.slice(0,2).join('.')).digest();const actual=Buffer.from(parts[2],'base64url');if(expected.length===actual.length&&timingSafeEqual(expected,actual))claims=JSON.parse(Buffer.from(parts[1],'base64url'));}catch{}
  const user=Object.values(users).find(u=>u.id===claims.sub);
  const path=new URL(req.url,'http://localhost').pathname;
  if(path==='/auth/v1/token'){
    const found=Object.values(users).find(u=>u.email===body.email);
    if(!found){res.statusCode=400;res.end(JSON.stringify({code:'invalid_credentials',msg:'invalid'}));return;}
    res.end(JSON.stringify({access_token:jwt(found),refresh_token:'test-refresh-'+found.id,token_type:'bearer',expires_in:3600,user:found}));return;
  }
  if(path==='/auth/v1/factors'&&req.method==='POST'&&user){
    user.factors=[{id:mfaFactorId,factor_type:'totp',status:'unverified',friendly_name:'Test authenticator'}];
    res.end(JSON.stringify({id:mfaFactorId,type:'totp',totp:{secret:'JBSWY3DPEHPK3PXP',qr_code:'<svg xmlns="http://www.w3.org/2000/svg" width="184" height="184"><rect width="184" height="184" fill="white"/><path d="M10 10h40v40H10z" fill="black"/></svg>'}}));return;
  }
  if(path===`/auth/v1/factors/${mfaFactorId}/challenge`&&user){res.end(JSON.stringify({id:'test-challenge',expires_at:Math.floor(Date.now()/1000)+60}));return;}
  if(path===`/auth/v1/factors/${mfaFactorId}/verify`&&user){
    if(body.code!=='123456'){res.statusCode=400;res.end(JSON.stringify({message:'Invalid test code'}));return;}
    mfaPending.delete(user.id);user.factors=[{id:mfaFactorId,factor_type:'totp',status:'verified',friendly_name:'Test authenticator'}];
    res.end(JSON.stringify({access_token:jwt(user),refresh_token:'test-refresh-'+user.id,token_type:'bearer',expires_in:3600,user}));return;
  }
  if(path==='/auth/v1/user'){res.statusCode=user?200:401;res.end(JSON.stringify(user??{message:'not authenticated'}));return;}
  if(path==='/auth/v1/logout'){res.end('{}');return;}
  if(path==='/rest/v1/companies'&&req.method==='GET'&&user){res.end(JSON.stringify({encryption_salt:null,public_key_jwk:null,public_key_registered_at:null}));return;}
  // 쿠키 없는 방문 집계와 공지 읽기는 로그인 없이(anon) 부른다.
  if(path==='/rest/v1/rpc/record_site_visit'){requests.push({name:'record_site_visit',body});res.statusCode=204;res.end();return;}
  if(path==='/rest/v1/rpc/platform_notice'){res.end(JSON.stringify(noticeState.active));return;}
  if(path.startsWith('/rest/v1/rpc/')&&user){
    const name=path.split('/').at(-1);
    if(!['platform_admin_session','platform_admin_console','platform_admin_dashboard','platform_admin_live','platform_admin_member_directory','platform_admin_reveal_member','platform_admin_set_lockdown','platform_admin_incident_lookup','platform_admin_publish_notice','platform_admin_clear_notice','platform_admin_active_incidents','platform_admin_incident_target','platform_admin_incident_history','platform_admin_block_user_sessions','platform_admin_set_company_hold','platform_admin_set_customer_user_active','platform_admin_set_active','security_profile','security_session','security_session_touch','secure_workspace','list_company_invitations','revoke_invitation'].includes(name)){res.statusCode=404;res.end('{}');return;}
    requests.push({name,body});
    if(name==='security_session_touch'){
      const now=Date.now(),admin=user.id===users.operator.id;
      res.end(JSON.stringify({active:true,serverNow:new Date(now).toISOString(),idleExpiresAt:new Date(now+(admin?15:30)*60_000).toISOString(),absoluteExpiresAt:new Date(now+(admin?4:8)*3_600_000).toISOString()}));return;
    }
    if(name==='platform_admin_session'){res.end(JSON.stringify(user.id===users.operator.id?{userId:user.id,displayName:'플랫폼 운영자',email:user.email}:null));return;}
    if(name==='platform_admin_console'){if(user.id!==users.operator.id){res.statusCode=403;res.end(JSON.stringify({code:'42501',message:'platform_admin_required'}));return;}res.end(JSON.stringify(platformConsole()));return;}
    if(name==='platform_admin_dashboard'){if(user.id!==users.operator.id){res.statusCode=403;res.end(JSON.stringify({code:'42501',message:'platform_admin_required'}));return;}if(legacyPlatformConsole){res.statusCode=404;res.end(JSON.stringify({code:'PGRST202',message:'Could not find the function public.platform_admin_dashboard'}));return;}res.end(JSON.stringify(platformDashboard()));return;}
    if(name==='platform_admin_live'){if(user.id!==users.operator.id){res.statusCode=403;res.end(JSON.stringify({code:'42501',message:'platform_admin_required'}));return;}if(legacyPlatformConsole){res.statusCode=404;res.end(JSON.stringify({code:'PGRST202',message:'Could not find the function public.platform_admin_live'}));return;}res.end(JSON.stringify(platformLive()));return;}
    if(name==='platform_admin_incident_lookup'){if(user.id!==users.operator.id){res.statusCode=403;res.end('{}');return;}const value=String(body.p_value).toLowerCase();const match=body.p_kind==='email'?Object.values(users).some(candidate=>candidate.email===value&&candidate.company===users.supplier.company):body.p_kind==='company'&&value===users.supplier.company;res.end(JSON.stringify(match?platformIncidentTarget():null));return;}
    if(name==='platform_admin_set_lockdown'){if(user.id!==users.operator.id||body.p_confirmed!==true){res.statusCode=403;res.end('{}');return;}const changedAt=new Date().toISOString();if(body.p_active){lockdownState.active={since:changedAt,reasonCode:body.p_reason_code,incidentReference:body.p_incident_reference,actorName:'플랫폼 운영자',sessionsRevoked:body.p_revoke_sessions===true};noticeState.active={id:noticeState.nextId++,message:String(body.p_notice).replace(/\s+/g,' ').trim(),tone:'warning',startsAt:changedAt,endsAt:null};}else{lockdownState.active=null;noticeState.active=null;}res.end(JSON.stringify({active:body.p_active,changedAt,reasonCode:body.p_reason_code,incidentReference:body.p_incident_reference,sessionsRevoked:body.p_active===true&&body.p_revoke_sessions===true}));return;}
    if(name==='platform_admin_member_directory'){if(user.id!==users.operator.id){res.statusCode=403;res.end('{}');return;}const rows=[
      {userKey:users.supplierStaff.id,name:'공******',email:'s******@t***.local',role:'staff',active:true,companyKey:users.supplier.company,companyName:'s*******',companyType:'supplier',companyVerified:true,companyHeld:false,mfaEnrolled:false,createdAt:users.supplierStaff.created_at,lastActiveDay:null},
      {userKey:users.supplier.id,name:'s*******',email:'s******@t***.local',role:'admin',active:true,companyKey:users.supplier.company,companyName:'s*******',companyType:'supplier',companyVerified:true,companyHeld:false,mfaEnrolled:true,createdAt:users.supplier.created_at,lastActiveDay:new Date(Date.now()+9*3_600_000).toISOString().slice(0,10)},
    ].filter(row=>body.p_status!=='no_mfa'||!row.mfaEnrolled);res.end(JSON.stringify({total:rows.length,page:body.p_page,pageSize:25,members:rows}));return;}
    if(name==='platform_admin_reveal_member'){if(user.id!==users.operator.id||body.p_confirmed!==true){res.statusCode=403;res.end('{}');return;}res.end(JSON.stringify({userKey:users.supplierStaff.id,name:'공급기업 담당자',email:users.supplierStaff.email,role:'staff',active:true,createdAt:users.supplierStaff.created_at,mfaEnrolled:false,lastActiveDay:null,company:{id:users.supplier.company,name:'supplier',businessRegistrationNumber:'8881112222',companyType:'supplier',verified:true,held:false,createdAt:new Date().toISOString(),memberCount:2},reasonCode:body.p_reason_code,reference:body.p_reference}));return;}
    if(name==='platform_admin_publish_notice'){if(user.id!==users.operator.id||body.p_confirmed!==true){res.statusCode=403;res.end('{}');return;}noticeState.active={id:noticeState.nextId++,message:body.p_message.replace(/\s+/g,' ').trim(),tone:body.p_tone,startsAt:new Date().toISOString(),endsAt:body.p_ends_at};res.end(JSON.stringify(noticeState.active));return;}
    if(name==='platform_admin_clear_notice'){if(user.id!==users.operator.id){res.statusCode=403;res.end('{}');return;}const cleared=Boolean(noticeState.active);noticeState.active=null;res.end(JSON.stringify({cleared}));return;}
    if(name==='platform_admin_active_incidents'){if(user.id!==users.operator.id){res.statusCode=403;res.end(JSON.stringify({code:'42501',message:'platform_admin_required'}));return;}res.end(JSON.stringify({incidents:incidentState.held?[{companyName:'supplier',businessRegistrationNumber:'8881112222',reasonCode:incidentState.reasonCode,incidentReference:incidentState.incidentReference,changedAt:incidentState.changedAt}]:[]}));return;}
    if(name==='platform_admin_incident_target'){if(user.id!==users.operator.id){res.statusCode=403;res.end(JSON.stringify({code:'42501',message:'platform_admin_required'}));return;}res.end(JSON.stringify(body.p_business_registration_number==='8881112222'?platformIncidentTarget():null));return;}
    if(name==='platform_admin_set_company_hold'){incidentState.held=body.p_hold_active;incidentState.changedAt=new Date().toISOString();incidentState.reasonCode=body.p_reason_code;incidentState.incidentReference=body.p_incident_reference;res.end(JSON.stringify({companyId:users.supplier.company,held:incidentState.held,changedAt:incidentState.changedAt,reasonCode:body.p_reason_code,incidentReference:body.p_incident_reference}));return;}
    if(name==='platform_admin_set_customer_user_active'){const member=incidentState.members.find(candidate=>candidate.userId===body.p_user_id);if(member)member.active=body.p_active;res.end(JSON.stringify({userId:body.p_user_id,companyId:users.supplier.company,active:body.p_active,changedAt:new Date().toISOString(),reasonCode:body.p_reason_code,incidentReference:body.p_incident_reference}));return;}
    if(name==='platform_admin_incident_history'){if(user.id!==users.operator.id){res.statusCode=403;res.end('{}');return;}res.end(JSON.stringify({entries:[{action:'platform.customer_sessions_blocked',occurredAt:new Date().toISOString(),reasonCode:'suspected_account_takeover',actorName:'플랫폼 운영자',userId:users.supplier.id}],truncated:false}));return;}
    if(name==='platform_admin_block_user_sessions'){if(user.id!==users.operator.id){res.statusCode=403;res.end('{}');return;}res.end(JSON.stringify({userId:body.p_user_id,companyId:users.supplier.company,changedAt:new Date().toISOString(),reasonCode:body.p_reason_code,incidentReference:body.p_incident_reference}));return;}
    if(name==='platform_admin_set_active'){res.end(JSON.stringify({userId:body.p_user_id,active:body.p_active}));return;}
    // 보낸 초대 목록·취소: DB 함수(0063·0044)의 권한 규칙은 tests/database.test.mjs 가 실제 SQL 로 확인하고, 여기서는 화면만 본다.
    if(name==='list_company_invitations'){res.end(JSON.stringify(user.id===users.supplier.id?invitationState:[]));return;}
    if(name==='revoke_invitation'){const invitation=invitationState.find(row=>row.id===body.p_invitation_id&&row.status==='pending');if(!invitation||user.id!==users.supplier.id){res.statusCode=403;res.end(JSON.stringify({code:'42501',message:'invitation_not_found'}));return;}invitation.status='revoked';res.end(JSON.stringify({id:invitation.id}));return;}
    if(name==='secure_workspace'){res.statusCode=403;res.end(JSON.stringify({code:'42501',message:'permission denied for function secure_workspace'}));return;}
    res.end(JSON.stringify(name==='security_profile'?profiles[user.id]:{provisioned:Boolean(profiles[user.id]),suspended:false}));return;
  }
  res.statusCode=404;res.end('{}');
};
const safeBackendHandler=(req,res)=>{
  void backendHandler(req,res).catch(error=>{
    if(error?.code==='ECONNRESET'||error?.message==='aborted')return;
    console.error('Test auth adapter failed:',error?.message??'unknown');
    if(!res.destroyed){res.statusCode=500;res.end('{}');}
  });
};
const backend=productionBuild?createHttpsServer(tlsOptions,safeBackendHandler):createServer(safeBackendHandler);
await new Promise(resolve=>backend.listen(55329,'127.0.0.1',resolve));
let output='';
const appEnv={...process.env,SECURITY_GATEWAY_URL:'http://127.0.0.1:55331',GATEWAY_SHARED_KEY:gatewayKey,NAPUM_TEST_DIST_DIR:'.next-security-browser',NEXT_PUBLIC_SUPABASE_URL:authBase,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'test-publishable-key',NEXT_PUBLIC_SITE_URL:appBase,NEXT_PUBLIC_DEMO_MODE:'1'};
if(productionBuild)Object.assign(appEnv,{NODE_EXTRA_CA_CERTS:certificatePath,SECURITY_GATEWAY_PRIVATE_HTTP_HOST:'127.0.0.1'});
if(productionBuild){
  try { await promisify(execFile)(process.execPath,['node_modules/next/dist/bin/next','build'],{env:appEnv,maxBuffer:4*1024*1024}); }
  catch(error){await stopGateway();await new Promise(resolve=>backend.close(resolve));await socket.stop();await db.close();throw error;}
}
const tlsProxy=productionBuild?createHttpsServer(tlsOptions,(req,res)=>{
  const upstream=httpRequest({hostname:'127.0.0.1',port:3110,path:req.url,method:req.method,headers:{...req.headers,'x-forwarded-proto':'https'}},response=>{res.writeHead(response.statusCode,response.headers);response.pipe(res);});
  upstream.on('error',()=>{if(!res.destroyed&&!res.headersSent){res.writeHead(502);res.end();}});
  req.on('error',()=>upstream.destroy());
  res.on('error',()=>upstream.destroy());
  req.pipe(upstream);
}):null;
if(tlsProxy)await new Promise(resolve=>tlsProxy.listen(3109,'127.0.0.1',resolve));
const app=spawn(process.execPath,['node_modules/next/dist/bin/next',productionBuild?'start':'dev','--hostname','127.0.0.1','--port',productionBuild?'3110':'3109'],{
  env:appEnv,stdio:['ignore','pipe','pipe'],
});
app.stdout.on('data',chunk=>output+=chunk);app.stderr.on('data',chunk=>output+=chunk);
let browser;let activePage;
try{
  for(let i=0;i<120;i++){
    if(gateway.exitCode!==null)throw new Error('Gateway exited: '+gatewayOutput);
    if(app.exitCode!==null)throw new Error('Test app exited: '+output.slice(-3000));
    try{if((await fetch(`${appBase}/login`)).ok)break;}catch{}
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  const health=await fetch(`${appBase}/api/health`);
  assert.equal(health.status,200);
  assert.deepEqual(await health.json(),{status:'ok'});
  for (const attack of [
    {origin:'https://attacker.invalid',authorization:'Bearer invalid',type:'application/json',body:'{"operation":"state","payload":{}}',status:403},
    {origin:appBase,authorization:'',type:'application/json',body:'{}',status:401},
    {origin:appBase,authorization:'Bearer invalid',type:'text/plain',body:'{}',status:415},
    {origin:appBase,authorization:'Bearer invalid',type:'application/json',body:'x'.repeat(16385),status:413},
    {origin:appBase,authorization:'Bearer invalid',type:'application/json',body:'{"operation":"__proto__","payload":{}}',status:400},
    {origin:appBase,authorization:'Bearer invalid',type:'application/json',body:'{"operation":"state","operation":"state","payload":{}}',status:400},
    {origin:appBase,authorization:'Bearer invalid',type:'application/json',body:'{"operation":"state","payload":{}}',status:401},
  ]) {
    const response=await fetch(`${appBase}/api/workspace`,{method:'POST',headers:{Origin:attack.origin,Authorization:attack.authorization,'Content-Type':attack.type},body:attack.body});
    assert.equal(response.status,attack.status,'Hostile request passed the API boundary');
    assert.deepEqual(Object.keys(await response.json()),['error']);
  }
  // 방문 집계: 같은 출처·사람 브라우저·추적 허용일 때만, 화면 묶음과 지문만 보낸다(IP 원문 없음). 운영자 화면은 세지 않는다.
  const visitAgent='Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
  for(const visit of [
    {path:'/login',headers:{},recorded:'auth'},
    {path:'/dashboard',headers:{'Sec-Fetch-Site':'same-origin'},recorded:'workspace'},
    {path:'/platform-admin',headers:{},recorded:null},
    {path:'/login',headers:{'Sec-GPC':'1'},recorded:null},
    {path:'/login',headers:{'User-Agent':'Mozilla/5.0 (compatible; Googlebot/2.1)'},recorded:null},
    {path:'/login',headers:{'Sec-Fetch-Site':'cross-site'},recorded:null},
  ]){
    const before=requests.filter(request=>request.name==='record_site_visit').length;
    const response=await fetch(`${appBase}/api/visit`,{method:'POST',headers:{'Content-Type':'application/json','User-Agent':visitAgent,...visit.headers},body:JSON.stringify({path:visit.path})});
    assert.equal(response.status,204);
    for(let i=0;i<100&&requests.filter(request=>request.name==='record_site_visit').length===before;i++)await new Promise(resolve=>setTimeout(resolve,visit.recorded?50:5));
    const recorded=requests.filter(request=>request.name==='record_site_visit').slice(before);
    assert.equal(recorded.length,visit.recorded?1:0,`Visit ${visit.path} ${JSON.stringify(visit.headers)}`);
    if(visit.recorded){
      assert.deepEqual(Object.keys(recorded[0].body).sort(),['p_fingerprint','p_page_group']);
      assert.equal(recorded[0].body.p_page_group,visit.recorded);
      assert.match(recorded[0].body.p_fingerprint,/^[0-9a-f]{64}$/);
    }
  }
  browser=await browserType.launch({
    headless:true,
    ...(process.env.NAPUM_BROWSER_EXECUTABLE?{executablePath:process.env.NAPUM_BROWSER_EXECUTABLE}:{}),
  });
  const context=await browser.newContext({ignoreHTTPSErrors:productionBuild});const page=await context.newPage();activePage=page;const errors=[];const traffic=[];
  const expectedBrowserAbortErrors=[];
  let successfulSessionTouches=0;
  page.on('requestfailed',request=>console.error('Browser request failed:',new URL(request.url()).pathname,request.failure()?.errorText));
  context.on('request',request=>traffic.push({url:request.url(),body:request.postData()??''}));
  page.on('pageerror',e=>{
    if(requestedBrowser==='webkit'&&isNavigationAbort(e.message)){
      expectedBrowserAbortErrors.push(e.message);return;
    }
    errors.push(e.message);
  });
  page.on('response',async res=>{
    if(res.url().endsWith('/security_session_touch')&&res.ok())successfulSessionTouches++;
    if(res.url().endsWith('/api/workspace')){try{const body=await res.json();if(!res.ok()||body.error)console.error('Workspace failure',res.status(),body);}catch{}}
  });
  await page.goto(`${appBase}/login`);
  const buttonMotion=await page.getByRole('button',{name:'로그인',exact:true}).evaluate(element=>{
    const style=getComputedStyle(element);return {property:style.transitionProperty,duration:style.transitionDuration};
  });
  assert.match(buttonMotion.property,/transform/);
  assert.ok(Math.max(...buttonMotion.duration.split(',').map(value=>Number.parseFloat(value)))>=0.1,
    `Button motion is unexpectedly missing: ${buttonMotion.duration}`);
  await page.emulateMedia({reducedMotion:'reduce'});
  const reducedMotionDuration=await page.getByRole('button',{name:'로그인',exact:true}).evaluate(element=>getComputedStyle(element).transitionDuration);
  assert.ok(Math.max(...reducedMotionDuration.split(',').map(value=>Number.parseFloat(value)))<=0.001,
    `Reduced motion did not shorten transitions: ${reducedMotionDuration}`);
  await page.emulateMedia({reducedMotion:themeMotion(requestedBrowser)});
  await page.getByText('화면 표시',{exact:true}).click();
  await page.getByRole('button',{name:'다크 모드'}).click();
  await page.locator('html[data-theme="dark"]').waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme-preference'),'dark');
  assert.equal((await context.cookies()).find(cookie=>cookie.name==='erp-theme')?.value,'dark');
  await page.reload();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  await page.getByText('화면 표시',{exact:true}).click();
  await page.getByRole('button',{name:'기기 설정'}).click();
  await page.waitForFunction(()=>!document.documentElement.dataset.theme);
  await page.getByText('화면 표시',{exact:true}).click();
  await page.screenshot({path:`/tmp/erp-login-${requestedBrowser}.png`,fullPage:true});
  async function login(label,destination='dashboard'){await page.goto(`${appBase}/login`);await page.getByRole('heading',{name:'로그인',exact:true}).waitFor();await page.getByLabel('이메일',{exact:true}).fill(users[label].email);await page.getByLabel('비밀번호',{exact:true}).fill('TestPassword2026!');await page.getByRole('button',{name:'로그인',exact:true}).click();await page.waitForURL(`**/${destination}`);}
  // 새 장부는 비밀번호를 두 번 받는다. 처음 만들 때 한 번은 다르게 넣어 장부가 만들어지지 않는지도 본다.
  let confirmMismatchChecked=false;
  async function unlock(){
    const secret='local-only-private-passphrase-2026!';const button=page.getByRole('button',{name:/^(장부 열기|장부 만들기)$/});
    await expect(button).toBeEnabled();await page.getByLabel('장부 비밀번호',{exact:true}).fill(secret);
    const confirm=page.getByLabel('장부 비밀번호 다시 입력',{exact:true});
    if(await confirm.count()){
      if(!confirmMismatchChecked){
        confirmMismatchChecked=true;await confirm.fill(`${secret}x`);await button.click();
        await page.getByText('두 비밀번호가 달라요',{exact:false}).waitFor();
        assert.equal(await page.getByRole('button',{name:'백업 파일 받기',exact:true}).count(),0,'A ledger was created with mismatched passphrases');
        assert.equal(await confirm.inputValue(),'','The mismatched confirmation stayed in the field');
      }
      await confirm.fill(secret);
    }
    await button.click();await page.getByRole('button',{name:'백업 파일 받기',exact:true}).waitFor();
  }
  // 설정 화면에는 아래쪽에도 로그아웃 버튼이 있다. 어느 화면에서든 첫 번째(사이드바) 버튼을 쓴다.
  async function logout(){await page.getByRole('button',{name:'로그아웃',exact:true}).first().click();await page.waitForURL('**/login');}
  async function open(path){await page.goto(appBase+path);await unlock();}
  mfaPending.add(users.supplierStaff.id);
  try{await checkMfaConvenience({browser,appBase,email:users.supplierStaff.email,productionBuild});}finally{mfaPending.delete(users.supplierStaff.id);}
  await checkLoginConvenience({page,context,appBase,email:users.supplier.email});
  await login('supplier');
  const customerState = await context.storageState();
  assert.equal(await page.locator('.route-motion').evaluate(element=>getComputedStyle(element).animationName),'route-enter');
  await page.getByText('님, 안녕하세요').waitFor();
  await page.locator('.workspace-company').getByText('협력사 · 관리자',{exact:true}).waitFor();
  await page.screenshot({path:'/tmp/erp-dashboard-company-admin.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Mobile dashboard overflows');
  // 휴대폰에서는 메뉴 다섯 개가 모두 아래 탭에 보인다(전체 메뉴 시트 없음).
  for(const label of ['홈','장부','거래 확인','제출 서류','설정'])await page.getByRole('navigation',{name:'자주 쓰는 메뉴'}).getByRole('link',{name:label,exact:true}).waitFor();
  await page.screenshot({path:'/tmp/erp-dashboard-mobile.png',fullPage:true});
  await page.setViewportSize({width:1280,height:900});
  await page.goto(`${appBase}/settings`);
  await page.getByRole('button',{name:'다크 모드'}).first().click();
  await page.locator('html[data-theme="dark"]').waitFor();
  await page.goto(`${appBase}/dashboard`);
  await page.waitForTimeout(200);
  await page.screenshot({path:'/tmp/erp-dashboard-company-admin-dark.png',fullPage:true});
  await page.goto(`${appBase}/settings`);
  await page.getByRole('button',{name:'기기 설정'}).first().click();
  await page.waitForFunction(()=>!document.documentElement.dataset.theme);
  await page.goto(`${appBase}/dashboard`);
  const sessionReadsBeforeSettings={
    admin:requests.filter(request=>request.name==='platform_admin_session').length,
    access:requests.filter(request=>request.name==='security_session').length,
    profile:requests.filter(request=>request.name==='security_profile').length,
  };
  await page.goto(`${appBase}/settings`);
  await page.getByText('무설치 웹 사용',{exact:true}).waitFor();
  // 로그인 비밀번호는 설정에서 재설정 메일로 바꾼다(지금 세션을 다시 로그인시키지 않는다).
  await page.getByRole('button',{name:'비밀번호 바꾸기 메일 받기',exact:true}).waitFor();
  await page.getByText('회사 폴더에 자동으로 백업하기',{exact:true}).click();
  await page.getByText(/여러 사람이 함께 편집하는 기능은 아니에요/).waitFor();
  assert.equal(requests.filter(request=>request.name==='platform_admin_session').length-sessionReadsBeforeSettings.admin,1);
  assert.equal(requests.filter(request=>request.name==='security_session').length-sessionReadsBeforeSettings.access,1);
  assert.equal(requests.filter(request=>request.name==='security_profile').length-sessionReadsBeforeSettings.profile,1);
  // 관리자는 보낸 초대를 보고 기다리는 초대를 취소할 수 있다.
  const sentInvitation=page.getByRole('list',{name:'보낸 초대 목록'}).locator(':scope > li').filter({hasText:'new-hire@company.test'});
  await expect(sentInvitation).toContainText('기다리는 중');await sentInvitation.locator('summary').click();
  page.once('dialog',dialog=>void dialog.accept());await sentInvitation.getByRole('button',{name:'초대 취소',exact:true}).click();
  await page.getByText('new-hire@company.test 초대를 취소했어요.',{exact:true}).waitFor();await expect(sentInvitation).toContainText('취소함');
  await page.screenshot({path:'/tmp/erp-company-folder-settings.png',fullPage:true});
  await logout();
  await login('supplierStaff');
  await page.getByText('님, 안녕하세요').waitFor();
  await page.locator('.workspace-company').getByText('협력사 · 담당자',{exact:true}).waitFor();
  await page.screenshot({path:'/tmp/erp-dashboard-company-staff.png',fullPage:true});
  await page.goto(`${appBase}/settings`);
  await page.getByRole('heading',{name:'설정',exact:true}).waitFor();
  await page.getByText('직원 초대와 권한 변경은 관리자에게 부탁해 주세요.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'+ 직원 초대하기',exact:true}).count(),0);
  await logout();
  await login('supplier');
  // An unhydrated/offline script must never fall back to sending the vault
  // passphrase in a native GET or POST form submission.
  const noJs=await browser.newContext({ignoreHTTPSErrors:productionBuild,javaScriptEnabled:false,storageState:await context.storageState()});
  noJs.on('request',request=>traffic.push({url:request.url(),body:request.postData()??''}));
  const noJsPage=await noJs.newPage();await noJsPage.goto(`${appBase}/evidence`);
  const noJsPassphrases=noJsPage.locator('input[name="passphrase"]');
  assert.ok(await noJsPassphrases.count()>0,'No passphrase form was server-rendered');
  assert.ok(await noJsPassphrases.evaluateAll(inputs=>inputs.every(input=>input.form?.getAttribute('method')==='dialog')),
    'A passphrase form can submit over the network without JavaScript');
  assert.equal(noJsPage.url(),`${appBase}/evidence`);await noJs.close();
  await open('/items');await checkDraftAndTable({page,open,engine:requestedBrowser});await page.getByLabel('품목명',{exact:true}).fill('SensitiveWidget-PRIVATE');await page.getByLabel('품목 코드 (선택)',{exact:true}).fill('SECRET-CODE');await page.getByRole('button',{name:'저장하기',exact:true}).click();await page.getByRole('list',{name:'품목 목록'}).getByText('SensitiveWidget-PRIVATE',{exact:true}).waitFor();
  // 아직 거래에 쓰지 않은 품목은 고치고 지울 수 있다(보낸 거래가 쓰는 품목은 lib/local/masters.ts 가 막는다).
  await page.getByRole('button',{name:'+ 품목 추가하기',exact:true}).click();await page.getByLabel('품목명',{exact:true}).fill('Typo-Item');await page.getByRole('button',{name:'저장하기',exact:true}).click();
  const itemRows=page.getByRole('list',{name:'품목 목록'}).locator(':scope > li');
  const typoRow=itemRows.filter({hasText:'Typo-Item'});await typoRow.locator('summary').click();
  await typoRow.getByRole('button',{name:'고치기',exact:true}).click();await typoRow.getByLabel('품목명',{exact:true}).fill('Fixed-Item');
  await typoRow.getByRole('button',{name:'고친 내용 저장',exact:true}).click();await page.getByText('‘Fixed-Item’ 품목을 고쳤어요.',{exact:true}).waitFor();
  const fixedRow=itemRows.filter({hasText:'Fixed-Item'});await expect(fixedRow).toHaveCount(1);
  if(!await fixedRow.getByRole('button',{name:'지우기',exact:true}).isVisible())await fixedRow.locator('summary').click();
  page.once('dialog',dialog=>dialog.accept());await fixedRow.getByRole('button',{name:'지우기',exact:true}).click();
  await page.getByText('품목을 지웠어요.',{exact:true}).waitFor();await expect(itemRows.filter({hasText:'Fixed-Item'})).toHaveCount(0);
  await open('/partners');await page.getByLabel('거래처명',{exact:true}).fill('PrivateBuyerName');
  // 붙여 넣은 번호의 하이픈은 지우고, 검증번호가 틀린 번호는 저장하지 않는다.
  await page.getByLabel('사업자등록번호',{exact:true}).fill('999-22-23332');await page.getByRole('button',{name:'저장하기',exact:true}).click();await page.getByText('사업자등록번호 10자리를 다시 확인해 주세요.').first().waitFor();
  await page.getByLabel('사업자등록번호',{exact:true}).fill('999-22-23331');await page.getByLabel('연락처 (선택)',{exact:true}).fill('private-contact@example.test');await page.getByLabel('결제 조건 (선택)',{exact:true}).fill('PRIVATE-contract');await page.getByRole('button',{name:'저장하기',exact:true}).click();await page.getByRole('list',{name:'거래처 목록'}).getByText('PrivateBuyerName',{exact:true}).waitFor();
  await page.getByRole('list',{name:'거래처 목록'}).getByText('999-22-23331',{exact:true}).first().waitFor();
  // 열린 장부는 탭 메모리에 있다. 장부 메뉴와 다른 메뉴를 오가도 비밀번호를 다시 묻지 않고, '잠그기'는 어디서든 잠근다.
  const mainMenu=page.getByRole('navigation',{name:'주요 메뉴'});const ledgerMenu=page.getByRole('navigation',{name:'장부 메뉴'});
  await ledgerMenu.getByRole('link',{name:'서류',exact:true}).click();await page.waitForURL('**/evidence');
  await page.getByRole('button',{name:'백업 파일 받기',exact:true}).waitFor();
  await mainMenu.getByRole('link',{name:'거래 확인',exact:true}).click();await page.waitForURL('**/deliveries');
  await mainMenu.getByRole('link',{name:'장부',exact:true}).click();await page.waitForURL('**/inventory');
  await page.getByRole('button',{name:'백업 파일 받기',exact:true}).waitFor();
  // '/inventory' 의 관리자 백업 확인 칸에도 '장부 비밀번호' 입력이 있으므로 잠금 화면 제목으로 판단한다.
  const gateTitle=page.getByRole('heading',{name:/^장부 비밀번호를 (입력해|만들어) 주세요$/});
  assert.equal(await gateTitle.count(),0,'The open ledger asked for the passphrase again after menu navigation');
  await page.getByRole('button',{name:'잠그기',exact:true}).click();
  await ledgerMenu.getByRole('link',{name:'품목',exact:true}).click();await page.waitForURL('**/items');
  await gateTitle.waitFor();
  assert.equal(await page.getByRole('button',{name:'백업 파일 받기',exact:true}).count(),0,'A locked ledger reopened on navigation');
  // 장부 비밀번호 바꾸기: 바꾼 뒤에는 새 비밀번호로만 열린다. 뒤 단계가 같은 비밀번호를 쓰므로 원래대로 되돌린다.
  async function changeLedgerPassphrase(from,to){
    await page.getByRole('button',{name:'비밀번호 바꾸기',exact:true}).click();
    await page.getByLabel('지금 장부 비밀번호',{exact:true}).fill(from);
    await page.getByLabel('새 장부 비밀번호',{exact:true}).fill(to);await page.getByLabel('새 장부 비밀번호 다시 입력',{exact:true}).fill(to);
    await page.getByRole('button',{name:'새 비밀번호로 바꾸기',exact:true}).click();
    await page.getByText('장부 비밀번호를 바꿨어요.',{exact:false}).waitFor();
  }
  const changedPassphrase='changed-ledger-passphrase-2026!';
  await unlock();await changeLedgerPassphrase('local-only-private-passphrase-2026!',changedPassphrase);
  await page.getByRole('button',{name:'잠그기',exact:true}).click();await gateTitle.waitFor();
  await page.getByLabel('장부 비밀번호',{exact:true}).fill('local-only-private-passphrase-2026!');await page.getByRole('button',{name:'장부 열기',exact:true}).click();
  await page.getByText('장부 비밀번호가 맞지 않거나',{exact:false}).waitFor();
  await page.getByLabel('장부 비밀번호',{exact:true}).fill(changedPassphrase);await page.getByRole('button',{name:'장부 열기',exact:true}).click();
  await page.getByRole('button',{name:'백업 파일 받기',exact:true}).waitFor();
  await changeLedgerPassphrase(changedPassphrase,'local-only-private-passphrase-2026!');
  await open('/evidence');
  const documents=[{name:'PRIVATE-contract.pdf',mimeType:'application/pdf',buffer:pdfBytes},
    {name:'PRIVATE-ledger.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from(officeBytes())},
    {name:'PRIVATE-original.hwpx',mimeType:'application/octet-stream',buffer:Buffer.from(hwpxBytes)}];
  await dropDocuments(page,documents);
  await page.getByRole('button',{name:'저장하기',exact:true}).click();
  await page.getByText('서류 3개를 저장했어요.',{exact:true}).waitFor();
  const documentRows=page.getByRole('list',{name:'서류 목록'}).locator(':scope > li');
  const original=documentRows.filter({hasText:'PRIVATE-contract.pdf'});
  await original.locator('summary').first().click();
  await original.getByRole('button',{name:'바뀌지 않았는지 확인',exact:true}).click();
  await original.getByText('저장할 때와 똑같아요.',{exact:true}).waitFor();
  await original.getByText('다른 파일과 같은지 비교하기',{exact:true}).click();
  await original.getByLabel('PRIVATE-contract.pdf와 비교할 파일').setInputFiles({...documents[0],name:'renamed.pdf'});
  await original.getByText('고른 파일과 저장한 서류가 같아요.',{exact:true}).waitFor();
  await original.getByLabel('PRIVATE-contract.pdf와 비교할 파일').setInputFiles({...documents[0],buffer:Buffer.concat([pdfBytes,Buffer.from('changed')])});
  await original.getByText('고른 파일은 저장한 서류와 달라요.',{exact:true}).waitFor();
  const originalDownload=page.waitForEvent('download');await original.getByRole('button',{name:'내려받기',exact:true}).click();
  const downloaded=await originalDownload;assert.equal(downloaded.suggestedFilename(),'PRIVATE-contract.pdf');
  assert.deepEqual(await readFile(await downloaded.path()),pdfBytes);
  await page.getByRole('button',{name:'+ 서류 올리기',exact:true}).click();
  await page.getByLabel('올릴 서류').setInputFiles([documents[0]]);
  await page.getByRole('button',{name:'저장하기',exact:true}).click();
  await page.getByText(/똑같은 파일 1개는 이미 있어서 건너뛰었어요/).waitFor();
  await expect(documentRows).toHaveCount(3);
  await page.getByRole('button',{name:'+ 서류 올리기',exact:true}).click();
  await page.getByLabel('올릴 서류').setInputFiles({...documents[0],buffer:Buffer.concat([pdfBytes,Buffer.from('revision-two')])});
  await page.getByRole('button',{name:'저장하기',exact:true}).click();
  await page.getByText('서류 1개를 저장했어요.',{exact:true}).waitFor();
  await expect(documentRows).toHaveCount(4);
  await page.screenshot({path:'/tmp/erp-original-documents.png',fullPage:true});
  await open('/inventory');
  const deliveryDate=new Date().toISOString().slice(0,10);
  const futureDueDate=new Date(Date.now()+30*24*60*60*1000).toISOString().slice(0,10);
  const transactionRows=page.getByRole('list',{name:'거래 목록'}).locator(':scope > li');
  async function record(kind){
    await page.getByRole('button',{name:'+ 거래 기록하기',exact:true}).click();
    await page.getByRole('radio',{name:kind==='inbound'?/^입고/:/^납품/}).check();
    await page.getByLabel('품목',{exact:true}).selectOption({label:'SensitiveWidget-PRIVATE'});await page.getByLabel('거래처',{exact:true}).selectOption({label:'PrivateBuyerName'});
    await page.getByLabel('수량',{exact:true}).fill(kind==='inbound'?'10':'2');await page.getByLabel('단가 (1개 값)',{exact:true}).fill('17.3519');
    // 저장 전에 등록될 금액을 보여 준다(수량 × 단가, 반올림 방식은 서버 금액과 같다).
    await page.getByText(kind==='inbound'?'173.519원':'34.7038원',{exact:true}).waitFor();
    await page.getByLabel('거래일',{exact:true}).fill(deliveryDate);await page.getByLabel('결제일',{exact:true}).fill(futureDueDate);
    await page.getByText('메모 · 서류 붙이기').click();await page.getByLabel('메모',{exact:true}).fill('TOP-SECRET-MEMO');
    if(kind==='outbound')await page.getByLabel('PRIVATE-contract.pdf',{exact:true}).first().check();
    await page.getByRole('button',{name:'저장하기',exact:true}).click();
  }
  await record('inbound');await transactionRows.filter({hasText:'저장됨'}).waitFor();
  let recordAckLost=false;
  const dropRecordAck=async route=>{
    const body=route.request().postDataJSON();
    if(!recordAckLost&&body.operation==='record'){
      recordAckLost=true;const response=await route.fetch();assert.equal(response.status(),200);await route.abort('failed');return;
    }
    await route.continue();
  };
  await page.route('**/api/workspace',dropRecordAck);
  await record('outbound');
  await page.getByText('저장했지만 상대 회사에는 아직 보내지 못했어요. 목록에서 ‘다시 보내기’를 눌러 주세요.',{exact:true}).waitFor();
  // 저장이 끝나면 쓰기 화면을 닫고 목록으로 돌아간다(같은 거래를 두 번 저장하지 않게).
  await page.getByRole('button',{name:'+ 거래 기록하기',exact:true}).waitFor();
  const unsent=transactionRows.filter({hasText:'보내지 못함'});
  await unsent.locator('summary').click();await unsent.getByRole('button',{name:'다시 보내기',exact:true}).click();
  await page.getByText('상대 회사에 보냈어요.',{exact:true}).waitFor();
  await expect(transactionRows.filter({hasText:'보냄'})).toHaveCount(1);
  await page.unroute('**/api/workspace',dropRecordAck);

  await checkTransactionConvenience({page,appBase,open,engine:requestedBrowser});
  const serialized=JSON.stringify(requests);
  for(const value of ['SensitiveWidget-PRIVATE','SECRET-CODE','PrivateBuyerName','private-contact@example.test','PRIVATE-contract','TOP-SECRET-MEMO','17.3519','local-only-private-passphrase','PRIVATE-UNSAVED-DRAFT','PRIVATE-DRAFT-SPEC'])assert.ok(!serialized.includes(value),`Private data crossed API boundary: ${value}`);
  const network=JSON.stringify(traffic);
  for(const value of [...documents.map(file=>file.name),'PRIVATE-PDF-CONTENT','PRIVATE-OFFICE-CONTENT','PRIVATE-HWPX-CONTENT',
    ...documents.map(file=>file.buffer.toString('base64')),'local-only-private-passphrase','no-javascript-private-passphrase',changedPassphrase])assert.ok(!network.includes(value),`Private document crossed network boundary: ${value.slice(0,60)}`);
  assert.ok(traffic.every(request=>[appBase,authBase].includes(new URL(request.url).origin)),'Unexpected third-party browser request');
  const download=page.waitForEvent('download');await page.getByRole('button',{name:'백업 파일 받기',exact:true}).click();const downloadedBackup=await download;
  const backupBytes=await readFile(await downloadedBackup.path());
  const backupData=JSON.parse(backupBytes.toString('utf8'));
  const backupNamespace=`${users.supplier.company}:${users.supplier.id}`;
  const folderFiles={
    [companyBackupFilename(backupNamespace)]:JSON.stringify(backupData.envelope),
    ...Object.fromEntries(backupData.objects.map(object=>[companyObjectFilename(backupNamespace,object.keyId,object.hash),JSON.stringify(object)])),
  };
  const replacement=await browser.newContext({ignoreHTTPSErrors:productionBuild,storageState:await context.storageState()});
  await replacement.addInitScript(({files})=>{
    Object.defineProperty(window,'showDirectoryPicker',{configurable:true,value:async()=>({getFileHandle:async(name)=>{
      if(!(name in files))throw new DOMException('missing','NotFoundError');
      return {getFile:async()=>new File([files[name]],name,{type:'application/json'})};
    }})});
  },{files:folderFiles});
  const replacementPage=await replacement.newPage();
  await replacementPage.goto(`${appBase}/evidence`);
  await replacementPage.getByRole('button',{name:'장부 만들기',exact:true}).waitFor();
  await replacementPage.getByRole('button',{name:'다른 기기에서 쓰던 장부 가져오기',exact:true}).click();
  await replacementPage.getByRole('radio',{name:/^회사 폴더/}).check();
  await replacementPage.getByLabel('장부 비밀번호',{exact:true}).fill('local-only-private-passphrase-2026!');
  await replacementPage.getByRole('button',{name:'백업 확인하고 가져오기',exact:true}).click();
  await expect(replacementPage.getByRole('list',{name:'서류 목록'}).locator(':scope > li')).toHaveCount(4);
  await replacement.close();
  await page.screenshot({path:'/tmp/erp-security-vault.png',fullPage:true});
  // 알림 메일 대신 공급 회사가 메신저로 보낼 확인 요청 문구. 서버 최소정보와 확인 화면 주소만 담는다.
  await page.goto(`${appBase}/deliveries`);await page.getByRole('list',{name:'거래 목록'}).waitFor();
  await page.evaluate(()=>{document.querySelectorAll('details.row-detail').forEach(details=>{details.open=true;});
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.testConfirmationRequest=value;}}});});
  await page.getByRole('button',{name:'확인 요청 문구 복사',exact:true}).first().click();
  const confirmationRequest=await page.evaluate(()=>window.testConfirmationRequest);
  assert.ok(confirmationRequest?.startsWith('[모아크] ')&&confirmationRequest.includes(`${appBase}/deliveries?confirmation=pending`),'The confirmation request text is missing the review link');
  for(const value of ['SensitiveWidget-PRIVATE','PrivateBuyerName','17.3519','TOP-SECRET-MEMO'])assert.ok(!confirmationRequest.includes(value),`Private data in confirmation request: ${value}`);
  await logout();
  await login('buyer');await page.goto(`${appBase}/deliveries`);
  // 확인·이의는 고칠 수 없으므로 금액·날짜를 다시 보여 주는 확인 창을 거친다. 취소하면 아무것도 기록되지 않는다.
  // 확인할 거래가 몇 건뿐이면 '맞아요 / 문제가 있어요'가 바로 펼쳐져 있다.
  let decisionPrompt='';page.once('dialog',dialog=>{decisionPrompt=dialog.message();void dialog.dismiss();});
  await page.getByRole('button',{name:'맞아요',exact:true}).click();
  assert.match(decisionPrompt,/이 거래가 맞다고 확인할까요\?[\s\S]*원 · \d{4}-\d{2}-\d{2} 납품[\s\S]*보낸 뒤에는 바꿀 수 없어요/);
  await page.getByText('확인해 주세요',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'맞아요',exact:true}).count(),1);
  // '문제가 있어요'는 이유를 고르는 단계가 하나 더 있고, 돌아가기로 취소할 수 있다.
  await page.getByRole('button',{name:'문제가 있어요',exact:true}).click();await page.getByRole('radio',{name:'금액이 달라요'}).waitFor();
  await page.getByRole('button',{name:'돌아가기',exact:true}).click();
  page.once('dialog',dialog=>void dialog.accept());await page.getByRole('button',{name:'맞아요',exact:true}).click();await page.getByText('확인했어요. 공급 회사에 알려 드렸어요.').waitFor();
  await page.getByRole('list',{name:'거래 목록'}).getByText('확인 완료',{exact:true}).waitFor();
  await checkBulkConfirm({page,appBase,buyerCompany:users.buyer.company});
  await logout();
  await login('supplier');await page.goto(`${appBase}/financing`);await page.getByRole('list',{name:'낼 수 있는 거래'}).waitFor();await page.getByLabel(/제출 선택$/).check();
  await page.locator('.action-bar-note').getByText('1건',{exact:true}).waitFor();
  const bundleDownload=page.waitForEvent('download');await page.getByRole('button',{name:'제출 서류 만들기',exact:true}).click();const bundle=await bundleDownload;
  assert.match(bundle.suggestedFilename().normalize('NFC'),/^매출채권-은행제출-NRP-\d{8}-[A-F0-9]{12}\.zip$/);
  const bundleFiles=unzipSync(await readFile(await bundle.path()));
  assert.deepEqual(Object.keys(bundleFiles).sort(),['MANIFEST.json','거래목록.csv','검증자료.json','매출채권 검토요약.docx'].sort());
  const bundleJson=JSON.parse(new TextDecoder().decode(bundleFiles['검증자료.json']));assert.equal(bundleJson.format,'napum-financing-submission-v3');assert.equal(bundleJson.payload.summary.transactionCount,1);assert.match(bundleJson.payload.notice,/자동 전송하지 않으며/);assert.equal('recipientId' in bundleJson.payload,false);
  for(const key of ['quantity','unit_price','item_id','memo','storage_path'])assert.ok(!JSON.stringify(bundleJson).includes(`"${key}"`));
  await page.screenshot({path:'/tmp/erp-submission-package.png',fullPage:true});
  await open('/imports');
  const csv=`거래번호,사업자등록번호,거래일,지급예정일,합계금액,품목상세\r\nPRIVATE-INVOICE-0001,9992223331,${deliveryDate},${futureDueDate},1100.1234,PRIVATE-IMPORT-DETAIL\r\nPRIVATE-INVOICE-0002,0000000001,${deliveryDate},${futureDueDate},2200.1234,PRIVATE-UNREGISTERED\r\n`;
  const importFile={name:'PRIVATE-transactions.csv',mimeType:'text/csv',buffer:Buffer.from(csv)};
  await page.getByLabel('엑셀 파일 고르기').setInputFiles(importFile);
  await page.getByRole('button',{name:'확인하기',exact:true}).click();await page.getByText('등록할 수 있어요 2건 · 확인이 필요해요 0건',{exact:true}).waitFor();
  await page.getByRole('button',{name:'이대로 저장하기',exact:true}).click();
  await page.getByText('보냄 0건 · 보낼 차례 2건 · 확인 필요 0건',{exact:true}).waitFor();
  let lostAck=true;
  await page.route('**/api/workspace',async route=>{
    const body=route.request().postDataJSON();
    if(lostAck&&body.operation==='record'&&body.payload.amount==='1100.1234'){
      lostAck=false;const response=await route.fetch();assert.equal(response.status(),200);await route.abort('failed');return;
    }
    await route.continue();
  });
  await page.getByRole('button',{name:'상대 회사에 보내기 (한 번에 40건)',exact:true}).click();
  await page.getByText(/보내지 못한 건이 있어요/).waitFor();
  await open('/imports');
  await page.getByRole('button',{name:'상대 회사에 보내기 (한 번에 40건)',exact:true}).click();
  await page.getByText('보냄 1건 · 보낼 차례 1건 · 확인 필요 0건',{exact:true}).waitFor();
  await page.getByText(/보내지 못한 건이 있어요/).waitFor();
  await page.getByRole('button',{name:'상대 회사에 보내기 (한 번에 40건)',exact:true}).waitFor({state:'visible'});
  await page.screenshot({path:'/tmp/erp-file-import.png',fullPage:true});
  await page.getByLabel('엑셀 파일 고르기').setInputFiles(importFile);
  await page.getByRole('button',{name:'확인하기',exact:true}).click();await page.getByText('등록할 수 있어요 0건 · 확인이 필요해요 2건',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'이대로 저장하기',exact:true}).isDisabled(),true);
  // Reloaded retry used the same ID and exact payload after a committed-but-lost response.
  const recordRequests=traffic.filter(t=>t.url.endsWith('/api/workspace')&&t.body).map(t=>JSON.parse(t.body)).filter(t=>t.operation==='record'&&t.payload.amount==='1100.1234');
  assert.equal(recordRequests.length,2);assert.deepEqual(recordRequests[0],recordRequests[1]);
  await page.goto(`${appBase}/financing`);await page.getByText('1,100.1234원',{exact:true}).waitFor();
  assert.equal(await page.getByText('1,100.1234원',{exact:true}).count(),1);
  await open('/imports');
  await page.getByText('줄마다 결과 보기',{exact:true}).click();
  await page.getByRole('button',{name:'3행 빼기',exact:true}).click();
  await page.getByText('보냄 1건 · 보낼 차례 0건 · 확인 필요 0건',{exact:true}).waitFor();
  await page.getByRole('button',{name:'고치기·취소',exact:true}).click();
  await page.getByLabel('고친 금액',{exact:true}).fill('1200.1234');
  await page.getByLabel('고친 이유 (이 기기에만 저장)',{exact:true}).fill('PRIVATE-IMPORT-CORRECTION');
  await page.getByRole('button',{name:'고친 내용 저장하기',exact:true}).click();
  await page.getByText('보냄 1건 · 보낼 차례 1건 · 확인 필요 0건',{exact:true}).waitFor();
  await page.getByRole('button',{name:'상대 회사에 보내기 (한 번에 40건)',exact:true}).click();
  await page.getByText('보냄 2건 · 보낼 차례 0건 · 확인 필요 0건',{exact:true}).waitFor();
  await page.goto(`${appBase}/financing`);await page.getByText('1,200.1234원',{exact:true}).waitFor();
  assert.equal(await page.getByText('1,100.1234원',{exact:true}).count(),0);
  await checkTransactionCharts(page,appBase,requestedBrowser);
  await checkWorkspaceLive(page, appBase, requestedBrowser, async () => {
    // A change from a different authenticated company/device must reach the open
    // supplier dashboard without navigation, a reload, or a client-side fixture.
    const headers = { 'Content-Type': 'application/json', Origin: appBase, Authorization: `Bearer ${jwt(users.buyer)}` };
    const response = await fetch(`${appBase}/api/workspace`, { method: 'POST', headers, body: JSON.stringify({ operation: 'state', payload: {} }) });
    assert.equal(response.status, 200);
    const state = await response.json();
    const pending = state.events.find(event => event.reason_code === 'correction' && !state.decisions.some(decision => decision.event_id === event.id));
    assert.ok(pending);
    const result = await fetch(`${appBase}/api/workspace`, { method: 'POST', headers, body: JSON.stringify({ operation: 'decide', payload: { eventId: pending.id, decision: 'confirmed', reasonCode: 'accepted' } }) });
    assert.equal(result.status, 200);
  });
  const allTraffic=JSON.stringify(traffic);
  for(const value of ['PRIVATE-INVOICE-0001','PRIVATE-INVOICE-0002','PRIVATE-IMPORT-DETAIL','PRIVATE-UNREGISTERED','PRIVATE-IMPORT-CORRECTION',importFile.name,importFile.buffer.toString('base64')])assert.ok(!allTraffic.includes(value),`Import leaked private data: ${value}`);
  assert.ok(traffic.every(request=>[appBase,authBase].includes(new URL(request.url).origin)));
  await logout();
  assert.equal(requests.filter(request=>request.name==='platform_admin_console').length,0,
    'Customer and anonymous routes must not invoke the privileged platform console');
  await login('operator','platform-admin');
  await page.getByRole('heading',{name:'운영 대시보드',exact:true}).waitFor();
  await page.getByText('플랫폼 운영자',{exact:true}).first().waitFor();
  await page.getByRole('heading',{name:'고객 접근 긴급 제어',exact:true}).waitFor();
  await checkAdminNavigation(page);
  await page.getByText('최근 24시간 접근 거부 1건',{exact:true}).waitFor();
  await page.getByText('오늘 방문자',{exact:true}).waitFor();
  await page.getByRole('heading',{name:'이번 주 방문자',exact:true}).waitFor();
  await page.getByRole('heading',{name:'사용 현황',exact:true}).waitFor();
  await page.getByRole('heading',{name:'최근 운영자 조치',exact:true}).waitFor();
  for(const hidden of ['supplier@test.local','8881112222'])assert.ok(!(await page.locator('#overview, #usage').allInnerTexts()).join(' ').includes(hidden),`Usage dashboard shows ${hidden}`);
  await page.screenshot({path:'/tmp/erp-platform-dashboard.png',fullPage:true});
  const noticeCard=page.locator('section[aria-labelledby="notice-title"]');
  await noticeCard.getByText('지금 게시 중인 공지가 없습니다.',{exact:true}).waitFor();
  await noticeCard.locator('summary').click();
  await noticeCard.getByLabel('공지 내용').fill('오늘 23시부터   30분간 점검합니다.');
  await noticeCard.getByLabel('종류').selectOption('warning');
  await noticeCard.getByRole('button',{name:'공지 올리기',exact:true}).click();
  await noticeCard.getByText('확인 항목을 선택해 주세요.',{exact:true}).waitFor();
  assert.ok(!requests.some(request=>request.name==='platform_admin_publish_notice'),'Notice must not publish without confirmation');
  await noticeCard.getByRole('checkbox').check();
  await noticeCard.getByRole('button',{name:'공지 올리기',exact:true}).click();
  await noticeCard.getByText('점검·장애 안내 · 게시 중',{exact:true}).waitFor();
  const published=requests.find(request=>request.name==='platform_admin_publish_notice');
  assert.equal(published.body.p_tone,'warning');assert.equal(published.body.p_confirmed,true);
  assert.ok(Date.parse(published.body.p_ends_at)>Date.now()+23*3_600_000,'Default notice expiry is one day');
  const visitorContext=await browser.newContext({ignoreHTTPSErrors:productionBuild});
  const visitorPage=await visitorContext.newPage();
  await visitorPage.goto(`${appBase}/login`);
  const banner=visitorPage.getByRole('status').filter({hasText:'오늘 23시부터 30분간 점검합니다.'});
  await banner.waitFor();
  await visitorPage.screenshot({path:'/tmp/erp-login-notice.png'});
  await banner.getByRole('button',{name:'공지 닫기',exact:true}).click();
  await banner.waitFor({state:'detached'});
  await visitorPage.reload();
  await visitorPage.getByRole('heading',{name:'로그인',exact:true}).waitFor();
  await visitorPage.waitForTimeout(300);
  assert.equal(await banner.count(),0,'A dismissed notice stays closed in this tab');
  await visitorContext.close();
  const clearForm=noticeCard.locator('form').filter({has:page.getByRole('button',{name:'공지 내리기',exact:true})});
  await clearForm.getByRole('checkbox').check();
  await clearForm.getByRole('button',{name:'공지 내리기',exact:true}).click();
  await noticeCard.getByText('지금 게시 중인 공지가 없습니다.',{exact:true}).waitFor();
  assert.equal(noticeState.active,null);
  // 실시간 갱신: 화면을 그대로 두면 20초 안에 새 값을 받아 숫자가 바뀐다. 일시정지·다시 켜기도 된다.
  await page.getByText('실시간 갱신 중 · 20초마다',{exact:true}).waitFor();
  const livePolls=requests.filter(request=>request.name==='platform_admin_live').length;
  liveState.todayVisitors=12;
  await page.locator('.admin-stat--featured .admin-stat-value').filter({hasText:/^12명$/}).waitFor({timeout:30_000});
  assert.ok(requests.filter(request=>request.name==='platform_admin_live').length>livePolls,'The dashboard polls the live endpoint');
  await page.getByRole('button',{name:'일시정지',exact:true}).click();
  await page.getByText('실시간 갱신 일시정지',{exact:true}).waitFor();
  await page.getByRole('button',{name:'다시 켜기',exact:true}).click();
  await page.getByText('실시간 갱신 중 · 20초마다',{exact:true}).waitFor();
  await page.getByRole('heading',{name:'실시간 보안 이벤트',exact:true}).waitFor();
  const sourcesCard=page.locator('section[aria-labelledby="sources-title"]');
  await sourcesCard.getByText('이상 징후 대상 1',{exact:true}).waitFor();
  for(const hidden of ['supplier','8881112222'])assert.equal(await sourcesCard.getByText(hidden,{exact:true}).count(),0,`Anomaly list shows ${hidden}`);
  await page.getByRole('heading',{name:'문제가 생겼을 때 바로 할 일',exact:true}).waitFor();
  assert.equal(await page.getByText('승인 대기, 알림 실패, 보안 이상이 감지되지 않았습니다.',{exact:true}).count(),0);
  assert.equal(await page.getByText('SensitiveWidget-PRIVATE',{exact:true}).count(),0);
  const lookupForm=page.locator('form').filter({has:page.getByRole('button',{name:'대상 확인',exact:true})});
  await page.getByLabel('사업자등록번호',{exact:true}).fill('8881112222');
  await lookupForm.getByLabel('사건번호',{exact:true}).fill('SEC-BROWSER-001');
  await page.getByRole('button',{name:'대상 확인',exact:true}).click();
  await page.getByRole('heading',{name:'supplier',exact:true}).waitFor();
  await page.getByText('supplier@test.local',{exact:true}).waitFor();
  await page.screenshot({path:'/tmp/erp-platform-incident-target.png',fullPage:true});
  let companyControl=page.getByRole('button',{name:'회사 전체 접근 중지',exact:true}).locator('xpath=ancestor::form');
  await companyControl.getByLabel('사건번호').fill('SEC-BROWSER-001');
  await companyControl.getByRole('checkbox').check();
  await companyControl.getByRole('button',{name:'회사 전체 접근 중지',exact:true}).click();
  await page.getByRole('button',{name:'회사 접근 복구',exact:true}).waitFor();
  await page.getByText(/기존 세션도 다음 요청부터 차단됩니다/).waitFor();
  await page.getByRole('button',{name:'대응 계속',exact:true}).waitFor();
  await page.getByRole('button',{name:'대응 계속',exact:true}).click();
  await page.getByText('지정한 회사의 사고 대응 상태를 불러왔습니다.',{exact:true}).waitFor();
  await page.screenshot({path:'/tmp/erp-platform-company-hold.png',fullPage:true});
  companyControl=page.getByRole('button',{name:'회사 접근 복구',exact:true}).locator('xpath=ancestor::form');
  await companyControl.getByRole('checkbox').check();
  await companyControl.getByRole('button',{name:'회사 접근 복구',exact:true}).click();
  await page.getByRole('button',{name:'회사 전체 접근 중지',exact:true}).waitFor();
  let memberControl=page.locator('details').filter({hasText:'supplier@test.local'});
  await memberControl.locator('summary').click();
  await memberControl.getByRole('checkbox').check();
  await memberControl.getByRole('button',{name:'이 계정 중지',exact:true}).click();
  memberControl=page.locator('details').filter({hasText:'supplier@test.local'});
  await memberControl.getByText('접근 중지',{exact:true}).waitFor();
  await page.waitForTimeout(500);
  memberControl=page.locator('details').filter({hasText:'supplier@test.local'});
  await memberControl.evaluate(element=>{element.open=true;});
  await memberControl.getByRole('button',{name:'이 계정 복구',exact:true}).waitFor();
  await memberControl.getByRole('checkbox').check();
  await memberControl.getByRole('button',{name:'이 계정 복구',exact:true}).click();
  await memberControl.getByText('접근 허용',{exact:true}).waitFor();
  memberControl=page.locator('details').filter({hasText:'supplier@test.local'});
  await memberControl.locator('summary').click();
  await memberControl.getByRole('checkbox').check();
  await memberControl.getByRole('button',{name:'기존 세션만 차단',exact:true}).click();
  await page.getByText(/기존 ERP 세션을 차단했습니다/).waitFor();
  await page.getByRole('button',{name:'조치 이력 새로고침',exact:true}).click();
  await page.getByText('기존 세션 차단',{exact:true}).waitFor();
  assert.ok(requests.some(request=>request.name==='platform_admin_block_user_sessions'));
  // 이상 징후 대상 → 사고 대응으로 넘기기. 회사는 사건번호를 넣고 조회해야 보인다.
  await sourcesCard.getByRole('button',{name:'사고로 열기',exact:true}).click();
  await page.getByText(/이상 징후 대상 1을\(를\) 넘겨받았습니다/).waitFor();
  await lookupForm.getByLabel('사건번호',{exact:true}).fill('SEC-ANOMALY-001');
  await lookupForm.getByRole('button',{name:'대상 확인',exact:true}).click();
  await page.getByText('지정한 회사의 사고 대응 상태를 불러왔습니다.',{exact:true}).waitFor();
  assert.ok(requests.some(request=>request.name==='platform_admin_incident_lookup'&&request.body.p_kind==='company'&&request.body.p_value===users.supplier.company&&request.body.p_incident_reference==='SEC-ANOMALY-001'));
  // 사업자번호를 모를 때: 직원 이메일로 찾는다.
  await lookupForm.getByText('이메일로 찾기',{exact:true}).click();
  await lookupForm.getByLabel('직원 이메일').fill('Supplier-Staff@test.local');
  await lookupForm.getByLabel('사건번호',{exact:true}).fill('SEC-EMAIL-001');
  await lookupForm.getByRole('button',{name:'대상 확인',exact:true}).click();
  for(let i=0;i<100&&!requests.some(request=>request.name==='platform_admin_incident_lookup'&&request.body.p_kind==='email');i++)await page.waitForTimeout(50);
  assert.ok(requests.some(request=>request.name==='platform_admin_incident_lookup'&&request.body.p_kind==='email'&&request.body.p_value==='Supplier-Staff@test.local'&&request.body.p_incident_reference==='SEC-EMAIL-001'));
  await page.getByText('지정한 회사의 사고 대응 상태를 불러왔습니다.',{exact:true}).waitFor();
  await lookupForm.getByText('사업자번호로 찾기',{exact:true}).click();
  assert.equal(await page.getByLabel('사업자등록번호',{exact:true}).inputValue(),'','Switching lookup mode must not carry the e-mail into the business-number field');
  // 플랫폼 전체 긴급 중지 → 띠·할 일 → 해제
  const lockdownCard=page.locator('section#lockdown');
  await lockdownCard.getByText('전체 중지 준비하기',{exact:true}).click();
  await lockdownCard.getByLabel('전체 중지 사건번호').fill('SEC-LOCK-001');
  await lockdownCard.getByRole('checkbox',{name:/모든 고객 회사의 업무가/}).check();
  assert.ok(await lockdownCard.getByRole('button',{name:'플랫폼 전체 중지',exact:true}).isDisabled(),'The stop needs the typed phrase');
  await lockdownCard.getByLabel("확인을 위해 '전체 중지'를 입력하세요").fill('전체 중지');
  await lockdownCard.getByRole('button',{name:'플랫폼 전체 중지',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'플랫폼 전체 긴급 중지 중'}).waitFor();
  await page.getByText('플랫폼 전체 긴급 중지 중입니다',{exact:true}).waitFor();
  const placedLockdown=requests.find(request=>request.name==='platform_admin_set_lockdown'&&request.body.p_active===true);
  assert.equal(placedLockdown.body.p_incident_reference,'SEC-LOCK-001');
  assert.equal(placedLockdown.body.p_revoke_sessions,false);
  assert.ok(placedLockdown.body.p_notice.length>=5);
  await page.screenshot({path:'/tmp/erp-platform-lockdown.png',fullPage:true});
  await lockdownCard.getByRole('checkbox').check();
  await lockdownCard.getByRole('button',{name:'전체 중지 풀기',exact:true}).click();
  await lockdownCard.getByText('정상 운영',{exact:true}).waitFor();
  assert.equal(await page.getByRole('alert').filter({hasText:'플랫폼 전체 긴급 중지 중'}).count(),0);
  assert.equal(lockdownState.active,null);
  // 회원 관리: 펼쳐야 불러오고, 목록은 가린 값만. 원문은 사유·번호를 넣은 한 명씩.
  const membersSection=page.locator('section#members');
  assert.ok(!requests.some(request=>request.name==='platform_admin_member_directory'),'The directory loads only when opened');
  await membersSection.getByRole('button',{name:'회원 목록 보기',exact:true}).click();
  const memberList=membersSection.getByRole('list',{name:'회원 목록(가린 값)'});
  await memberList.waitFor();
  for(const hidden of ['supplier-staff@test.local','공급기업 담당자','8881112222'])assert.equal(await membersSection.getByText(hidden).count(),0,`Directory shows ${hidden}`);
  await membersSection.getByLabel('상태').selectOption('no_mfa');
  for(let i=0;i<100&&!requests.some(request=>request.name==='platform_admin_member_directory'&&request.body.p_status==='no_mfa');i++)await page.waitForTimeout(50);
  await memberList.locator(':scope > li').first().getByRole('button',{name:'원문 보기',exact:true}).click();
  await membersSection.getByLabel('문의·사건번호').fill('cs-browser-1');
  await membersSection.getByRole('button',{name:'원문 열기',exact:true}).click();
  await membersSection.getByText('확인 항목을 선택해 주세요.',{exact:true}).waitFor();
  assert.ok(!requests.some(request=>request.name==='platform_admin_reveal_member'),'No reveal without confirmation');
  await membersSection.getByRole('checkbox').check();
  await membersSection.getByRole('button',{name:'원문 열기',exact:true}).click();
  const revealedMember=membersSection.getByRole('region',{name:'공급기업 담당자 회원 원문'});
  await revealedMember.getByText('supplier-staff@test.local',{exact:true}).waitFor();
  const revealRequest=requests.find(request=>request.name==='platform_admin_reveal_member');
  assert.equal(revealRequest.body.p_reference,'CS-BROWSER-1');
  assert.equal(revealRequest.body.p_reason_code,'customer_support');
  await page.screenshot({path:'/tmp/erp-platform-members.png',fullPage:true});
  await revealedMember.getByRole('button',{name:'닫기',exact:true}).click();
  await revealedMember.waitFor({state:'detached'});
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Mobile admin overflows');
  await page.screenshot({path:'/tmp/erp-platform-admin-mobile.png',fullPage:true});
  await page.setViewportSize({width:1280,height:900});
  await page.screenshot({path:'/tmp/erp-platform-response-updated.png',fullPage:true});
  assert.equal(requests.filter(request=>request.name==='platform_admin_incident_target'&&request.body.p_incident_reference==='SEC-BROWSER-001').length,2);
  assert.ok(requests.some(request=>request.name==='platform_admin_set_company_hold'&&request.body.p_hold_active===true));
  assert.ok(requests.some(request=>request.name==='platform_admin_set_customer_user_active'&&request.body.p_active===false));
  // PC 폭: 1024(왼쪽 메뉴 + 2칸)·1440(12칸)에서 가로 넘침이 없어야 한다.
  for(const viewport of [{width:1024,height:768},{width:1440,height:900}]){
    await page.setViewportSize(viewport);
    await page.waitForTimeout(150);
    const overflow=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,width:innerWidth}));
    assert.ok(overflow.scroll<=overflow.width,`Admin overflows at ${viewport.width}px: ${JSON.stringify(overflow)}`);
    await page.screenshot({path:`/tmp/erp-platform-admin-${viewport.width}.png`,fullPage:true});
  }
  await page.setViewportSize({width:1280,height:900});
  // 모바일 점검은 고객 화면 위에 긴 공지 띠가 떠 있는 상태로 한다(320px 에서도 넘치지 않아야 한다).
  noticeState.active={id:noticeState.nextId++,message:'시스템 점검으로 오늘 23시부터 다음 날 01시까지 거래 등록과 확인이 잠시 멈춥니다. 저장된 자료는 그대로 남습니다.',tone:'warning',startsAt:new Date().toISOString(),endsAt:null};
  await checkMobileUI({browser,engine:requestedBrowser,appBase,ignoreHTTPSErrors:productionBuild,customerState,adminState:await context.storageState()});
  noticeState.active=null;
  await checkDemo({browser,engine:requestedBrowser,appBase,authBase,ignoreHTTPSErrors:productionBuild});
  legacyPlatformConsole=true;
  await page.reload();
  await page.getByText('보안 콘솔 DB 업데이트가 필요합니다',{exact:true}).waitFor();
  await page.getByText('사고 대응 DB 업데이트가 필요합니다',{exact:true}).waitFor();
  await page.getByText('사용 현황 DB 업데이트(0065)가 필요합니다',{exact:true}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'고객 접근 긴급 제어',exact:true}).count(),0);
  await stopGateway();
  const unavailable=await fetch(`${appBase}/api/health`);
  assert.equal(unavailable.status,503);
  assert.deepEqual(await unavailable.json(),{status:'unavailable'});
  if(requestedBrowser==='webkit')for(const endpoint of ['api/workspace','security_session_touch']){
    const count=expectedBrowserAbortErrors.filter(message=>message.includes(endpoint)).length;
    // 화면을 옮길 때 끊긴 요청 수는 기기 속도에 따라 다르다(리눅스 CI 는 4까지). 계속 실패하는 경우만 잡는다.
    assert.ok(count<=6,`WebKit reported too many aborted ${endpoint} requests: ${count}`);
  }
  assert.ok(successfulSessionTouches>0,'Browser activity must reach the session endpoint');
  assert.deepEqual(errors,[]);
  console.log('Browser flow passed: customer workflows and company-owned submission ZIP, plus exact-target platform incident lookup, company hold/release, and account suspend/restore. No bank account/API path, document bytes/names in browser traffic, or customer business details in platform-admin responses. Health is ready only while the gateway and database are reachable.');
}catch(e){console.error('Browser flow primary failure:',e?.stack??String(e));if(activePage&&!activePage.isClosed()){try{console.error('Failure route:',new URL(activePage.url()).pathname);await activePage.screenshot({path:'/tmp/erp-security-failure.png',fullPage:true});console.error((await activePage.locator('body').innerText()).slice(-2200));}catch{}}console.error(gatewayOutput);console.error(output.slice(-3500));throw e;}
finally{await browser?.close();app.kill('SIGTERM');if(tlsProxy)await new Promise(resolve=>tlsProxy.close(resolve));await stopGateway();await socket.stop();await new Promise(resolve=>backend.close(resolve));await queue;await db.close();await rm(buildDir,{recursive:true,force:true});}
