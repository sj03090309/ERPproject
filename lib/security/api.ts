'use client';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { operationSchemas, type Operation } from './workspace';
export const WORKSPACE_CHANGED = 'napum-workspace-changed';
const messages: Record<string, string> = {
  GATEWAY_UNAVAILABLE: '보안 검증 서비스에 연결하지 못했습니다. 기기에 저장한 자료를 유지하고 잠시 후 재시도해 주세요.',
  UNAUTHENTICATED: '로그인이 만료되었습니다. 다시 로그인해 주세요.',
  CONFLICT: '이미 처리되었거나 다른 내용으로 등록된 기록입니다. 새로고침해 주세요.',
  FORBIDDEN: '해당 작업에 대한 권한이 없습니다.',
  INVALID_REQUEST: '입력값이 올바르지 않거나 요청을 처리하지 못했습니다.',
  mfa_required: '추가 인증이 필요합니다. 다시 로그인해 주세요.',
  inactive_or_unprovisioned: '기업 접근권한이 없습니다. 관리자에게 문의해 주세요.',
  counterparty_not_verified: '상대 기업의 등록·진위확인이 필요합니다. 상세정보는 이 기기에 저장되었습니다.',
  already_superseded: '정정된 거래입니다. 최신 기록을 확인해 주세요.',
  admin_required: '관리자만 할 수 있는 작업입니다.',
  RATE_LIMITED: '요청이 너무 많습니다. 1분 후 다시 시도해 주세요.',
};
export async function workspaceRequest<T>(operation: Operation, input: unknown = {}): Promise<T> {
  const payload = operationSchemas[operation].parse(input);
  const {data:session,error}=await createSupabaseBrowserClient().auth.getSession();
  if(error || !session.session)throw new Error(messages.UNAUTHENTICATED);
  const response=await fetch('/api/workspace',{method:'POST',cache:'no-store',signal:AbortSignal.timeout(20_000),
    headers:{'Content-Type':'application/json',Authorization:`Bearer ${session.session.access_token}`},
    body:JSON.stringify({operation,payload})}).catch(() => { throw new Error(messages.GATEWAY_UNAVAILABLE); });
  const data=await response.json().catch(() => { throw new Error(messages.GATEWAY_UNAVAILABLE); });
  if (data && typeof data === 'object' && !Array.isArray(data) && typeof data.error === 'string') {
    throw new Error(messages[data.error] ?? '요청을 완료하지 못했습니다.');
  }
  if(!response.ok)throw new Error(messages.GATEWAY_UNAVAILABLE);
  if (operation === 'record' || operation === 'decide') {
    window.dispatchEvent(new Event(WORKSPACE_CHANGED));
    try {
      const channel = new BroadcastChannel(WORKSPACE_CHANGED);
      channel.postMessage('changed');
      channel.close();
    } catch { /* Automatic refresh remains available in restricted browsers. */ }
  }
  return data as T;
}
