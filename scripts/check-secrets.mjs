import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
const paths=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
const failures=[];
const signatures=[/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,/\bAKIA[A-Z0-9]{16}\b/,/\bsb_secret_[A-Za-z0-9_-]{20,}\b/,/\bgh[pousr]_[A-Za-z0-9]{30,}\b/];
for(const path of paths){
  if(/(^|\/)\.env($|\.)/.test(path)&&!path.endsWith('.example')){failures.push(path);continue;}
  const text=await readFile(path,'utf8').catch(()=>null);
  if(text&&signatures.some(rule=>rule.test(text)))failures.push(path);
}
if(failures.length){process.stderr.write('Potential secrets detected (values withheld):\n'+[...new Set(failures)].join('\n')+'\n');process.exitCode=1;}
else process.stdout.write('Secret pattern and environment-file checks passed.\n');
