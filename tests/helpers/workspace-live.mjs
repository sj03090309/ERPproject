import { expect } from '@playwright/test';

export async function checkWorkspaceLive(page, appBase, engine, confirmFromBuyer) {
  await page.goto(`${appBase}/dashboard`);
  const figure = label => page.getByLabel('거래 요약').locator('div').filter({ hasText: label }).locator('dd');
  const alerts = page.locator('#main-content').getByRole('alert');
  await expect(figure('확인 완료')).toHaveText('1건');
  await confirmFromBuyer();
  // 다른 회사·기기에서 확인한 결과가 화면 이동이나 새로고침 없이 열린 홈에 들어온다.
  await expect(figure('확인 완료')).toHaveText('2건', { timeout: 40_000 });
  await expect(figure('확인 기다리는 중')).toHaveText('0건');

  const failState = route => route.request().postDataJSON()?.operation === 'state'
    ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'GATEWAY_UNAVAILABLE' }) })
    : route.continue();
  await page.route('**/api/workspace', failState);
  try {
    await page.getByRole('button', { name: '현황 새로고침', exact: true }).click();
    await expect(alerts).toContainText('마지막으로 불러온 내용을 보여 드려요');
    await expect(page.getByText('새 내용을 못 불러왔어요')).toBeVisible();
    await expect(figure('확인 완료')).toHaveText('2건');
  } finally { await page.unroute('**/api/workspace', failState); }
  await page.getByRole('button', { name: '현황 새로고침', exact: true }).click();
  await expect(alerts).toHaveCount(0);
  await expect(page.getByText('자동으로 새로고침 중')).toBeVisible();
  const lastReadAt = await page.locator('.live-status time').getAttribute('datetime');
  await page.context().setOffline(true);
  try {
    await expect(page.getByText('인터넷 연결이 끊겼어요')).toBeVisible();
    await expect(figure('확인 완료')).toHaveText('2건');
  } finally { await page.context().setOffline(false); }
  await expect(page.getByText('자동으로 새로고침 중')).toBeVisible();
  await expect(page.locator('.live-status time')).not.toHaveAttribute('datetime', lastReadAt);
  await expect(page.getByRole('button', { name: '현황 새로고침', exact: true })).toBeEnabled();
  console.log(`Live workspace passed (${engine}): real buyer confirmation reached the open home, stale/error and offline recovery verified.`);
}
