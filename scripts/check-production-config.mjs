import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';

const path=process.argv[2];
if(path){
  if(!existsSync(path)){console.error(`${path} 파일이 없습니다.`);process.exit(1);}
  loadEnvFile(path);
}

const errors=[];
const placeholder=/(?:placeholder|replace(?:_|-)?(?:me|with)|example(?:\.|_|-)|<[^>]+>|xxxxxxxx)/i;
function required(name){
  const value=process.env[name]?.trim()??'';
  if(!value||placeholder.test(value))errors.push(`${name}: 운영용 실제 값을 입력해 주세요.`);
  return value;
}
function httpsOrigin(name){
  const value=required(name);
  try{
    const url=new URL(value);
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/')errors.push(`${name}: 경로·계정정보가 없는 HTTPS origin이어야 합니다.`);
    return url;
  }catch{errors.push(`${name}: 올바른 URL이 아닙니다.`);return null;}
}

const site=httpsOrigin('NEXT_PUBLIC_SITE_URL');
const supabase=httpsOrigin('NEXT_PUBLIC_SUPABASE_URL');
const gateway=httpsOrigin('SECURITY_GATEWAY_URL');
if(site&&supabase&&site.origin===supabase.origin)errors.push('NEXT_PUBLIC_SITE_URL과 Supabase 주소는 서로 달라야 합니다.');
if(gateway&&site&&gateway.origin===site.origin)errors.push('SECURITY_GATEWAY_URL은 공개 웹 origin과 분리된 내부 HTTPS 주소여야 합니다.');

const publishable=required('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
if(/service[_-]?role/i.test(publishable)||publishable.startsWith('eyJ')&&publishable.includes('.'))errors.push('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: service_role 또는 구형 비밀 JWT를 공개 키로 사용하지 마세요.');
if(required('GATEWAY_SHARED_KEY').length<32)errors.push('GATEWAY_SHARED_KEY: 32자 이상 난수여야 합니다.');
if(required('BUSINESS_VERIFICATION_SECRET').length<64)errors.push('BUSINESS_VERIFICATION_SECRET: 64자 이상 난수여야 합니다.');
required('NTS_BUSINESS_VALIDATION_API_KEY');
if(process.env.SECURITY_GATEWAY_PRIVATE_HTTP_HOST?.trim())errors.push('SECURITY_GATEWAY_PRIVATE_HTTP_HOST: 관리형 운영 배포에서는 비워 두세요.');
// 체험 모드와 로컬 테스트 우회는 운영에서 켜지면 안 된다.
if(process.env.NEXT_PUBLIC_DEMO_MODE?.trim())errors.push('NEXT_PUBLIC_DEMO_MODE: 운영에서는 비워 두세요(체험 모드 전용 값입니다).');
for(const name of Object.keys(process.env).filter(key=>key.startsWith('NAPUM_LOCAL_')))errors.push(`${name}: 로컬 테스트 전용 값입니다. 운영에서는 비워 두세요.`);
if(process.env.NAPUM_DEPLOYMENT_MODE?.trim())errors.push('NAPUM_DEPLOYMENT_MODE: 관리형 웹 운영에서는 비워 두세요. 온프레미스는 npm run onprem:check를 사용합니다.');

if(errors.length){
  console.error(['운영 설정을 확인해 주세요.',...errors.map(error=>`- ${error}`)].join('\n'));
  process.exit(1);
}
console.log('운영 환경변수 형식 검사를 통과했습니다. 연결 성공, Supabase Vault 일치, 데이터 청정성은 별도 출시 점검에서 확인해야 합니다.');
