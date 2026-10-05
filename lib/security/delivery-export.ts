import { BRAND } from '../brand.ts';
import { confirmationOf } from './analytics.ts';
import { formatRecordAmount, type Decision, type LedgerEvent } from './workspace.ts';

const STATUS_LABEL = { pending: '확인 전', confirmed: '확인 완료', disputed: '문제 있음' } as const;
const REASON_LABEL: Record<string, string> = {
  accepted: '맞아요', amount: '금액이 달라요', date: '날짜가 달라요', not_received: '물건을 받지 못했어요', other: '다른 문제가 있어요',
};
const CHANGE_LABEL = { initial: '처음', correction: '고침', cancellation: '취소' } as const;

/**
 * 표 프로그램에서 수식으로 실행되지 않도록 =,+,-,@ 와 제어문자로 시작하는 칸은 앞에 ' 를 붙인다.
 * 서버 값은 형식이 고정돼 있지만, 내보내기 파일은 다른 프로그램이 열기 때문에 항상 막는다.
 */
function csvCell(value: string | number): string {
  const text = String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** 거래 확인 화면에 보이는 목록을 엑셀에서 열 수 있는 CSV(UTF-8 BOM)로 만든다. 서버가 아는 최소정보만 담는다. */
export function deliveryListCsv(events: LedgerEvent[], decisions: Map<string, Decision>, companyId: string): string {
  const rows: (string | number)[][] = [
    ['거래번호', '구분', '공급 회사 사업자번호', '받은 회사 사업자번호', '금액(원)', '납품일', '결제일', '기록 종류', '확인 상태', '확인 결과', '확인 시각', '서류 수'],
    ...events.map(event => {
      const decision = decisions.get(event.id);
      return [
        event.id,
        event.supplier_id === companyId ? '매출' : '매입',
        event.supplier_number,
        event.buyer_number,
        event.amount,
        event.delivered_on,
        event.due_on,
        CHANGE_LABEL[event.reason_code],
        STATUS_LABEL[confirmationOf(decision)],
        decision ? REASON_LABEL[decision.reason_code] ?? decision.reason_code : '',
        decision?.decided_at ?? '',
        event.evidence_hashes.length,
      ];
    }),
  ];
  return `﻿${rows.map(row => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/**
 * 공급 회사가 메신저로 상대 회사에 보낼 '확인 요청' 문구. 알림 메일을 쓰지 않는 동안의 알림 수단이다.
 * 서버가 아는 최소정보(사업자번호·날짜·금액)와 확인 화면 주소만 담는다. iOS(DeliveriesView.swift)도 같은 문구를 만든다.
 */
export function confirmationRequestText(event: Pick<LedgerEvent, 'supplier_number' | 'amount' | 'delivered_on'>, supplierName: string, origin: string): string {
  const number = event.supplier_number.replace(/^(\d{3})(\d{2})(\d{5})$/, '$1-$2-$3');
  const [year, month, day] = event.delivered_on.split('-').map(Number);
  return [
    `[${BRAND.name}] ${supplierName}(${number})에서 보낸 납품 기록을 확인해 주세요.`,
    `${year}년 ${month}월 ${day}일 납품 · ${formatRecordAmount(event.amount)}`,
    `${origin}/deliveries?confirmation=pending`,
    '로그인한 뒤 ‘거래 확인’에서 맞는지 눌러 주세요.',
  ].join('\n');
}
