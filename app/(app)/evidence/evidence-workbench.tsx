'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { registerDataHash, verifyAndShareData } from '@/app/actions/evidence';
import {
  buildEvidenceStoragePath,
  bytesToBase64,
  CryptoError,
  decryptDownloaded,
  deriveKeyFromPassphrase,
  encryptForUpload,
} from '@/lib/crypto';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import {
  Alert,
  Button,
  Card,
  Field,
  HASH_DATA_TYPE_LABEL,
  Input,
  Select,
  formatCurrency,
  formatDate,
  formatDateTime,
} from '@/components/ui';
import type { HashDataType } from '@/types/erp';

interface DeliveryOption {
  id: string;
  transactionDate: string;
  amount: number | null;
  statementNo: string | null;
  partnerName: string | null;
  evidenceCount: number;
}

interface AccessOption {
  id: string;
  purpose: string;
  expiresAt: string | null;
  transactionIds: string[];
}

interface HashOption {
  id: string;
  dataType: HashDataType;
  sourceId: string;
  storagePath: string | null;
  hashValue: string;
  createdAt: string;
}

const DATA_TYPES: HashDataType[] = [
  'tax_invoice',
  'transaction_statement',
  'promissory_note',
  'purchase_order',
];

type Notice = { tone: 'ok' | 'danger' | 'info'; text: string } | null;

export function EvidenceWorkbench({
  companyId,
  deliveries,
  approvedAccess,
  registeredHashes,
}: {
  companyId: string;
  deliveries: DeliveryOption[];
  approvedAccess: AccessOption[];
  registeredHashes: HashOption[];
}) {
  const router = useRouter();

  // 키는 이 화면의 메모리에만 존재한다. localStorage 에도 서버에도 저장하지 않는다.
  const [passphrase, setPassphrase] = useState('');
  const [salt, setSalt] = useState('');
  const [keyReady, setKeyReady] = useState(false);

  const [uploadNotice, setUploadNotice] = useState<Notice>(null);
  const [shareNotice, setShareNotice] = useState<Notice>(null);
  const [pending, startTransition] = useTransition();

  async function resolveKey() {
    const derived = await deriveKeyFromPassphrase(passphrase, salt || undefined);
    if (!salt) setSalt(derived.saltBase64);
    setKeyReady(true);
    return derived.key;
  }

  function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUploadNotice(null);

    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const sourceId = String(form.get('sourceId') ?? '');
    const dataType = String(form.get('dataType') ?? 'tax_invoice') as HashDataType;
    const file = form.get('file');

    if (!(file instanceof File) || file.size === 0) {
      setUploadNotice({ tone: 'danger', text: '파일을 선택해 주세요.' });
      return;
    }

    startTransition(async () => {
      try {
        const key = await resolveKey();
        const encrypted = await encryptForUpload(file, key);
        const storagePath = buildEvidenceStoragePath(companyId, dataType);

        const supabase = createSupabaseBrowserClient();
        const { error: uploadError } = await supabase.storage
          .from('evidence')
          .upload(storagePath, encrypted.blob, { contentType: 'application/octet-stream' });

        if (uploadError) {
          setUploadNotice({ tone: 'danger', text: `블롭 업로드 실패: ${uploadError.message}` });
          return;
        }

        const result = await registerDataHash({
          dataType,
          sourceType: 'inventory_transaction',
          sourceId,
          hashValue: encrypted.plaintextHash,
          storagePath,
        });

        if (!result.ok) {
          setUploadNotice({ tone: 'danger', text: result.error.message });
          return;
        }

        setUploadNotice({
          tone: 'ok',
          text: `암호화 업로드 완료. 서버에는 해시 ${encrypted.plaintextHash.slice(0, 16)}… 만 저장되었습니다.`,
        });
        formElement.reset();
        router.refresh();
      } catch (cause) {
        setUploadNotice({
          tone: 'danger',
          text: cause instanceof CryptoError ? cause.message : '암호화 처리에 실패했습니다.',
        });
      }
    });
  }

  function share(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setShareNotice(null);

    const form = new FormData(event.currentTarget);
    const accessRequestId = String(form.get('accessRequestId') ?? '');
    const dataHashId = String(form.get('dataHashId') ?? '');
    const target = registeredHashes.find((hash) => hash.id === dataHashId);

    if (!target?.storagePath) {
      setShareNotice({ tone: 'danger', text: '암호화 블롭이 없는 증빙입니다.' });
      return;
    }

    startTransition(async () => {
      try {
        const key = await resolveKey();
        const supabase = createSupabaseBrowserClient();

        const { data: blob, error: downloadError } = await supabase.storage
          .from('evidence')
          .download(target.storagePath!);

        if (downloadError || !blob) {
          setShareNotice({
            tone: 'danger',
            text: `블롭 다운로드 실패: ${downloadError?.message ?? '알 수 없는 오류'}`,
          });
          return;
        }

        const plaintext = await decryptDownloaded(blob, key);

        const result = await verifyAndShareData({
          dataHashId,
          accessRequestId,
          plaintextBase64: bytesToBase64(plaintext),
        });

        if (!result.ok) {
          setShareNotice({
            tone: 'danger',
            text:
              result.error.code === 'HASH_MISMATCH'
                ? `해시 대조 실패 — 원본이 등록 시점과 다릅니다. 실패 기록이 감사 로그에 남았습니다.`
                : result.error.message,
          });
          router.refresh();
          return;
        }

        setShareNotice({
          tone: 'ok',
          text: `해시 대조 성공 (${result.data.byteSize.toLocaleString('ko-KR')}바이트). 금융기관으로 전달 기록을 남겼습니다. 서버는 원본을 저장하지 않았습니다.`,
        });
        router.refresh();
      } catch (cause) {
        setShareNotice({
          tone: 'danger',
          text:
            cause instanceof CryptoError
              ? cause.message
              : '복호화 또는 전달 처리에 실패했습니다.',
        });
      }
    });
  }

  return (
    <div className="grid gap-4 lg:grid-cols-3 lg:items-start">
      <Card
        title="1. 암호화 키"
        description="암구문에서 키를 유도합니다(PBKDF2 600,000회). 키와 암구문은 서버로 전송되지 않습니다."
      >
        <div className="space-y-3">
          <Field label="암구문" hint="12자 이상 · 이 화면을 벗어나면 다시 입력해야 합니다">
            <Input
              type="password"
              value={passphrase}
              onChange={(event) => {
                setPassphrase(event.target.value);
                setKeyReady(false);
              }}
              placeholder="기업이 보관하는 암구문"
            />
          </Field>

          <Field
            label="salt (base64)"
            hint="처음 암호화할 때 생성됩니다. 같은 키를 다시 만들려면 이 값이 필요합니다."
          >
            <Input value={salt} onChange={(event) => setSalt(event.target.value)} className="mono" />
          </Field>

          {keyReady ? (
            <Alert tone="ok">키가 준비되었습니다. 이 브라우저 메모리에만 있습니다.</Alert>
          ) : (
            <Alert tone="info">
              키는 업로드·전달 시점에 유도됩니다. salt 를 분실하면 기존 블롭을 복호화할 수 없습니다.
            </Alert>
          )}
        </div>
      </Card>

      <Card title="2. 증빙 업로드" description="브라우저에서 암호화한 뒤 해시만 서버에 등록합니다.">
        {deliveries.length === 0 ? (
          <Alert tone="info">먼저 납품(출고) 기록을 남겨 주세요.</Alert>
        ) : (
          <form className="space-y-3" onSubmit={upload}>
            <Field label="대상 납품" required>
              <Select name="sourceId" required>
                {deliveries.map((delivery) => (
                  <option key={delivery.id} value={delivery.id}>
                    {formatDate(delivery.transactionDate)} · {delivery.partnerName ?? '-'} ·{' '}
                    {formatCurrency(delivery.amount)}
                    {delivery.statementNo ? ` · ${delivery.statementNo}` : ''}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="문서 유형" required>
              <Select name="dataType" defaultValue="tax_invoice">
                {DATA_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {HASH_DATA_TYPE_LABEL[type]}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="원본 파일" hint="최대 8MB · 업로드 전에 암호화됩니다" required>
              <Input name="file" type="file" required className="py-1" />
            </Field>

            {uploadNotice ? <Alert tone={uploadNotice.tone}>{uploadNotice.text}</Alert> : null}

            <Button
              type="submit"
              className="w-full"
              disabled={pending || passphrase.length < 12}
            >
              {pending ? '암호화 중…' : '암호화하고 해시 등록'}
            </Button>
            {passphrase.length < 12 ? (
              <p className="text-[12px] text-muted">암구문을 먼저 입력해 주세요.</p>
            ) : null}
          </form>
        )}
      </Card>

      <Card
        title="3. 검증 · 전달"
        description="승인된 열람 요청에 대해, 복호화한 원본을 서버가 재해싱해 등록된 값과 대조합니다."
      >
        {approvedAccess.length === 0 ? (
          <Alert tone="info">승인되어 유효한 열람 요청이 없습니다.</Alert>
        ) : registeredHashes.length === 0 ? (
          <Alert tone="info">등록된 증빙이 없습니다.</Alert>
        ) : (
          <form className="space-y-3" onSubmit={share}>
            <Field label="열람 요청" required>
              <Select name="accessRequestId" required>
                {approvedAccess.map((access) => (
                  <option key={access.id} value={access.id}>
                    {access.purpose} (만료 {formatDateTime(access.expiresAt)})
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="전달할 증빙" hint="승인 범위에 포함된 납품의 증빙만 통과합니다" required>
              <Select name="dataHashId" required>
                {registeredHashes
                  .filter((hash) => hash.storagePath)
                  .map((hash) => (
                    <option key={hash.id} value={hash.id}>
                      {HASH_DATA_TYPE_LABEL[hash.dataType]} · {formatDateTime(hash.createdAt)}
                    </option>
                  ))}
              </Select>
            </Field>

            {shareNotice ? <Alert tone={shareNotice.tone}>{shareNotice.text}</Alert> : null}

            <Button type="submit" className="w-full" disabled={pending || passphrase.length < 12}>
              {pending ? '검증 중…' : '복호화 · 대조 후 전달'}
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}
