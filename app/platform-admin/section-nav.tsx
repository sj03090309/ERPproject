'use client';

import { useEffect, useRef, useState } from 'react';

const SECTIONS = [
  { id: 'overview', label: '개요', icon: 'M4 13h6V4H4v9Zm0 7h6v-4H4v4Zm10 0h6v-9h-6v9Zm0-16v4h6V4h-6Z' },
  { id: 'usage', label: '사용 현황', icon: 'M4 20V10m6 10V4m6 16v-7m4 7H2' },
  { id: 'members', label: '회원', icon: 'M20 21v-2a4 4 0 0 0-3-3.87M4 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8' },
  { id: 'incident-response', label: '사고 대응', icon: 'M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Zm0 6v4m0 3h.01' },
  { id: 'service-health', label: '서비스 상태', icon: 'M3 12h4l3-8 4 16 3-8h4' },
  { id: 'security-health', label: '기록 무결성', icon: 'M9 12l2 2 4-4M7 3h10l4 4v10l-4 4H7l-4-4V7l4-4Z' },
  { id: 'administrators', label: '운영자 권한', icon: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8m13 10v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8' },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

/**
 * 같은 화면 안의 구역 이동. 넓은 화면은 왼쪽 메뉴(sidebar), 좁은 화면은 위에 붙는 막대(bar)로 그린다.
 * 둘은 화면 크기에 따라 하나만 보이며, 보이지 않는 쪽은 display:none 이라 접근성 트리에서도 빠진다.
 */
export function AdminSectionNav({ variant }: { variant: 'sidebar' | 'bar' }) {
  const [active, setActive] = useState<SectionId>(SECTIONS[0].id);
  const navRef = useRef<HTMLElement>(null);
  const requestedSection = useRef<SectionId | null>(null);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    let frame = 0;

    function update() {
      frame = 0;
      if (!nav || !nav.offsetParent) return;
      // The bar sticks to the top and covers content; the sidebar sits beside it.
      const boundary = variant === 'bar' ? nav.getBoundingClientRect().bottom + 20 : 96;
      const sections = SECTIONS.flatMap(({ id }) => {
        const element = document.getElementById(id);
        return element ? [{ id, top: element.getBoundingClientRect().top }] : [];
      });
      if (!sections.length) return;
      const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      const requested = sections.find(({ id }) => id === requestedSection.current);
      // A short section near the end cannot always reach the sticky navigation.
      // Keep the clicked destination selected until the user scrolls away.
      if (requested && (Math.abs(requested.top - boundary) <= 2 || (atBottom && requested.top >= boundary - 2) || (variant === 'sidebar' && requested.top >= 0 && requested.top <= boundary))) {
        setActive(requested.id);
        return;
      }
      requestedSection.current = null;
      let next: SectionId = sections[0].id;
      for (const section of sections) {
        if (section.top <= boundary + 2) next = section.id;
      }
      if (atBottom) next = sections.at(-1)!.id;
      setActive((current) => current === next ? current : next);
    }

    function scheduleUpdate() {
      if (!frame) frame = requestAnimationFrame(update);
    }

    function syncHash() {
      const destination = SECTIONS.find(({ id }) => `#${id}` === window.location.hash);
      requestedSection.current = destination?.id ?? null;
      if (destination) setActive(destination.id);
      scheduleUpdate();
    }

    // One passive listener, one measurement per frame, and no customer data here.
    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate);
    window.addEventListener('hashchange', syncHash);
    const observer = new ResizeObserver(scheduleUpdate);
    observer.observe(nav);
    if (nav.parentElement) observer.observe(nav.parentElement);
    syncHash();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      window.removeEventListener('hashchange', syncHash);
    };
  }, [variant]);

  return (
    <nav ref={navRef} aria-label="운영 작업 바로가기" className={`admin-section-nav admin-section-nav--${variant}`}>
      {SECTIONS.map(({ id, label, icon }) => (
        <a
          key={id}
          href={`#${id}`}
          aria-current={active === id ? 'location' : undefined}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            requestedSection.current = id;
            setActive(id);
          }}
        >
          {variant === 'sidebar' ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icon} /></svg>
          ) : null}
          <span>{label}</span>
        </a>
      ))}
    </nav>
  );
}
