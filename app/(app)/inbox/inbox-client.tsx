'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { recordTransferVerification } from '@/app/actions/evidence';
import {
  CryptoError,
  importRecipientPrivateKey,
  sha256Hex,
  unsealDocument,
} from '@/lib/crypto';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyRow,
  HASH_DATA_TYPE_LABEL,
  Table,
  formatCurrency,
  formatDate,
  formatDateTime,
} from '@/components/ui';
import type { EvidenceInboxRow } from '@/types/erp';

type Notice = { tone: 'ok' | 'danger' | 'info'; text: string } | null;

interface OpenedDocument {
  transferId: string;
  fileName: string;
  objectUrl: string;
  byteSize: number;
  computedHash: string;
  matched: boolean;
}

export function InboxClient({ rows }: { rows: EvidenceInboxRow[] }) {
  const router = useRouter();
  // 비밀키는 이 화면의 메모리에만 둔다. 서버로 보내지 않는다.
  const [privateKey, setPrivateKey] = useState<CryptoKey | null>(null);
  const [keyName, setKeyName] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [opened, setOpened] = useState<OpenedDocument | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => () => {
    if (opened?.objectUrl) URL.revokeObjectURL(opened.objectUrl);
  }, [opened?.objectUrl]);

  async function loadPrivateKey(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    setNotice(null);
    try {
      const jwk = JSON.parse(await file.text()) as JsonWebKey;
      const key = await importRecipientPrivateKey(jwk);
      setPrivateKey(key);
      setKeyName(file.name);
      setNotice({ tone: 'ok', text: '비밀키를 불러왔습니다. 이 브라우저 메모리에만 있습니다.' });
    } catch (cause) {
      setPrivateKey(null);
      setKeyName(null);
      setNotice({
        tone: 'danger',
        text: cause instanceof CryptoError ? cause.message : '비밀키 파일을 읽지 못했습니다.',
      });
    } finally {
      event.target.value = '';
    }
  }

  function unseal(row: EvidenceInboxRow) {
    setNotice(null);

    if (!privateKey) {
      setNotice({ tone: 'danger', text: '먼저 비밀키 파일을 불러와 주세요.' });
      return;
    }

    if (!row.storage_path || !row.wrapped_key || !row.iv) {
      setNotice({
        tone: 'danger',
        text: '열람 권한이 만료되어 봉인된 문서를 더 이상 받을 수 없습니다.',
      });
      return;
    }

    startTransition(async () => {
      try {
        const supabase = createSupabaseBrowserClient();
        const { data: blob, error } = await supabase.storage
          .from('transfers')
          .download(row.storage_path!);

        if (error || !blob) {
          setNotice({
            tone: 'danger',
            text: `봉인 문서 다운로드 실패: ${error?.message ?? '알 수 없는 오류'}`,
          });
          return;
        }

        const plaintext = await unsealDocument(blob, row.wrapped_key!, row.iv!, privateKey);

        // 자사가 직접 계산한 해시를 플랫폼이 보관한 커밋먼트와 대조한다
        const computedHash = await sha256Hex(plaintext);
        const matched = computedHash === row.commitment_hash;

        if (opened?.objectUrl) URL.revokeObjectURL(opened.objectUrl);

        const bytes = new Uint8Array(plaintext);
        const objectUrl = URL.createObjectURL(
          new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' }),
        );

        setOpened({
          transferId: row.transfer_id,
          fileName: `${HASH_DATA_TYPE_LABEL[row.data_type]}-${row.statement_no ?? row.transfer_id.slice(0, 8)}`,
          objectUrl,
          byteSize: plaintext.byteLength,
          computedHash,
          matched,
        });

        // 아직 결과가 기록되지 않았다면 대조 결과를 남긴다 (성공·실패 모두)
        if (row.verified_at === null) {
          const result = await recordTransferVerification({
            transferId: row.transfer_id,
            computedHash,
          });

          if (!result.ok) {
            setNotice({ tone: 'danger', text: result.error.message });
            return;
          }
          router.refresh();
        }

        setNotice(
          matched
            ? {
                tone: 'ok',
                text: '대조 성공 — 플랫폼이 보관한 커밋먼트와 일치합니다. 원본이 등록 시점 이후 변경되지 않았습니다.',
              }
            : {
                tone: 'danger',
                text: '대조 실패 — 받은 문서가 등록된 커밋먼트와 다릅니다. 심사 근거로 사용할 수 없습니다.',
              },
        );
      } catch (cause) {
        setNotice({
          tone: 'danger',
          text: cause instanceof CryptoError ? cause.message : '봉인 해제에 실패했습니다.',
        });
      }
    });
  }

  return (
    <div className="space-y-6">
      <Card
        title="비밀키"
        description="키쌍 생성 시 내려받은 비밀키 파일(JSON)을 선택하세요. 파일은 업로드되지 않고 브라우저에서만 사용됩니다."
      >
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center rounded-md border border-line-strong bg-surface px-3 py-1.5 text-[13px] font-medium hover:bg-accent-soft">
            비밀키 파일 선택
            <input type="file" accept="application/json,.json" className="hidden" onChange={loadPrivateKey} />
          </label>

          {privateKey ? (
            <Badge tone="ok">불러옴 · {keyName}</Badge>
          ) : (
            <Badge tone="warn">미등록</Badge>
          )}
        </div>

        {notice ? (
          <div className="mt-3">
            <Alert tone={notice.tone}>{notice.text}</Alert>
          </div>
        ) : null}

        {opened ? (
          <div className="mt-3 rounded-md border border-line bg-background px-3 py-2">
            <p className="text-[13px] font-medium">
              봉인 해제 결과 {opened.matched ? '· 커밋먼트 일치' : '· 불일치'}
            </p>
            <p className="mono mt-1 break-all text-[12px] text-muted">{opened.computedHash}</p>
            <p className="mt-1 text-[12px] text-muted">
              {opened.byteSize.toLocaleString('ko-KR')} 바이트
            </p>
            <a
              href={opened.objectUrl}
              download={opened.fileName}
              className="mt-2 inline-block text-[13px] font-medium text-accent hover:underline"
            >
              원본 내려받기 →
            </a>
          </div>
        ) : null}
      </Card>

      <Table
        head={
          <>
            <th>전달 시각</th>
            <th>발신 기업</th>
            <th>문서</th>
            <th>관련 납품</th>
            <th>커밋먼트 (SHA-256)</th>
            <th>상태</th>
            <th />
          </>
        }
      >
        {rows.length > 0 ? (
          rows.map((row) => (
            <tr key={row.transfer_id}>
              <td className="tnum whitespace-nowrap text-muted">{formatDateTime(row.created_at)}</td>
              <td>
                <p className="font-medium">{row.sender_company_name}</p>
                <p className="text-[12px] text-subtle">{row.purpose}</p>
              </td>
              <td>
                <Badge tone="accent">{HASH_DATA_TYPE_LABEL[row.data_type]}</Badge>
                <p className="tnum mt-1 text-[12px] text-muted">
                  {row.byte_size.toLocaleString('ko-KR')} B
                </p>
              </td>
              <td className="tnum whitespace-nowrap">
                {formatDate(row.transaction_date)}
                <p className="text-[12px] text-muted">{formatCurrency(row.amount)}</p>
                {row.statement_no ? (
                  <p className="mono text-[12px] text-subtle">{row.statement_no}</p>
                ) : null}
              </td>
              <td className="mono max-w-56 break-all text-[12px] text-muted">
                {row.commitment_hash}
              </td>
              <td>
                {row.verified_at === null ? (
                  <Badge tone="warn">미확인</Badge>
                ) : row.verification_matched ? (
                  <Badge tone="ok">대조 성공</Badge>
                ) : (
                  <Badge tone="danger">대조 실패</Badge>
                )}
                {!row.access_active ? (
                  <p className="mt-1 text-[12px] text-subtle">열람 기간 종료</p>
                ) : null}
              </td>
              <td className="text-right">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={pending || !row.access_active || !privateKey}
                  onClick={() => unseal(row)}
                >
                  {pending ? '처리 중…' : '봉인 해제 · 대조'}
                </Button>
              </td>
            </tr>
          ))
        ) : (
          <EmptyRow colSpan={7}>아직 받은 봉인 전달이 없습니다.</EmptyRow>
        )}
      </Table>
    </div>
  );
}
