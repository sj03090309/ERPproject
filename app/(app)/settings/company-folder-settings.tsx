'use client';
import { useEffect, useState } from 'react';
import { Alert, Button } from '@/components/ui';
import { mirrorStoredVault } from '@/lib/local/vault';
import { HelpNote } from '@/components/help-text';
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
  useEffect(()=>{let active=true;getCompanyFolderStatus(namespace).then(value=>{if(active)setStatus(value);}).catch(()=>{if(active)setNotice('회사 폴더 상태를 확인하지 못했어요.');}).finally(()=>{if(active)setReady(true);});return()=>{active=false;};},[namespace]);
  async function run(work:()=>Promise<void>){setBusy(true);setNotice('');try{await work();}catch(error){setNotice(error instanceof Error?error.message:'회사 폴더 설정을 바꾸지 못했어요.');}finally{setBusy(false);}}
  async function mirrorCurrent(){
    const result=await mirrorStoredVault(namespace);
    if(result?.state==='saved')setStatus(result.status);
    return result;
  }
  function connect(){void run(async()=>{
    // The picker must be opened directly from this click. The encrypted current
    // vault is copied only after the user has selected a directory.
    const linked=await connectCompanyFolder(namespace);setStatus(linked);
    const copied=await mirrorCurrent();setStatus(await getCompanyFolderStatus(namespace));
    setNotice(!copied?'폴더를 연결했어요. 장부를 만든 뒤부터 자동으로 백업해요.':copied.state==='saved'?'폴더를 연결하고 지금 장부를 백업했어요. 이제 저장할 때마다 자동으로 백업해요.':'폴더는 연결했지만 백업하지 못했어요. 아래 내용을 확인하고 새 빈 폴더를 골라 주세요.');
  });}
  function authorize(){void run(async()=>{
    const linked=await authorizeCompanyFolder(namespace);setStatus(linked);
    const copied=await mirrorCurrent();setStatus(await getCompanyFolderStatus(namespace));
    setNotice(!copied?'권한을 확인했어요. 장부를 만든 뒤 자동으로 백업해요.':copied.state==='saved'?'권한을 확인하고 지금 장부를 백업했어요.':'권한은 확인했지만 백업하지 못했어요. 아래 내용을 확인해 주세요.');
  });}
  function disconnect(){void run(async()=>{await disconnectCompanyFolder(namespace);setStatus(await getCompanyFolderStatus(namespace));setNotice('폴더 연결을 끊었어요. 폴더에 있던 백업 파일은 그대로 남아 있어요.');});}
  const last=status.lastBackupAt?new Intl.DateTimeFormat('ko-KR',{dateStyle:'medium',timeStyle:'short'}).format(new Date(status.lastBackupAt)):'아직 없어요';
  return <div className="space-y-3 text-[15px]">
    <p className="leading-6 text-muted">회사 공용 폴더(NAS·공유 폴더 등)를 골라 두면 장부를 저장할 때마다 잠긴 백업 파일이 그 폴더에 자동으로 저장돼요. 여러 사람이 함께 편집하는 기능은 아니에요.</p>
    <HelpNote label="기기를 바꿀 때는?">새 기기의 장부 화면에서 ‘다른 기기에서 쓰던 장부 가져오기’ → ‘회사 폴더’를 고르세요. 폴더 고르기를 지원하지 않는 브라우저에서는 ‘백업 파일’을 골라 폴더 안의 파일을 모두 선택하면 돼요. 장부 비밀번호는 따로 기억해 두어야 해요.</HelpNote>
    {!ready?<p className="text-muted">이 브라우저가 폴더 백업을 지원하는지 확인하는 중…</p>:!status.supported?<Alert tone="warn">이 브라우저는 폴더 자동 백업을 지원하지 않아요. 장부 화면의 ‘백업 파일 받기’로 받은 파일을 회사 폴더에 넣어 두세요.</Alert>:status.connected?<>
      <p>연결한 폴더 <strong>{status.folderName}</strong></p>
      <p className="text-muted">마지막 백업 {last}</p>
      {status.permission!=='granted'?<Alert tone="warn">브라우저가 폴더 권한을 다시 물어요. ‘권한 확인하고 지금 백업’을 눌러 주세요.</Alert>:null}
      {status.lastError?<Alert tone="danger">{status.lastError}</Alert>:null}
      <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={authorize}>권한 확인하고 지금 백업</Button><Button variant="secondary" disabled={busy} onClick={connect}>다른 폴더 고르기</Button><Button variant="soft" disabled={busy} onClick={disconnect}>연결 끊기</Button></div>
    </>:<Button disabled={busy} onClick={connect}>회사 폴더 고르기</Button>}
    {notice?<Alert>{notice}</Alert>:null}
  </div>;
}
