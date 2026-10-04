'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import dynamic from 'next/dynamic';
import { CopyButton } from '@/components/copy-button';
import { DraftForm } from '@/components/draft-form';
import { FilePicker } from '@/components/file-picker';
import { DataTable } from '@/components/data-table';
import Link from 'next/link';
import { Alert, Button, Card, Field, Input, Select, formatBusinessNumber } from '@/components/ui';
import { AmountPreview, DueDateShortcuts } from '@/components/transaction-form-helpers';
import { daysBetween, seoulDay, shiftDay } from '@/lib/security/analytics';
import { isValidBusinessRegistrationNumber } from '@/lib/business-number';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { workspaceRequest } from '@/lib/security/api';
import { multiplyMoney } from '@/lib/security/workspace';
import {
  createVault, openStoredVault, openVaultBackup, openVaultBackupSelection, openVaultFolderBackup, loadEnvelope, saveStoredVault, exportVaultBackup, retryPendingCompanyFolderMirror, readAttachments, mergeAttachments, publicRecord,
  downloadFile, verifiedAttachmentBytes, projectLegacy, scaledQuantity, VAULT_ACTIVITY_LIMIT, type OpenVault, type VaultData, type LocalTransaction, type Attachment,
} from '@/lib/local/vault';
import { bytesToBase64, sha256Hex } from '@/lib/crypto';
import { DOCUMENT_ACCEPT, DOCUMENT_HELP } from '@/lib/local/documents';
import { HelpNote } from '@/components/help-text';
import { pickCompanyFolderBackup } from '@/lib/local/company-folder';
import { DocumentList } from './document-list';
import type { ImportBatch } from '@/lib/local/import-schema';
import { recordSchema, type WorkspaceState } from '@/lib/security/workspace';
import type { correctImportedRow as CorrectImportedRow } from '@/lib/local/imports';

const ImportPanel = dynamic(() => import('./import-panel').then(module => module.ImportPanel), {
  loading: () => <p role="status">파일 검토 도구를 불러오는 중…</p>,
});

type View = 'items'|'partners'|'inventory'|'tax-invoices'|'evidence'|'dashboard'|'imports';
export function VaultPanel({ companyId, userId, isAdmin, view }: { companyId:string;userId:string;isAdmin:boolean;view:View }) {
  const namespace=`${companyId}:${userId}`;
  const [vault,setVault]=useState<OpenVault|null>(null);
  const vaultRef=useRef<OpenVault|null>(null);
  const [notice,setNotice]=useState('');
  const [folderWarning,setFolderWarning]=useState('');
  const [pending,start]=useTransition();
  const [restoreFiles,setRestoreFiles]=useState<File[]>([]);
  const [restoreMode,setRestoreMode]=useState<'open'|'file'|'folder'>('open');
  const [localPresence,setLocalPresence]=useState<'checking'|'present'|'missing'|'error'>('checking');
  const [previous,setPrevious]=useState('');
  const [copyFrom,setCopyFrom]=useState('');
  const [draftDirty,setDraftDirty]=useState(false);
  function chooseRecord(id:string, copy=false) {
    if (draftDirty && !window.confirm('현재 작성 중인 내용을 바꾸고 다른 거래를 작성할까요?')) return;
    setPrevious(copy ? '' : id); setCopyFrom(copy ? id : '');
    requestAnimationFrame(() => document.querySelector('[data-draft-form]')?.scrollIntoView({block:'start',behavior:'auto'}));
  }
  const [acknowledge,setAcknowledge]=useState(false);
  const generation=useRef(0);
  useEffect(()=>{let active=true;loadEnvelope(namespace).then(value=>{if(active)setLocalPresence(value?'present':'missing');}).catch(()=>{if(active)setLocalPresence('error');});return()=>{active=false;};},[namespace]);
  function lock() { generation.current++;vaultRef.current=null;setVault(null);setPrevious('');setCopyFrom(''); }
  function activate(v:OpenVault) { vaultRef.current=v;setVault(v); }
  useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>;
    // Invalidate the current operation generation, including work started after
    // this effect mounted. This is a counter, not a captured DOM-node ref.
    const invalidate=()=>{generation.current++;vaultRef.current=null;};
    const clear=()=>{invalidate();setVault(null);};
    const reset=()=>{ clearTimeout(timer);timer=setTimeout(clear,5*60*1000); };
    // 휴대폰(특히 Android)은 파일 선택 창을 여는 동안 이 화면을 '숨김'으로 바꾼다. 그때 바로 잠그면
    // 고른 파일과 입력이 사라지므로, 파일 선택 중에만 2분 동안 잠금을 미룬다. 돌아오지 않으면 잠근다.
    let picking=false;let hiddenTimer:ReturnType<typeof setTimeout>|undefined;
    const isFileInput=(target:EventTarget|null)=>target instanceof HTMLInputElement&&target.type==='file';
    const pickStart=(event:Event)=>{if(isFileInput(event.target))picking=true;};
    const pickEnd=(event:Event)=>{if(isFileInput(event.target))picking=false;};
    const hide=()=>{
      clearTimeout(hiddenTimer);
      if(document.visibilityState==='hidden'){if(picking)hiddenTimer=setTimeout(clear,2*60*1000);else clear();}
      else picking=false;
    };
    window.addEventListener('pointerdown',reset);window.addEventListener('keydown',reset);
    document.addEventListener('click',pickStart,true);document.addEventListener('change',pickEnd,true);document.addEventListener('cancel',pickEnd,true);
    document.addEventListener('visibilitychange',hide);reset();
    const {data}=createSupabaseBrowserClient().auth.onAuthStateChange((event,session)=>{
      if(event==='SIGNED_OUT'||(session&&session.user.id!==userId))clear();
    });
    return ()=>{invalidate();clearTimeout(timer);clearTimeout(hiddenTimer);data.subscription.unsubscribe();window.removeEventListener('pointerdown',reset);window.removeEventListener('keydown',reset);document.removeEventListener('click',pickStart,true);document.removeEventListener('change',pickEnd,true);document.removeEventListener('cancel',pickEnd,true);document.removeEventListener('visibilitychange',hide);};
  },[userId]);
  function run(fn:()=>Promise<void>) {
    start(async()=>{setNotice('');try{await fn();}catch(error){setNotice(error instanceof Error?error.message:'작업을 완료하지 못했습니다.');}});
  }
  async function persist(data:VaultData, action:string, id?:string) {
    const current=vaultRef.current;if(!current)throw new Error('보관함을 다시 열어 주세요.');
    const gen=generation.current;
    // 기기 작업 기록은 최근 것만 남긴다. 상한을 넘기면 저장 자체가 거부되기 때문이다(서버 감사 기록은 별도).
    data={...data,activity:[...data.activity,{at:new Date().toISOString(),action,...(id?{id}:{})}].slice(-VAULT_ACTIVITY_LIMIT)};
    if(gen!==generation.current)throw new Error('보관함이 잠겼습니다. 다시 열어 주세요.');
    const saved=await saveStoredVault(namespace,data,current,current.envelope.revision);const {mirror}=saved;
    setFolderWarning(mirror.state==='permission_required'?'회사 폴더 자동 백업 권한이 만료되었습니다. 설정에서 권한을 다시 허용해 주세요.':mirror.state==='failed'?'기기에는 저장했지만 회사 폴더 자동 백업에 실패했습니다. 설정에서 상태를 확인해 주세요.':mirror.state==='not_configured'?'이 변경 내용은 이 기기에만 저장됐습니다. 암호화 백업 파일을 별도 위치에 보관해 주세요.':'');
    if(gen===generation.current)activate(saved.vault);
  }
  function unlock(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();const form=event.currentTarget;
    if(localPresence==='checking'||localPresence==='error')return;
    if(restoreMode!=='open'&&localPresence==='present'&&!acknowledge){setNotice('기존 기기 자료를 별도 백업한 뒤 교체 확인을 선택해 주세요.');return;}
    const passphrase=String(new FormData(form).get('passphrase')??'');
    // The browser requires the directory picker to start in the submit gesture.
    const folderReader=restoreMode==='folder'?pickCompanyFolderBackup(namespace):null;
    form.reset();
    run(async()=>{
      const gen=generation.current;
      const selectedFolder=folderReader?await folderReader:null;
      await workspaceRequest('client_event',{action:'vault.unlocked'});
      const stored=await loadEnvelope(namespace);
      let next:OpenVault;
      if(restoreMode!=='open'){
        if(stored&&!acknowledge)throw new Error('기존 기기 자료를 별도 백업한 뒤 교체 확인을 선택해 주세요.');
        next=restoreMode==='folder'
          ?await openVaultFolderBackup(selectedFolder!,companyId,passphrase)
          :await openVaultBackupSelection(restoreFiles,namespace,companyId,passphrase);
        const saved=await saveStoredVault(namespace,next.data,next,stored?.revision??null,{rewriteObjects:true,skipMirror:true,minimumRevision:next.envelope.revision+1});next=saved.vault;
        setFolderWarning('복구한 자료를 이 기기에 저장하고 기존 회사 폴더 연결을 해제했습니다. 새 빈 폴더를 선택해 백업하세요. 기존 폴더 사본은 변경하지 않았습니다.');
        await workspaceRequest('client_event',{action:'vault.restored'});
      }else if(stored){
        next=await openStoredVault(namespace,companyId,passphrase);
        if(stored.format==='napum-vault-v1'){const saved=await saveStoredVault(namespace,next.data,next,stored.revision);next=saved.vault;setNotice('기존 보관함을 원본 분리 저장 방식으로 안전하게 전환했습니다.');}
        else{
          const retry=await retryPendingCompanyFolderMirror(namespace);
          if(retry?.state==='permission_required')setFolderWarning('회사 폴더 자동 백업 권한이 만료되었습니다. 설정에서 권한을 다시 허용해 주세요.');
          else if(retry?.state==='failed')setFolderWarning('기기 자료는 안전하지만 회사 폴더 자동 백업 재시도에 실패했습니다. 설정에서 상태를 확인해 주세요.');
        }
      }else{next=await createVault(companyId,passphrase);const saved=await saveStoredVault(namespace,next.data,next,null);next=saved.vault;const {mirror}=saved;setFolderWarning(mirror.state==='permission_required'?'회사 폴더 자동 백업 권한을 설정에서 다시 허용해 주세요.':mirror.state==='failed'?'새 보관함은 기기에 저장했지만 회사 폴더 자동 백업에 실패했습니다.':mirror.state==='not_configured'?'새 보관함은 이 기기에만 저장됐습니다. 암호화 백업 파일을 별도 위치에 보관해 주세요.':'');}
      if(gen===generation.current){activate(next);setLocalPresence('present');setRestoreFiles([]);setRestoreMode('open');setAcknowledge(false);}
      // 원본은 이 기기에만 있으므로 브라우저가 저장 공간 부족 때 자동으로 지우지 않도록 요청한다(실패해도 계속 사용).
      void navigator.storage?.persisted?.().then(persisted=>persisted?undefined:navigator.storage.persist?.()).catch(()=>{});
    });
  }
  async function publish(tx:LocalTransaction) {
    const current=vaultRef.current;if(!current)throw new Error('보관함이 잠겼습니다.');
    const dto=await publicRecord(current.data,tx);
    await workspaceRequest('record',dto);
    const latest=vaultRef.current;if(!latest)return;
    await persist({...latest.data,transactions:latest.data.transactions.map(t=>t.id===tx.id?{...t,published:true}:t)},'transaction.published',tx.id);
  }
  function addRecord(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();const formElement=event.currentTarget;const form=new FormData(formElement);
    const get=(key:string)=>String(form.get(key)??'').trim();
    const rejectField=(name:string,message:string):never=>{const field=formElement.elements.namedItem(name);if(field instanceof HTMLInputElement||field instanceof HTMLSelectElement){field.setCustomValidity(message);field.reportValidity();}throw new Error(message);};
    run(async()=>{
      const current=vaultRef.current;if(!current)return;
      await workspaceRequest('client_event',{action:'vault.unlocked'}); // Verify current membership before saving.
      const id=crypto.randomUUID();
      if(view==='items'){
        await persist({...current.data,items:[...current.data.items,{id,name:get('name'),code:get('code'),unit:get('unit'),spec:get('spec')}]},'item.created',id);
      }else if(view==='partners'){
        // 000-00-00000 처럼 붙여 넣어도 숫자만 저장한다. 출고 등록에 쓰이므로 검증번호까지 확인한다.
        const businessNumber=get('number').replace(/\D/g,'');
        if(!isValidBusinessRegistrationNumber(businessNumber))rejectField('number','사업자등록번호 10자리를 확인해 주세요. 검증번호가 맞지 않습니다.');
        const duplicate=current.data.partners.find(partner=>partner.businessNumber===businessNumber);
        if(duplicate)rejectField('number',`이미 ‘${duplicate.name}’ 거래처로 등록된 사업자등록번호입니다.`);
        await persist({...current.data,partners:[...current.data.partners,{id,name:get('name'),businessNumber,contact:get('contact'),terms:get('terms')}]},'partner.created',id);
      }else if(view==='tax-invoices'||view==='evidence'){
        const files=form.getAll('file').filter((file):file is File=>file instanceof File&&!!file.name);
        const incoming=await readAttachments(files);
        const documents=mergeAttachments(current.data.documents,incoming);
        const added=documents.length-current.data.documents.length;
        if(added)await persist({...current.data,documents},'documents.created');
        formElement.reset();
        setNotice(`${added}개 원본을 변환 없이 암호화해 보관했습니다.${incoming.length>added?` 같은 내용의 파일 ${incoming.length-added}개는 이미 보관되어 있습니다.`:''}`);
        return;
      }else{
        const prior=current.data.transactions.find(t=>t.id===previous);
        const kind=prior?.kind??(get('kind')==='inbound'?'inbound':'outbound');
        const reasonCode=prior?(get('reasonCode')==='cancellation'?'cancellation':'correction'):'initial';
        const quantity=get('quantity');const unitPrice=get('unitPrice');
        multiplyMoney(quantity,unitPrice);
        if(Number(quantity)<=0)rejectField('quantity','수량은 0보다 커야 합니다.');
        if(prior&&!get('reason'))throw new Error('정정 사유를 입력해 주세요. 사유 원문은 기기에만 저장됩니다.');
        const files=form.getAll('file').filter((file):file is File=>file instanceof File&&!!file.name);
        const selectedIds=new Set(form.getAll('documentId').map(String));
        const selected=current.data.documents.filter(file=>selectedIds.has(file.id));
        const attachments=mergeAttachments(prior?.attachments??[],[...selected,...(files.length?await readAttachments(files):[])]);
        if(attachments.length>20)throw new Error('거래 1건에는 원본을 최대 20개 연결할 수 있습니다.');
        const tx:LocalTransaction={id,itemId:prior?.itemId??get('itemId'),partnerId:prior?.partnerId??get('partnerId'),kind,
          quantity,unitPrice,date:get('date'),dueDate:get('dueDate'),memo:get('memo'),reason:get('reason'),
          previousId:prior?.id??null,reasonCode,nonce:bytesToBase64(crypto.getRandomValues(new Uint8Array(32))),attachments,
          createdAt:new Date().toISOString(),published:false};
        if(tx.dueDate<tx.date)rejectField('dueDate','지급예정일은 거래일 이후여야 합니다.');
        if(prior&&!prior.published&&prior.kind==='outbound')throw new Error('이전 거래의 최소정보를 먼저 등록해 주세요.');
        if(kind==='outbound'){
          // 서버 등록에는 구매기업 사업자등록번호가 필요하다. 등록할 수 없는 출고를 기기에만 남기지 않는다(iOS 와 같은 검사).
          const partner=current.data.partners.find(p=>p.id===tx.partnerId);
          if(!partner)rejectField('partnerId','출고할 거래처를 선택해 주세요.');
          if(!/^\d{10}$/.test(partner!.businessNumber))rejectField('partnerId',`‘${partner!.name}’ 거래처의 사업자등록번호(10자리)를 먼저 입력해 주세요.`);
        }
        const data={...current.data,transactions:[...current.data.transactions,tx]};
        const superseded=new Set(data.transactions.flatMap(t=>t.previousId?[t.previousId]:[]));
        let balance=0n;
        for(const t of data.transactions.filter(t=>t.itemId===tx.itemId&&!superseded.has(t.id)&&t.reasonCode!=='cancellation')){
          const scaled=scaledQuantity(t.quantity);
          balance+=t.kind==='outbound'?-scaled:scaled;
        }
        if(balance<0n)throw new Error('기기에 기록된 재고가 부족합니다. 입고·이관 자료를 확인해 주세요.');
        await persist(data,'transaction.created',tx.id);
        // The local transaction now exists. A publish failure must not leave a
        // draft that could create a second transaction on the next submission.
        formElement.reset();setPrevious('');setCopyFrom('');
        if(kind==='outbound'){
          try{await publish(tx);}catch{setNotice('기기에 저장했습니다. 서버 등록은 완료되지 않았습니다. 목록의 ‘등록 재시도’를 눌러 주세요.');return;}
        }
      }
      formElement.reset();setPrevious('');setCopyFrom('');setNotice('기기에 암호화해 저장했습니다.');
    });
  }
  function backup(){run(async()=>{
    const current=vaultRef.current;if(!current)return;
    await workspaceRequest('client_event',{action:'vault.backup'});
    downloadFile(await exportVaultBackup(namespace),`납품장부-암호화백업-${seoulDay()}.json`);
    setNotice('백업 파일을 안전한 별도 기기에 보관하고, 정기적으로 다시 열어 확인해 주세요. 암구문을 잃으면 복구할 수 없습니다.');
  });}
  async function migrate(){
    if(!vaultRef.current)return;
    const exported=await workspaceRequest<{exportId:string;payloadHash:string;payload:{hashes:{storage_path:string|null}[]}}>('legacy_export');
    const blobs:Attachment[]=[];
    for(const h of exported.payload.hashes){
      if(!h.storage_path)continue;
      const {data,error}=await createSupabaseBrowserClient().storage.from('evidence').download(h.storage_path);
      if(error||!data)throw new Error('기존 첨부를 내려받지 못했습니다. 이관 완료로 기록하지 않습니다.');
      const bytes=new Uint8Array(await data.arrayBuffer());
      blobs.push({id:crypto.randomUUID(),name:h.storage_path,type:'application/octet-stream',bytes:bytesToBase64(bytes),hash:await sha256Hex(bytes)});
    }
    const latest=vaultRef.current;if(!latest)throw new Error('보관함이 잠겼습니다. 다시 이관해 주세요.');
    await persist({...projectLegacy(latest.data,exported.payload),legacy:[...latest.data.legacy,{...exported,blobs}]},'legacy.imported',exported.exportId);
    const saved=vaultRef.current;
    if(saved)downloadFile(await exportVaultBackup(namespace),'납품장부-이관백업.json');
    setNotice('기존 자료와 암호화 첨부를 기기에 보관했습니다. 백업을 저장한 뒤 아래에서 그 파일을 다시 열어 복구를 확인해 주세요. 서버 자료는 아직 삭제되지 않았습니다.');
  }
  function verifyBackup(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();const form=event.currentTarget;const fields=new FormData(form);form.reset();
    run(async()=>{
      const file=fields.get('backup');if(!(file instanceof File)||!file.name)throw new Error('백업 파일을 선택해 주세요.');
      const content=await file.text();const checked=await openVaultBackup(JSON.parse(content),companyId,String(fields.get('password')??''));
      const backupHash=await sha256Hex(new TextEncoder().encode(content));
      for(const legacy of checked.data.legacy){
        await workspaceRequest('legacy_receipt',{exportId:legacy.exportId,payloadHash:legacy.payloadHash,backupHash});
      }
      setNotice('백업 복호화와 첨부 해시 검증을 통과했습니다. 서버 자료 정리는 운영 절차에 따라 별도로 진행합니다.');
    });
  }
  function downloadAttachment(a:Attachment){run(async()=>{
    await workspaceRequest('client_event',{action:'vault.download'});
    const bytes=await verifiedAttachmentBytes(a);
    // Always attachment download; never execute or render user HTML/SVG.
    downloadFile(new Blob([Uint8Array.from(bytes)],{type:'application/octet-stream'}),a.name);
    setNotice('등록 원본과 일치하는 파일을 내려받았습니다.');
  });}
  if(!vault)return <Card title="보관함 열기" description="품목·단가·연락처·원본 파일은 이 기기에만 암호화해 저장합니다. 암구문을 입력해 열어 주세요.">
    {/* No native network submission, including before hydration or without JS. */}
    <form method="dialog" onSubmit={unlock} className="max-w-xl space-y-4">
      {localPresence==='missing'?<HelpNote label="다른 기기에서 쓰던 자료가 있나요?">다른 기기의 자료는 자동으로 옮겨지지 않습니다. 아래에서 ‘백업 파일로 복구’를 선택해 주세요.</HelpNote>:null}
      {localPresence==='checking'?<p className="text-[15px] text-muted">이 기기의 보관함을 확인하는 중…</p>:localPresence==='error'?<Alert tone="danger">기기 저장소를 읽을 수 없습니다. 새 보관함을 만들거나 복구하기 전에 브라우저 저장소를 확인해 주세요.</Alert>:<fieldset className="space-y-2">
        <legend className="mb-2 text-[15px] font-semibold">열기 방법</legend>
        <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-line px-4 text-[16px] has-[:checked]:border-accent has-[:checked]:bg-accent-soft"><input className="size-5 accent-accent" name="vault-open-mode" type="radio" checked={restoreMode==='open'} onChange={()=>setRestoreMode('open')}/>{localPresence==='present'?'이 기기의 보관함 열기':'새 빈 보관함 만들기'}</label>
        <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-line px-4 text-[16px] has-[:checked]:border-accent has-[:checked]:bg-accent-soft"><input className="size-5 accent-accent" name="vault-open-mode" type="radio" checked={restoreMode==='file'} onChange={()=>setRestoreMode('file')}/>백업 파일로 복구</label>
        <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-line px-4 text-[16px] has-[:checked]:border-accent has-[:checked]:bg-accent-soft"><input className="size-5 accent-accent" name="vault-open-mode" type="radio" checked={restoreMode==='folder'} onChange={()=>setRestoreMode('folder')}/>회사 폴더에서 복구</label>
      </fieldset>}
      <Field label="보관함 암구문" hint={localPresence==='present'?'보관함을 만들 때 정한 암구문을 입력하세요.':'처음이면 새 암구문을 정해 주세요. 16자 이상이며, 잊으면 자료를 열 수 없습니다.'}><Input name="passphrase" type="password" minLength={16} maxLength={256} autoComplete="off" required /></Field>
      {restoreMode==='file'?<Field label="암호화 백업 파일" hint="단일 백업 파일 하나 또는 회사 폴더의 목록·원본 JSON 파일을 함께 선택하세요."><Input type="file" accept=".json,application/json" multiple onChange={e=>setRestoreFiles(Array.from(e.target.files??[]))} required /></Field>:null}
      {restoreMode==='folder'?<p className="text-[14px] leading-5 text-muted">브라우저가 폴더 선택을 지원해야 합니다. 지원하지 않으면 회사 폴더의 JSON 파일을 위 파일 복구에서 모두 선택하세요.</p>:null}
      {restoreMode!=='open'&&localPresence==='present'?<label className="flex gap-2 text-[15px]"><input type="checkbox" checked={acknowledge} onChange={e=>setAcknowledge(e.target.checked)}/>현재 기기 자료를 별도 백업했으며, 복구한 자료로 교체합니다.</label>:null}
      <Button disabled={pending||localPresence==='checking'||localPresence==='error'}>{pending?'확인 중…':restoreMode==='open'?(localPresence==='present'?'보관함 열기':'새 빈 보관함 만들기'):'백업 검증 후 복구'}</Button>
      {notice?<Alert tone="danger">{notice}</Alert>:null}
    </form>
  </Card>;
  const {data}=vault;
  const importGeneration=generation.current;
  function importVault(){if(importGeneration!==generation.current||!vaultRef.current)throw new Error('보관함이 잠겼습니다. 다시 열어 주세요.');return vaultRef.current;}
  async function saveImport(batch:ImportBatch,file:Attachment){
    const current=importVault();
    if(current.data.imports.some(b=>b.sourceHash===batch.sourceHash&&b.sheet===batch.sheet))throw new Error('이미 보관한 시트입니다. 기존 대기 건을 이용해 주세요.');
    await persist({...current.data,documents:mergeAttachments(current.data.documents,[file]),imports:[...current.data.imports,batch]},'import.saved',batch.id);
  }
  async function publishImport(batchId:string,rowId:string){
    const current=importVault();const batch=current.data.imports.find(b=>b.id===batchId);const row=batch?.rows.find(r=>r.id===rowId);
    if(!batch||!row||row.status!=='pending'||!row.record||row.issues.length)throw new Error('등록 대기 중인 행이 아닙니다.');
    const source=current.data.documents.find(d=>d.hash===batch.sourceHash);if(!source)throw new Error('보관한 원본을 찾을 수 없습니다.');
    await verifiedAttachmentBytes(source);importVault();
    let failure='';
    try{await workspaceRequest('record',recordSchema.parse(row.record));}catch(e){failure=e instanceof Error?e.message:'등록하지 못했습니다.';}
    const latest=importVault();
    await persist({...latest.data,imports:latest.data.imports.map(b=>b.id===batchId?{...b,rows:b.rows.map(r=>r.id===rowId?{...r,status:failure?'pending':'registered',lastError:failure.slice(0,500)}:r)}:b)},failure?'import.retry_pending':'import.registered',rowId);
    if(failure)throw new Error(failure);
  }
  async function correctImport(batchId:string,rowId:string,input:Parameters<typeof CorrectImportedRow>[3]){
    const current=importVault();const batch=current.data.imports.find(b=>b.id===batchId);const row=batch?.rows.find(r=>r.id===rowId);
    if(!batch||!row||current.data.imports.some(b=>b.rows.some(r=>r.record?.previousId===rowId)))throw new Error('정정 대기 또는 후속 기록이 있습니다. 최신 기록을 확인해 주세요.');
    const { correctImportedRow } = await import('@/lib/local/imports');
    const next=await correctImportedRow(companyId,batch,row,input);importVault();
    await persist({...current.data,imports:current.data.imports.map(b=>b.id===batchId?{...b,rows:[...b.rows,next]}:b)},'import.correction_saved',next.id);
  }
  const superseded=new Set(data.transactions.flatMap(t=>t.previousId?[t.previousId]:[]));
  const today=seoulDay();
  const copied=data.transactions.find(transaction=>transaction.id===copyFrom);
  const correcting=data.transactions.find(transaction=>transaction.id===previous);
  // 정정은 이전 기록의 값을 그대로 불러와 바뀐 부분만 고치게 한다(거래일이 오늘로 바뀌는 사고 방지, iOS 와 같은 동작).
  // 새 거래의 지급예정일은 30일 후, '이 거래로 새로 작성'은 원래 거래의 지급 기간을 유지한다.
  const source=correcting??copied;
  const defaultDate=correcting?.date??today;
  const defaultDue=correcting?correcting.dueDate:shiftDay(today,copied?Math.max(0,daysBetween(copied.date,copied.dueDate)??30):30);
  const outboundPartners=data.partners.filter(partner=>/^\d{10}$/.test(partner.businessNumber));
  const recentItemIds=[...new Set(data.transactions.toReversed().map(transaction=>transaction.itemId))].slice(0,5);
  const recentPartnerIds=[...new Set(data.transactions.toReversed().map(transaction=>transaction.partnerId).filter(Boolean))].slice(0,5);
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center gap-3"><Button variant="secondary" onClick={backup} disabled={pending}>암호화 백업</Button><Button variant="secondary" onClick={lock}>잠금</Button><HelpNote label="보관 방식">이 기기에 암호화해 저장합니다. 연결한 회사 폴더에는 암호문만 자동으로 백업합니다. 화면을 벗어나거나 5분 동안 쓰지 않으면 잠깁니다.</HelpNote></div>
    {folderWarning?<Alert tone="warn" onDismiss={folderWarning.startsWith('새 보관함은 이 기기에만')?()=>setFolderWarning(''):undefined}>{folderWarning}</Alert>:null}
    {notice?<Alert onDismiss={()=>setNotice('')}>{notice}</Alert>:null}
    {view==='imports'?<ImportPanel data={data} save={saveImport} publish={publishImport} correct={correctImport} select={async(batchId,rowId,included)=>{const current=importVault();await persist({...current.data,imports:current.data.imports.map(b=>b.id===batchId?{...b,rows:b.rows.map(r=>r.id===rowId&&!r.issues.length&&['pending','held'].includes(r.status)?{...r,status:included?'pending':'held'}:r)}:b)},'import.selection_changed',rowId);}} existing={async()=>{importVault();const state=await workspaceRequest<WorkspaceState>('state');importVault();return state.events.filter(e=>e.supplier_id===companyId).map(e=>({id:e.id,buyerNumber:e.buyer_number,amount:e.amount,deliveredOn:e.delivered_on,dueOn:e.due_on,previousId:e.previous_id,reasonCode:e.reason_code,documentHash:e.document_hash,evidenceHashes:e.evidence_hashes}));}}/>:null}
    {view==='dashboard'?<Card title="기기 자료"><p>품목 {data.items.length}개 · 거래처 {data.partners.length}개 · 입출고 이력 {data.transactions.length}건 · 별도 증빙 {data.documents.length}개</p><p className="mt-2 text-muted">기업의 모든 기기를 합친 수치가 아닙니다. 자료를 옮길 때는 암호화 백업을 사용하세요.</p></Card>:null}
    {view!=='dashboard'&&view!=='imports'?<div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0 space-y-3">
        {view==='items'?<DataTable storageKey={`moarc:table:v1:${namespace}:${view}`} head={<><th>품목</th><th>코드</th><th>단위</th><th>규격</th></>}>{data.items.map(i=><tr key={i.id}><td>{i.name}</td><td><span className="inline-flex items-center gap-1">{i.code}<CopyButton value={i.code} label="품목코드" compact /></span></td><td>{i.unit}</td><td>{i.spec}</td></tr>)}</DataTable>:null}
        {view==='partners'?<DataTable storageKey={`moarc:table:v1:${namespace}:${view}`} head={<><th>거래처</th><th>사업자번호</th><th>연락처</th><th>계약 조건</th></>}>{data.partners.map(p=><tr key={p.id}><td>{p.name}</td><td><span className="tnum inline-flex items-center gap-1">{p.businessNumber?formatBusinessNumber(p.businessNumber):<span className="text-warn">번호 없음 · 출고 등록 불가</span>}{p.businessNumber?<CopyButton value={p.businessNumber} label="사업자번호" compact />:null}</span></td><td>{p.contact}</td><td>{p.terms}</td></tr>)}</DataTable>:null}
        {view==='inventory'?<DataTable storageKey={`moarc:table:v1:${namespace}:${view}`} head={<><th>거래일·품목</th><th>수량·단가</th><th>상태</th><th>작업</th></>}>{data.transactions.toReversed().map(t=><tr key={t.id}>
          <td>{t.date}<p>{data.items.find(i=>i.id===t.itemId)?.name}</p><p className="text-[15px] text-muted">{t.kind==='inbound'?'입고':t.kind==='adjustment'?'재고조정':'출고'} · {data.partners.find(p=>p.id===t.partnerId)?.name}</p></td>
          <td>{t.quantity} × {t.unitPrice}<p>{t.reason}</p></td><td>{superseded.has(t.id)?'정정 전 기록':t.reasonCode==='cancellation'?'취소':t.kind==='inbound'?'기기 보관':t.published?'최소정보 등록됨':'서버 등록 대기'}</td>
          <td><div className="flex flex-wrap gap-2">{!t.published&&t.kind==='outbound'?<Button size="sm" disabled={pending} onClick={()=>run(()=>publish(t))}>등록 재시도</Button>:null}
            {!superseded.has(t.id)&&t.reasonCode!=='cancellation'?<Button size="sm" variant="secondary" onClick={()=>chooseRecord(t.id)}>정정</Button>:null}
            {t.kind!=='adjustment'&&t.reasonCode!=='cancellation'?<Button size="sm" variant="secondary" onClick={()=>chooseRecord(t.id,true)}>이 거래로 새로 작성</Button>:null}
            {t.attachments.map(a=><Button key={a.id} size="sm" variant="secondary" onClick={()=>downloadAttachment(a)}>{a.name}</Button>)}</div></td>
        </tr>)}</DataTable>:null}
        {view==='tax-invoices'||view==='evidence'?<DocumentList files={data.documents} pending={pending} onDownload={downloadAttachment}/>:null}
      </div>
      <Card title={previous?'변경 이력 추가':copyFrom?'이전 거래로 새 기록 작성':'기기 자료 추가'}><DraftForm key={`${view}:${previous}:${copyFrom}`} busy={pending} initialDirty={!!copyFrom} onDirtyChange={setDraftDirty} scope={`${namespace}:${vault.envelope.salt}:${view}:${previous}`} encryptionKey={vault.key} onSubmit={addRecord}>
        {view==='items'?<><Field label="품목명"><Input name="name" required maxLength={1000}/></Field><Field label="품목코드"><Input name="code" maxLength={1000}/></Field><Field label="단위"><Input name="unit" defaultValue="EA" maxLength={1000}/></Field><Field label="규격"><Input name="spec" maxLength={1000}/></Field></>:null}
        {view==='partners'?<><Field label="거래처명"><Input name="name" required maxLength={1000}/></Field><Field label="사업자등록번호" hint="숫자 10자리 · 하이픈(-)은 넣어도 됩니다."><Input name="number" inputMode="numeric" pattern="[0-9]{3}-?[0-9]{2}-?[0-9]{5}" maxLength={12} placeholder="000-00-00000" title="사업자등록번호 10자리" required/></Field><Field label="연락처"><Input name="contact" maxLength={1000}/></Field><Field label="계약 조건"><Input name="terms" maxLength={1000}/></Field></>:null}
        {view==='inventory'?<>
          {!previous&&(!data.items.length||!outboundPartners.length)?<Alert tone="warn" title="먼저 준비할 것이 있습니다">
            <ul className="mt-1 space-y-1">
              {!data.items.length?<li><Link prefetch={false} href="/items" className="font-semibold underline">품목</Link>을 하나 이상 추가해 주세요.</li>:null}
              {!outboundPartners.length?<li>출고(납품)하려면 사업자등록번호가 있는 <Link prefetch={false} href="/partners" className="font-semibold underline">거래처</Link>가 필요합니다.</li>:null}
            </ul>
          </Alert>:null}
          {copied?<><Alert>품목·거래처·수량·단가를 가져왔습니다. 날짜와 금액을 확인하고 원본 증빙을 다시 연결해 주세요.</Alert><label className="flex min-h-11 items-start gap-2 text-[15px]"><input name="copyReviewed" type="checkbox" required className="mt-1"/>새 거래의 날짜와 금액을 확인했습니다.</label><Button type="button" variant="secondary" onClick={()=>chooseRecord('')}>빈 양식으로 전환</Button></>:null}
          {previous?<><Alert>기존 기록을 유지하고 새 기록을 추가합니다. 정정된 기록은 상대방의 새 확인을 받은 뒤 제출 자료에 포함됩니다.</Alert><Field label="변경 유형"><Select name="reasonCode"><option value="correction">정정</option><option value="cancellation">취소</option></Select></Field><Field label="변경 사유"><Input name="reason" required maxLength={1000}/></Field><Button type="button" variant="secondary" onClick={()=>chooseRecord('')}>새 거래로 전환</Button></>:<>
          <Field label="구분"><Select name="kind" defaultValue={copied?.kind}><option value="inbound">입고</option><option value="outbound">출고·납품</option></Select></Field>
          <Field label="품목"><Select name="itemId" defaultValue={copied?.itemId??''} required><option value="">선택</option>{recentItemIds.length?<optgroup label="최근 사용">{recentItemIds.map(id=>data.items.find(item=>item.id===id)).filter(Boolean).map(item=><option key={item!.id} value={item!.id}>{item!.name}</option>)}</optgroup>:null}<optgroup label="전체 품목">{data.items.filter(item=>!recentItemIds.includes(item.id)).map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</optgroup></Select></Field>
          <Field label="거래처"><Select name="partnerId" defaultValue={copied?.partnerId??''} required><option value="">선택</option>{recentPartnerIds.length?<optgroup label="최근 사용">{recentPartnerIds.map(id=>data.partners.find(partner=>partner.id===id)).filter(Boolean).map(partner=><option key={partner!.id} value={partner!.id}>{partner!.name}</option>)}</optgroup>:null}<optgroup label="전체 거래처">{data.partners.filter(partner=>!recentPartnerIds.includes(partner.id)).map(p=><option key={p.id} value={p.id}>{p.businessNumber?p.name:`${p.name} (번호 없음 · 입고만)`}</option>)}</optgroup></Select></Field></>}
          <Field label="수량"><Input name="quantity" defaultValue={source?.quantity} inputMode="decimal" pattern="[0-9]+(\.[0-9]{1,4})?" required/></Field><Field label="단가"><Input name="unitPrice" defaultValue={source?.unitPrice} inputMode="decimal" pattern="[0-9]+(\.[0-9]{1,4})?" required/></Field>
          <AmountPreview/>
          <Field label="거래일"><Input name="date" type="date" defaultValue={defaultDate} required/></Field><Field label="지급예정일"><Input name="dueDate" type="date" defaultValue={defaultDue} required/></Field>
          <DueDateShortcuts disabled={pending}/>
          <Field label="기기 보관 메모"><Input name="memo" defaultValue={source?.memo} maxLength={1000}/></Field><Field label="원본 증빙 (선택)" hint={DOCUMENT_HELP}><FilePicker name="file" multiple accept={DOCUMENT_ACCEPT}/></Field>
          {data.documents.length?<details><summary className="cursor-pointer text-[15px]">이미 보관한 원본 연결</summary><div className="mt-2 max-h-40 space-y-2 overflow-y-auto">{data.documents.map(file=><label key={file.id} className="flex items-start gap-2 break-all text-[15px]"><input name="documentId" type="checkbox" value={file.id} className="mt-1"/>{file.name}</label>)}</div></details>:null}
          <HelpNote label="서버로 보내는 정보">출고를 저장하면 거래 당사자, 합계금액, 거래일, 지급예정일, 정정 관계, 해시만 서버로 보냅니다. 품목·수량·단가·메모·파일은 보내지 않습니다.</HelpNote>
        </>:null}
        {view==='tax-invoices'||view==='evidence'?<><Field label="기기에 보관할 원본" hint={DOCUMENT_HELP}><FilePicker name="file" multiple accept={DOCUMENT_ACCEPT} required/></Field><HelpNote label="보관 방식"><p>선택한 파일은 변환 없이 이 기기에만 암호화해 보관합니다. 파일 내용과 이름은 서버나 외부 뷰어로 전송하지 않습니다.</p><p>같은 이름의 수정본은 별도 원본으로 추가됩니다. 보관한 문서는 입출고에서 거래에 연결할 수 있습니다.</p></HelpNote></>:null}
        <Button disabled={pending}>{pending?'처리 중…':'암호화해 저장'}</Button>
      </DraftForm></Card>
    </div>:null}
    {isAdmin?<details className="rounded border border-line p-4"><summary className="cursor-pointer font-medium">기존 서버 자료 이관</summary><div className="mt-4 space-y-4">
      <p className="text-[15px] text-muted">기존 ERP 자료를 읽기 전용으로 가져옵니다. 품목·거래처·입출고는 이 기기의 장부로 옮기고, 원래 이력도 백업에 보존합니다. 서버 증빙 재등록은 별도로 선택합니다. 서버 삭제 전 전체 기업의 이관 및 원본 복구 검증이 필요합니다.</p>
      <Button disabled={pending} onClick={()=>run(migrate)}>기존 자료 가져오기</Button>
      <p>이 기기에 보관한 기존 자료 묶음: {data.legacy.length}개</p>
      <form method="dialog" onSubmit={verifyBackup} className="max-w-xl space-y-3"><Field label="저장한 암호화 백업 파일"><Input name="backup" type="file" accept=".json" required/></Field><Field label="백업 암구문"><Input name="password" type="password" autoComplete="off" required minLength={16}/></Field><Button disabled={pending}>다시 열어 복구 검증</Button></form>
    </div></details>:null}
  </div>;
}
