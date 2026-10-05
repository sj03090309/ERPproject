'use client';
import { useState } from 'react';
import { CopyButton } from '@/components/copy-button';
import { Button, EmptyState, Input, RowDetail, Rows } from '@/components/ui';
import { matchesOriginal, verifiedAttachmentBytes, type Attachment } from '@/lib/local/vault';
import { formatFileSize } from '@/lib/local/documents';
import { shortDate } from '@/lib/labels';

type Result = { integrity?: 'checked'; comparison?: 'same' | 'different'; error?: string };

/** 저장한 서류 목록. 한 줄을 누르면 받기·확인 버튼이 나온다. */
export function DocumentList({ files, pending, onDownload }: { files: Attachment[]; pending: boolean; onDownload: (file: Attachment) => void }) {
  const [results, setResults] = useState<Record<string, Result>>({});
  const [checking, setChecking] = useState<string | null>(null);
  async function check(file: Attachment, comparison?: File) {
    setChecking(file.id);
    try {
      const same = comparison ? await matchesOriginal(file, comparison) : undefined;
      if (!comparison) await verifiedAttachmentBytes(file);
      setResults(old => ({ ...old, [file.id]: { integrity: 'checked', ...(same === undefined ? {} : { comparison: same ? 'same' : 'different' }) } }));
    } catch {
      setResults(old => ({ ...old, [file.id]: { error: '확인하지 못했어요. 백업 파일에서 다시 가져와 주세요.' } }));
    } finally { setChecking(null); }
  }
  if (!files.length) return <EmptyState title="아직 저장한 서류가 없어요" body="거래명세서·세금계산서 같은 서류를 올려 두면 거래에 붙일 수 있어요." />;
  return <Rows label="서류 목록">
    {files.toReversed().map(file => {
      const result = results[file.id];
      const message = checking === file.id ? '확인하는 중…'
        : result?.error ?? (result?.comparison === 'same' ? '고른 파일과 저장한 서류가 같아요.'
          : result?.comparison === 'different' ? '고른 파일은 저장한 서류와 달라요.'
            : result?.integrity === 'checked' ? '저장할 때와 똑같아요.' : '');
      return <RowDetail key={file.id} title={file.name}
        sub={[file.format ?? '파일', file.size !== undefined ? formatFileSize(file.size) : null, file.registeredAt ? `${shortDate(file.registeredAt.slice(0, 10))} 저장` : null].filter(Boolean).join(' · ')}>
        <div className="row-actions mt-0">
          <Button size="sm" disabled={pending || !!checking} onClick={() => onDownload(file)}>내려받기</Button>
          <Button size="sm" variant="secondary" disabled={pending || !!checking} onClick={() => check(file)}>바뀌지 않았는지 확인</Button>
        </div>
        <p className="mt-2 text-[15px]" role="status">{message}</p>
        <details className="mt-3 text-[15px]">
          <summary className="cursor-pointer text-muted">다른 파일과 같은지 비교하기</summary>
          <Input className="mt-2" type="file" aria-label={`${file.name}와 비교할 파일`} disabled={pending || !!checking}
            onChange={event => { const selected = event.target.files?.[0]; event.target.value = ''; if (selected) void check(file, selected); }} />
        </details>
        <details className="mt-1 text-[14px]">
          <summary className="cursor-pointer text-muted">확인값 보기</summary>
          <p className="mt-1 break-all font-mono text-[13px]">SHA-256 {file.hash}</p><CopyButton value={file.hash} label="확인값" />
        </details>
      </RowDetail>;
    })}
  </Rows>;
}
