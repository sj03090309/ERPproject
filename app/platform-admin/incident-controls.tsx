'use client';

import { useState, useTransition } from 'react';
import {
  lookupPlatformIncidentTarget,
  setPlatformCompanyHold,
  setPlatformCustomerUserActive,
  blockPlatformCustomerSessions,
  type PlatformActiveIncident,
  type PlatformIncidentTarget,
} from '@/app/actions/platform-admin';
import {
  Alert,
  Badge,
  Button,
  Field,
  Input,
  Select,
  formatBusinessNumber,
  formatDateTime,
} from '@/components/ui';
import { IncidentHistory } from './incident-history';

const SUSPENSION_REASONS = [
  ['suspected_account_takeover', '계정 탈취 의심'],
  ['suspected_data_exposure', '정보 노출 의심'],
  ['malicious_activity', '악성 행위 탐지'],
  ['customer_request', '고객사 요청'],
] as const;

const RESTORATION_REASONS = [
  ['threat_contained', '위협 차단 완료'],
  ['identity_verified', '본인 확인 완료'],
  ['false_positive', '오탐 확인'],
  ['customer_request', '고객사 요청'],
] as const;

const REASON_LABEL = Object.fromEntries([...SUSPENSION_REASONS, ...RESTORATION_REASONS]);

type Notice = { tone: 'ok' | 'danger' | 'warn'; text: string };

function normalizeBusinessNumber(value: FormDataEntryValue | null): string {
  return String(value ?? '').replace(/\D/g, '');
}

function normalizeReference(value: FormDataEntryValue | null): string {
  return String(value ?? '').trim().toUpperCase();
}

function IncidentReferenceField({ defaultValue }: { defaultValue: string }) {
  return (
    <Field
      label="사건번호"
      hint="사내 티켓이나 사고대장 번호만 입력하세요. 메모나 개인정보는 넣지 않습니다."
      required
    >
      <Input
        name="incidentReference"
        defaultValue={defaultValue}
        required
        minLength={3}
        maxLength={64}
        pattern="[A-Za-z0-9][A-Za-z0-9._/-]{2,63}"
        autoComplete="off"
        spellCheck={false}
        className="font-mono uppercase"
      />
    </Field>
  );
}

export function PlatformIncidentControls({
  activeIncidents,
  activeIncidentCount,
  sessionResponseReady,
}: {
  activeIncidents: PlatformActiveIncident[] | null;
  activeIncidentCount: number;
  sessionResponseReady: boolean;
}) {
  const [target, setTarget] = useState<PlatformIncidentTarget | null>(null);
  const [searched, setSearched] = useState(false);
  const [incidentReference, setIncidentReference] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pending, startTransition] = useTransition();

  function lookupTarget(businessRegistrationNumber: string, reference: string) {
    setNotice(null);
    startTransition(async () => {
      const result = await lookupPlatformIncidentTarget({
        businessRegistrationNumber,
        incidentReference: reference,
      });
      setSearched(true);
      if (!result.ok) {
        setTarget(null);
        setNotice({ tone: 'danger', text: result.error.message });
        return;
      }
      setTarget(result.data);
      setIncidentReference(reference);
      setNotice(result.data
        ? { tone: 'ok', text: '지정한 회사의 사고 대응 상태를 불러왔습니다.' }
        : { tone: 'warn', text: '일치하는 협력사 또는 구매기업이 없습니다.' });
    });
  }

  return (
    <section id="incident-response" className="mt-10 scroll-mt-6" aria-labelledby="incident-response-title">
      <div className="overflow-hidden rounded-[22px] border border-line bg-surface shadow-[var(--shadow-card)]">
        <div className="grid gap-6 border-b border-line bg-inverse px-5 py-6 text-inverse-foreground sm:px-7 lg:grid-cols-[minmax(0,1fr)_260px] lg:items-end">
          <div>
            <div className="mb-3 flex items-center gap-2">
              <Badge tone="danger">사고 대응 전용</Badge>
              <span className="text-[12px] font-semibold text-inverse-muted">모든 조회·변경 기록</span>
            </div>
            <h2 id="incident-response-title" className="text-[23px] font-bold tracking-[-0.03em] sm:text-[27px]">
              고객 접근 긴급 제어
            </h2>
            <p className="mt-2 max-w-2xl text-[13px] leading-6 text-inverse-muted">
              신고나 보안 경보에 포함된 사업자등록번호로 한 회사만 지정합니다. 회사 전체 또는 침해 의심 계정을 즉시 멈추고, 확인이 끝난 뒤 같은 화면에서 복구할 수 있습니다.
            </p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 px-4 py-4">
            <p className="text-[12px] font-semibold text-inverse-muted">계속 차단되는 범위</p>
            <p className="mt-1 text-[14px] font-bold">장부 · 금액 · 품목 · 원본파일</p>
            <p className="mt-1 text-[11px] leading-5 text-inverse-muted">운영자는 사고 대응에 필요한 회사 식별값과 계정 상태만 봅니다.</p>
          </div>
        </div>

        <div className="border-b border-line px-5 py-5 sm:px-7">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h3 className="text-[16px] font-bold">현재 조치 중인 회사</h3>
              <p className="mt-1 text-[12px] text-muted">접근 중지 상태인 회사만 표시합니다. 후속 조치는 대상 확인 후 진행됩니다.</p>
            </div>
            <Badge tone={activeIncidentCount ? 'danger' : 'ok'}>{activeIncidentCount.toLocaleString('ko-KR')}곳 통제 중</Badge>
          </div>
          {activeIncidents === null ? (
            <div className="mt-4"><Alert tone="warn">조치 목록을 불러오지 못했습니다. 0057 DB 업데이트를 확인하세요. 사업자등록번호로 개별 대응은 계속할 수 있습니다.</Alert></div>
          ) : activeIncidents.length ? (
            <div className="mt-4 divide-y divide-line overflow-hidden rounded-2xl border border-line">
              {activeIncidents.map((incident) => (
                <div key={incident.businessRegistrationNumber} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="font-bold">{incident.companyName}</p>
                    <p className="mt-1 text-[12px] text-muted">{incident.incidentReference} · {formatDateTime(incident.changedAt)} · {REASON_LABEL[incident.reasonCode]}</p>
                  </div>
                  <Button type="button" variant="secondary" size="sm" disabled={pending} onClick={() => lookupTarget(incident.businessRegistrationNumber, incident.incidentReference)}>
                    대응 계속
                  </Button>
                </div>
              ))}
              {activeIncidentCount > activeIncidents.length ? (
                <p className="px-4 py-3 text-[12px] text-muted">최근 20곳만 표시합니다. 나머지는 정확한 사업자등록번호로 조회하세요.</p>
              ) : null}
            </div>
          ) : (
            <p className="mt-4 rounded-xl bg-background px-4 py-3 text-[13px] text-muted">현재 중지된 회사가 없습니다.</p>
          )}
        </div>

        <form
          className="grid gap-4 px-5 py-5 sm:px-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const businessRegistrationNumber = normalizeBusinessNumber(data.get('businessRegistrationNumber'));
            const reference = normalizeReference(data.get('incidentReference'));
            lookupTarget(businessRegistrationNumber, reference);
          }}
        >
          <Field label="사업자등록번호" hint="하이픈 없이 10자리 · 정확히 일치할 때만 결과 표시" required>
            <Input
              name="businessRegistrationNumber"
              inputMode="numeric"
              autoComplete="off"
              placeholder="1234567890"
              pattern="[0-9-]{10,12}"
              required
            />
          </Field>
          <IncidentReferenceField defaultValue={incidentReference} />
          <Button disabled={pending} className="lg:min-w-32">
            {pending ? '확인 중…' : '대상 확인'}
          </Button>
        </form>

        {notice ? (
          <div className="px-5 pb-5 sm:px-7" aria-live="polite">
            <Alert tone={notice.tone}>{notice.text}</Alert>
          </div>
        ) : null}

        {target ? (
          <div key={target.company.id} className="border-t border-line">
            <div className="grid gap-0 lg:grid-cols-[minmax(0,1.3fr)_minmax(320px,.7fr)]">
              <div className="px-5 py-6 sm:px-7">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-[12px] font-semibold text-muted">지정된 사고 대응 대상</p>
                    <h3 className="mt-1 text-[22px] font-bold tracking-[-0.025em]">{target.company.name}</h3>
                    <p className="tnum mt-1 font-mono text-[13px] text-muted">
                      {formatBusinessNumber(target.company.businessRegistrationNumber)}
                    </p>
                  </div>
                  <Badge tone={target.access.held ? 'danger' : 'ok'}>
                    {target.access.held ? '회사 전체 접근 중지' : '회사 접근 정상'}
                  </Badge>
                </div>

                <dl className="mt-6 grid grid-cols-2 gap-x-5 gap-y-4 border-y border-line py-5 sm:grid-cols-4">
                  <div><dt className="text-[11px] font-semibold text-muted">기업 구분</dt><dd className="mt-1 text-[13px] font-bold">{target.company.companyType === 'supplier' ? '협력사' : '구매기업'}</dd></div>
                  <div><dt className="text-[11px] font-semibold text-muted">공급망 차수</dt><dd className="mt-1 text-[13px] font-bold">{target.company.tier ? `${target.company.tier}차` : '-'}</dd></div>
                  <div><dt className="text-[11px] font-semibold text-muted">24시간 접근 거부</dt><dd className="tnum mt-1 text-[13px] font-bold">{target.security.deniedCount24h.toLocaleString('ko-KR')}건</dd></div>
                  <div><dt className="text-[11px] font-semibold text-muted">24시간 요청 제한</dt><dd className="tnum mt-1 text-[13px] font-bold">{target.security.rateLimitedCount24h.toLocaleString('ko-KR')}건</dd></div>
                </dl>

                {target.access.changedAt ? (
                  <div className="mt-4 rounded-xl bg-background px-4 py-3 text-[12px] leading-5 text-muted">
                    최근 제어: {formatDateTime(target.access.changedAt)} · {target.access.reasonCode ? REASON_LABEL[target.access.reasonCode] ?? target.access.reasonCode : '-'} · {target.access.incidentReference}
                  </div>
                ) : null}
              </div>

              <form
                key={`${target.company.id}:${target.access.held}`}
                className={`border-t border-line px-5 py-6 sm:px-7 lg:border-l lg:border-t-0 ${target.access.held ? 'bg-ok-soft/30' : 'bg-danger-soft/35'}`}
                onSubmit={(event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  const reference = normalizeReference(data.get('incidentReference'));
                  const confirmed = data.get('confirmed') === 'on';
                  if (!confirmed) {
                    setNotice({ tone: 'danger', text: '영향 범위를 확인해 주세요.' });
                    return;
                  }
                  setNotice(null);
                  startTransition(async () => {
                    const result = target.access.held
                      ? await setPlatformCompanyHold({
                        companyId: target.company.id,
                        holdActive: false,
                        reasonCode: String(data.get('reasonCode')) as 'threat_contained',
                        incidentReference: reference,
                        confirmed: true,
                      })
                      : await setPlatformCompanyHold({
                        companyId: target.company.id,
                        holdActive: true,
                        reasonCode: String(data.get('reasonCode')) as 'suspected_account_takeover',
                        incidentReference: reference,
                        confirmed: true,
                      });
                    if (!result.ok) {
                      setNotice({ tone: 'danger', text: result.error.message });
                      return;
                    }
                    setIncidentReference(reference);
                    setTarget((current) => current?.company.id === result.data.companyId
                      ? {
                        ...current,
                        access: {
                          held: result.data.held,
                          changedAt: result.data.changedAt,
                          reasonCode: result.data.reasonCode,
                          incidentReference: result.data.incidentReference,
                        },
                      }
                      : current);
                    setNotice({
                      tone: 'ok',
                      text: result.data.held
                        ? '회사 전체 접근을 즉시 중지했습니다. 기존 세션도 다음 요청부터 차단됩니다.'
                        : '회사 접근을 복구했습니다. 구성원은 다시 로그인해야 하며 개별 정지 계정은 그대로 유지됩니다.',
                    });
                  });
                }}
              >
                <p className={`text-[12px] font-semibold ${target.access.held ? 'text-ok' : 'text-danger'}`}>
                  {target.access.held ? '통제 해제' : '긴급 통제'}
                </p>
                <h3 className="mt-1 text-[18px] font-bold">
                  {target.access.held ? '회사 접근 복구' : '회사 전체 접근 중지'}
                </h3>
                <p className="mt-2 text-[12px] leading-5 text-muted">
                  {target.access.held
                    ? '복구해도 기존 세션은 차단된 상태입니다. 구성원은 다시 로그인해야 하며 개별 정지 계정은 자동으로 활성화되지 않습니다.'
                    : '모든 구성원의 서버 업무 요청을 차단합니다. 데이터는 삭제하거나 변경하지 않습니다.'}
                </p>
                <div className="mt-5 space-y-4">
                  <Field label="처리 사유" required>
                    <Select name="reasonCode" required>
                      {(target.access.held ? RESTORATION_REASONS : SUSPENSION_REASONS).map(([value, label]) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </Select>
                  </Field>
                  <IncidentReferenceField defaultValue={incidentReference} />
                  <label className="flex items-start gap-2 text-[12px] leading-5 text-muted">
                    <input name="confirmed" type="checkbox" required className="mt-1" />
                    <span>{target.access.held ? '복구 근거를 확인했고 감사기록이 남는 것에 동의합니다.' : '회사 전체 구성원이 즉시 차단되는 영향을 확인했습니다.'}</span>
                  </label>
                  <Button variant={target.access.held ? 'secondary' : 'danger'} disabled={pending} className="w-full">
                    {pending ? '처리 중…' : target.access.held ? '회사 접근 복구' : '회사 전체 접근 중지'}
                  </Button>
                </div>
              </form>
            </div>

            <div className="border-t border-line px-5 py-6 sm:px-7">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h3 className="text-[17px] font-bold">구성원 계정 제어</h3>
                  <p className="mt-1 text-[12px] leading-5 text-muted">사고 대상 계정만 개별 중지합니다. 역할, 이름, 이메일은 수정할 수 없습니다.</p>
                </div>
                <span className="text-[12px] font-semibold text-muted">
                  {target.membersTruncated
                    ? `${target.members.length.toLocaleString('ko-KR')}개 표시 / 전체 ${target.memberCount.toLocaleString('ko-KR')}개`
                    : `${target.memberCount.toLocaleString('ko-KR')}개 계정`}
                </span>
              </div>
              {target.membersTruncated ? (
                <div className="mt-4">
                  <Alert tone="warn">
                    개인정보 과다 노출을 막기 위해 처음 200개 계정만 표시합니다. 대규모 사고는 회사 전체 접근을 먼저 중지한 뒤 별도 승인 절차로 개별 계정을 확인하세요.
                  </Alert>
                </div>
              ) : null}
              <div className="mt-4 divide-y divide-line overflow-hidden rounded-2xl border border-line">
                {target.members.map((member) => (
                  <details key={`${member.userId}:${member.active}`} className="group bg-surface open:bg-background/50">
                    <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-4 py-4 marker:hidden">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-bold">{member.name}</p>
                          <Badge tone={member.role === 'admin' ? 'accent' : 'neutral'}>{member.role === 'admin' ? '기업 관리자' : '업무 담당자'}</Badge>
                        </div>
                        <p className="mt-1 truncate text-[12px] text-muted">{member.email}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge tone={!member.active ? 'danger' : target.access.held ? 'warn' : 'ok'}>
                          {!member.active ? '접근 중지' : target.access.held ? '개별 허용 · 회사 중지' : '접근 허용'}
                        </Badge>
                        <span className="text-[12px] font-semibold text-accent group-open:hidden">제어</span>
                        <span className="hidden text-[12px] font-semibold text-muted group-open:inline">닫기</span>
                      </div>
                    </summary>
                    <form
                      className="grid gap-4 border-t border-line px-4 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const data = new FormData(event.currentTarget);
                        const blockSessions = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'block-sessions';
                        const submittedForm = event.currentTarget;
                        const reference = normalizeReference(data.get('incidentReference'));
                        if (data.get('confirmed') !== 'on') {
                          setNotice({ tone: 'danger', text: '계정 변경 영향을 확인해 주세요.' });
                          return;
                        }
                        setNotice(null);
                        startTransition(async () => {
                          if (blockSessions) {
                            const result = await blockPlatformCustomerSessions({ userId: member.userId, reasonCode: String(data.get('reasonCode')) as 'suspected_account_takeover', incidentReference: reference, confirmed: true });
                            if (!result.ok) { setNotice({ tone: 'danger', text: result.error.message }); return; }
                            setIncidentReference(reference);
                            submittedForm.reset();
                            setNotice({ tone: 'ok', text: `${member.name}의 기존 ERP 세션을 차단했습니다. 새 로그인이 필요합니다. 비밀번호가 노출됐다면 계정을 중지하고 별도 복구 절차를 진행하세요.` });
                            return;
                          }
                          const result = member.active
                            ? await setPlatformCustomerUserActive({
                              userId: member.userId,
                              active: false,
                              reasonCode: String(data.get('reasonCode')) as 'suspected_account_takeover',
                              incidentReference: reference,
                              confirmed: true,
                            })
                            : await setPlatformCustomerUserActive({
                              userId: member.userId,
                              active: true,
                              reasonCode: String(data.get('reasonCode')) as 'identity_verified',
                              incidentReference: reference,
                              confirmed: true,
                            });
                          if (!result.ok) {
                            setNotice({ tone: 'danger', text: result.error.message });
                            return;
                          }
                          setIncidentReference(reference);
                          setTarget((current) => current?.company.id === result.data.companyId
                            ? {
                              ...current,
                              members: current.members.map((candidate) => candidate.userId === result.data.userId
                                ? { ...candidate, active: result.data.active }
                                : candidate),
                            }
                            : current);
                          setNotice({
                            tone: 'ok',
                            text: result.data.active ? `${member.name} 계정을 복구했습니다. 이전 세션은 차단되어 다시 로그인해야 합니다.` : `${member.name} 계정을 중지했습니다.`,
                          });
                        });
                      }}
                    >
                      <Field label="처리 사유" required>
                        <Select name="reasonCode" required>
                          {(member.active ? SUSPENSION_REASONS : RESTORATION_REASONS).map(([value, label]) => (
                            <option key={value} value={value}>{label}</option>
                          ))}
                        </Select>
                      </Field>
                      <IncidentReferenceField defaultValue={incidentReference} />
                      <div className="space-y-3 lg:min-w-52">
                        <label className="flex items-start gap-2 text-[11px] leading-4 text-muted">
                          <input name="confirmed" type="checkbox" required className="mt-0.5" />
                          <span>{member.active ? '다음 요청부터 즉시 차단' : '본인 확인 및 복구 근거 확인'}</span>
                        </label>
                        <Button variant={member.active ? 'danger' : 'secondary'} size="sm" disabled={pending} className="w-full">
                          {pending ? '처리 중…' : member.active ? '이 계정 중지' : '이 계정 복구'}
                        </Button>
                        {sessionResponseReady && member.active ? <Button type="submit" value="block-sessions" variant="secondary" size="sm" disabled={pending} className="w-full">기존 세션만 차단</Button> : null}
                        <p className="text-[11px] leading-5 text-muted">기기에 저장된 자료는 회수하지 않습니다. 세션만 차단하면 새 로그인은 허용됩니다.</p>
                      </div>
                    </form>
                  </details>
                ))}
              </div>
            </div>
            {sessionResponseReady ? <IncidentHistory key={`${target.company.id}:${incidentReference}:${notice?.text ?? ''}`} target={target} incidentReference={incidentReference} /> : null}
          </div>
        ) : searched && !notice ? (
          <div className="border-t border-line px-5 py-8 text-center text-[13px] text-muted">일치하는 회사를 찾지 못했습니다.</div>
        ) : null}
      </div>
    </section>
  );
}
