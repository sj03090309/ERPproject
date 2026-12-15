/** 체험 모드의 고정 식별값. 모두 가짜이며 서버에는 없다. */
export const DEMO_SUPPLIER = { id: '11111111-1111-4111-8111-111111111111', number: '1234567891', name: '(주)한빛정밀' } as const;
export const DEMO_BUYER = { id: '22222222-2222-4222-8222-222222222222', number: '9992223331', name: '대성모빌리티(주)' } as const;
export const DEMO_USER = '33333333-3333-4333-8333-333333333333';
export const DEMO_NAMESPACE = `${DEMO_SUPPLIER.id}:${DEMO_USER}`;

export function isDemoPath(pathname: string): boolean {
  return pathname === '/demo' || pathname.startsWith('/demo/');
}
