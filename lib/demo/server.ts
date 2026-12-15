/**
 * 체험 모드의 가짜 서버. 주소가 /demo 일 때만 workspaceRequest 가 이쪽을 부른다(lib/security/api.ts).
 * 자료는 이 탭의 메모리에만 있고 네트워크로 나가지 않는다. 실제 권한 판정을 흉내 내지 않으며 보안 경계가 아니다.
 */
import { sha256Hex } from '../crypto.ts';
import type { Decision, LedgerEvent, Operation, PublicRecord } from '../security/workspace.ts';
import { demoEvent } from './seed.ts';

let events: LedgerEvent[] = [];
let decisions: Decision[] = [];

export function resetDemoServer(next: { events: LedgerEvent[]; decisions: Decision[] }) {
  events = [...next.events];
  decisions = [...next.decisions];
}

export async function demoRequest(operation: Operation, payload: unknown): Promise<unknown> {
  if (operation === 'state') return { events: events.toSorted((a, b) => b.created_at.localeCompare(a.created_at)), decisions: [...decisions], truncated: false };
  if (operation === 'record') {
    const record = payload as PublicRecord;
    if (events.some(event => event.id === record.id)) return { ok: true };
    if (record.previousId && events.some(event => event.previous_id === record.previousId)) throw new Error('이미 고친 거래예요. 가장 최근 기록을 확인해 주세요.');
    const eventHash = await sha256Hex(new TextEncoder().encode(JSON.stringify(record)));
    events.push(demoEvent(record, new Date().toISOString(), eventHash));
    return { ok: true };
  }
  if (operation === 'decide') {
    const input = payload as { eventId: string; decision: Decision['decision']; reasonCode: string };
    if (!decisions.some(decision => decision.event_id === input.eventId)) {
      decisions.push({ event_id: input.eventId, decision: input.decision, reason_code: input.reasonCode, decided_at: new Date().toISOString(), actor_id: 'demo' });
    }
    return { ok: true };
  }
  if (operation === 'client_event') return { ok: true };
  if (operation === 'history') return { events: [], decisions: [], truncated: false };
  if (operation === 'audit' || operation === 'members') return [];
  throw new Error('체험 모드에서는 할 수 없는 일이에요.');
}
