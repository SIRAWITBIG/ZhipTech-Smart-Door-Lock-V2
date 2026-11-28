import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createDemoServer } from '../scripts/demo.mjs';
import { otaCapacity, verifyOta } from '../scripts/ota.mjs';


async function harness(t, options) {
  const server = createDemoServer(options).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  let cookie = '';
  let csrf = '';
  const call = async (path, options = {}) => {
    const { method = 'GET', body, anonymous = false, secure = true, requestOrigin = origin, etag } = options;
    const headers = { Origin: requestOrigin };
    if (etag) headers['If-None-Match'] = etag;
    if (!anonymous && cookie) headers.Cookie = cookie;
    if (secure && csrf) headers['X-CSRF-Token'] = csrf;
    const payload = body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined;
    if (payload && !(payload instanceof FormData)) headers['Content-Type'] = 'application/json';
    const response = await fetch(origin + path, { method, headers, body: payload, redirect: 'manual' });
    if (response.headers.has('Set-Cookie')) cookie = response.headers.get('Set-Cookie').split(';')[0];
    const data = response.headers.get('Content-Type')?.startsWith('application/json') ?
      await response.json() : await response.arrayBuffer();
    if (data?.csrf) csrf = data.csrf;
    return { status: response.status, data, headers: response.headers };
  };
  const openSession = () => call('/api/auth/session');
  return { call, openSession };
}

test('local sessions open without a password and protect state changes', async t => {
  const { call, openSession } = await harness(t, { fresh: true });
  assert.equal((await call('/app')).status, 200);
  assert.equal((await call('/login')).headers.get('Location'), '/app');
  assert.equal((await call('/api/status')).status, 401);
  assert.equal((await call('/api/door/unlock', { method: 'POST' })).status, 401);
  assert.equal((await call('/api/auth/session', { requestOrigin: 'http://example.invalid' })).status, 403);
  const session = await openSession();
  assert.equal(session.data.authenticated, true);
  assert.match(session.headers.get('Set-Cookie'), /HttpOnly; SameSite=Strict/);
  assert.equal((await openSession()).data.csrf, session.data.csrf);
  assert.equal((await call('/api/door/unlock')).status, 404);
  assert.equal((await call('/api/door/unlock', { method: 'POST', secure: false })).status, 403);
  assert.equal((await call('/api/door/unlock', { method: 'POST', requestOrigin: 'http://example.invalid' })).status, 403);
  const oldPasswordChange = await call('/api/config', {
    method: 'PUT', body: { group: 'ap', apPassword: 'old-api-attempt' },
  });
  assert.equal(oldPasswordChange.status, 422);
  assert.equal(oldPasswordChange.data.error, 'invalid_settings_group');
  assert.equal((await call('/api/status')).data.door.locked, true);
});

test('card enrollment requires a scan and supports rename, permission and delete', async t => {
  const { call, openSession } = await harness(t);
  await openSession();
  const body = { id: 'AC0A0101', name: 'ผู้ทดสอบ', enabled: true };
  assert.equal((await call('/api/cards', { method: 'POST', body })).data.error, 'scan_required');
  assert.equal((await call('/api/cards/enroll', { method: 'POST' })).status, 202);
  assert.equal((await call('/api/demo/card', { method: 'POST' })).status, 200);
  const list = (await call('/api/cards')).data;
  assert.equal(list.uid, body.id);
  assert.ok(list.enrollmentMs > 0);
  assert.equal((await call('/api/cards', { method: 'POST', body: { ...body, name: '\n' } })).status, 422);
  assert.equal((await call('/api/cards', { method: 'POST', body })).status, 201);
  const path = '/api/cards/' + body.id;
  assert.equal((await call(path, { method: 'PUT', body: { name: 'ปิดสิทธิ์', enabled: false } })).status, 200);
  assert.deepEqual((await call('/api/cards')).data.cards.at(-1), { id: body.id, name: 'ปิดสิทธิ์', enabled: false });
  assert.equal((await call(path, { method: 'DELETE' })).status, 200);
  assert.equal((await call('/api/cards')).data.cards.length, 3);
});

test('PIN validation, wrong-PIN lockout and automatic/early lock', async t => {
  const { call, openSession } = await harness(t);
  await openSession();
  const pinConfig = { pin: '539921', confirm: '539921', attempts: 3, lockoutSeconds: 15 };
  assert.equal((await call('/api/keypad', { method: 'PUT', body: { ...pinConfig, confirm: '9999' } })).data.error, 'pin_mismatch');
  assert.equal((await call('/api/keypad', { method: 'PUT', body: pinConfig })).status, 200);
  const setup = (method, length) => call('/api/keypad/setup', { method, body: length === undefined ? undefined : { length } });
  const key = key => call('/api/demo/keypad', { method: 'POST', body: { key } });
  const typeDigits = async sequence => { for (const digit of sequence) assert.equal((await key(digit)).status, 202); };
  assert.equal((await setup('POST', 3)).status, 422);
  assert.equal((await setup('POST', 7)).status, 200);
  await typeDigits('123');
  assert.equal((await setup('DELETE')).data.phase, 'idle');
  assert.equal((await call('/api/config')).data.pinLength, 6);
  const newPin = '0A*#D';
  assert.equal((await setup('POST', newPin.length)).data.phase, 'entry');
  await typeDigits(newPin);
  assert.equal((await setup('GET')).data.phase, 'confirm');
  await typeDigits('11111');
  assert.equal((await setup('GET')).data.phase, 'mismatch');
  await typeDigits(newPin + newPin);
  const saved = (await setup('GET')).data;
  assert.deepEqual(saved, { phase: 'saved', length: 5, entered: 0, active: false });
  assert.equal((await call('/api/config')).data.pinLength, 5);
  assert.equal((await call('/api/config', { method: 'PUT', body: { group: 'lock', autoLock: 1 } })).status, 200);
  const press = candidate => call('/api/demo/keypad', { method: 'POST', body: { candidate } });
  await typeDigits(newPin.slice(0, -1));
  assert.equal((await call('/api/status')).data.door.locked, true);
  await key(newPin.at(-1));
  assert.equal((await call('/api/status')).data.door.locked, false);
  await wait(1050);
  assert.equal((await call('/api/status')).data.door.locked, true);
  const countBeforeWrong = (await call('/api/history?method=keypad&result=denied')).data.total;
  await typeDigits('1111');
  assert.equal((await call('/api/history?method=keypad&result=denied')).data.total, countBeforeWrong);
  await key('1');
  assert.equal((await call('/api/history?method=keypad&result=denied')).data.total, countBeforeWrong + 1);
  await typeDigits('1111111111');
  assert.ok((await call('/api/status')).data.door.lockoutMs > 0);
  assert.equal((await press(newPin)).status, 409);
  assert.equal((await call('/api/door/unlock', { method: 'POST' })).status, 202);
  assert.equal((await call('/api/door/lock', { method: 'POST' })).status, 202);
  assert.equal((await call('/api/status')).data.door.locked, true);
  const history = (await call('/api/history?method=keypad')).data;
  assert.ok(history.events.some(event => event.type === 'lockout'));
  assert.ok(history.events.every(event => !event.actor.includes(newPin) && !event.actor.includes(pinConfig.pin)));
});

test('browser time backfills the current AP-only boot and stays fixed once seeded', async t => {
  const { call, openSession } = await harness(t, { fresh: true });
  assert.equal((await openSession()).data.clockNeedsSync, true);
  await call('/api/door/lock', { method: 'POST' });
  const before = (await call('/api/status')).data;
  assert.equal(before.recent[0].timestamp, null);
  const timestamp = Math.floor(Date.now() / 1000);
  const sync = (timestamp, options) => call('/api/time', { method: 'POST', body: { timestamp }, ...options });
  assert.equal((await sync(timestamp, { secure: false })).status, 403);
  assert.equal((await sync(10)).status, 422);
  assert.equal((await sync(timestamp)).status, 200);
  const seeded = (await call('/api/status')).data;
  assert.equal(seeded.system.timeSource, 'browser');
  assert.ok(Math.abs(seeded.recent[0].timestamp - timestamp) <= 2);
  assert.equal((await openSession()).data.clockNeedsSync, false);
  assert.equal((await sync(timestamp + 3600)).status, 200);
  await call('/api/door/lock', { method: 'POST' });
  const after = (await call('/api/status')).data;
  assert.ok(Math.abs(after.recent[0].timestamp - timestamp) <= 2);
});

test('keypad confirmation leaves status available and discards a cancelled save', async t => {
  const { call, openSession } = await harness(t, { fresh: true, pinSaveDelay: 400 });
  await openSession();
  const setup = (method, body) => call('/api/keypad/setup', { method, body });
  const type = async sequence => {
    for (const key of sequence) assert.equal((await call('/api/demo/keypad', { method: 'POST', body: { key } })).status, 202);
  };
  assert.equal((await setup('POST', { length: 6 })).status, 200);
  await type('B72D#*B72D#');
  assert.deepEqual((await setup('GET')).data, { phase: 'confirm', length: 6, entered: 5, active: true });
  await type('*');
  assert.deepEqual((await setup('GET')).data, { phase: 'saving', length: 6, entered: 0, active: true });
  assert.equal((await call('/api/status')).data.keypad, false);
  assert.equal((await setup('DELETE')).data.phase, 'idle');
  await wait(450);
  assert.equal((await call('/api/config')).data.pinSet, false);

  assert.equal((await setup('POST', { length: 4 })).status, 200);
  await type('C*A#C*A#');
  await wait(450);
  assert.equal((await setup('GET')).data.phase, 'saved');
  const status = (await call('/api/status')).data;
  assert.equal(status.keypad, true);
  assert.equal(status.pinLength, 4);
});

test('history pagination, search, CSV and reset', async t => {
  const { call, openSession } = await harness(t);
  await openSession();
  const second = (await call('/api/history?page=2')).data;
  assert.ok(second.total > second.pageSize && second.events.length > 0);
  const filtered = (await call('/api/history?method=rfid&result=denied')).data;
  assert.ok(filtered.events.every(event => event.method === 'rfid' && event.result === 'denied'));
  const exportResponse = await call('/api/history/export');
  assert.match(exportResponse.headers.get('Content-Disposition'), /attachment/);
  assert.match(new TextDecoder().decode(exportResponse.data), /เจ้าของบ้าน/);
  assert.equal((await call('/api/history', { method: 'DELETE' })).status, 200);
  assert.equal((await call('/api/history')).data.total, 0);
});

test('Wi-Fi provisioning, invalid credentials, fallback and retry', async t => {
  const { call, openSession } = await harness(t, { fresh: true });
  await openSession();
  assert.equal((await call('/api/wifi/status')).data.needsChoice, true);
  assert.equal((await call('/api/wifi/scan')).data.scanning, true);
  await wait(480);
  assert.ok((await call('/api/wifi/scan')).data.networks.length > 0);
  const connect = (password) => call('/api/wifi/connect', { method: 'POST', body: { ssid: 'Lab network', password } });
  assert.equal((await connect('short')).status, 422);
  assert.equal((await connect('wrong-pass')).status, 202);
  assert.equal((await call('/api/wifi/status')).data.state, 'connecting');
  await wait(2370);
  assert.equal((await call('/api/wifi/status')).data.state, 'failed');
  assert.equal((await call('/api/wifi/status')).data.ap, true);
  assert.equal((await call('/api/wifi/offline', { method: 'POST' })).status, 200);
  const offline = (await call('/api/wifi/status')).data;
  assert.equal(offline.ap, true);
  assert.equal(offline.apOnly, true);
  assert.equal(offline.needsChoice, false);
  assert.equal((await call('/api/status')).data.door.locked, true);
  assert.equal((await connect('mock-long-password')).status, 202);
  await wait(2370);
  assert.equal((await call('/api/wifi/status')).data.state, 'connected');
  assert.equal((await call('/api/wifi/status')).data.ssid, 'Lab network');
  assert.equal((await call('/api/wifi/status')).data.apOnly, false);
});

test('Telegram failure is observable without blocking the controller or exposing credentials', async t => {
  const { call, openSession } = await harness(t);
  await openSession();
  assert.equal((await call('/api/telegram/test', { method: 'POST' })).status, 409);
  const token = '9999:DemoTokenForTestingOnly012345';
  const response = await call('/api/config', { method: 'PUT',
    body: { group: 'telegram', token, enabled: true, adminChat: '-1000100', customerChat: '', clearToken: false } });
  assert.equal(response.status, 200);
  assert.equal((await call('/api/telegram/test', { method: 'POST' })).status, 202);
  assert.equal((await call('/api/door/unlock', { method: 'POST' })).status, 202);
  assert.equal((await call('/api/telegram/test', { method: 'POST' })).status, 429);
  await wait(600);
  const config = (await call('/api/config')).data;
  assert.equal(config.telegram, 'failed');
  assert.equal(config.telegramTokenSet, true);
  assert.ok(!JSON.stringify(config).includes(token));
});

test('offline asset graph and font', async t => {
  const { call, openSession } = await harness(t);
  await openSession();
  for (const page of ['/app', '/cards', '/keypad', '/history', '/settings', '/update', '/about', '/', '/connecting']) {
    const response = await call(page);
    assert.equal(response.status, 200, page);
    assert.match(response.headers.get('Content-Security-Policy'), /default-src 'self'/);
    const html = new TextDecoder().decode(response.data);
    assert.ok(!/https?:\/\//.test(html));
    assert.match(html, /rel="icon" href="\/assets\/zhiptech-favicon\.svg"/);
    assert.equal(response.headers.get('Cache-Control'), 'no-store', page);
  }
  const font = await call('/assets/NotoSansThai.woff2');
  assert.equal(font.status, 200);
  assert.equal(font.headers.get('Content-Type'), 'font/woff2');
  assert.equal(new TextDecoder().decode(font.data.slice(0, 4)), 'wOF2');
  assert.equal((await call('/assets/OFL-NotoSansThai.txt')).status, 200);
  for (const asset of ['/assets/zhiptech-logo.svg', '/assets/zhiptech-favicon.svg']) {
    const image = await call(asset);
    assert.equal(image.status, 200, asset);
    assert.equal(image.headers.get('Content-Type'), 'image/svg+xml', asset);
    const svg = new TextDecoder().decode(image.data);
    assert.match(svg, /^<svg\b/);
    assert.doesNotMatch(svg, /<image\b|data:image/);
    const etag = image.headers.get('ETag');
    assert.match(etag, /^"[a-f0-9]{16}"$/);
    const cached = await call(asset, { etag });
    assert.equal(cached.status, 304, asset);
    assert.equal(cached.data.byteLength, 0, asset);
    assert.equal((await call(asset, { etag: '"obsolete"' })).status, 200, asset);
  }
  assert.equal((await call('/api/status')).headers.get('Cache-Control'), 'no-store');
  for (const asset of ['/css/app.css', '/js/app.js', '/js/theme.js', '/js/views.js', '/js/api.js', '/js/icons.js', '/assets/shield.svg']) {
    assert.equal((await call(asset)).status, 200, asset);
  }
});

test('partition map matches serial and OTA addresses and fits 4 MiB', async () => {
  const csv = await readFile(new URL('../partitions.csv', import.meta.url), 'utf8');
  const regions = csv.trim().split(/\r?\n/).filter(line => !line.startsWith('#')).map(line => {
    const [name,,, offset, size] = line.split(',').map(field => field.trim());
    return { name, start: Number(offset), size: Number(size) };
  });
  for (const [index, region] of regions.entries()) {
    assert.ok(region.start + region.size <= 4 * 1024 * 1024);
    if (index) assert.ok(region.start >= regions[index - 1].start + regions[index - 1].size);
  }
  assert.equal(regions.find(region => region.name === 'otadata').start, 0xe000);
  assert.equal(regions.find(region => region.name === 'app0').start, 0x10000);
  assert.ok(regions.filter(region => region.name.startsWith('app')).every(region => region.size === otaCapacity));
  assert.deepEqual(regions.find(region => region.name === 'coredump'), {
    name: 'coredump', start: 0x3f0000, size: 0x10000,
  });
});

test('OTA rejects malformed/modified binaries and verifies the actual release', async t => {
  const { call, openSession } = await harness(t);
  await openSession();
  const form = image => {
    const form = new FormData();
    form.set('firmware', new Blob([image]), 'test.ota.bin');
    return form;
  };
  assert.equal((await call('/api/firmware/update', { method: 'POST', body: form('not firmware') })).status, 422);
  let firmware, publicKey;
  try {
    firmware = await readFile(new URL('../outputs/zhiptech-door-lock.ota.bin', import.meta.url));
    publicKey = await readFile(new URL('../keys/ota-public.pem', import.meta.url));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    t.diagnostic('Actual image verification requires a successful build.');
    return;
  }
  const altered = Buffer.from(firmware);
  altered[altered.length - 1] ^= 1;
  assert.equal(verifyOta(firmware, publicKey), true);
  assert.equal(verifyOta(altered, publicKey), false);
  const app = await readFile(new URL('../outputs/zhiptech-door-lock.app.bin', import.meta.url));
  const factory = await readFile(new URL('../outputs/zhiptech-door-lock.factory.bin', import.meta.url));
  assert.ok(app.equals(firmware.subarray(128)));
  assert.ok(app.equals(factory.subarray(0x10000, 0x10000 + app.length)));
  assert.equal(factory.length, 4 * 1024 * 1024);
  assert.ok((await call('/api/firmware/update', { method: 'POST', body: form(altered) })).status === 422);
  assert.equal((await call('/api/firmware/update', { method: 'POST', body: form(firmware), secure: false })).status, 403);
  assert.equal((await call('/api/firmware/update', { method: 'POST', body: form(firmware) })).data.version, '2.0.0');
  await wait(2870);
  assert.equal((await call('/api/status')).status, 401);
  assert.equal((await openSession()).data.authenticated, true);
});
