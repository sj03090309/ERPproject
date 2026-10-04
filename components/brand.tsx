import Image from 'next/image';
// 화면용 256px 축소본(원본 public/brand/moarc-profile.png 은 1254px · 800KB 라 화면 표시에는 쓰지 않는다).
import mark from '@/public/brand/moarc-mark.png';
import { BRAND } from '@/lib/brand';

/** Serve the immutable asset directly; the service deployment has no image optimizer route. */
export function BrandMark({ hero = false }: { hero?: boolean }) {
  return <Image src={mark} unoptimized alt="" aria-hidden="true" width={hero ? 84 : 44} height={hero ? 84 : 44} sizes={hero ? '84px' : '44px'} loading="eager" className={hero ? 'auth-emblem' : 'brand-mark'} />;
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return <span className="brand">
    <BrandMark />
    <span className="brand-name">{BRAND.name}{!compact ? <span className="brand-caption">{BRAND.description}</span> : null}</span>
  </span>;
}
