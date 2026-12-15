const routes = new Set(['/dashboard', '/inventory', '/partners', '/items', '/tax-invoices', '/evidence', '/deliveries', '/financing', '/collections', '/orders', '/audit', '/settings', '/imports', '/inbox', '/platform-admin']);

/** Accept only known local screens; never redirect to a supplied origin or API. */
export function safeReturnPath(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 600 || !input.startsWith('/') || input.startsWith('//') || /[\\\u0000-\u0020]/.test(input)) return null;
  let url: URL;
  try { url = new URL(input, 'https://moarc.invalid'); } catch { return null; }
  if (url.origin !== 'https://moarc.invalid' || !routes.has(url.pathname)) return null;
  const query = new URLSearchParams();
  if (url.pathname === '/deliveries') {
    const confirmation = url.searchParams.get('confirmation');
    if (confirmation && ['pending', 'confirmed', 'disputed'].includes(confirmation)) query.set('confirmation', confirmation);
    for (const key of ['from', 'to']) { const value = url.searchParams.get(key); if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) query.set(key, value); }
  }
  return `${url.pathname}${query.size ? `?${query}` : ''}`;
}
