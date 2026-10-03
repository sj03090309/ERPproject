import { expect } from '@playwright/test';

// Uses the real gateway records created by browser-flow: one confirmed delivery,
// one pending correction. No customer/production data or analytics service.
export async function checkTransactionCharts(page, appBase, engine) {
  await page.goto(`${appBase}/dashboard`);
  const trend = page.getByRole('region', { name: '납품 추이', exact: true });
  const status = page.getByRole('region', { name: '거래 확인 현황', exact: true });
  await expect(trend.getByRole('link')).toHaveCount(8);
  await expect(status.getByRole('link', { name: /확인 완료/ })).toContainText('1건');
  await expect(status.getByRole('link', { name: /확인 대기/ })).toContainText('1건');
  await trend.getByRole('button', { name: '월별', exact: true }).click();
  await expect(trend.getByRole('link')).toHaveCount(6);
  await trend.getByRole('button', { name: '건수', exact: true }).click();
  await expect(trend.getByRole('button', { name: '건수', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(trend.getByRole('button', { name: '금액', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(trend.getByRole('link').last()).toContainText('2건');
  // Let the native button press finish before judging the visual selection.
  await trend.getByRole('heading').hover();
  await expect(trend.getByRole('button', { name: '건수', exact: true })).toHaveCSS('background-color', 'rgb(231, 241, 238)');
  await page.screenshot({ path: `/tmp/erp-charts-${engine}-desktop.png`, fullPage: true });
  await status.getByRole('link', { name: /확인 대기/ }).focus();
  await page.keyboard.press('Enter');
  await page.waitForURL('**/deliveries?confirmation=pending');
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(1);
  await expect(page.getByRole('cell', { name: /1,200/ })).toBeVisible();
  await expect(page.getByRole('button', { name: '기록', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: '필터 해제', exact: true }).click();
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(2);
  await page.goto(`${appBase}/dashboard`);
  await trend.getByRole('link').last().click();
  await page.waitForURL(url => url.pathname === '/deliveries' && url.searchParams.has('from') && url.searchParams.has('to'));
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(2);
  await expect(page.getByRole('status').filter({ hasText: '납품일' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.goto(`${appBase}/financing`);
  const due = page.getByRole('region', { name: '지급예정일별 등록 금액', exact: true });
  await due.getByRole('button', { name: '지급예정일별 등록 금액 설명 보기', exact: true }).click();
  await expect(due.getByText(/미수금·연체·실제 잔액을 뜻하지 않습니다/)).toBeVisible();
  await page.getByLabel(/제출 선택$/).filter({ visible: true }).first().waitFor();
  const selectable = page.locator('input[type="checkbox"]:enabled');
  await selectable.check();
  await due.getByRole('button', { name: /기준일 이전/ }).click();
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(0);
  await expect(page.getByText(/기존 제출 선택을 해제했습니다/)).toBeVisible();
  await expect(page.getByRole('button', { name: '제출 ZIP 내려받기', exact: true })).toBeDisabled();
  await due.getByRole('button', { name: '모든 기간 보기', exact: true }).click();
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(2);
  await expect(selectable).not.toBeChecked();
  await page.screenshot({ path: `/tmp/erp-charts-${engine}-due.png`, fullPage: true });

  // Limited/empty responses must be explained, never replaced by demo values.
  let empty = false;
  const fixture = async route => {
    if (route.request().postDataJSON()?.operation !== 'state') return route.continue();
    const response = await route.fetch();
    const state = await response.json();
    await route.fulfill({ response, json: empty ? { events: [], decisions: [] } : { ...state, truncated: true } });
  };
  await page.route('**/api/workspace', fixture);
  try {
    await page.goto(`${appBase}/dashboard`);
    await expect(trend.getByText(/최근 1,000건 조회 결과 안에서 집계/)).toBeVisible();
    await expect(status.getByText(/전체 실적 아님/)).toBeVisible();
    empty = true;
    await page.reload();
    await expect(page.getByText('지금 처리할 일이 없습니다')).toBeVisible();
    await expect(trend.getByText('이 기간에 등록된 납품 거래가 없습니다.')).toBeVisible();
    await expect(status.getByText('집계할 거래가 없습니다.')).toBeVisible();
    await expect(status.getByRole('link', { name: /확인 완료/ })).toContainText('0건');
  } finally { await page.unroute('**/api/workspace', fixture); }
  console.log(`Transaction charts passed (${engine}): exact correction totals, company permissions, keyboard drilldown, date/status filters, cleared hidden selections, empty/truncated states.`);
}
