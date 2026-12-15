import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
const paths=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
const failures=[];
const signatures=[/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,/\bAKIA[A-Z0-9]{16}\b/,/\bsb_secret_[A-Za-z0-9_-]{20,}\b/,/\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  // 비밀번호가 들어간 DB 주소. 자리표시자(<...>, ${...}, 'password' 등)와 빈 값은 제외한다.
  /\bpostgres(?:ql)?:\/\/[^\s:@\/'"<>$]+:(?!\*|password\b|pass\b|secret\b|changeme\b|change_me\b|replace|example\b|x{3,})[^\s@\/'"<>$]{8,}@/i,
  // Supabase service_role / anon 형식의 서명된 JWT(헤더가 eyJhbGci 로 시작).
  /\beyJhbGci[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/];
for(const path of paths){
  if(/(^|\/)\.env($|\.)/.test(path)&&!path.endsWith('.example')){failures.push(path);continue;}
  const text=await readFile(path,'utf8').catch(()=>null);
  if(text&&signatures.some(rule=>rule.test(text)))failures.push(path);
}
if(failures.length){process.stderr.write('Potential secrets detected (values withheld):\n'+[...new Set(failures)].join('\n')+'\n');process.exitCode=1;}
else process.stdout.write('Secret pattern and environment-file checks passed.\n');
