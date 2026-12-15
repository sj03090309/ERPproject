/** '장부' 메뉴 아래의 화면. 사이드바·하단 탭은 이 경로들에서도 '장부'를 선택된 메뉴로 표시한다. */
export const LEDGER_PATHS = ['/items', '/partners', '/evidence', '/tax-invoices', '/imports', '/collections', '/orders'];

export const PAGE_TITLE: Record<string, string> = {
  inbox: '알림',
  imports: '장부',
  items: '장부',
  partners: '장부',
  inventory: '장부',
  collections: '장부',
  orders: '장부',
  deliveries: '거래 확인',
  'tax-invoices': '장부',
  evidence: '장부',
  financing: '제출 서류',
  audit: '이용 기록',
};

export const LEDGER_TABS = [
  { href: '/inventory', label: '거래', match: ['/imports'] },
  { href: '/items', label: '품목' },
  { href: '/partners', label: '거래처' },
  { href: '/evidence', label: '서류', match: ['/tax-invoices'] },
  { href: '/collections', label: '수금' },
  { href: '/orders', label: '발주' },
];
