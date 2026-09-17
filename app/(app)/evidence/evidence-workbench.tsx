'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { registerDataHash, sealEvidenceTransfer, type TransferTarget } from '@/app/actions/evidence';
import { setEncryptionSalt } from '@/app/actions/keys';
import {
  buildEvidenceStoragePath,
  buildTransferStoragePath,
  bytesToBase64,
  CryptoError,
  decryptDownloaded,
  deriveKeyFromPassphrase,
  encryptForUpload,
  importRecipientPublicKey,
  sealForRecipient,
  sha256Hex,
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
  initialSalt,
  canInitializeSalt,
  deliveries,
  transferTargets,
  registeredHashes,
}: {
  companyId: string;
  initialSalt: string | null;
  canInitializeSalt: boolean;
  deliveries: DeliveryOption[];
  transferTargets: TransferTarget[];
  registeredHashes: HashOption[];
}) {
  const router = useRouter();

  // 암구문과 유도된 키는 이 화면의 메모리에만 존재한다. 서버로 보내지 않는다.
  const [passphrase, setPassphrase] = useState('');
  const [salt, setSalt] = useState(initialSalt);
  const [uploadNotice, setUploadNotice] = useState<Notice>(null);
  const [transferNotice, setTransferNotice] = useState<Notice>(null);
  const [pending, startTransition] = useTransition();

  /**
   * 키 유도. salt 가 아직 없으면 새로 만들어 서버에 한 번 저장한다.
   * (salt 는 비밀이 아니고, 분실하면 기존 블롭을 영구히 열 수 없으므로 서버가 보관한다)
   */
  async function resolveKey(): Promise<CryptoKey> {
    if (salt) {
      const derived = await deriveKeyFromPassphrase(passphrase, salt);
      return derived.key;
    }

    if (!canInitializeSalt) {
      throw new CryptoError('암호화 키가 아직 초기화되지 않았습니다. 관리자에게 요청해 주세요.');
    }

    const derived = await deriveKeyFromPassphrase(passphrase);
    const saved = await setEncryptionSalt({ salt: derived.saltBase64 });
    if (!saved.ok) {
      throw new CryptoError(saved.error.message);
    }

    // 동시에 초기화된 경우 서버가 보관한 값이 우선이다
    if (saved.data !== derived.saltBase64) {
      setSalt(saved.data);
      const reDerived = await deriveKeyFromPassphrase(passphrase, saved.data);
      return reDerived.key;
    }

    setSalt(saved.data);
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

  /**
   * 봉인 전달.
   * 평문은 이 브라우저를 벗어나지 않는다. 금융기관 공개키로 다시 봉인한 암호문만 올라간다.
   * 보내기 전에 로컬에서 커밋먼트와 대조하므로 서버 왕복이 필요 없다.
   */
  function seal(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTransferNotice(null);

    const form = new FormData(event.currentTarget);
    const accessRequestId = String(form.get('accessRequestId') ?? '');
    const dataHashId = String(form.get('dataHashId') ?? '');

    const target = transferTargets.find((item) => item.accessRequestId === accessRequestId);
    const hash = registeredHashes.find((item) => item.id === dataHashId);

    if (!target || !hash?.storagePath) {
      setTransferNotice({ tone: 'danger', text: '전달 대상 또는 증빙을 다시 선택해 주세요.' });
      return;
    }

    if (!target.recipientPublicKeyJwk) {
      setTransferNotice({
        tone: 'danger',
        text: `${target.recipientName}이(가) 아직 수신용 공개키를 등록하지 않았습니다.`,
      });
      return;
    }

    if (!target.transactionIds.includes(hash.sourceId)) {
      setTransferNotice({
        tone: 'danger',
        text: '이 증빙의 거래는 승인된 열람 범위에 포함되지 않았습니다.',
      });
      return;
    }

    startTransition(async () => {
      try {
        const key = await resolveKey();
        const supabase = createSupabaseBrowserClient();

        const { data: blob, error: downloadError } = await supabase.storage
          .from('evidence')
          .download(hash.storagePath!);

        if (downloadError || !blob) {
          setTransferNotice({
            tone: 'danger',
            text: `블롭 다운로드 실패: ${downloadError?.message ?? '알 수 없는 오류'}`,
          });
          return;
        }

        const plaintext = await decryptDownloaded(blob, key);

        // 발신 전 자체 대조 (서버를 거치지 않는다)
        const localHash = await sha256Hex(plaintext);
        if (localHash !== hash.hashValue) {
          setTransferNotice({
            tone: 'danger',
            text: '로컬 대조 실패 — 복호화한 원본이 등록된 해시와 다릅니다. 전달하지 않았습니다.',
          });
          return;
        }

        const recipientKey = await importRecipientPublicKey(target.recipientPublicKeyJwk!);
        const sealed = await sealForRecipient(plaintext, recipientKey);
        const storagePath = buildTransferStoragePath(
          target.recipientCompanyId,
          target.accessRequestId,
        );

        const { error: uploadError } = await supabase.storage
          .from('transfers')
          .upload(storagePath, sealed.blob, { contentType: 'application/octet-stream' });

        if (uploadError) {
          setTransferNotice({ tone: 'danger', text: `봉인 업로드 실패: ${uploadError.message}` });
          return;
        }

        const result = await sealEvidenceTransfer({
          accessRequestId: target.accessRequestId,
          dataHashId: hash.id,
          storagePath,
          wrappedKey: sealed.wrappedKeyBase64,
          iv: sealed.ivBase64,
          byteSize: sealed.byteSize,
        });

        if (!result.ok) {
          setTransferNotice({ tone: 'danger', text: result.error.message });
          return;
        }

        setTransferNotice({
          tone: 'ok',
          text: `${target.recipientName}에 봉인 전달 완료 (${sealed.byteSize.toLocaleString('ko-KR')}바이트). 이제 수신 기업이 비밀키로 열어 직접 대조합니다.`,
        });
        router.refresh();
      } catch (cause) {
        setTransferNotice({
          tone: 'danger',
          text: cause instanceof CryptoError ? cause.message : '봉인 처리에 실패했습니다.',
        });
      }
    });
  }

  const keyReady = passphrase.length >= 12;
  const sealableHashes = registeredHashes.filter((hash) => hash.storagePath);

  return (
    <div className="grid gap-4 lg:grid-cols-3 lg:items-start">
      <Card
        title="1. 암호화 키"
        description="암구문에서 키를 유도합니다(PBKDF2 600,000회). 암구문과 키는 서버로 전송되지 않습니다."
      >
        <div className="space-y-3">
          <Field
            label="암구문"
            hint="12자 이상 · 이 화면을 벗어나면 다시 입력해야 합니다"
          >
            <Input
              type="password"
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
              placeholder="기업이 보관하는 암구문"
              autoComplete="off"
            />
          </Field>

          {salt ? (
            <Alert tone="ok" title="키 파라미터 등록됨">
              salt 는 서버가 보관합니다(비밀이 아님). 같은 암구문을 입력하면 항상 같은 키가
              유도되므로, 기존 증빙을 계속 열 수 있습니다.
            </Alert>
          ) : canInitializeSalt ? (
            <Alert tone="info" title="첫 암호화 시 salt 가 생성됩니다">
              한 번 정해진 salt 는 변경할 수 없습니다. 이후에는 암구문만 기억하면 됩니다.
            </Alert>
          ) : (
            <Alert tone="warn" title="관리자 초기화 필요">
              암호화 키 파라미터가 아직 설정되지 않았습니다. 관리자가 먼저 증빙을 한 번
              업로드하거나 설정에서 초기화해야 합니다.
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

            <Field label="원본 파일" hint="업로드 전에 암호화됩니다" required>
              <Input name="file" type="file" required className="py-1" />
            </Field>

            {uploadNotice ? <Alert tone={uploadNotice.tone}>{uploadNotice.text}</Alert> : null}

            <Button type="submit" className="w-full" disabled={pending || !keyReady}>
              {pending ? '암호화 중…' : '암호화하고 해시 등록'}
            </Button>
            {!keyReady ? <p className="text-[12px] text-muted">암구문을 먼저 입력해 주세요.</p> : null}
          </form>
        )}
      </Card>

      <Card
        title="3. 봉인 전달"
        description="금융기관 공개키로 다시 봉인해 전달합니다. 평문은 이 브라우저를 벗어나지 않습니다."
      >
        {transferTargets.length === 0 ? (
          <Alert tone="info">승인되어 유효한 열람 요청이 없습니다.</Alert>
        ) : sealableHashes.length === 0 ? (
          <Alert tone="info">전달할 증빙이 없습니다. 먼저 증빙을 업로드해 주세요.</Alert>
        ) : (
          <form className="space-y-3" onSubmit={seal}>
            <Field label="수신 기업 · 열람 요청" required>
              <Select name="accessRequestId" required>
                {transferTargets.map((target) => (
                  <option key={target.accessRequestId} value={target.accessRequestId}>
                    {target.recipientName} · {target.purpose}
                    {target.recipientPublicKeyJwk ? '' : ' (공개키 미등록)'}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="전달할 증빙" hint="승인 범위에 포함된 납품의 증빙만 통과합니다" required>
              <Select name="dataHashId" required>
                {sealableHashes.map((hash) => (
                  <option key={hash.id} value={hash.id}>
                    {HASH_DATA_TYPE_LABEL[hash.dataType]} · {formatDateTime(hash.createdAt)}
                  </option>
                ))}
              </Select>
            </Field>

            {transferNotice ? <Alert tone={transferNotice.tone}>{transferNotice.text}</Alert> : null}

            <Button type="submit" className="w-full" disabled={pending || !keyReady}>
              {pending ? '봉인 중…' : '로컬 대조 후 봉인 전달'}
            </Button>

            <p className="text-[12px] text-muted">
              순서: 복호화 → 로컬 해시 대조 → 수신 기업 공개키로 봉인 → 암호문만 업로드
            </p>
          </form>
        )}
      </Card>
    </div>
  );
}
