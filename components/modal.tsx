'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';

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
  const closeTimer = useRef<number | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;

    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }

    if (open) {
      if (!dialog.open) {
        dialog.dataset.state = 'opening';
        dialog.showModal();
        window.requestAnimationFrame(() => {
          if (dialog.open) dialog.dataset.state = 'open';
        });
      } else {
        // 닫힘 전환 중 다시 열렸다면 예약된 닫기를 취소하고 즉시 복구한다.
        dialog.dataset.state = 'open';
      }
      return;
    }

    if (!open && dialog.open) {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        dialog.close();
        return;
      }
      dialog.dataset.state = 'closing';
      closeTimer.current = window.setTimeout(() => {
        if (dialog.open) dialog.close();
        dialog.dataset.state = 'closed';
        closeTimer.current = null;
      }, 220);
    }

    return () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      // Esc 로 닫아도 부모 상태가 따라가야 한다
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (ref.current) ref.current.dataset.state = 'closed';
        if (open) onClose();
      }}
      onClick={(event) => {
        // 배경(dialog 자신)을 눌렀을 때만 닫는다. 내용 클릭은 통과시킨다.
        if (event.target === ref.current) onClose();
      }}
      // m-auto 가 필요하다: Tailwind preflight 가 모든 요소의 margin 을 0 으로 만들어
      // <dialog> 의 기본 중앙 정렬(margin:auto)을 지워 버린다.
      className="ui-dialog m-auto max-h-[calc(100dvh-2rem)] w-[min(30rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-line bg-surface p-0 text-[14px] text-foreground shadow-[var(--shadow-float)]"
    >
      <div className="border-b border-line px-5 py-4">
        <h2 id={titleId} className="font-semibold">{title}</h2>
        {description ? <p id={descriptionId} className="mt-1 text-[13px] text-muted">{description}</p> : null}
      </div>
      <div className="px-5 py-4">{children}</div>
    </dialog>
  );
}
