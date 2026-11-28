import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createDemoServer } from '../scripts/demo.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.ZDL_PLAYWRIGHT_MODULE || 'playwright');
const chrome = process.env.ZDL_CHROME;
const output = resolve(process.env.ZDL_SCREENSHOT_DIR || 'outputs/screenshots');
const demo = createDemoServer({ pinSaveDelay: 2500 }).listen(0, '127.0.0.1');
const onboarding = createDemoServer({ fresh: true }).listen(0, '127.0.0.1');
await Promise.all([once(demo, 'listening'), once(onboarding, 'listening')]);
const url = target => 'http://127.0.0.1:' + target.address().port;
const local = url(demo);
const fresh = url(onboarding);
await mkdir(output, { recursive: true });

const browser = await chromium.launch({ ...(chrome ? { executablePath: chrome } : {}), headless: true });
try {
  const desktop = { width: 1672, height: 941 };
  const regular = await browser.newContext({ viewport: desktop, colorScheme: 'light' });
  const page = await regular.newPage();
  const failures = [];
  const errors = [];
  const remote = [];
  const listen = target => {
    target.on('pageerror', error => errors.push(error.message));
    target.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    target.on('requestfailed', request => failures.push(request.url()));
    target.on('request', request => {
      if (![local, fresh].some(origin => request.url().startsWith(origin + '/'))) remote.push(request.url());
    });
  };
  listen(page);
  const snap = async (target, name, fullPage = false) => {
    await target.evaluate(() => document.fonts.ready.then(() => null));
    await target.screenshot({ path: join(output, name + '.png'), scale: 'css', animations: 'disabled', fullPage });
  };
  const title = name => page.getByRole('heading', { name, exact: true }).first();
  const darkChoice = async name => {
    await page.locator('.theme summary').click();
    await page.locator('.theme').getByRole('button', { name, exact: true }).click();
  };
  const confirm = () => page.getByRole('dialog').getByRole('button', { name: 'ยืนยัน', exact: true }).click();
  const smallerViewports = [[1024, 768], [768, 1024], [390, 844], [320, 760]];
  const dashboardPresentation = async () => {
    const snapshots = [];
    for (const viewport of [desktop, ...smallerViewports.map(([width, height]) => ({ width, height }))]) {
      await page.setViewportSize(viewport);
      snapshots.push(await page.evaluate(() => {
        const shape = value => value.replace(/(?:rgba?|color)\([^)]+\)/g, 'color');
        return [...document.querySelectorAll(
          '.nav [aria-current="page"], .topbar, .lock-hero, .lock-tile, .lock-copy, .lock-actions, .door-button, .metric, .surface, .footer',
        )].filter(element => getComputedStyle(element).visibility === 'visible').map(element => {
          const style = getComputedStyle(element);
          const bounds = element.getBoundingClientRect();
          return {
            bounds: [bounds.x, bounds.y, bounds.width, bounds.height],
            radius: style.borderRadius,
            gradient: shape(style.backgroundImage),
            shadow: shape(style.boxShadow),
          };
        });
      }));
    }
    await page.setViewportSize(desktop);
    return snapshots;
  };
  await page.goto(local + '/app');
  await title('ล็อกแล้ว').waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  assert.equal(await page.evaluate(() => document.fonts.check('16px "Noto Thai"')), true);
  await snap(page, 'dashboard-light');
  const lightPresentation = await dashboardPresentation();
  await darkChoice('โหมดมืด');
  await page.reload();
  await title('ล็อกแล้ว').waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await snap(page, 'dashboard-dark');
  assert.deepEqual(await dashboardPresentation(), lightPresentation, 'dashboard layout and effects across themes');
  await darkChoice('ตามระบบ');
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).transitionDuration), '0s');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  const keypadMetric = page.locator('.metric[href="/keypad"]');
  await page.route('**/api/status', request => request.fulfill({
    status: 200, contentType: 'application/json', body: '{',
  }), { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.locator('#connection').getByText('ออฟไลน์', { exact: true }).waitFor({ timeout: 2000 });
  await page.route('**/api/status', async request => {
    const response = await request.fetch();
    const status = await response.json();
    status.door.pinChecking = true;
    await request.fulfill({ response, json: status });
  }, { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await keypadMetric.getByText('กำลังตรวจ PIN').waitFor({ timeout: 2000 });
  await keypadMetric.getByText('พร้อมใช้งาน').waitFor({ timeout: 2000 });
  for (const [width, height] of smallerViewports) {
    await page.setViewportSize({ width, height });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, 'viewport ' + width);
    if (width === 390) await snap(page, 'dashboard-mobile', true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'เปิดเมนู', exact: true }).click();
  await page.getByRole('link', { name: 'จัดการบัตร RFID', exact: true }).click();
  await title('จัดการบัตร RFID').waitFor();
  await page.setViewportSize({ width: 1672, height: 941 });
  await page.getByRole('cell', { name: 'เจ้าของบ้าน', exact: true }).waitFor();
  await snap(page, 'cards');
  await page.getByRole('button', { name: 'ลงทะเบียนบัตร', exact: true }).click();
  await page.getByRole('button', { name: 'จำลองการแตะบัตร', exact: true }).click();
  await page.getByLabel('ชื่อเจ้าของบัตร', { exact: true }).fill('ช่างทดสอบ');
  await page.getByRole('button', { name: 'บันทึกบัตร', exact: true }).click();
  await page.getByRole('cell', { name: 'ช่างทดสอบ', exact: true }).waitFor();
  await page.getByRole('button', { name: 'แก้ไขบัตร ช่างทดสอบ', exact: true }).click();
  await page.getByLabel('เปิดสิทธิ์ใช้งาน', { exact: true }).uncheck();
  await page.getByRole('button', { name: 'บันทึกการแก้ไข', exact: true }).click();
  await page.getByRole('row').filter({ hasText: 'ช่างทดสอบ' }).getByText('ปิดสิทธิ์').waitFor();
  await page.getByRole('button', { name: 'ลบบัตร ช่างทดสอบ', exact: true }).click();
  await confirm();
  await page.getByRole('cell', { name: 'ช่างทดสอบ', exact: true }).waitFor({ state: 'detached' });

  const sections = { keypad: 'ตั้งค่าคีย์แพด', history: 'ประวัติการเข้าถึง', settings: 'ตั้งค่าระบบ',
    update: 'อัปเดตเฟิร์มแวร์', about: 'เกี่ยวกับระบบ' };
  for (const [route, name] of Object.entries(sections)) {
    await page.goto(local + '/' + route);
    await title(name).waitFor();
    if (route === 'history') await page.getByRole('table').waitFor();
    await snap(page, route, true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 1672, route);
  }
  await page.goto(local + '/keypad');
  await page.getByLabel('จำนวนหลักของ PIN', { exact: true }).fill('6');
  await page.getByRole('button', { name: 'เริ่มตั้ง PIN บนคีย์แพด', exact: true }).click();
  const setupStatus = page.locator('#pin-setup-status');
  await setupStatus.filter({ hasText: 'กด PIN รอบแรก' }).waitFor();
  const physicalEntry = digits => page.evaluate(async digits => {
    const { api } = await import('/js/api.js');
    for (const key of digits) await api('/demo/keypad', { method: 'POST', body: { key } });
  }, digits);
  await physicalEntry('A7#*D3');
  await setupStatus.filter({ hasText: 'กด PIN เดิมอีกครั้ง' }).waitFor();
  await physicalEntry('A7#*D');
  await setupStatus.filter({ hasText: '5/6' }).waitFor();
  await page.route('**/api/keypad/setup', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{' });
  }, { times: 1 });
  await physicalEntry('3');
  await setupStatus.filter({ hasText: 'ESP32 ยังไม่ตอบสนอง' }).waitFor();
  await setupStatus.filter({ hasText: 'กำลังบันทึก PIN' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'ยกเลิกการตั้ง PIN', exact: true }).isEnabled(), true);
  await setupStatus.filter({ hasText: 'บันทึก PIN แล้ว' }).waitFor();
  assert.equal(await page.locator('#pin-setup-form input[type=password]').count(), 0);
  await page.goto(local + '/settings');
  await page.getByRole('link', { name: 'เปลี่ยนเครือข่าย', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'เปลี่ยนรหัส Access Point', exact: true }).count(), 0);
  await page.getByLabel('เวลาหลังปลดล็อก (วินาที)', { exact: true }).fill('2');
  await page.getByRole('button', { name: 'บันทึกเวลา', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'บันทึกการตั้งค่าแล้ว' }).waitFor();
  await page.goto(local + '/app');
  const [unlock] = await Promise.all([
    page.waitForResponse(response => response.url() === local + '/api/door/unlock' &&
      response.request().method() === 'POST'),
    page.getByRole('button', { name: 'ปลดล็อกประตู', exact: true }).click(),
  ]);
  assert.equal(unlock.status(), 202);
  assert.equal(await page.getByRole('dialog').count(), 0);
  await title('ปลดล็อกแล้ว').waitFor();
  await title('ล็อกแล้ว').waitFor({ timeout: 8000 });
  await page.goto(local + '/history');
  await page.locator('select[name=result]').selectOption('denied');
  await page.getByRole('button', { name: 'ค้นหา', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('tbody')?.textContent.includes('ปฏิเสธ') &&
    !document.querySelector('tbody')?.textContent.includes('อนุญาต'));
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'ส่งออก CSV' }).click()]);
  assert.equal(download.suggestedFilename(), 'zhiptech-access-history.csv');

  const setup = await regular.newPage();
  listen(setup);
  await setup.goto(fresh + '/');
  await setup.getByRole('button', { name: /ZhipTech-Guest/ }).waitFor();
  await snap(setup, 'wifi-setup');
  await setup.getByRole('button', { name: 'ไม่ใช้ Wi-Fi บ้าน', exact: true }).click();
  await setup.waitForURL('**/app');
  await setup.getByRole('heading', { name: 'ล็อกแล้ว', exact: true }).waitFor();
  assert.equal(await setup.evaluate(async () => {
    const { api } = await import('/js/api.js');
    return (await api('/system')).timeSource;
  }), 'browser');
  await setup.goto(fresh + '/');
  await setup.waitForURL('**/app');
  await setup.getByRole('heading', { name: 'ล็อกแล้ว', exact: true }).waitFor();
  await setup.goto(fresh + '/?wifi=1');
  await setup.getByRole('button', { name: /ZhipTech-Guest/ }).click();
  await setup.getByRole('button', { name: 'เชื่อมต่อ Wi-Fi', exact: true }).click();
  await setup.waitForURL('**/connecting');
  await setup.getByText(/กำลังเชื่อมต่อ ZhipTech-Guest/).waitFor();
  await snap(setup, 'connecting');
  await setup.waitForURL('**/app');
  await setup.getByRole('heading', { name: 'ล็อกแล้ว', exact: true }).waitFor();
  assert.deepEqual(remote, [], 'external resource requests');
  assert.deepEqual(errors, [], 'browser console errors');
  assert.deepEqual(failures.filter(path => !path.includes('/api/')), [], 'asset request errors');
  console.log('Browser QA passed: 9 routes, direct dashboard, AP-only mode, Wi-Fi scan and provisioning, RFID CRUD, PIN, settings, automatic lock, CSV, three themes, reduced motion, and 5 viewport widths.');
} finally {
  await browser.close();
  demo.close();
  onboarding.close();
}
