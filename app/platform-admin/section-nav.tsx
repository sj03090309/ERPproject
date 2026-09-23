'use client';

import { useEffect, useRef, useState } from 'react';

const SECTIONS = [
  { id: 'incident-response', label: '사고 대응' },
  { id: 'service-health', label: '서비스 상태' },
  { id: 'security-health', label: '기록 무결성' },
  { id: 'administrators', label: '운영자 권한' },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

export function AdminSectionNav() {
  const [active, setActive] = useState<SectionId>(SECTIONS[0].id);
  const navRef = useRef<HTMLElement>(null);
  const requestedSection = useRef<SectionId | null>(null);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    let frame = 0;

    function update() {
      frame = 0;
      if (!nav) return;
      const boundary = nav.getBoundingClientRect().height + 20;
      const sections = SECTIONS.flatMap(({ id }) => {
        const element = document.getElementById(id);
        return element ? [{ id, top: element.getBoundingClientRect().top }] : [];
      });
      if (!sections.length) return;
      const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      const requested = sections.find(({ id }) => id === requestedSection.current);
      // A short section near the end cannot always reach the sticky navigation.
      // Keep the clicked destination selected until the user scrolls away.
      if (requested && (Math.abs(requested.top - boundary) <= 2 || (atBottom && requested.top >= boundary - 2))) {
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
  }, []);

  return (
    <nav ref={navRef} aria-label="운영 작업 바로가기" className="admin-section-nav">
      {SECTIONS.map(({ id, label }) => (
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
          {label}
        </a>
      ))}
    </nav>
  );
}
