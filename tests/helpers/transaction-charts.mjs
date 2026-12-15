import { expect } from '@playwright/test';

// Uses the real gateway records created by browser-flow: one confirmed delivery,
// one pending correction. No customer/production data or analytics service.
export async function checkTransactionCharts(page, appBase, engine) {
  await page.goto(`${appBase}/dashboard`);
  const trend = page.getByRole('region', { name: '월별 납품', exact: true });
  const figure = label => page.getByLabel('거래 요약').locator('div').filter({ hasText: label }).locator('dd');
  // 고를 것 없이 최근 6개월 금액만 보여 준다. 각 막대는 그달 거래 목록으로 가는 링크다.
  await expect(trend.getByRole('link')).toHaveCount(6);
  await expect(trend.getByRole('button')).toHaveCount(0);
  await expect(figure('확인 완료')).toHaveText('1건');
  await expect(figure('확인 기다리는 중')).toHaveText('1건');
  await page.screenshot({ path: `/tmp/erp-charts-${engine}-desktop.png`, fullPage: true });

  // 상태 칩: 개수가 보이고, 누르면 그 상태만 보인다. 공급기업에는 확인 버튼이 없다.
  await page.goto(`${appBase}/deliveries`);
  const chips = page.getByRole('navigation', { name: '확인 상태로 보기' });
  const rows = page.getByRole('list', { name: '거래 목록' }).locator(':scope > li');
  await expect(chips.getByRole('link', { name: /^확인 완료/ })).toContainText('1');
  await chips.getByRole('link', { name: /^확인 전/ }).focus();
  await page.keyboard.press('Enter');
  await page.waitForURL('**/deliveries?confirmation=pending');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('1,200.1234원');
  await expect(page.getByRole('button', { name: '맞아요', exact: true })).toHaveCount(0);
  await expect(page.getByRole('group', { name: '한 번에 확인' })).toHaveCount(0);
  await chips.getByRole('link', { name: /^전체/ }).click();
  await expect(rows).toHaveCount(2);

  // 홈 막대 → 그달 거래만. 기간 안내와 '모든 날짜 보기'가 함께 보인다.
  await page.goto(`${appBase}/dashboard`);
  await trend.getByRole('link').last().click();
  await page.waitForURL(url => url.pathname === '/deliveries' && url.searchParams.has('from') && url.searchParams.has('to'));
  await expect(rows).toHaveCount(2);
  await expect(page.getByRole('status').filter({ hasText: '납품만 보는 중' })).toBeVisible();
  await page.getByRole('link', { name: '모든 날짜 보기', exact: true }).click();
  await page.waitForURL(url => url.pathname === '/deliveries' && !url.searchParams.has('from'));
  await page.waitForLoadState('networkidle');

  // 제출 서류: 고른 건수·합계가 아래에 보이고, 아무것도 고르지 않으면 버튼이 꺼진다.
  await page.goto(`${appBase}/financing`);
  const ready = page.getByRole('list', { name: '낼 수 있는 거래' });
  await ready.waitFor();
  const make = page.getByRole('button', { name: '제출 서류 만들기', exact: true });
  await expect(make).toBeDisabled();
  await ready.getByRole('checkbox').first().check();
  await expect(page.locator('.action-bar-note')).toContainText('1건');
  await expect(make).toBeEnabled();
  await ready.getByRole('checkbox').first().uncheck();
  await expect(make).toBeDisabled();
  await expect(page.getByRole('list', { name: '아직 낼 수 없는 거래' }).locator(':scope > li')).toHaveCount(1);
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
    await expect(page.getByText(/최근 거래 1,000건만 보고 있어요/)).toBeVisible();
    await expect(trend.getByText(/최근 거래 1,000건 안에서만 셌어요/)).toBeVisible();
    // 거래 확인: '이전 거래 더 보기'는 실제 게이트웨이·DB(0064 history)로 가고, 더 오래된 거래가 없으면 끝났다고 알린다.
    await page.goto(`${appBase}/deliveries`);
    await expect(page.getByText(/최근 거래 1,000건만 먼저 보여 드려요/)).toBeVisible();
    const history = page.waitForResponse(response => response.url().endsWith('/api/workspace') && response.request().postDataJSON()?.operation === 'history');
    await page.getByRole('button', { name: '이전 거래 500건 더 보기', exact: true }).click();
    expect((await history).status()).toBe(200);
    await expect(page.getByText('가장 오래된 거래까지 모두 불러왔어요.', { exact: true })).toBeVisible();
    // 엑셀용 목록 내려받기는 이용 기록(client.reported · deliveries.exported)을 먼저 남긴 뒤 파일을 준다.
    const exported = page.waitForResponse(response => response.url().endsWith('/api/workspace') && response.request().postDataJSON()?.payload?.action === 'deliveries.exported');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: '엑셀용 목록 내려받기', exact: true }).click();
    expect((await exported).status()).toBe(200);
    expect((await download).suggestedFilename().normalize('NFC')).toMatch(/^거래목록-\d{4}-\d{2}-\d{2}\.csv$/);
    await page.goto(`${appBase}/dashboard`);
    empty = true;
    await page.reload();
    await expect(page.getByRole('heading', { name: '지금 처리할 일이 없어요', exact: true })).toBeVisible();
    await expect(page.getByText('아직 거래가 없어요', { exact: true })).toBeVisible();
    await expect(trend).toHaveCount(0);
    await expect(figure('확인 완료')).toHaveText('0건');
  } finally { await page.unroute('**/api/workspace', fixture); }
  console.log(`Transaction charts passed (${engine}): exact correction totals, status chips, keyboard drilldown, month drilldown, submission selection, empty/truncated states.`);
}
