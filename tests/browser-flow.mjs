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
import { chromium, webkit } from '@playwright/test';
import { unzipSync } from 'fflate';
import { testDatabase } from './helpers/database.mjs';
import { pdfBytes,officeBytes,hwpxBytes } from './helpers/documents.mjs';
import { resolveGoBinary } from '../scripts/lib/go-binary.mjs';
import { checkAdminNavigation, checkMobileUI } from './helpers/mobile-ui.mjs';
import { checkTransactionCharts } from './helpers/transaction-charts.mjs';
import { checkMfaConvenience, checkLoginConvenience, checkDraftAndTable, dropDocuments, checkTransactionConvenience } from './helpers/convenience.mjs';
import { checkWorkspaceLive } from './helpers/workspace-live.mjs';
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
  if(path.startsWith('/rest/v1/rpc/')&&user){
    const name=path.split('/').at(-1);
    if(!['platform_admin_session','platform_admin_console','platform_admin_active_incidents','platform_admin_incident_target','platform_admin_incident_history','platform_admin_block_user_sessions','platform_admin_set_company_hold','platform_admin_set_customer_user_active','platform_admin_set_active','security_profile','security_session','security_session_touch','secure_workspace'].includes(name)){res.statusCode=404;res.end('{}');return;}
    requests.push({name,body});
    if(name==='security_session_touch'){
      const now=Date.now(),admin=user.id===users.operator.id;
      res.end(JSON.stringify({active:true,serverNow:new Date(now).toISOString(),idleExpiresAt:new Date(now+(admin?15:30)*60_000).toISOString(),absoluteExpiresAt:new Date(now+(admin?4:8)*3_600_000).toISOString()}));return;
    }
    if(name==='platform_admin_session'){res.end(JSON.stringify(user.id===users.operator.id?{userId:user.id,displayName:'플랫폼 운영자',email:user.email}:null));return;}
    if(name==='platform_admin_console'){if(user.id!==users.operator.id){res.statusCode=403;res.end(JSON.stringify({code:'42501',message:'platform_admin_required'}));return;}res.end(JSON.stringify(platformConsole()));return;}
    if(name==='platform_admin_active_incidents'){if(user.id!==users.operator.id){res.statusCode=403;res.end(JSON.stringify({code:'42501',message:'platform_admin_required'}));return;}res.end(JSON.stringify({incidents:incidentState.held?[{companyName:'supplier',businessRegistrationNumber:'8881112222',reasonCode:incidentState.reasonCode,incidentReference:incidentState.incidentReference,changedAt:incidentState.changedAt}]:[]}));return;}
    if(name==='platform_admin_incident_target'){if(user.id!==users.operator.id){res.statusCode=403;res.end(JSON.stringify({code:'42501',message:'platform_admin_required'}));return;}res.end(JSON.stringify(body.p_business_registration_number==='8881112222'?platformIncidentTarget():null));return;}
    if(name==='platform_admin_set_company_hold'){incidentState.held=body.p_hold_active;incidentState.changedAt=new Date().toISOString();incidentState.reasonCode=body.p_reason_code;incidentState.incidentReference=body.p_incident_reference;res.end(JSON.stringify({companyId:users.supplier.company,held:incidentState.held,changedAt:incidentState.changedAt,reasonCode:body.p_reason_code,incidentReference:body.p_incident_reference}));return;}
    if(name==='platform_admin_set_customer_user_active'){const member=incidentState.members.find(candidate=>candidate.userId===body.p_user_id);if(member)member.active=body.p_active;res.end(JSON.stringify({userId:body.p_user_id,companyId:users.supplier.company,active:body.p_active,changedAt:new Date().toISOString(),reasonCode:body.p_reason_code,incidentReference:body.p_incident_reference}));return;}
    if(name==='platform_admin_incident_history'){if(user.id!==users.operator.id){res.statusCode=403;res.end('{}');return;}res.end(JSON.stringify({entries:[{action:'platform.customer_sessions_blocked',occurredAt:new Date().toISOString(),reasonCode:'suspected_account_takeover',actorName:'플랫폼 운영자',userId:users.supplier.id}],truncated:false}));return;}
    if(name==='platform_admin_block_user_sessions'){if(user.id!==users.operator.id){res.statusCode=403;res.end('{}');return;}res.end(JSON.stringify({userId:body.p_user_id,companyId:users.supplier.company,changedAt:new Date().toISOString(),reasonCode:body.p_reason_code,incidentReference:body.p_incident_reference}));return;}
    if(name==='platform_admin_set_active'){res.end(JSON.stringify({userId:body.p_user_id,active:body.p_active}));return;}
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
const appEnv={...process.env,SECURITY_GATEWAY_URL:'http://127.0.0.1:55331',GATEWAY_SHARED_KEY:gatewayKey,NAPUM_TEST_DIST_DIR:'.next-security-browser',NEXT_PUBLIC_SUPABASE_URL:authBase,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'test-publishable-key',NEXT_PUBLIC_SITE_URL:appBase};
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
    if(requestedBrowser==='webkit'&&/(?:api\/workspace|security_session_touch) due to access control checks\.$/.test(e.message)){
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
  await page.emulateMedia({reducedMotion:'no-preference'});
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
  async function unlock(){await page.getByLabel('보관함 암구문').fill('local-only-private-passphrase-2026!');await page.getByRole('button',{name:/^(보관함 열기|새 빈 보관함 만들기)$/}).click();await page.getByRole('button',{name:'암호화 백업',exact:true}).waitFor();}
  async function open(path){await page.goto(appBase+path);await unlock();}
  mfaPending.add(users.supplierStaff.id);
  try{await checkMfaConvenience({browser,appBase,email:users.supplierStaff.email,productionBuild});}finally{mfaPending.delete(users.supplierStaff.id);}
  await checkLoginConvenience({page,context,appBase,email:users.supplier.email});
  await login('supplier');
  const customerState = await context.storageState();
  assert.equal(await page.locator('.route-motion').evaluate(element=>getComputedStyle(element).animationName),'route-enter');
  await page.getByRole('heading',{name:'업무 현황',exact:true}).waitFor();
  await page.locator('.workspace-company').getByText('협력사 · 관리자',{exact:true}).waitFor();
  await page.screenshot({path:'/tmp/erp-dashboard-company-admin.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Mobile dashboard overflows');
  await page.getByText('전체 메뉴',{exact:true}).click();
  await page.getByRole('navigation',{name:'주요 메뉴'}).filter({visible:true}).getByRole('link',{name:'품목',exact:true}).waitFor();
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
  await page.getByText('회사 폴더 자동 백업',{exact:true}).waitFor();
  await page.getByRole('button',{name:'회사 폴더 자동 백업 설명 보기',exact:true}).click();
  await page.getByText(/여러 직원의 실시간 공동편집이나 기존 ERP DB 연결 기능은 아닙니다/).waitFor();
  assert.equal(requests.filter(request=>request.name==='platform_admin_session').length-sessionReadsBeforeSettings.admin,1);
  assert.equal(requests.filter(request=>request.name==='security_session').length-sessionReadsBeforeSettings.access,1);
  assert.equal(requests.filter(request=>request.name==='security_profile').length-sessionReadsBeforeSettings.profile,1);
  await page.screenshot({path:'/tmp/erp-company-folder-settings.png',fullPage:true});
  await page.getByRole('button',{name:'로그아웃',exact:true}).click();await page.waitForURL('**/login');
  await login('supplierStaff');
  await page.getByRole('heading',{name:'업무 현황',exact:true}).waitFor();
  await page.locator('.workspace-company').getByText('협력사 · 담당자',{exact:true}).waitFor();
  await page.screenshot({path:'/tmp/erp-dashboard-company-staff.png',fullPage:true});
  await page.goto(`${appBase}/settings`);
  await page.getByRole('heading',{name:'설정',exact:true}).waitFor();
  await page.getByText('기업 구성원 관리는 관리자 권한입니다',{exact:true}).waitFor();
  assert.equal(await page.getByText('구성원 접근권한',{exact:true}).count(),0);
  await page.getByRole('button',{name:'로그아웃',exact:true}).click();await page.waitForURL('**/login');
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
  await open('/items');await checkDraftAndTable({page,open,engine:requestedBrowser});await page.getByLabel('품목명',{exact:true}).fill('SensitiveWidget-PRIVATE');await page.getByLabel('품목코드',{exact:true}).fill('SECRET-CODE');await page.getByRole('button',{name:'암호화해 저장',exact:true}).click();await page.getByRole('cell',{name:'SensitiveWidget-PRIVATE',exact:true}).waitFor();
  await open('/partners');await page.getByLabel('거래처명',{exact:true}).fill('PrivateBuyerName');await page.getByLabel('사업자등록번호',{exact:true}).fill('9992223331');await page.getByLabel('연락처',{exact:true}).fill('private-contact@example.test');await page.getByLabel('계약 조건',{exact:true}).fill('PRIVATE-contract');await page.getByRole('button',{name:'암호화해 저장',exact:true}).click();await page.getByRole('cell',{name:'PrivateBuyerName',exact:true}).waitFor();
  await open('/evidence');
  const documents=[{name:'PRIVATE-contract.pdf',mimeType:'application/pdf',buffer:pdfBytes},
    {name:'PRIVATE-ledger.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from(officeBytes())},
    {name:'PRIVATE-original.hwpx',mimeType:'application/octet-stream',buffer:Buffer.from(hwpxBytes)}];
  await dropDocuments(page,documents);
  await page.getByRole('button',{name:'암호화해 저장',exact:true}).click();
  await page.getByText('3개 원본을 변환 없이 암호화해 보관했습니다.',{exact:true}).waitFor();
  const original=page.getByRole('row').filter({has:page.getByText('PRIVATE-contract.pdf',{exact:true})});
  await original.getByRole('button',{name:'원본 검사',exact:true}).click();
  await original.getByText('등록 원본과 일치합니다.',{exact:true}).waitFor();
  await original.getByText('다른 파일과 비교',{exact:true}).click();
  await original.getByLabel('PRIVATE-contract.pdf 비교할 파일').setInputFiles({...documents[0],name:'renamed.pdf'});
  await original.getByText('선택한 파일과 원본이 일치합니다.',{exact:true}).waitFor();
  await original.getByLabel('PRIVATE-contract.pdf 비교할 파일').setInputFiles({...documents[0],buffer:Buffer.concat([pdfBytes,Buffer.from('changed')])});
  await original.getByText('선택한 파일은 등록 원본과 다릅니다.',{exact:true}).waitFor();
  const originalDownload=page.waitForEvent('download');await original.getByRole('button',{name:'원본 내려받기',exact:true}).click();
  const downloaded=await originalDownload;assert.equal(downloaded.suggestedFilename(),'PRIVATE-contract.pdf');
  assert.deepEqual(await readFile(await downloaded.path()),pdfBytes);
  await page.getByLabel('기기에 보관할 원본').setInputFiles([documents[0]]);
  await page.getByRole('button',{name:'암호화해 저장',exact:true}).click();
  await page.getByText(/같은 내용의 파일 1개는 이미 보관되어 있습니다/).waitFor();
  assert.equal(await page.getByRole('button',{name:'원본 내려받기',exact:true}).count(),3);
  await page.getByLabel('기기에 보관할 원본').setInputFiles({...documents[0],buffer:Buffer.concat([pdfBytes,Buffer.from('revision-two')])});
  await page.getByRole('button',{name:'암호화해 저장',exact:true}).click();
  await page.getByText('1개 원본을 변환 없이 암호화해 보관했습니다.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'원본 내려받기',exact:true}).count(),4);
  await page.screenshot({path:'/tmp/erp-original-documents.png',fullPage:true});
  await open('/inventory');
  const deliveryDate=new Date().toISOString().slice(0,10);
  const futureDueDate=new Date(Date.now()+30*24*60*60*1000).toISOString().slice(0,10);
  async function record(kind){await page.getByLabel('구분').selectOption(kind);await page.getByLabel('품목',{exact:true}).selectOption({label:'SensitiveWidget-PRIVATE'});await page.getByLabel('거래처',{exact:true}).selectOption({label:'PrivateBuyerName'});await page.getByLabel('수량',{exact:true}).fill(kind==='inbound'?'10':'2');await page.getByLabel('단가',{exact:true}).fill('17.3519');await page.getByLabel('거래일',{exact:true}).fill(deliveryDate);await page.getByLabel('지급예정일',{exact:true}).fill(futureDueDate);await page.getByLabel('기기 보관 메모').fill('TOP-SECRET-MEMO');if(kind==='outbound'){await page.getByText('이미 보관한 원본 연결',{exact:true}).click();await page.getByLabel('PRIVATE-contract.pdf',{exact:true}).first().check();}await page.getByRole('button',{name:'암호화해 저장',exact:true}).click();}
  await record('inbound');await page.getByRole('cell',{name:'기기 보관',exact:true}).waitFor();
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
  await page.getByText('기기에 저장했습니다. 서버 등록은 완료되지 않았습니다. 목록의 ‘등록 재시도’를 눌러 주세요.',{exact:true}).waitFor();
  assert.equal(await page.getByLabel('수량',{exact:true}).inputValue(),'');
  await page.getByRole('button',{name:'등록 재시도',exact:true}).click();
  await page.getByRole('cell',{name:'최소정보 등록됨',exact:true}).waitFor();
  assert.equal(await page.getByRole('cell',{name:'최소정보 등록됨',exact:true}).count(),1);
  await page.unroute('**/api/workspace',dropRecordAck);

  await checkTransactionConvenience({page,appBase,open,engine:requestedBrowser});
  const serialized=JSON.stringify(requests);
  for(const value of ['SensitiveWidget-PRIVATE','SECRET-CODE','PrivateBuyerName','private-contact@example.test','PRIVATE-contract','TOP-SECRET-MEMO','17.3519','local-only-private-passphrase','PRIVATE-UNSAVED-DRAFT','PRIVATE-DRAFT-SPEC'])assert.ok(!serialized.includes(value),`Private data crossed API boundary: ${value}`);
  const network=JSON.stringify(traffic);
  for(const value of [...documents.map(file=>file.name),'PRIVATE-PDF-CONTENT','PRIVATE-OFFICE-CONTENT','PRIVATE-HWPX-CONTENT',
    ...documents.map(file=>file.buffer.toString('base64')),'local-only-private-passphrase','no-javascript-private-passphrase'])assert.ok(!network.includes(value),`Private document crossed network boundary: ${value.slice(0,60)}`);
  assert.ok(traffic.every(request=>[appBase,authBase].includes(new URL(request.url).origin)),'Unexpected third-party browser request');
  const download=page.waitForEvent('download');await page.getByRole('button',{name:'암호화 백업',exact:true}).click();const downloadedBackup=await download;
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
  await replacementPage.getByRole('button',{name:'새 빈 보관함 만들기',exact:true}).waitFor();
  await replacementPage.getByLabel('회사 폴더에서 복구').check();
  await replacementPage.getByLabel('보관함 암구문').fill('local-only-private-passphrase-2026!');
  await replacementPage.getByRole('button',{name:'백업 검증 후 복구',exact:true}).click();
  await replacementPage.getByRole('button',{name:'원본 내려받기',exact:true}).first().waitFor();
  assert.equal(await replacementPage.getByRole('button',{name:'원본 내려받기',exact:true}).count(),4);
  await replacement.close();
  await page.screenshot({path:'/tmp/erp-security-vault.png',fullPage:true});
  await page.getByRole('button',{name:'로그아웃',exact:true}).click();await page.waitForURL('**/login');
  await login('buyer');await page.goto(`${appBase}/deliveries`);
  // 확인·이의는 고칠 수 없으므로 금액·날짜를 다시 보여 주는 확인 창을 거친다. 취소하면 아무것도 기록되지 않는다.
  let decisionPrompt='';page.once('dialog',dialog=>{decisionPrompt=dialog.message();void dialog.dismiss();});
  await page.getByRole('button',{name:'기록',exact:true}).click();
  assert.match(decisionPrompt,/거래 사실을 확인할까요\?[\s\S]*원 · 납품 \d{4}-\d{2}-\d{2}[\s\S]*기록 후에는 수정할 수 없습니다/);
  await page.getByRole('cell',{name:'확인 대기',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'기록',exact:true}).count(),1);
  page.once('dialog',dialog=>void dialog.accept());await page.getByRole('button',{name:'기록',exact:true}).click();await page.getByRole('cell',{name:'확인 완료',exact:true}).waitFor();
  await page.getByRole('button',{name:'로그아웃',exact:true}).click();await page.waitForURL('**/login');
  await login('supplier');await page.goto(`${appBase}/financing`);await page.getByRole('table').getByText('제출 자료 준비',{exact:true}).waitFor();await page.getByLabel(/제출 선택$/).check();
  const bundleDownload=page.waitForEvent('download');await page.getByRole('button',{name:'제출 ZIP 내려받기',exact:true}).click();const bundle=await bundleDownload;
  assert.match(bundle.suggestedFilename().normalize('NFC'),/^매출채권-은행제출-NRP-\d{8}-[A-F0-9]{12}\.zip$/);
  const bundleFiles=unzipSync(await readFile(await bundle.path()));
  assert.deepEqual(Object.keys(bundleFiles).sort(),['MANIFEST.json','거래목록.csv','검증자료.json','매출채권 검토요약.docx'].sort());
  const bundleJson=JSON.parse(new TextDecoder().decode(bundleFiles['검증자료.json']));assert.equal(bundleJson.format,'napum-financing-submission-v3');assert.equal(bundleJson.payload.summary.transactionCount,1);assert.match(bundleJson.payload.notice,/자동 전송하지 않으며/);assert.equal('recipientId' in bundleJson.payload,false);
  for(const key of ['quantity','unit_price','item_id','memo','storage_path'])assert.ok(!JSON.stringify(bundleJson).includes(`"${key}"`));
  await page.screenshot({path:'/tmp/erp-submission-package.png',fullPage:true});
  await open('/imports');
  const csv=`거래번호,사업자등록번호,거래일,지급예정일,합계금액,품목상세\r\nPRIVATE-INVOICE-0001,9992223331,${deliveryDate},${futureDueDate},1100.1234,PRIVATE-IMPORT-DETAIL\r\nPRIVATE-INVOICE-0002,0000000001,${deliveryDate},${futureDueDate},2200.1234,PRIVATE-UNREGISTERED\r\n`;
  const importFile={name:'PRIVATE-transactions.csv',mimeType:'text/csv',buffer:Buffer.from(csv)};
  await page.getByLabel('거래 파일 선택').setInputFiles(importFile);
  await page.getByRole('button',{name:'오류·중복 검사',exact:true}).click();await page.getByText('등록 가능 2건 · 확인 필요 0건',{exact:true}).waitFor();
  await page.getByRole('button',{name:'검사 결과를 기기에 보관',exact:true}).click();
  await page.getByText('등록 완료 0건 · 등록 대기 2건 · 확인 필요 0건',{exact:true}).waitFor();
  let lostAck=true;
  await page.route('**/api/workspace',async route=>{
    const body=route.request().postDataJSON();
    if(lostAck&&body.operation==='record'&&body.payload.amount==='1100.1234'){
      lostAck=false;const response=await route.fetch();assert.equal(response.status(),200);await route.abort('failed');return;
    }
    await route.continue();
  });
  await page.getByRole('button',{name:'대기 건 최소정보 등록 (최대 40건)',exact:true}).click();
  await page.getByText(/등록하지 못한 건이 있습니다/).waitFor();
  await open('/imports');
  await page.getByRole('button',{name:'대기 건 최소정보 등록 (최대 40건)',exact:true}).click();
  await page.getByText('등록 완료 1건 · 등록 대기 1건 · 확인 필요 0건',{exact:true}).waitFor();
  await page.getByText(/등록하지 못한 건이 있습니다/).waitFor();
  await page.getByRole('button',{name:'대기 건 최소정보 등록 (최대 40건)',exact:true}).waitFor({state:'visible'});
  await page.screenshot({path:'/tmp/erp-file-import.png',fullPage:true});
  await page.getByLabel('거래 파일 선택').setInputFiles(importFile);
  await page.getByRole('button',{name:'오류·중복 검사',exact:true}).click();await page.getByText('등록 가능 0건 · 확인 필요 2건',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'검사 결과를 기기에 보관',exact:true}).isDisabled(),true);
  // Reloaded retry used the same ID and exact payload after a committed-but-lost response.
  const recordRequests=traffic.filter(t=>t.url.endsWith('/api/workspace')&&t.body).map(t=>JSON.parse(t.body)).filter(t=>t.operation==='record'&&t.payload.amount==='1100.1234');
  assert.equal(recordRequests.length,2);assert.deepEqual(recordRequests[0],recordRequests[1]);
  // 선택 칸의 이름에도 금액이 들어가므로(읽어 주는 이름) 금액 칸은 금액으로 시작하는 칸으로 찾는다.
  await page.goto(`${appBase}/financing`);await page.getByRole('cell',{name:/^1,100/}).waitFor();
  assert.equal(await page.getByRole('cell',{name:/^1,100/}).count(),1);
  await open('/imports');
  await page.getByText('행별 처리 결과 보기',{exact:true}).click();
  await page.getByRole('button',{name:'3행 등록 보류',exact:true}).click();
  await page.getByText('등록 완료 1건 · 등록 대기 0건 · 확인 필요 0건',{exact:true}).waitFor();
  await page.getByRole('button',{name:'정정·취소',exact:true}).click();
  await page.getByLabel('정정 합계금액',{exact:true}).fill('1200.1234');
  await page.getByLabel('정정 사유 (기기 보관)',{exact:true}).fill('PRIVATE-IMPORT-CORRECTION');
  await page.getByRole('button',{name:'정정 내용을 기기에 보관',exact:true}).click();
  await page.getByText('등록 완료 1건 · 등록 대기 1건 · 확인 필요 0건',{exact:true}).waitFor();
  await page.getByRole('button',{name:'대기 건 최소정보 등록 (최대 40건)',exact:true}).click();
  await page.getByText('등록 완료 2건 · 등록 대기 0건 · 확인 필요 0건',{exact:true}).waitFor();
  await page.goto(`${appBase}/financing`);await page.getByRole('cell',{name:/^1,200/}).waitFor();
  assert.equal(await page.getByRole('cell',{name:/^1,100/}).count(),0);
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
  await page.getByRole('button',{name:'로그아웃',exact:true}).click();await page.waitForURL('**/login');
  assert.equal(requests.filter(request=>request.name==='platform_admin_console').length,0,
    'Customer and anonymous routes must not invoke the privileged platform console');
  await login('operator','platform-admin');
  await page.getByRole('heading',{name:'플랫폼 운영자 보안 관리자님',exact:true}).waitFor();
  await page.getByRole('heading',{name:'고객 접근 긴급 제어',exact:true}).waitFor();
  await checkAdminNavigation(page);
  await page.getByText('최근 24시간 접근 거부 1건',{exact:true}).waitFor();
  await page.getByRole('heading',{name:'문제가 생겼을 때 바로 할 일',exact:true}).waitFor();
  assert.equal(await page.getByText('승인 대기, 알림 실패, 보안 이상이 감지되지 않았습니다.',{exact:true}).count(),0);
  assert.equal(await page.getByText('SensitiveWidget-PRIVATE',{exact:true}).count(),0);
  await page.getByLabel('사업자등록번호',{exact:true}).fill('8881112222');
  await page.getByLabel('사건번호').fill('SEC-BROWSER-001');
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
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Mobile admin overflows');
  await page.screenshot({path:'/tmp/erp-platform-admin-mobile.png',fullPage:true});
  await page.setViewportSize({width:1280,height:900});
  await page.screenshot({path:'/tmp/erp-platform-response-updated.png',fullPage:true});
  assert.equal(requests.filter(request=>request.name==='platform_admin_incident_target'&&request.body.p_incident_reference==='SEC-BROWSER-001').length,2);
  assert.ok(requests.some(request=>request.name==='platform_admin_set_company_hold'&&request.body.p_hold_active===true));
  assert.ok(requests.some(request=>request.name==='platform_admin_set_customer_user_active'&&request.body.p_active===false));
  await checkMobileUI({browser,engine:requestedBrowser,appBase,ignoreHTTPSErrors:productionBuild,customerState,adminState:await context.storageState()});
  legacyPlatformConsole=true;
  await page.reload();
  await page.getByText('보안 콘솔 DB 업데이트가 필요합니다',{exact:true}).waitFor();
  await page.getByText('사고 대응 DB 업데이트가 필요합니다',{exact:true}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'고객 접근 긴급 제어',exact:true}).count(),0);
  await stopGateway();
  const unavailable=await fetch(`${appBase}/api/health`);
  assert.equal(unavailable.status,503);
  assert.deepEqual(await unavailable.json(),{status:'unavailable'});
  if(requestedBrowser==='webkit')for(const endpoint of ['api/workspace','security_session_touch']){
    const count=expectedBrowserAbortErrors.filter(message=>message.includes(endpoint)).length;
    assert.ok(count<=3,`WebKit reported too many aborted ${endpoint} requests: ${count}`);
  }
  assert.ok(successfulSessionTouches>0,'Browser activity must reach the session endpoint');
  assert.deepEqual(errors,[]);
  console.log('Browser flow passed: customer workflows and company-owned submission ZIP, plus exact-target platform incident lookup, company hold/release, and account suspend/restore. No bank account/API path, document bytes/names in browser traffic, or customer business details in platform-admin responses. Health is ready only while the gateway and database are reachable.');
}catch(e){console.error('Browser flow primary failure:',e?.stack??String(e));if(activePage&&!activePage.isClosed()){try{console.error('Failure route:',new URL(activePage.url()).pathname);await activePage.screenshot({path:'/tmp/erp-security-failure.png',fullPage:true});console.error((await activePage.locator('body').innerText()).slice(-2200));}catch{}}console.error(gatewayOutput);console.error(output.slice(-3500));throw e;}
finally{await browser?.close();app.kill('SIGTERM');if(tlsProxy)await new Promise(resolve=>tlsProxy.close(resolve));await stopGateway();await socket.stop();await new Promise(resolve=>backend.close(resolve));await queue;await db.close();await rm(buildDir,{recursive:true,force:true});}
