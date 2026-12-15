'use client';
import { useEffect, useState, useSyncExternalStore, useTransition } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { DraftForm } from '@/components/draft-form';
import { FilePicker } from '@/components/file-picker';
import { Alert, Box, Button, Field, Input } from '@/components/ui';
import { seoulDay } from '@/lib/security/analytics';
import { isValidBusinessRegistrationNumber } from '@/lib/business-number';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { workspaceRequest } from '@/lib/security/api';
import { multiplyMoney } from '@/lib/security/workspace';
import {
  createVault, openStoredVault, openVaultBackup, openVaultBackupSelection, openVaultFolderBackup, loadEnvelope, saveStoredVault, exportVaultBackup, retryPendingCompanyFolderMirror, readAttachments, mergeAttachments, publicRecord,
  changeVaultPassphrase, downloadFile, verifiedAttachmentBytes, projectLegacy, scaledQuantity, VAULT_ACTIVITY_LIMIT, type OpenVault, type VaultData, type LocalTransaction, type Attachment,
} from '@/lib/local/vault';
import { holdVault, lockVault, openVaultFor, subscribeVault, vaultGeneration } from '@/lib/local/vault-session';
import { removeDraftsWithPrefix } from '@/lib/local/drafts';
import { removeMaster, updateItem, updatePartner } from '@/lib/local/masters';
import { useAppPath, useIsDemo } from '@/components/app-path';
import type { TaxInvoiceDraft } from '@/lib/local/tax-invoice';
import { bytesToBase64, sha256Hex } from '@/lib/crypto';
import { DOCUMENT_ACCEPT, DOCUMENT_HELP } from '@/lib/local/documents';
import { pickCompanyFolderBackup } from '@/lib/local/company-folder';
import { DocumentList } from './document-list';
import { ItemList, PartnerList, TransactionList } from './ledger-lists';
import { TransactionForm, type WriteMode } from './transaction-form';
import { VaultGate, type LocalPresence, type RestoreMode } from './vault-gate';
import type { ImportBatch } from '@/lib/local/import-schema';
import { recordSchema, type WorkspaceState } from '@/lib/security/workspace';
import type { correctImportedRow as CorrectImportedRow } from '@/lib/local/imports';

const ImportPanel = dynamic(() => import('./import-panel').then(module => module.ImportPanel), {
  loading: () => <p role="status">파일 검토 도구를 불러오는 중…</p>,
});

const CollectionsPanel = dynamic(() => import('./collections-panel').then(module => module.CollectionsPanel));
const OrdersPanel = dynamic(() => import('./orders-panel').then(module => module.OrdersPanel));
const TaxInvoicePanel = dynamic(() => import('./tax-invoice-panel').then(module => module.TaxInvoicePanel));

type View = 'items'|'partners'|'inventory'|'tax-invoices'|'evidence'|'dashboard'|'imports'|'collections'|'orders';
type Notice = { tone: 'ok'|'danger'|'info'; text: string };

/** 주소의 ?write= 값으로 지금 쓰는 화면을 정한다. 뒤로 가기를 누르면 목록으로 돌아간다. */
function writeParam(value: string | null, transactions: LocalTransaction[]): WriteMode | null {
  if (!value) return null;
  const [kind, id] = value.split(':');
  const source = transactions.find(transaction => transaction.id === id);
  if ((kind === 'fix' || kind === 'cancel' || kind === 'copy') && source) return { kind, source };
  return { kind: 'new' };
}

export function VaultPanel({ companyId, userId, isAdmin, view, businessNumber }: { companyId:string;userId:string;isAdmin:boolean;view:View;businessNumber:string }) {
  const path=useAppPath();
  const demo=useIsDemo();
  const namespace=`${companyId}:${userId}`;
  const params=useSearchParams();
  // 열린 장부는 화면이 아니라 탭 메모리(vault-session)에 있다. 장부 메뉴를 옮겨도 다시 열 필요가 없다.
  const vault=useSyncExternalStore(subscribeVault,()=>openVaultFor(namespace),()=>null);
  const [notice,setNoticeState]=useState<Notice|null>(null);
  const setNotice=(text:string,tone:Notice['tone']='ok')=>setNoticeState(text?{tone,text}:null);
  const [folderWarning,setFolderWarning]=useState('');
  const [backupReminder,setBackupReminder]=useState(false);
  const [pending,start]=useTransition();
  const [restoreFiles,setRestoreFiles]=useState<File[]>([]);
  const [restoreMode,setRestoreMode]=useState<RestoreMode>('open');
  const [localPresence,setLocalPresence]=useState<LocalPresence>('checking');
  const [adding,setAdding]=useState(false);
  const [draftDirty,setDraftDirty]=useState(false);
  const [acknowledge,setAcknowledge]=useState(false);
  const [changing,setChanging]=useState(false);
  const writing=view==='inventory'&&vault?writeParam(params.get('write'),vault.data.transactions):null;
  /** 쓰기 화면을 연다. 브라우저 기록에 남겨 뒤로 가기로 목록에 돌아올 수 있게 한다(서버를 다시 부르지 않는다). */
  function openWriter(mode:'new'|'fix'|'cancel'|'copy',id=''){
    if(draftDirty&&!window.confirm('작성 중인 내용이 있어요. 다른 거래를 쓸까요?'))return;
    setNotice('');
    window.history.pushState(null,'',path(`/inventory?write=${mode==='new'?'new':`${mode}:${id}`}`));
    requestAnimationFrame(()=>window.scrollTo({top:0,behavior:'auto'}));
  }
  function closeWriter(){ window.history.replaceState(null,'',path('/inventory')); }
  useEffect(()=>{let active=true;loadEnvelope(namespace).then(value=>{if(active)setLocalPresence(value?'present':'missing');}).catch(()=>{if(active)setLocalPresence('error');});return()=>{active=false;};},[namespace]);
  function lock() { lockVault();setNotice(''); }
  // 5분 무활동·탭 숨김·로그아웃 잠금은 vault-session 이 화면과 상관없이 지킨다.
  function activate(v:OpenVault) { holdVault(namespace,userId,v); }
  function run(fn:()=>Promise<void>) {
    start(async()=>{setNotice('');try{await fn();}catch(error){setNotice(error instanceof Error?error.message:'저장하지 못했어요. 다시 시도해 주세요.','danger');}});
  }
  function mirrorWarning(state:string){
    if(state==='not_configured'){setBackupReminder(true);return '';}
    return state==='permission_required'?'회사 폴더 자동 백업 권한이 끝났어요. 설정에서 다시 허용해 주세요.':state==='failed'?'이 기기에는 저장했지만 회사 폴더 백업은 실패했어요. 설정에서 확인해 주세요.':'';
  }
  async function persist(data:VaultData, action:string, id?:string) {
    const current=openVaultFor(namespace);if(!current)throw new Error('장부가 잠겼어요. 다시 열어 주세요.');
    const gen=vaultGeneration();
    // 기기 작업 기록은 최근 것만 남긴다. 상한을 넘기면 저장 자체가 거부되기 때문이다(서버 감사 기록은 별도).
    data={...data,activity:[...data.activity,{at:new Date().toISOString(),action,...(id?{id}:{})}].slice(-VAULT_ACTIVITY_LIMIT)};
    if(gen!==vaultGeneration())throw new Error('장부가 잠겼어요. 다시 열어 주세요.');
    const saved=await saveStoredVault(namespace,data,current,current.envelope.revision);
    setFolderWarning(mirrorWarning(saved.mirror.state));
    if(gen===vaultGeneration())activate(saved.vault);
  }
  function unlock(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();const form=event.currentTarget;
    if(localPresence==='checking'||localPresence==='error')return;
    if(restoreMode!=='open'&&localPresence==='present'&&!acknowledge){setNotice('이 기기의 장부를 백업했는지 확인하고 체크해 주세요.','danger');return;}
    const fields=new FormData(form);const passphrase=String(fields.get('passphrase')??'');
    if(restoreMode==='open'&&localPresence==='missing'&&passphrase!==String(fields.get('passphraseConfirm')??'')){
      const confirm=form.elements.namedItem('passphraseConfirm');
      if(confirm instanceof HTMLInputElement){confirm.value='';confirm.focus();}
      setNotice('두 비밀번호가 달라요. 같은 비밀번호를 한 번 더 입력해 주세요.','danger');return;
    }
    // The browser requires the directory picker to start in the submit gesture.
    const folderReader=restoreMode==='folder'?pickCompanyFolderBackup(namespace):null;
    form.reset();
    run(async()=>{
      const gen=vaultGeneration();
      const selectedFolder=folderReader?await folderReader:null;
      await workspaceRequest('client_event',{action:'vault.unlocked'});
      const stored=await loadEnvelope(namespace);
      let next:OpenVault;
      if(restoreMode!=='open'){
        if(stored&&!acknowledge)throw new Error('이 기기의 장부를 백업했는지 확인하고 체크해 주세요.');
        next=restoreMode==='folder'
          ?await openVaultFolderBackup(selectedFolder!,companyId,passphrase)
          :await openVaultBackupSelection(restoreFiles,namespace,companyId,passphrase);
        const saved=await saveStoredVault(namespace,next.data,next,stored?.revision??null,{rewriteObjects:true,skipMirror:true,minimumRevision:next.envelope.revision+1});next=saved.vault;
        setFolderWarning('가져온 장부를 이 기기에 저장했어요. 회사 폴더 백업을 쓰려면 설정에서 새 빈 폴더를 연결해 주세요. 원래 폴더는 그대로 두었어요.');
        await workspaceRequest('client_event',{action:'vault.restored'});
      }else if(stored){
        next=await openStoredVault(namespace,companyId,passphrase);
        if(stored.format==='napum-vault-v1'){const saved=await saveStoredVault(namespace,next.data,next,stored.revision);next=saved.vault;setNotice('예전 방식의 장부를 새 저장 방식으로 바꿨어요.');}
        else{
          const retry=await retryPendingCompanyFolderMirror(namespace);
          if(retry)setFolderWarning(mirrorWarning(retry.state));
        }
      }else{next=await createVault(companyId,passphrase);const saved=await saveStoredVault(namespace,next.data,next,null);next=saved.vault;setFolderWarning(mirrorWarning(saved.mirror.state));}
      if(gen===vaultGeneration()){activate(next);setLocalPresence('present');setRestoreFiles([]);setRestoreMode('open');setAcknowledge(false);}
      // 원본은 이 기기에만 있으므로 브라우저가 저장 공간 부족 때 자동으로 지우지 않도록 요청한다(실패해도 계속 사용).
      void navigator.storage?.persisted?.().then(persisted=>persisted?undefined:navigator.storage.persist?.()).catch(()=>{});
    });
  }
  async function publish(tx:LocalTransaction) {
    const current=openVaultFor(namespace);if(!current)throw new Error('장부가 잠겼어요.');
    const dto=await publicRecord(current.data,tx);
    await workspaceRequest('record',dto);
    const latest=openVaultFor(namespace);if(!latest)return;
    await persist({...latest.data,transactions:latest.data.transactions.map(t=>t.id===tx.id?{...t,published:true}:t)},'transaction.published',tx.id);
  }
  function addRecord(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();const formElement=event.currentTarget;const form=new FormData(formElement);
    const get=(key:string)=>String(form.get(key)??'').trim();
    const rejectField=(name:string,message:string):never=>{const field=formElement.elements.namedItem(name);if(field instanceof HTMLInputElement||field instanceof HTMLSelectElement){field.setCustomValidity(message);field.reportValidity();}throw new Error(message);};
    const mode=writing;
    run(async()=>{
      const current=openVaultFor(namespace);if(!current)return;
      await workspaceRequest('client_event',{action:'vault.unlocked'}); // Verify current membership before saving.
      const id=crypto.randomUUID();
      if(view==='items'){
        await persist({...current.data,items:[...current.data.items,{id,name:get('name'),code:get('code'),unit:get('unit'),spec:get('spec')}]},'item.created',id);
        formElement.reset();setAdding(false);setNotice(`‘${get('name')}’ 품목을 저장했어요.`);return;
      }else if(view==='partners'){
        // 000-00-00000 처럼 붙여 넣어도 숫자만 저장한다. 납품 기록에 쓰이므로 검증번호까지 확인한다.
        const businessNumber=get('number').replace(/\D/g,'');
        if(!isValidBusinessRegistrationNumber(businessNumber))rejectField('number','사업자등록번호 10자리를 다시 확인해 주세요.');
        const duplicate=current.data.partners.find(partner=>partner.businessNumber===businessNumber);
        if(duplicate)rejectField('number',`이미 ‘${duplicate.name}’(으)로 등록된 번호예요.`);
        await persist({...current.data,partners:[...current.data.partners,{id,name:get('name'),businessNumber,contact:get('contact'),terms:get('terms')}]},'partner.created',id);
        formElement.reset();setAdding(false);setNotice(`‘${get('name')}’ 거래처를 저장했어요.`);return;
      }else if(view==='tax-invoices'||view==='evidence'){
        const files=form.getAll('file').filter((file):file is File=>file instanceof File&&!!file.name);
        const incoming=await readAttachments(files);
        const documents=mergeAttachments(current.data.documents,incoming);
        const added=documents.length-current.data.documents.length;
        if(added)await persist({...current.data,documents},'documents.created');
        formElement.reset();setAdding(false);
        setNotice(`서류 ${added}개를 저장했어요.${incoming.length>added?` 똑같은 파일 ${incoming.length-added}개는 이미 있어서 건너뛰었어요.`:''}`);
        return;
      }
      const prior=mode&&mode.kind!=='new'&&mode.kind!=='copy'?current.data.transactions.find(t=>t.id===mode.source.id):undefined;
      const kind=prior?.kind??(get('kind')==='inbound'?'inbound':'outbound');
      const reasonCode=prior?(get('reasonCode')==='cancellation'?'cancellation':'correction'):'initial';
      const quantity=get('quantity');const unitPrice=get('unitPrice');
      multiplyMoney(quantity,unitPrice);
      if(Number(quantity)<=0)rejectField('quantity','수량은 0보다 커야 해요.');
      if(prior&&!get('reason'))throw new Error('고치는 이유를 적어 주세요. 이유는 이 기기에만 저장돼요.');
      const files=form.getAll('file').filter((file):file is File=>file instanceof File&&!!file.name);
      const selectedIds=new Set(form.getAll('documentId').map(String));
      const selected=current.data.documents.filter(file=>selectedIds.has(file.id));
      const attachments=mergeAttachments(prior?.attachments??[],[...selected,...(files.length?await readAttachments(files):[])]);
      if(attachments.length>20)throw new Error('거래 1건에는 서류를 20개까지 붙일 수 있어요.');
      const tx:LocalTransaction={id,itemId:prior?.itemId??get('itemId'),partnerId:prior?.partnerId??get('partnerId'),kind,
        quantity,unitPrice,date:get('date'),dueDate:get('dueDate'),memo:get('memo'),reason:get('reason'),
        previousId:prior?.id??null,reasonCode,nonce:bytesToBase64(crypto.getRandomValues(new Uint8Array(32))),attachments,
        createdAt:new Date().toISOString(),published:false};
      if(tx.dueDate<tx.date)rejectField('dueDate','결제일은 거래일과 같거나 뒤여야 해요.');
      if(prior&&!prior.published&&prior.kind==='outbound')throw new Error('원래 거래를 먼저 상대 회사에 보내 주세요. 목록에서 ‘다시 보내기’를 눌러 주세요.');
      if(kind==='outbound'){
        // 서버 등록에는 구매기업 사업자등록번호가 필요하다. 등록할 수 없는 납품을 기기에만 남기지 않는다(iOS 와 같은 검사).
        const partner=current.data.partners.find(p=>p.id===tx.partnerId);
        if(!partner)rejectField('partnerId','납품한 거래처를 골라 주세요.');
        if(!/^\d{10}$/.test(partner!.businessNumber))rejectField('partnerId',`‘${partner!.name}’의 사업자등록번호를 먼저 등록해 주세요.`);
      }
      const data={...current.data,transactions:[...current.data.transactions,tx]};
      const superseded=new Set(data.transactions.flatMap(t=>t.previousId?[t.previousId]:[]));
      let balance=0n;
      for(const t of data.transactions.filter(t=>t.itemId===tx.itemId&&!superseded.has(t.id)&&t.reasonCode!=='cancellation')){
        const scaled=scaledQuantity(t.quantity);
        balance+=t.kind==='outbound'?-scaled:scaled;
      }
      if(balance<0n)throw new Error('장부에 있는 재고보다 많이 납품할 수 없어요. 먼저 입고를 기록해 주세요.');
      await persist(data,'transaction.created',tx.id);
      // The local transaction now exists. A publish failure must not leave a
      // draft that could create a second transaction on the next submission.
      formElement.reset();setDraftDirty(false);closeWriter();
      if(kind==='outbound'){
        try{await publish(tx);}catch{setNotice('저장했지만 상대 회사에는 아직 보내지 못했어요. 목록에서 ‘다시 보내기’를 눌러 주세요.','danger');return;}
        setNotice(reasonCode==='initial'?'저장하고 상대 회사에 보냈어요. 메신저로 알리려면 ‘거래 확인’에서 확인 요청 문구를 복사해 보내 주세요.':'고친 내용을 저장하고 상대 회사에 보냈어요. 다시 확인을 받아요.');
        return;
      }
      setNotice('저장했어요.');
    });
  }
  /** 품목·거래처 고치기·지우기. 성공하면 true(고치기 칸을 닫는다), 실패하면 안내를 보이고 false. */
  async function changeMaster(change:(data:VaultData)=>VaultData,action:string,id:string,done:string):Promise<boolean>{
    let saved=false;
    await new Promise<void>(finish=>run(async()=>{
      try{
        if(!openVaultFor(namespace))throw new Error('장부가 잠겼어요. 다시 열어 주세요.');
        await workspaceRequest('client_event',{action:'vault.unlocked'}); // 바꾸기 전에 지금 구성원인지 확인한다.
        const latest=openVaultFor(namespace);if(!latest)throw new Error('장부가 잠겼어요. 다시 열어 주세요.');
        await persist(change(latest.data),action,id);saved=true;setNotice(done);
      }finally{finish();}
    }));
    return saved;
  }
  /** 장부 비밀번호 바꾸기. 퇴사자처럼 예전 비밀번호를 아는 사람이 있을 때 쓴다. */
  function changePassphrase(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();const form=event.currentTarget;const fields=new FormData(form);
    const currentPassphrase=String(fields.get('currentPassphrase')??'');const next=String(fields.get('nextPassphrase')??'');
    if(next!==String(fields.get('nextPassphraseConfirm')??'')){setNotice('새 비밀번호 두 개가 달라요. 같은 비밀번호를 두 번 입력해 주세요.','danger');return;}
    form.reset();
    run(async()=>{
      const current=openVaultFor(namespace);if(!current)throw new Error('장부가 잠겼어요. 다시 열어 주세요.');
      const gen=vaultGeneration();const oldSalt=current.envelope.salt;
      await workspaceRequest('client_event',{action:'vault.unlocked'}); // 바꾸기 전에 지금 구성원인지 확인한다.
      const saved=await changeVaultPassphrase(namespace,current,currentPassphrase,next);
      if(gen===vaultGeneration())activate(saved.vault);
      // 예전 키로 봉인한 임시 저장은 새 키로 열 수 없고 예전 비밀번호로만 열리므로 지운다.
      await removeDraftsWithPrefix(`${namespace}:${oldSalt}:`).catch(()=>{});
      setFolderWarning(mirrorWarning(saved.mirror.state));setChanging(false);
      setNotice('장부 비밀번호를 바꿨어요. 예전에 받은 백업 파일은 예전 비밀번호로 열리니, 새 백업 파일을 받고 예전 파일은 지워 주세요. 다른 기기에 있는 장부는 따로 바꿔야 해요.');
    });
  }
  function backup(){run(async()=>{
    const current=openVaultFor(namespace);if(!current)return;
    await workspaceRequest('client_event',{action:'vault.backup'});
    downloadFile(await exportVaultBackup(namespace),`납품장부-암호화백업-${seoulDay()}.json`);
    setBackupReminder(false);
    setNotice('백업 파일을 받았어요. USB나 회사 공용 폴더처럼 이 기기가 아닌 곳에 보관해 주세요. 장부 비밀번호가 있어야 열 수 있어요.');
  });}
  async function migrate(){
    if(!openVaultFor(namespace))return;
    const exported=await workspaceRequest<{exportId:string;payloadHash:string;payload:{hashes:{storage_path:string|null}[]}}>('legacy_export');
    const blobs:Attachment[]=[];
    for(const h of exported.payload.hashes){
      if(!h.storage_path)continue;
      const {data,error}=await createSupabaseBrowserClient().storage.from('evidence').download(h.storage_path);
      if(error||!data)throw new Error('예전 서류를 내려받지 못했어요. 가져오기를 완료하지 않았어요.');
      const bytes=new Uint8Array(await data.arrayBuffer());
      blobs.push({id:crypto.randomUUID(),name:h.storage_path,type:'application/octet-stream',bytes:bytesToBase64(bytes),hash:await sha256Hex(bytes)});
    }
    const latest=openVaultFor(namespace);if(!latest)throw new Error('장부가 잠겼어요. 다시 가져와 주세요.');
    await persist({...projectLegacy(latest.data,exported.payload),legacy:[...latest.data.legacy,{...exported,blobs}]},'legacy.imported',exported.exportId);
    const saved=openVaultFor(namespace);
    if(saved)downloadFile(await exportVaultBackup(namespace),'납품장부-이관백업.json');
    setNotice('예전 자료와 서류를 이 기기 장부로 가져왔어요. 받은 백업 파일을 아래에서 다시 열어 확인해 주세요. 서버 자료는 아직 지우지 않았어요.');
  }
  function verifyBackup(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();const form=event.currentTarget;const fields=new FormData(form);form.reset();
    run(async()=>{
      const file=fields.get('backup');if(!(file instanceof File)||!file.name)throw new Error('백업 파일을 골라 주세요.');
      const content=await file.text();const checked=await openVaultBackup(JSON.parse(content),companyId,String(fields.get('password')??''));
      const backupHash=await sha256Hex(new TextEncoder().encode(content));
      for(const legacy of checked.data.legacy){
        await workspaceRequest('legacy_receipt',{exportId:legacy.exportId,payloadHash:legacy.payloadHash,backupHash});
      }
      setNotice('백업 파일을 열어 모든 서류가 그대로인지 확인했어요.');
    });
  }
  function downloadAttachment(a:Attachment){run(async()=>{
    await workspaceRequest('client_event',{action:'vault.download'});
    const bytes=await verifiedAttachmentBytes(a);
    // Always attachment download; never execute or render user HTML/SVG.
    downloadFile(new Blob([Uint8Array.from(bytes)],{type:'application/octet-stream'}),a.name);
    setNotice(`‘${a.name}’을(를) 내려받았어요. 저장할 때와 똑같은 파일이에요.`);
  });}

  if(!vault)return <VaultGate presence={localPresence} mode={restoreMode} onModeChange={mode=>{setRestoreMode(mode);setNotice('');}} onFiles={setRestoreFiles}
    acknowledge={acknowledge} onAcknowledge={setAcknowledge} pending={pending} notice={notice?.tone==='danger'?notice.text:''} onSubmit={unlock}/>;

  const {data}=vault;
  const importGeneration=vaultGeneration();
  function importVault(){const current=openVaultFor(namespace);if(importGeneration!==vaultGeneration()||!current)throw new Error('장부가 잠겼어요. 다시 열어 주세요.');return current;}
  async function saveImport(batch:ImportBatch,file:Attachment){
    const current=importVault();
    if(current.data.imports.some(b=>b.sourceHash===batch.sourceHash&&b.sheet===batch.sheet))throw new Error('이미 가져온 시트예요. 아래 목록에서 이어서 등록해 주세요.');
    await persist({...current.data,documents:mergeAttachments(current.data.documents,[file]),imports:[...current.data.imports,batch]},'import.saved',batch.id);
  }
  async function publishImport(batchId:string,rowId:string){
    const current=importVault();const batch=current.data.imports.find(b=>b.id===batchId);const row=batch?.rows.find(r=>r.id===rowId);
    if(!batch||!row||row.status!=='pending'||!row.record||row.issues.length)throw new Error('등록을 기다리는 줄이 아니에요.');
    const source=current.data.documents.find(d=>d.hash===batch.sourceHash);if(!source)throw new Error('가져온 원래 파일을 찾지 못했어요.');
    await verifiedAttachmentBytes(source);importVault();
    let failure='';
    try{await workspaceRequest('record',recordSchema.parse(row.record));}catch(e){failure=e instanceof Error?e.message:'등록하지 못했어요.';}
    const latest=importVault();
    await persist({...latest.data,imports:latest.data.imports.map(b=>b.id===batchId?{...b,rows:b.rows.map(r=>r.id===rowId?{...r,status:failure?'pending':'registered',lastError:failure.slice(0,500)}:r)}:b)},failure?'import.retry_pending':'import.registered',rowId);
    if(failure)throw new Error(failure);
  }
  async function correctImport(batchId:string,rowId:string,input:Parameters<typeof CorrectImportedRow>[3]){
    const current=importVault();const batch=current.data.imports.find(b=>b.id===batchId);const row=batch?.rows.find(r=>r.id===rowId);
    if(!batch||!row||current.data.imports.some(b=>b.rows.some(r=>r.record?.previousId===rowId)))throw new Error('이미 고친 기록이 있어요. 최신 기록을 확인해 주세요.');
    const { correctImportedRow } = await import('@/lib/local/imports');
    const next=await correctImportedRow(companyId,batch,row,input);importVault();
    await persist({...current.data,imports:current.data.imports.map(b=>b.id===batchId?{...b,rows:[...b.rows,next]}:b)},'import.correction_saved',next.id);
  }
  async function existingRecords(){
    importVault();const state=await workspaceRequest<WorkspaceState>('state');importVault();
    return state.events.filter(e=>e.supplier_id===companyId).map(e=>({id:e.id,buyerNumber:e.buyer_number,amount:e.amount,deliveredOn:e.delivered_on,dueOn:e.due_on,previousId:e.previous_id,reasonCode:e.reason_code,documentHash:e.document_hash,evidenceHashes:e.evidence_hashes}));
  }
  /** 세금계산서 초안을 한 번에 저장한다. 처음 보는 거래처는 함께 등록해 수금·발주 화면에 이름이 보이게 한다. */
  async function saveTaxInvoices(drafts:TaxInvoiceDraft[]){
    await workspaceRequest('client_event',{action:'vault.unlocked'});
    const current=importVault();
    if(drafts.some(draft=>current.data.imports.some(b=>b.sourceHash===draft.file.hash)))throw new Error('이미 가져온 세금계산서가 있어요. 아래 목록을 확인해 주세요.');
    if(current.data.imports.length+drafts.length>1000||current.data.documents.length+drafts.length>1000)throw new Error('가져오기 기록과 서류는 각각 1,000건까지 저장할 수 있어요.');
    const known=new Set(current.data.partners.map(partner=>partner.businessNumber));
    const partners=[...current.data.partners];
    for(const {invoice} of drafts){
      if(known.has(invoice.buyerNumber))continue;
      known.add(invoice.buyerNumber);
      partners.push({id:crypto.randomUUID(),name:invoice.buyerName||invoice.buyerNumber,businessNumber:invoice.buyerNumber,contact:'',terms:''});
    }
    await persist({...current.data,partners,documents:mergeAttachments(current.data.documents,drafts.map(draft=>draft.file)),imports:[...current.data.imports,...drafts.map(draft=>draft.batch)]},'import.tax_invoices_saved');
  }
  const numberedPartners=data.partners.filter(partner=>/^\d{10}$/.test(partner.businessNumber));
  const ready=data.items.length>0&&data.partners.length>0;
  const scope=`${namespace}:${vault.envelope.salt}:${view}`;
  const listTitle=view==='items'?'품목':view==='partners'?'거래처':'서류';
  const addLabel=view==='items'?'품목 추가하기':view==='partners'?'거래처 추가하기':'서류 올리기';
  const listEmpty=view==='items'?!data.items.length:view==='partners'?!data.partners.length:!data.documents.length;

  return <div className="stack">
    {/* 쓰기 화면에서는 장부 도구를 숨겨 한 가지 일에만 집중하게 한다. */}
    {!writing&&!demo?<div className="ledger-tools">
      <Button variant="soft" size="sm" onClick={backup} disabled={pending}>백업 파일 받기</Button>
      <Button variant="soft" size="sm" onClick={()=>setChanging(value=>!value)} aria-expanded={changing}>비밀번호 바꾸기</Button>
      <Button variant="soft" size="sm" onClick={lock}>잠그기</Button>
    </div>:null}
    {changing&&!writing?<Box title="장부 비밀번호 바꾸기" id="change-passphrase">
      {/* 비밀번호가 네트워크로 나가지 않도록 잠금 화면과 같은 dialog 방식만 쓴다. */}
      <form method="dialog" onSubmit={changePassphrase} className="space-y-4">
        <Field label="지금 장부 비밀번호"><Input name="currentPassphrase" type="password" minLength={16} maxLength={256} autoComplete="off" required /></Field>
        <Field label="새 장부 비밀번호" hint="16자 이상 · 로그인 비밀번호와 다르게 정해 주세요."><Input name="nextPassphrase" type="password" minLength={16} maxLength={256} autoComplete="off" required /></Field>
        <Field label="새 장부 비밀번호 다시 입력"><Input name="nextPassphraseConfirm" type="password" minLength={16} maxLength={256} autoComplete="off" required /></Field>
        <p className="text-[14px] leading-6 text-muted">이 기기와 연결한 회사 폴더의 장부를 새 비밀번호로 다시 잠가요. 예전 비밀번호로 열리던 사본은 지워요. 이미 받은 백업 파일과 다른 기기의 장부는 바뀌지 않아요.</p>
        <div className="flex gap-2"><Button size="lg" className="flex-1" disabled={pending}>{pending?'바꾸는 중…':'새 비밀번호로 바꾸기'}</Button><Button type="button" size="lg" variant="soft" onClick={()=>setChanging(false)}>닫기</Button></div>
      </form>
    </Box>:null}
    {folderWarning?<Alert tone="warn" onDismiss={()=>setFolderWarning('')}>{folderWarning}</Alert>:null}
    {backupReminder&&!demo&&!folderWarning&&!writing?<div className="notice-line" role="status"><span>이 기기에만 저장돼요. 가끔 백업 파일을 받아 두세요.</span><button type="button" onClick={()=>setBackupReminder(false)}>닫기</button></div>:null}
    {notice?<Alert tone={notice.tone} onDismiss={()=>setNotice('')}>{notice.text}</Alert>:null}

    {view==='collections'?<CollectionsPanel data={data} pending={pending} change={changeMaster}/>:null}
    {view==='orders'?<OrdersPanel data={data} pending={pending} change={changeMaster}/>:null}

    {view==='imports'?<>
      <Link href={path('/inventory')} prefetch={false} className="text-link">← 거래 목록</Link>
      <TaxInvoicePanel data={data} supplierNumber={businessNumber} existing={existingRecords} save={saveTaxInvoices}/>
      <ImportPanel data={data} save={saveImport} publish={publishImport} correct={correctImport} select={async(batchId,rowId,included)=>{const current=importVault();await persist({...current.data,imports:current.data.imports.map(b=>b.id===batchId?{...b,rows:b.rows.map(r=>r.id===rowId&&!r.issues.length&&['pending','held'].includes(r.status)?{...r,status:included?'pending':'held',pairedIds:undefined}:r)}:b)},'import.selection_changed',rowId);}} existing={existingRecords}/>
    </>:null}

    {view==='inventory'&&writing?<TransactionForm data={data} mode={writing} today={seoulDay()} scope={`${scope}:${writing.kind==='new'?'':writing.source.id}:${writing.kind}`}
      encryptionKey={vault.key} pending={pending} onSubmit={addRecord} onDirtyChange={setDraftDirty} onStartBlank={()=>openWriter('new')}/>:null}

    {view==='inventory'&&!writing?<Box title={`거래 ${data.transactions.length?`${data.transactions.length}건`:''}`.trim()} id="transactions"
      action={<Link href={path('/imports')} prefetch={false} className="box-link">파일로 한 번에 등록</Link>}>
      {!ready?<div className="empty">
        <p className="empty-title">거래를 기록하기 전에 두 가지만 등록해 주세요</p>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <Link href={path('/items')} prefetch={false} className="setup-step" data-done={data.items.length>0||undefined}><span>1</span>품목 등록{data.items.length?' ✓':''}</Link>
          <Link href={path('/partners')} prefetch={false} className="setup-step" data-done={data.partners.length>0||undefined}><span>2</span>거래처 등록{data.partners.length?' ✓':''}</Link>
        </div>
      </div>:<>
        <Button size="lg" className="mb-3 w-full" onClick={()=>openWriter('new')}>+ 거래 기록하기</Button>
        {!numberedPartners.length?<p className="mb-3 text-[15px] text-warn">납품을 기록하려면 거래처에 사업자등록번호가 있어야 해요. <Link href={path('/partners')} prefetch={false} className="underline">거래처 보기</Link></p>:null}
        <TransactionList data={data} pending={pending} onWrite={openWriter} onRetry={tx=>run(async()=>{await publish(tx);setNotice('상대 회사에 보냈어요.');})} onDownload={downloadAttachment}/>
        {!data.transactions.length?<p className="py-4 text-center text-[15px] text-muted">아직 기록한 거래가 없어요.</p>:null}
      </>}
    </Box>:null}

    {view==='items'||view==='partners'||view==='evidence'||view==='tax-invoices'?<Box title={listTitle} id="ledger-list">
      {adding||listEmpty?<div className="mb-4 rounded-2xl bg-background p-4">
        <DraftForm key={view} busy={pending} onDirtyChange={setDraftDirty} scope={scope} encryptionKey={vault.key} onSubmit={addRecord}>
          {view==='items'?<><Field label="품목명"><Input name="name" required maxLength={1000} placeholder="예: 브레이크 패드"/></Field>
            <div className="grid grid-cols-2 gap-3"><Field label="품목 코드 (선택)"><Input name="code" maxLength={1000}/></Field><Field label="단위"><Input name="unit" defaultValue="EA" maxLength={1000}/></Field></div>
            <Field label="규격 (선택)"><Input name="spec" maxLength={1000}/></Field></>:null}
          {view==='partners'?<><Field label="거래처명"><Input name="name" required maxLength={1000} placeholder="예: 대성모빌리티"/></Field>
            <Field label="사업자등록번호" hint="숫자 10자리예요. 하이픈(-)은 넣어도 돼요."><Input name="number" inputMode="numeric" pattern="[0-9]{3}-?[0-9]{2}-?[0-9]{5}" maxLength={12} placeholder="000-00-00000" title="사업자등록번호 10자리" required/></Field>
            <Field label="연락처 (선택)"><Input name="contact" maxLength={1000}/></Field><Field label="결제 조건 (선택)"><Input name="terms" maxLength={1000} placeholder="예: 월말 마감 60일"/></Field></>:null}
          {view==='evidence'||view==='tax-invoices'?<Field label="올릴 서류" hint={DOCUMENT_HELP}><FilePicker name="file" multiple accept={DOCUMENT_ACCEPT} required/></Field>:null}
          <div className="flex gap-2"><Button size="lg" className="flex-1" disabled={pending}>{pending?'저장하는 중…':'저장하기'}</Button>{!listEmpty?<Button type="button" size="lg" variant="soft" onClick={()=>setAdding(false)}>닫기</Button>:null}</div>
          <p className="text-[14px] leading-6 text-muted">{view==='evidence'||view==='tax-invoices'?'파일은 바꾸지 않고 이 기기에만 잠가서 저장해요. 서버로 보내지 않아요.':'이 기기에만 잠가서 저장해요.'}</p>
        </DraftForm>
      </div>:<Button size="lg" variant="soft" className="mb-3 w-full" onClick={()=>setAdding(true)}>+ {addLabel}</Button>}
      {view==='items'?<ItemList data={data} pending={pending}
        onSave={(id,fields)=>changeMaster(d=>updateItem(d,id,fields),'item.updated',id,`‘${fields.name.trim()}’ 품목을 고쳤어요.`)}
        onRemove={id=>{void changeMaster(d=>removeMaster(d,'item',id),'item.removed',id,'품목을 지웠어요.');}}/>:null}
      {view==='partners'?<PartnerList data={data} pending={pending}
        onSave={(id,fields)=>changeMaster(d=>updatePartner(d,id,fields),'partner.updated',id,`‘${fields.name.trim()}’ 거래처를 고쳤어요.`)}
        onRemove={id=>{void changeMaster(d=>removeMaster(d,'partner',id),'partner.removed',id,'거래처를 지웠어요.');}}/>:null}
      {view==='evidence'||view==='tax-invoices'?<DocumentList files={data.documents} pending={pending} onDownload={downloadAttachment}/>:null}
    </Box>:null}

    {isAdmin&&!demo&&view==='inventory'&&!writing?<details className="box text-[15px]"><summary className="cursor-pointer font-semibold">예전 서버 자료 가져오기 (관리자)</summary><div className="mt-4 space-y-4">
      <p className="text-muted">예전 ERP에 있던 품목·거래처·입출고를 이 기기 장부로 옮겨요. 서버 자료는 지우지 않아요.</p>
      <Button variant="secondary" disabled={pending} onClick={()=>run(migrate)}>예전 자료 가져오기</Button>
      <p>이 기기에 가져온 묶음: {data.legacy.length}개</p>
      <form method="dialog" onSubmit={verifyBackup} className="max-w-xl space-y-3"><Field label="받은 백업 파일"><Input name="backup" type="file" accept=".json" required/></Field><Field label="장부 비밀번호"><Input name="password" type="password" autoComplete="off" required minLength={16}/></Field><Button variant="secondary" disabled={pending}>백업 파일 열어 확인하기</Button></form>
    </div></details>:null}
  </div>;
}
