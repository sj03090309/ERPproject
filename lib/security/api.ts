'use client';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { operationSchemas, type Operation } from './workspace';
import { isDemoPath } from '../demo/ids';
export const WORKSPACE_CHANGED = 'napum-workspace-changed';
const messages: Record<string, string> = {
  GATEWAY_UNAVAILABLE: '서버에 연결하지 못했어요. 이 기기에 저장한 내용은 그대로 있어요. 잠시 뒤 다시 시도해 주세요.',
  UNAUTHENTICATED: '로그인 시간이 끝났어요. 다시 로그인해 주세요.',
  CONFLICT: '이미 처리했거나 다른 내용으로 등록된 거래예요. 새로고침해 주세요.',
  FORBIDDEN: '이 일을 할 권한이 없어요.',
  INVALID_REQUEST: '입력한 내용을 다시 확인해 주세요.',
  mfa_required: '인증 앱 확인이 필요해요. 다시 로그인해 주세요.',
  inactive_or_unprovisioned: '회사 자료를 볼 권한이 없어요. 관리자에게 물어봐 주세요.',
  counterparty_not_verified: '상대 회사가 아직 모아크에 가입하지 않았어요. 내용은 이 기기에 저장해 두었어요.',
  already_superseded: '이미 고친 거래예요. 가장 최근 기록을 확인해 주세요.',
  admin_required: '관리자만 할 수 있어요.',
  RATE_LIMITED: '요청이 너무 많아요. 1분 뒤에 다시 시도해 주세요.',
};
function announce(operation: Operation) {
  if (operation !== 'record' && operation !== 'decide') return;
  window.dispatchEvent(new Event(WORKSPACE_CHANGED));
  try {
    const channel = new BroadcastChannel(WORKSPACE_CHANGED);
    channel.postMessage('changed');
    channel.close();
  } catch { /* Automatic refresh remains available in restricted browsers. */ }
}
export async function workspaceRequest<T>(operation: Operation, input: unknown = {}): Promise<T> {
  const payload = operationSchemas[operation].parse(input);
  // 체험 모드(/demo)는 로그인도 서버 호출도 없이 메모리 자료만 쓴다. 판정은 주소로만 해서 실제 화면에 섞이지 않는다.
  if (typeof window !== 'undefined' && isDemoPath(window.location.pathname)) {
    const { demoRequest } = await import('../demo/server');
    const result = await demoRequest(operation, payload);
    announce(operation);
    return result as T;
  }
  const {data:session,error}=await createSupabaseBrowserClient().auth.getSession();
  if(error || !session.session)throw new Error(messages.UNAUTHENTICATED);
  const response=await fetch('/api/workspace',{method:'POST',cache:'no-store',signal:AbortSignal.timeout(20_000),
    headers:{'Content-Type':'application/json',Authorization:`Bearer ${session.session.access_token}`},
    body:JSON.stringify({operation,payload})}).catch(() => { throw new Error(messages.GATEWAY_UNAVAILABLE); });
  const data=await response.json().catch(() => { throw new Error(messages.GATEWAY_UNAVAILABLE); });
  if (data && typeof data === 'object' && !Array.isArray(data) && typeof data.error === 'string') {
    throw new Error(messages[data.error] ?? '처리하지 못했어요. 다시 시도해 주세요.');
  }
  if(!response.ok)throw new Error(messages.GATEWAY_UNAVAILABLE);
  announce(operation);
  return data as T;
}
