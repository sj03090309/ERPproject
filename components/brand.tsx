import Image from 'next/image';
import profile from '@/public/brand/moarc-profile.png';
import { BRAND } from '@/lib/brand';

/** Serve the immutable asset directly; the service deployment has no image optimizer route. */
export function BrandMark({ hero = false }: { hero?: boolean }) {
  return <Image src={profile} unoptimized alt="" aria-hidden="true" width={hero ? 176 : 48} height={hero ? 176 : 48} sizes={hero ? '176px' : '48px'} loading="eager" className={hero ? 'auth-emblem' : 'brand-mark'} />;
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return <span className="brand">
    <BrandMark />
    <span className="brand-name">{BRAND.name}{!compact ? <span className="brand-caption">{BRAND.description}</span> : null}</span>
  </span>;
}
