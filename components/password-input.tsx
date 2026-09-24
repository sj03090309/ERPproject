'use client';

import { useState, type InputHTMLAttributes } from 'react';
import { Input } from './ui';

export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [visible, setVisible] = useState(false);
  return <span className="relative block">
    <Input {...props} type={visible ? 'text' : 'password'} className={`pr-16 ${props.className ?? ''}`} />
    <button type="button" aria-label={visible ? '비밀번호 숨기기' : '비밀번호 보기'} aria-pressed={visible}
      onClick={() => setVisible(value => !value)} className="absolute inset-y-0 right-1 min-w-14 rounded-lg px-2 text-[12px] font-medium text-muted hover:text-accent focus-visible:outline-2 focus-visible:outline-accent">{visible ? '숨기기' : '보기'}</button>
  </span>;
}
