import { expect } from '@playwright/test';

export async function checkWorkspaceLive(page, appBase, engine, confirmFromBuyer) {
  await page.goto(`${appBase}/dashboard`);
  const status = page.getByRole('region', { name: '거래 확인 현황', exact: true });
  const trend = page.getByRole('region', { name: '납품 추이', exact: true });
  const alerts = page.locator('#main-content').getByRole('alert');
  await expect(status.getByRole('link', { name: /확인 완료/ })).toContainText('1건');
  await trend.getByRole('button', { name: '월별', exact: true }).click();
  await trend.getByRole('button', { name: '건수', exact: true }).click();
  await confirmFromBuyer();
  await expect(status.getByRole('link', { name: /확인 완료/ })).toContainText('2건', { timeout: 40_000 });
  await expect(status.getByRole('link', { name: /확인 대기/ })).toContainText('0건');
  await expect(trend.getByRole('button', { name: '월별', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(trend.getByRole('button', { name: '건수', exact: true })).toHaveAttribute('aria-pressed', 'true');

  const failState = route => route.request().postDataJSON()?.operation === 'state'
    ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'GATEWAY_UNAVAILABLE' }) })
    : route.continue();
  await page.route('**/api/workspace', failState);
  try {
    await page.getByRole('button', { name: '현황 새로고침', exact: true }).click();
    await expect(alerts).toContainText('이전 조회 결과');
    await expect(page.getByText('갱신 실패 · 다시 확인 필요')).toBeVisible();
    await expect(status.getByRole('link', { name: /확인 완료/ })).toContainText('2건');
  } finally { await page.unroute('**/api/workspace', failState); }
  await page.getByRole('button', { name: '현황 새로고침', exact: true }).click();
  await expect(alerts).toHaveCount(0);
  await expect(page.getByText('30초마다 자동 갱신')).toBeVisible();
  const lastReadAt = await page.locator('.live-status time').getAttribute('datetime');
  await page.context().setOffline(true);
  try {
    await expect(page.getByText('오프라인 · 갱신 대기')).toBeVisible();
    await expect(status.getByRole('link', { name: /확인 완료/ })).toContainText('2건');
  } finally { await page.context().setOffline(false); }
  await expect(page.getByText('30초마다 자동 갱신')).toBeVisible();
  await expect(page.locator('.live-status time')).not.toHaveAttribute('datetime', lastReadAt);
  await expect(page.getByRole('button', { name: '현황 새로고침', exact: true })).toBeEnabled();
  console.log(`Live workspace passed (${engine}): real buyer confirmation reached the open chart, chart controls preserved, stale/error and offline recovery verified.`);
}
