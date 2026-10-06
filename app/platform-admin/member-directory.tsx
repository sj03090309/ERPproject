'use client';

import { useState, useTransition } from 'react';
import {
  getPlatformMemberDirectory,
  revealPlatformMember,
  type PlatformMemberDirectory,
  type PlatformMemberRow,
  type PlatformRevealedMember,
} from '@/app/actions/platform-admin';
import { Alert, Badge, Button, Field, Input, Select, formatBusinessNumber, formatDateTime } from '@/components/ui';
import { INCIDENT_TARGET_EVENT, type IncidentTargetHandoff } from './incident-controls';

const REVEAL_REASONS = [
  ['customer_support', '고객 문의 응대'],
  ['account_recovery', '계정 복구'],
  ['security_incident', '보안 사고'],
  ['legal_request', '법적 요청'],
] as const;
const STATUS_FILTERS = [['', '전체 상태'], ['active', '접근 허용'], ['suspended', '중지됨'], ['no_mfa', '인증 앱 미등록']] as const;
const TYPE_FILTERS = [['', '전체 회사'], ['supplier', '협력사'], ['buyer', '구매기업']] as const;
const TYPE_LABEL = { supplier: '협력사', buyer: '구매기업' } as const;
const ROLE_LABEL = { admin: '관리자', staff: '담당자' } as const;

type Filters = { companyType: 'supplier' | 'buyer' | null; status: 'active' | 'suspended' | 'no_mfa' | null; page: number };

function RevealForm({ member, onRevealed }: { member: PlatformMemberRow; onRevealed: (value: PlatformRevealedMember) => void }) {
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  return (
    <form
      className="admin-reveal-form"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        setError('');
        if (data.get('confirmed') !== 'on') { setError('확인 항목을 선택해 주세요.'); return; }
        start(async () => {
          const result = await revealPlatformMember({
            userId: member.userKey,
            reasonCode: String(data.get('reasonCode')) as (typeof REVEAL_REASONS)[number][0],
            reference: String(data.get('reference') ?? '').trim().toUpperCase(),
            confirmed: true,
          });
          if (!result.ok) { setError(result.error.message); return; }
          onRevealed(result.data);
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="열람 사유" required>
          <Select name="reasonCode" defaultValue="customer_support">
            {REVEAL_REASONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </Field>
        <Field label="문의·사건번호" hint="상담 티켓이나 사고대장 번호. 메모·개인정보는 넣지 않습니다." required>
          <Input name="reference" required minLength={3} maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9._/-]{2,63}" autoComplete="off" spellCheck={false} className="font-mono uppercase" />
        </Field>
      </div>
      <label className="mt-3 flex items-start gap-2 text-[13px] leading-5 text-muted">
        <input type="checkbox" name="confirmed" className="mt-1" />
        <span>이 회원의 문의·사고 처리에 필요해 원문을 엽니다. 열람 사실과 번호가 감사 기록에 남습니다.</span>
      </label>
      <div className="mt-3"><Button size="sm" variant="secondary" disabled={pending}>{pending ? '여는 중…' : '원문 열기'}</Button></div>
      {error ? <div className="mt-3"><Alert tone="danger">{error}</Alert></div> : null}
    </form>
  );
}

function Revealed({ value, onClose }: { value: PlatformRevealedMember; onClose: () => void }) {
  return (
    <div className="admin-revealed" role="region" aria-label={`${value.name} 회원 원문`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[16px] font-bold">{value.name} <span className="ml-1 text-[13px] font-semibold text-muted">{ROLE_LABEL[value.role]}</span></p>
          <p className="break-all text-[14px]">{value.email}</p>
        </div>
        <button type="button" className="admin-button admin-button--ghost admin-button--sm" onClick={onClose}>닫기</button>
      </div>
      <dl className="admin-facts mt-3">
        <div><dt>회사</dt><dd>{value.company.name}</dd></div>
        <div><dt>사업자등록번호</dt><dd className="tnum">{formatBusinessNumber(value.company.businessRegistrationNumber)}</dd></div>
        <div><dt>회사 종류</dt><dd>{TYPE_LABEL[value.company.companyType]} · 구성원 {value.company.memberCount}명</dd></div>
        <div><dt>사업자 인증</dt><dd>{value.company.verified ? '완료' : '미완료'}</dd></div>
        <div><dt>가입</dt><dd>{formatDateTime(value.createdAt)}</dd></div>
        <div><dt>마지막 사용일</dt><dd>{value.lastActiveDay ?? '90일 안 기록 없음'}</dd></div>
      </dl>
      <p className="mt-3 text-[12.5px] text-muted">열람 기록: {REVEAL_REASONS.find(([code]) => code === value.reasonCode)?.[1]} · {value.reference}. 화면을 닫으면 원문은 이 브라우저에도 남지 않습니다.</p>
    </div>
  );
}

/**
 * 고객 문의 응대용 회원 목록. 처음에는 불러오지 않고, 펼쳐야 조회한다(조회도 기록).
 * 목록은 가린 값(김**, a***@h***.co.kr)과 상태만 보이고, 원문은 사유·번호를 넣은 한 명씩만 연다.
 */
export function MemberDirectory({ totalUsers }: { totalUsers: number | null }) {
  const [filters, setFilters] = useState<Filters>({ companyType: null, status: null, page: 0 });
  const [directory, setDirectory] = useState<PlatformMemberDirectory | null>(null);
  const [error, setError] = useState('');
  const [openForm, setOpenForm] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<string, PlatformRevealedMember>>({});
  const [pending, start] = useTransition();

  function load(next: Filters) {
    setFilters(next);
    setError('');
    start(async () => {
      const result = await getPlatformMemberDirectory(next);
      if (!result.ok) { setError(result.error.message); return; }
      setDirectory(result.data);
      setOpenForm(null);
    });
  }

  function handOff(member: PlatformMemberRow, index: number) {
    const handoff: IncidentTargetHandoff = { kind: 'company', value: member.companyKey, label: `회원 목록 ${filters.page * 25 + index + 1}번의 회사` };
    document.getElementById('incident-response')?.scrollIntoView();
    window.history.replaceState(null, '', '#incident-response');
    window.dispatchEvent(new CustomEvent(INCIDENT_TARGET_EVENT, { detail: handoff }));
  }

  const lastPage = directory ? Math.max(0, Math.ceil(directory.total / directory.pageSize) - 1) : 0;

  return (
    <section id="members" className="mt-10" aria-labelledby="members-title">
      <div className="admin-section-head">
        <div>
          <h2 id="members-title">회원 관리</h2>
          <p>고객 문의 응대용 · 목록은 가린 값만 보이고, 원문은 사유와 문의·사건번호를 남긴 한 명씩 열립니다(운영자당 24시간 50명).</p>
        </div>
        {totalUsers !== null ? <Badge tone="neutral">{`사용자 ${totalUsers.toLocaleString('ko-KR')}명`}</Badge> : null}
      </div>
      <div className="admin-card">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="회사 종류">
            <Select value={filters.companyType ?? ''} onChange={(event) => load({ ...filters, companyType: (event.target.value || null) as Filters['companyType'], page: 0 })} disabled={pending}>
              {TYPE_FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          </Field>
          <Field label="상태">
            <Select value={filters.status ?? ''} onChange={(event) => load({ ...filters, status: (event.target.value || null) as Filters['status'], page: 0 })} disabled={pending}>
              {STATUS_FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          </Field>
          {!directory ? (
            <Button type="button" disabled={pending} onClick={() => load(filters)}>{pending ? '불러오는 중…' : '회원 목록 보기'}</Button>
          ) : null}
        </div>
        {error ? <div className="mt-4"><Alert tone="danger">{error}</Alert></div> : null}
        {!directory ? (
          <p className="admin-empty mt-4">목록은 펼칠 때만 불러오고, 조회한 사실이 감사 기록에 남습니다.</p>
        ) : directory.members.length ? (
          <>
            <ul className="admin-members mt-4" aria-label="회원 목록(가린 값)" aria-busy={pending}>
              {directory.members.map((member, index) => (
                <li key={member.userKey}>
                  <div className="admin-member-row">
                    <span className="admin-avatar" aria-hidden="true">{member.name.slice(0, 1) || '?'}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-semibold">{member.name} <span className="ml-1 text-[12px] font-semibold text-muted">{ROLE_LABEL[member.role]}</span></p>
                      <p className="truncate text-[13px] text-muted">{member.email} · {member.companyName} · {TYPE_LABEL[member.companyType]}</p>
                      <p className="text-[12px] text-muted">가입 {formatDateTime(member.createdAt)} · 마지막 사용일 {member.lastActiveDay ?? '90일 안 없음'}</p>
                    </div>
                    <div className="admin-member-chips">
                      <span className="admin-chip" data-tone={member.active && !member.companyHeld ? 'ok' : 'danger'}>{member.active && !member.companyHeld ? '접근 허용' : member.companyHeld ? '회사 중지' : '계정 중지'}</span>
                      <span className="admin-chip" data-tone={member.mfaEnrolled ? 'ok' : 'warn'}>{member.mfaEnrolled ? '인증 앱 등록' : '인증 앱 미등록'}</span>
                    </div>
                    <div className="admin-member-actions">
                      {revealed[member.userKey] ? null : (
                        <button type="button" className="admin-button admin-button--ghost admin-button--sm" aria-expanded={openForm === member.userKey} onClick={() => setOpenForm(openForm === member.userKey ? null : member.userKey)}>원문 보기</button>
                      )}
                      <button type="button" className="admin-button admin-button--ghost admin-button--sm" onClick={() => handOff(member, index)}>사고 대응</button>
                    </div>
                  </div>
                  {revealed[member.userKey] ? (
                    <Revealed value={revealed[member.userKey]} onClose={() => setRevealed((current) => { const next = { ...current }; delete next[member.userKey]; return next; })} />
                  ) : openForm === member.userKey ? (
                    <RevealForm member={member} onRevealed={(value) => { setRevealed((current) => ({ ...current, [member.userKey]: value })); setOpenForm(null); }} />
                  ) : null}
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[13px] text-muted">
              <span>{directory.total.toLocaleString('ko-KR')}명 중 {(directory.page * directory.pageSize + 1).toLocaleString('ko-KR')}–{Math.min(directory.total, (directory.page + 1) * directory.pageSize).toLocaleString('ko-KR')}</span>
              <span className="flex gap-2">
                <Button type="button" size="sm" variant="secondary" disabled={pending || directory.page === 0} onClick={() => load({ ...filters, page: directory.page - 1 })}>이전</Button>
                <Button type="button" size="sm" variant="secondary" disabled={pending || directory.page >= lastPage} onClick={() => load({ ...filters, page: directory.page + 1 })}>다음</Button>
              </span>
            </div>
          </>
        ) : (
          <p className="admin-empty mt-4">조건에 맞는 회원이 없습니다.</p>
        )}
      </div>
    </section>
  );
}
