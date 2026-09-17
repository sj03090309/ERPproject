import type { AuditAction } from '@/types/erp';

export const AUDIT_ACTION_LABEL: Record<AuditAction, string> = {
  'partner.verification_requested': '거래관계 확인 요청',
  'partner.verification_confirmed': '거래관계 확인 응답',
  'inventory.inbound_recorded': '입고 기록',
  'inventory.outbound_recorded': '출고(납품) 기록',
  'delivery.confirmation_requested': '납품 확인 요청',
  'delivery.confirmed': '납품 확인',
  'delivery.disputed': '납품 이의제기',
  'hash.registered': '증빙 해시 등록',
  'access.requested': '열람 요청',
  'access.approved': '열람 승인',
  'access.rejected': '열람 거부',
  'access.expired': '열람 권한 만료',
  'verification.succeeded': '해시 대조 성공',
  'verification.failed': '해시 대조 실패',
  'data.transmitted': '데이터 전달',
};

export const AUDIT_ACTION_TONE: Record<AuditAction, 'neutral' | 'ok' | 'warn' | 'danger' | 'accent'> = {
  'partner.verification_requested': 'warn',
  'partner.verification_confirmed': 'ok',
  'inventory.inbound_recorded': 'neutral',
  'inventory.outbound_recorded': 'neutral',
  'delivery.confirmation_requested': 'warn',
  'delivery.confirmed': 'ok',
  'delivery.disputed': 'danger',
  'hash.registered': 'accent',
  'access.requested': 'warn',
  'access.approved': 'ok',
  'access.rejected': 'danger',
  'access.expired': 'neutral',
  'verification.succeeded': 'ok',
  'verification.failed': 'danger',
  'data.transmitted': 'accent',
};
