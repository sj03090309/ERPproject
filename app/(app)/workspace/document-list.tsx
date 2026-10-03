'use client';
import { useState } from 'react';
import { CopyButton } from '@/components/copy-button';
import { Button, Input, Table, formatDateTime } from '@/components/ui';
import { matchesOriginal, verifiedAttachmentBytes, type Attachment } from '@/lib/local/vault';
import { formatFileSize } from '@/lib/local/documents';
import { HelpNote } from '@/components/help-text';

type Result = { integrity?:'checked'; comparison?:'same'|'different'; error?:string };
export function DocumentList({files,pending,onDownload}:{files:Attachment[];pending:boolean;onDownload:(file:Attachment)=>void}) {
  const [results,setResults]=useState<Record<string,Result>>({});
  const [checking,setChecking]=useState<string|null>(null);
  async function check(file:Attachment,comparison?:File) {
    setChecking(file.id);
    try {
      const same=comparison?await matchesOriginal(file,comparison):undefined;
      if(!comparison)await verifiedAttachmentBytes(file);
      setResults(old=>({...old,[file.id]:{integrity:'checked',...(same===undefined?{}:{comparison:same?'same':'different'})}}));
    } catch {
      setResults(old=>({...old,[file.id]:{error:'검사를 완료하지 못했습니다. 검증된 백업과 원본을 확인해 주세요.'}}));
    } finally {setChecking(null);}
  }
  if(!files.length)return <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-[15px] text-muted">아직 보관한 원본이 없습니다.</p>;
  return <div className="space-y-3">
    <HelpNote label="‘원본 일치’의 뜻">등록 당시의 파일과 같다는 뜻입니다. 악성코드 검사나 문서 내용의 진위 확인 결과는 아닙니다.</HelpNote>
    <Table head={<><th>파일</th><th>등록·검사</th><th>작업</th></>}>
      {files.toReversed().map(file=>{
        const result=results[file.id];
        return <tr key={file.id}>
          <td className="max-w-72 break-words"><p className="font-medium">{file.name}</p>
            <p className="mt-1 text-[13px] text-muted">{file.format??'기존 파일'}{file.size!==undefined?` · ${formatFileSize(file.size)}`:''} · 이 기기에 보관</p>
            <details className="mt-2 text-[13px]"><summary className="cursor-pointer text-muted">원본 확인값 보기</summary><p className="mt-1 break-all font-mono">SHA-256 {file.hash}</p><CopyButton value={file.hash} label="원본 확인값" /></details>
          </td>
          <td className="max-w-64 text-[15px]"><p>{file.registeredAt?formatDateTime(file.registeredAt):'기존 보관 자료'}</p>
            <p className="mt-1 text-muted" role="status">{checking===file.id?'검사 중…':result?.error??(result?.comparison==='same'?'선택한 파일과 원본이 일치합니다.':result?.comparison==='different'?'선택한 파일은 등록 원본과 다릅니다.':result?.integrity==='checked'?'등록 원본과 일치합니다.':'내려받기 전 원본을 자동 검사합니다.')}</p>
          </td>
          <td><div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" disabled={pending||!!checking} onClick={()=>check(file)}>원본 검사</Button>
            <Button size="sm" disabled={pending||!!checking} onClick={()=>onDownload(file)}>원본 내려받기</Button>
          </div><details className="mt-3 text-[15px]"><summary className="cursor-pointer text-muted">다른 파일과 비교</summary>
            <Input className="mt-2 max-w-60 text-[13px]" type="file" aria-label={`${file.name} 비교할 파일`} disabled={pending||!!checking}
              onChange={event=>{const selected=event.target.files?.[0];event.target.value='';if(selected)void check(file,selected);}}/>
          </details></td>
        </tr>;
      })}
    </Table>
  </div>;
}
