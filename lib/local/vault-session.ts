import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import type { OpenVault } from './vault';
import { DEMO_NAMESPACE } from '../demo/ids';

/**
 * 열린 장부(복호화 키 포함)를 이 탭의 메모리에만 둔다.
 *
 * 장부 화면 하나가 아니라 여기에 두는 이유: 장부 메뉴(거래·품목·거래처·서류)와 홈·거래 확인을 오갈 때마다
 * 16자 넘는 비밀번호를 다시 넣게 하지 않기 위해서다(iOS 앱과 같은 동작). 어디에도 저장하지 않으므로
 * 새로 고침·탭 닫기면 사라진다.
 *
 * 잠금 규칙은 화면과 상관없이 여기서 지킨다.
 *   - 5분 동안 누르거나 입력하지 않으면 잠근다.
 *   - 탭이 숨겨지면 바로 잠근다. 단 파일 선택 창 때문에 숨겨진 경우(특히 Android)는 2분까지 기다린다.
 *   - 로그아웃·다른 계정 로그인이면 잠근다. 업무 화면을 벗어날 때는 VaultLockBoundary 가 잠근다.
 */

const IDLE_MS = 5 * 60 * 1000;
const FILE_PICKER_GRACE_MS = 2 * 60 * 1000;

let current: { namespace: string; vault: OpenVault } | null = null;
// 잠글 때마다 올린다. 진행 중이던 작업은 시작할 때의 값과 비교해 잠긴 뒤의 저장을 멈춘다.
let generation = 0;
let removeGuards: (() => void) | null = null;
const listeners = new Set<() => void>();

function emit() { for (const listener of listeners) listener(); }

export function subscribeVault(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** 이 장부 공간(회사:사용자)의 열린 장부. 다른 공간이면 열려 있어도 돌려주지 않는다. */
export function openVaultFor(namespace: string): OpenVault | null {
  return current?.namespace === namespace ? current.vault : null;
}

export function vaultGeneration() { return generation; }

export function lockVault() {
  generation++;
  removeGuards?.();
  removeGuards = null;
  if (current) { current = null; emit(); }
}

/** 장부를 열었거나 저장해서 새 판이 생겼을 때 부른다. 다른 공간의 장부가 열려 있었다면 먼저 잠근다. */
export function holdVault(namespace: string, userId: string, vault: OpenVault) {
  if (current && current.namespace !== namespace) lockVault();
  // 체험 장부는 가짜 자료라 자동으로 잠그지 않는다. 실제 로그인이 있는 브라우저에서 열어도 그 계정과 섞이지 않는다.
  if (!removeGuards && namespace !== DEMO_NAMESPACE) removeGuards = installGuards(userId);
  current = { namespace, vault };
  emit();
}

function installGuards(userId: string) {
  let idle: ReturnType<typeof setTimeout> | undefined;
  let hidden: ReturnType<typeof setTimeout> | undefined;
  let picking = false;
  const reset = () => { clearTimeout(idle); idle = setTimeout(lockVault, IDLE_MS); };
  const isFileInput = (target: EventTarget | null) => target instanceof HTMLInputElement && target.type === 'file';
  const pickStart = (event: Event) => { if (isFileInput(event.target)) picking = true; };
  const pickEnd = (event: Event) => { if (isFileInput(event.target)) picking = false; };
  const visibility = () => {
    clearTimeout(hidden);
    if (document.visibilityState === 'hidden') {
      if (picking) hidden = setTimeout(lockVault, FILE_PICKER_GRACE_MS);
      else lockVault();
    } else picking = false;
  };
  window.addEventListener('pointerdown', reset);
  window.addEventListener('keydown', reset);
  document.addEventListener('click', pickStart, true);
  document.addEventListener('change', pickEnd, true);
  document.addEventListener('cancel', pickEnd, true);
  document.addEventListener('visibilitychange', visibility);
  const { data } = createSupabaseBrowserClient().auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || (session && session.user.id !== userId)) lockVault();
  });
  reset();
  return () => {
    clearTimeout(idle);
    clearTimeout(hidden);
    data.subscription.unsubscribe();
    window.removeEventListener('pointerdown', reset);
    window.removeEventListener('keydown', reset);
    document.removeEventListener('click', pickStart, true);
    document.removeEventListener('change', pickEnd, true);
    document.removeEventListener('cancel', pickEnd, true);
    document.removeEventListener('visibilitychange', visibility);
  };
}
