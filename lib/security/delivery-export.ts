import { confirmationOf } from './analytics.ts';
import type { Decision, LedgerEvent } from './workspace.ts';

const STATUS_LABEL = { pending: '확인 대기', confirmed: '확인 완료', disputed: '이의 제기' } as const;
const REASON_LABEL: Record<string, string> = {
  accepted: '거래 사실 확인', amount: '금액 이의', date: '날짜 이의', not_received: '미수령', other: '기타 이의',
};
const CHANGE_LABEL = { initial: '최초', correction: '정정', cancellation: '취소' } as const;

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
    ['거래번호', '구분', '공급기업 사업자번호', '구매기업 사업자번호', '금액(원)', '납품일', '지급예정일', '기록 종류', '확인 상태', '확인 사유', '확인 시각', '원본 수'],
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
