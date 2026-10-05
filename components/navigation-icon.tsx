const paths: Record<string, string> = {
  dashboard: 'M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z',
  inventory: 'M4 7h16M7 4 4 7l3 3m10 4 3 3-3 3M4 17h16',
  partners: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M15 3.13a4 4 0 0 1 0 7.75M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  items: 'm12 3 9 5-9 5-9-5 9-5ZM3 8v9l9 5 9-5V8M12 13v9',
  'tax-invoices': 'M6 3h9l4 4v14H5V3Zm8 0v5h5M8 12h8m-8 4h6',
  evidence: 'M3 7h7l2-3h8a1 1 0 0 1 1 1v14H3V7Zm7 6 2 2 4-4',
  inbox: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4',
  deliveries: 'm5 12 4 4L19 6M4 21h16',
  financing: 'M12 16V3m-5 5 5-5 5 5M4 14v7h16v-7',
  audit: 'M4 4h16v17H4V4Zm4 5h8m-8 4h8m-8 4h5',
  settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2',
  menu: 'M4 6h16M4 12h16M4 18h16',
  ledger: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4Zm0 13a3 3 0 0 1 3-3h11M9 8h6',
  plus: 'M12 5v14M5 12h14',
};

export function NavigationIcon({ name }: { name: string }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="size-5 shrink-0" aria-hidden><path d={paths[name] ?? paths.dashboard} /></svg>;
}
