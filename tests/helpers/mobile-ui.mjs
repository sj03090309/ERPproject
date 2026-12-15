import assert from 'node:assert/strict';
import { devices, expect } from '@playwright/test';
import { isNavigationAbort, themeMotion } from './webkit.mjs';

const navName = '운영 작업 바로가기';

export async function checkAdminNavigation(page) {
  const nav = page.getByRole('navigation', { name: navName });
  const current = nav.locator('[aria-current="location"]');
  async function selected(label) {
    await expect(current).toHaveCount(1);
    await expect(current).toHaveText(label);
  }
  await nav.getByRole('link', { name: '서비스 상태', exact: true }).click();
  await selected('서비스 상태');
  const colors = await nav.locator('a').evaluateAll(links => links.map(link => ({ color: getComputedStyle(link).backgroundColor, current: link.getAttribute('aria-current') === 'location' })));
  assert.notEqual(colors[0].color, colors.find(link => link.current).color, 'The first menu item must lose its active background');
  // The narrow-screen bar sticks to the top; the wide-screen menu sits beside the content.
  assert.ok(await page.locator('#service-health').evaluate(section => {
    const visible = [...document.querySelectorAll('.admin-section-nav')].find(element => element.offsetParent);
    const cover = visible?.classList.contains('admin-section-nav--bar') ? visible.getBoundingClientRect().bottom : 0;
    return section.getBoundingClientRect().top >= cover;
  }), 'Sticky navigation must not cover the destination heading');
  await nav.getByRole('link', { name: '기록 무결성', exact: true }).click();
  await selected('기록 무결성');
  await nav.getByRole('link', { name: '운영자 권한', exact: true }).click();
  await selected('운영자 권한');
  await page.goBack();
  await selected('기록 무결성');
  await page.goForward();
  await selected('운영자 권한');
  await page.reload();
  await selected('운영자 권한');
  await page.locator('#service-health').evaluate(section => section.scrollIntoView({ behavior: 'instant' }));
  await selected('서비스 상태');
  await nav.getByRole('link', { name: '사고 대응', exact: true }).focus();
  await page.keyboard.press('Enter');
  await selected('사고 대응');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
}

async function noOverflow(page, label) {
  const layout = await page.evaluate(() => ({
    width: innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    visualWidth: visualViewport?.width,
    offenders: [...document.querySelectorAll('body *')]
      .filter(element => !element.closest('.ui-table') && element.getBoundingClientRect().right > innerWidth && element.getBoundingClientRect().width > 0)
      .slice(0, 20).map(element => ({ tag: element.tagName, class: element.className, width: element.getBoundingClientRect().width, right: element.getBoundingClientRect().right, text: element.textContent.slice(0, 60) })),
  }));
  if (layout.scrollWidth > layout.width) await page.screenshot({ path: '/tmp/erp-mobile-overflow.png' });
  assert.ok(layout.scrollWidth <= layout.width, `${label} overflows horizontally: ${JSON.stringify(layout)}`);
}

async function touchTarget(locator) {
  const bounds = await locator.boundingBox();
  assert.ok(bounds && bounds.width >= 44 && bounds.height >= 44, `Touch target is smaller than 44px: ${JSON.stringify(bounds)}`);
}

async function readableInput(locator) {
  assert.ok(await locator.evaluate(element => parseFloat(getComputedStyle(element).fontSize) >= 16), 'Mobile form text can cause iOS focus zoom');
}

// Browser-engine/device emulation only; this cannot emulate a physical OS keyboard.
export async function checkMobileUI({ browser, engine, appBase, ignoreHTTPSErrors, customerState, adminState }) {
  const descriptor = devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const errors = [];
  const customer = await browser.newContext({ ...descriptor, ignoreHTTPSErrors, storageState: customerState });
  const admin = await browser.newContext({ ...descriptor, ignoreHTTPSErrors, storageState: adminState });
  try {
    const page = await customer.newPage();
    page.on('pageerror', error => { if (!(engine === 'webkit' && isNavigationAbort(error.message))) errors.push(`${new URL(page.url()).pathname}: ${error.message}`); });
    await page.goto(`${appBase}/dashboard`);
    await page.getByText('님, 안녕하세요').waitFor();
    // macOS WebKit emulates touch/pointer media and tap events while reporting
    // maxTouchPoints=0, so verify the actual input mode and event instead.
    assert.ok(await page.evaluate(() => matchMedia('(pointer: coarse)').matches && matchMedia('(hover: none)').matches));
    const viewport = await page.locator('meta[name="viewport"]').getAttribute('content');
    assert.match(viewport, /width=device-width/);
    assert.doesNotMatch(viewport, /user-scalable=no|maximum-scale=1(?:,|$)/);
    // 메뉴는 아래 탭 다섯 개뿐이다. 모두 손가락으로 누르기 충분히 크다.
    const tabs = page.getByRole('navigation', { name: '자주 쓰는 메뉴' });
    for (const label of ['홈', '장부', '거래 확인', '제출 서류', '설정']) await touchTarget(tabs.getByRole('link', { name: label, exact: true }));
    await touchTarget(page.locator('.home-cta'));
    await page.goto(`${appBase}/settings`);
    await page.getByRole('button', { name: '다크 모드', exact: true }).filter({ visible: true }).evaluate(element => element.scrollIntoView());
    await touchTarget(page.getByRole('button', { name: '다크 모드', exact: true }).filter({ visible: true }));
    await page.goto(`${appBase}/dashboard`);
    await page.evaluate(() => document.addEventListener('touchstart', () => {
      document.documentElement.dataset.testTouchReceived = 'true';
    }, { once: true, passive: true }));
    await tabs.getByRole('link', { name: '장부', exact: true }).tap();
    await expect(page.locator('html')).toHaveAttribute('data-test-touch-received', 'true');
    await page.waitForURL('**/inventory');
    await expect(tabs.getByRole('link', { name: '장부', exact: true })).toHaveAttribute('aria-current', 'page');
    const ledgerTabs = page.getByRole('navigation', { name: '장부 메뉴' });
    await touchTarget(ledgerTabs.getByRole('link', { name: '품목', exact: true }));
    await ledgerTabs.getByRole('link', { name: '품목', exact: true }).tap();
    await page.waitForURL('**/items');
    await expect(tabs.getByRole('link', { name: '장부', exact: true })).toHaveAttribute('aria-current', 'page');
    const passphrase = page.getByLabel('장부 비밀번호', { exact: true });
    await readableInput(passphrase);
    await expect(page.getByRole('button', { name: /^(장부 열기|장부 만들기)$/ })).toBeEnabled();
    await passphrase.fill('mobile-fixture-private-passphrase-2026!');
    // 새 장부는 비밀번호를 두 번 받는다.
    const confirm = page.getByLabel('장부 비밀번호 다시 입력', { exact: true });
    if (await confirm.count()) {
      await readableInput(confirm);
      await confirm.fill('mobile-fixture-private-passphrase-2026!');
    }
    await page.getByRole('button', { name: /^(장부 열기|장부 만들기)$/ }).tap();
    await page.getByLabel('품목명').waitFor();
    await readableInput(page.getByLabel('품목명'));
    await page.getByLabel('품목명').tap();
    await expect(page.getByLabel('품목명')).toBeFocused();
    await noOverflow(page, `${engine} item form`);
    await page.setViewportSize({ width: 320, height: 568 });
    for (const path of ['/items', '/partners', '/inventory', '/evidence']) {
      await page.goto(appBase + path);
      await page.getByLabel('장부 비밀번호', { exact: true }).fill('mobile-fixture-private-passphrase-2026!');
      await page.getByRole('button', { name: /^(장부 열기|장부 만들기)$/ }).tap();
      await page.getByRole('button', { name: '잠그기', exact: true }).waitFor();
      await noOverflow(page, `${engine} ${path} 320px`);
      if (path === '/inventory') await touchTarget(page.getByRole('link', { name: /품목 등록/ }));
      if (path === '/evidence') await readableInput(page.getByLabel('올릴 서류'));
    }
    // Rotation, smaller phones, and tablet widths, without launching more browsers.
    for (const viewport of [{ width: 320, height: 568 }, { width: 375, height: 667 }, { width: 844, height: 390 }, { width: 768, height: 1024 }]) {
      await page.setViewportSize(viewport);
      await page.goto(`${appBase}/dashboard`);
      await noOverflow(page, `${engine} customer ${viewport.width}`);
      await touchTarget(tabs.getByRole('link', { name: '홈', exact: true }));
      // 개발 서버의 Next.js 표시가 왼쪽 아래(홈 탭 자리)를 덮으므로 가운데 탭으로 이동을 확인한다.
      await tabs.getByRole('link', { name: '거래 확인', exact: true }).tap();
      await page.waitForURL('**/deliveries');
      await page.waitForLoadState('networkidle');
      await noOverflow(page, `${engine} deliveries ${viewport.width}`);
    }
    await page.goto(`${appBase}/dashboard`);
    await page.setViewportSize({ width: 390, height: 844 });
    const trend = page.getByRole('region', { name: '월별 납품', exact: true });
    await touchTarget(trend.getByRole('link').last());
    await trend.getByRole('link').last().tap();
    await page.waitForURL(url => url.pathname === '/deliveries' && url.searchParams.has('from') && url.searchParams.has('to'));
    await expect(page.getByRole('status').filter({ hasText: '납품만 보는 중' })).toBeVisible();
    await expect(page.getByRole('list', { name: '거래 목록' }).locator(':scope > li')).toHaveCount(2);
    for (const chip of ['전체', '확인 전', '확인 완료', '문제 있음']) await touchTarget(page.getByRole('navigation', { name: '확인 상태로 보기' }).getByRole('link', { name: new RegExp(`^${chip}`) }));
    await page.waitForLoadState('networkidle');
    await noOverflow(page, `${engine} month-filtered deliveries`);
    await page.goto(`${appBase}/financing`);
    await page.getByRole('list', { name: '낼 수 있는 거래' }).waitFor();
    await touchTarget(page.getByRole('button', { name: '제출 서류 만들기', exact: true }));
    await page.setViewportSize({ width: 320, height: 568 });
    await noOverflow(page, `${engine} submission at 320px`);
    await page.goto(`${appBase}/dashboard`);
    await trend.waitFor();
    await noOverflow(page, `${engine} home at 320px`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `/tmp/erp-charts-${engine}-mobile.png`, fullPage: true });
    await page.screenshot({ path: `/tmp/erp-mobile-${engine}-customer.png` });

    const operator = await admin.newPage();
    operator.on('pageerror', error => { if (!(engine === 'webkit' && isNavigationAbort(error.message))) errors.push(`${new URL(operator.url()).pathname}: ${error.message}`); });
    await operator.goto(`${appBase}/platform-admin`);
    await checkAdminNavigation(operator);
    const nav = operator.getByRole('navigation', { name: navName });
    for (const viewport of [{ width: 320, height: 568 }, { width: 375, height: 667 }, { width: 844, height: 390 }, { width: 768, height: 1024 }, { width: 1024, height: 768 }]) {
      await operator.setViewportSize(viewport);
      await noOverflow(operator, `${engine} administrator ${viewport.width}`);
      const actionBounds = await operator.locator('.admin-header-actions > a, .admin-header-actions > form > button').evaluateAll(elements => elements.map(element => {
        const style = getComputedStyle(element);
        return { width: element.clientWidth, contentWidth: element.scrollWidth, whiteSpace: style.whiteSpace };
      }));
      assert.ok(actionBounds.every(bounds => bounds.contentWidth <= bounds.width && bounds.whiteSpace === 'nowrap'), `Header actions must fit at ${viewport.width}px: ${JSON.stringify(actionBounds)}`);
      for (const label of ['서비스 상태', '기록 무결성', '운영자 권한', '사고 대응']) {
        const link = nav.getByRole('link', { name: label, exact: true });
        await touchTarget(link);
        await link.tap();
        await expect(nav.locator('[aria-current="location"]')).toHaveText(label);
      }
    }
    await operator.setViewportSize({ width: 390, height: 844 });
    const businessNumber = operator.getByLabel('사업자등록번호');
    await readableInput(businessNumber);
    await expect(businessNumber).toHaveAttribute('inputmode', 'numeric');
    await businessNumber.fill('8881112222');
    await operator.getByLabel('사건번호', { exact: true }).fill('SEC-MOBILE-001');
    await operator.getByRole('button', { name: '대상 확인', exact: true }).tap();
    await operator.getByRole('heading', { name: 'supplier', exact: true }).waitFor();
    await noOverflow(operator, `${engine} incident controls`);
    await nav.getByRole('link', { name: '서비스 상태', exact: true }).tap();
    await expect(nav.locator('[aria-current="location"]')).toHaveText('서비스 상태');
    // Also cover keyboard disclosure. In development the Next.js indicator
    // occupies the same bottom-left corner as this footer's closed summary.
    await operator.getByText('화면 표시', { exact: true }).press('Enter');
    await operator.emulateMedia({ reducedMotion: themeMotion(engine) });
    await operator.getByRole('button', { name: '다크 모드', exact: true }).tap();
    await expect(operator.locator('html')).toHaveAttribute('data-theme', 'dark');
    await operator.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await expect(operator.locator('html')).not.toHaveAttribute('data-theme-transition');
    await expect(operator.locator('body')).toHaveCSS('background-color', 'rgb(17, 25, 35)');
    await operator.screenshot({ path: `/tmp/erp-mobile-${engine}-admin-dark.png` });
    await operator.getByRole('button', { name: '라이트 모드', exact: true }).tap();
    await expect(operator.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(operator.locator('html')).not.toHaveAttribute('data-theme-transition');
    await expect(operator.locator('body')).toHaveCSS('background-color', 'rgb(243, 245, 248)');
    await operator.screenshot({ path: `/tmp/erp-mobile-${engine}-admin-light.png` });
    await operator.emulateMedia({ reducedMotion: 'reduce' });
    await nav.getByRole('link', { name: '서비스 상태', exact: true }).tap();
    await expect(nav.locator('[aria-current="location"]')).toHaveText('서비스 상태');
    await operator.screenshot({ path: `/tmp/erp-mobile-${engine}-service-selected.png` });
    assert.deepEqual(errors, []);
    console.log(`Mobile UI passed (${engine}): touch, five bottom tabs, ledger tabs, 320/375/390/768px, landscape, input focus, section selection/history/scroll, light/dark, reduced motion.`);
  } finally {
    await customer.close();
    await admin.close();
  }
}
