'use client';

import { useId, useState, type ReactNode } from 'react';

/**
 * 설명은 처음부터 펼쳐 두지 않는다. 제목 옆 '?' 를 눌렀을 때만 보인다.
 * 보조기기에는 버튼 이름("○○ 설명 보기")과 펼친 상태가 그대로 전달된다.
 */
export function TitleWithHelp({
  title,
  help,
  as: Tag = 'h2',
  titleClassName,
  id,
}: {
  title: string;
  help?: ReactNode;
  as?: 'h1' | 'h2' | 'h3';
  titleClassName?: string;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  if (!help) return <Tag id={id} className={titleClassName}>{title}</Tag>;
  return (
    <div className="help-title">
      <div className="help-title-row">
        <Tag id={id} className={titleClassName}>{title}</Tag>
        <HelpToggle open={open} onToggle={() => setOpen(!open)} controls={panelId} label={`${title} 설명`} />
      </div>
      <div id={panelId} hidden={!open} className="help-panel">{help}</div>
    </div>
  );
}

function HelpToggle({ open, onToggle, controls, label }: { open: boolean; onToggle: () => void; controls: string; label: string }) {
  return (
    <button type="button" className="help-toggle" aria-expanded={open} aria-controls={controls} aria-label={`${label} ${open ? '닫기' : '보기'}`} title={open ? '설명 닫기' : '설명 보기'} onClick={onToggle}>
      <span aria-hidden="true">{open ? '×' : '?'}</span>
    </button>
  );
}

/** 제목이 없는 곳의 부가 설명. '설명 보기'를 눌렀을 때만 펼친다. */
export function HelpNote({ children, label = '설명 보기' }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div className="help-note">
      <button type="button" className="help-note-toggle" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        <span className="help-note-icon" aria-hidden="true">{open ? '×' : '?'}</span>{open ? '설명 닫기' : label}
      </button>
      <div id={panelId} hidden={!open} className="help-panel">{children}</div>
    </div>
  );
}
