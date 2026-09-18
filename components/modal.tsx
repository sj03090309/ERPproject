'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/**
 * 네이티브 <dialog> 기반 모달.
 * 포커스 트랩·Esc 닫기·배경 클릭 차단을 브라우저가 처리하므로 직접 구현하지 않는다.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;

    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      // Esc 로 닫아도 부모 상태가 따라가야 한다
      onClose={onClose}
      onClick={(event) => {
        // 배경(dialog 자신)을 눌렀을 때만 닫는다. 내용 클릭은 통과시킨다.
        if (event.target === ref.current) onClose();
      }}
      // m-auto 가 필요하다: Tailwind preflight 가 모든 요소의 margin 을 0 으로 만들어
      // <dialog> 의 기본 중앙 정렬(margin:auto)을 지워 버린다.
      className="m-auto w-[min(30rem,calc(100vw-2rem))] max-h-[calc(100vh-4rem)] overflow-y-auto rounded-lg border border-line bg-surface p-0 text-[14px] text-foreground backdrop:bg-black/40"
    >
      <div className="border-b border-line px-5 py-4">
        <h2 className="font-semibold">{title}</h2>
        {description ? <p className="mt-1 text-[13px] text-muted">{description}</p> : null}
      </div>
      <div className="px-5 py-4">{children}</div>
    </dialog>
  );
}
