'use client';
import { useEffect, useState } from 'react';
import { Alert, Button, Card } from '@/components/ui';
import { mirrorStoredVault } from '@/lib/local/vault';
import {
  authorizeCompanyFolder, connectCompanyFolder,
  disconnectCompanyFolder, getCompanyFolderStatus,
  type CompanyFolderStatus,
} from '@/lib/local/company-folder';

const emptyStatus:CompanyFolderStatus={supported:false,connected:false,permission:'unsupported'};

export function CompanyFolderSettings({companyId,userId}:{companyId:string;userId:string}){
  const namespace=`${companyId}:${userId}`;
  const [status,setStatus]=useState<CompanyFolderStatus>(emptyStatus);
  const [ready,setReady]=useState(false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  useEffect(()=>{let active=true;getCompanyFolderStatus(namespace).then(value=>{if(active)setStatus(value);}).catch(()=>{if(active)setNotice('회사 폴더 상태를 확인하지 못했습니다.');}).finally(()=>{if(active)setReady(true);});return()=>{active=false;};},[namespace]);
  async function run(work:()=>Promise<void>){setBusy(true);setNotice('');try{await work();}catch(error){setNotice(error instanceof Error?error.message:'회사 폴더 설정을 변경하지 못했습니다.');}finally{setBusy(false);}}
  async function mirrorCurrent(){
    const result=await mirrorStoredVault(namespace);if(!result)return false;
    if(result.state==='saved'){setStatus(result.status);return true;}
    return false;
  }
  function connect(){void run(async()=>{
    // The picker must be opened directly from this click. The encrypted current
    // vault is copied only after the user has selected a directory.
    const linked=await connectCompanyFolder(namespace);setStatus(linked);
    const copied=await mirrorCurrent();
    if(!copied){setStatus(await getCompanyFolderStatus(namespace));setNotice('폴더를 연결했습니다. 보관함을 만든 뒤부터 암호화 백업이 자동 저장됩니다.');}
    else setNotice('회사 폴더를 연결하고 현재 암호화 보관함을 확인해 저장했습니다.');
  });}
  function authorize(){void run(async()=>{
    const linked=await authorizeCompanyFolder(namespace);setStatus(linked);
    const copied=await mirrorCurrent();setStatus(await getCompanyFolderStatus(namespace));
    setNotice(copied?'저장 권한을 확인하고 현재 암호화 보관함을 저장했습니다.':'저장 권한을 확인했습니다. 보관함을 만든 뒤 자동 저장됩니다.');
  });}
  function disconnect(){void run(async()=>{await disconnectCompanyFolder(namespace);setStatus(await getCompanyFolderStatus(namespace));setNotice('브라우저의 폴더 연결정보를 지웠습니다. 회사 폴더의 암호화 백업 파일은 그대로 남아 있습니다.');});}
  const last=status.lastBackupAt?new Intl.DateTimeFormat('ko-KR',{dateStyle:'medium',timeStyle:'short'}).format(new Date(status.lastBackupAt)):'아직 없음';
  return <Card title="회사 폴더 자동 백업" description="설치 없이 암호화된 보관함 파일을 회사가 선택한 폴더에 저장합니다.">
    <div className="space-y-3">
      <Alert tone="info">이 기능은 회사 폴더에 암호화 백업을 한 벌 더 두는 기능입니다. 여러 직원의 실시간 공동편집이나 기존 ERP DB 연결 기능은 아닙니다.</Alert>
      {!ready?<p className="text-sm text-muted">브라우저의 회사 폴더 지원 여부를 확인하고 있습니다.</p>:!status.supported?<Alert tone="warn">현재 브라우저는 폴더 자동 백업을 지원하지 않습니다. 장부 화면의 ‘암호화 백업’으로 파일을 내려받아 회사 폴더에 보관해 주세요.</Alert>:status.connected?<>
        <p>연결 폴더 <strong>{status.folderName}</strong></p>
        <p className="text-sm text-muted">백업 파일 {status.filename}<br/>마지막 확인 저장 {last}{status.lastRevision!==undefined?` · 변경번호 ${status.lastRevision}`:''}</p>
        {status.permission!=='granted'?<Alert tone="warn">브라우저의 폴더 권한을 다시 허용해야 자동 백업을 계속할 수 있습니다.</Alert>:null}
        {status.lastError?<Alert tone="danger">{status.lastError}</Alert>:null}
        <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={authorize}>권한 확인하고 지금 백업</Button><Button variant="secondary" disabled={busy} onClick={connect}>다른 폴더 선택</Button><Button variant="secondary" disabled={busy} onClick={disconnect}>연결정보 지우기</Button></div>
      </>:<Button disabled={busy} onClick={connect}>회사 폴더 선택</Button>}
      {notice?<Alert>{notice}</Alert>:null}
    </div>
  </Card>;
}
