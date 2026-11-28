import http from 'node:http';
import { createHash, createPublicKey, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { otaCapacity, verifyOta } from './ota.mjs';

const web = new URL('../web/', import.meta.url);
const pages = new Set(['/', '/login', '/connecting', '/app', '/cards', '/keypad', '/history', '/settings', '/update', '/about']);
const assets = new Set(['/css/app.css', '/js/theme.js', '/js/app.js', '/js/api.js', '/js/icons.js',
  '/js/views.js', '/assets/shield.svg', '/assets/NotoSansThai.woff2', '/assets/OFL-NotoSansThai.txt',
  '/assets/zhiptech-logo.svg', '/assets/zhiptech-favicon.svg']);
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.txt': 'text/plain' };
const token = () => randomBytes(24).toString('hex');
const now = () => Math.floor(Date.now() / 1000);
const keypadSymbol = /^[0-9A-D*#]$/;
const pinValid = (pin) => typeof pin === 'string' && /^[0-9A-D*#]{4,12}$/.test(pin);
const makeSecret = (text) => {
  const salt = randomBytes(16);
  return { salt, hash: scryptSync(text, salt, 32) };
};
const checkSecret = (text, credential) => credential && typeof text === 'string' && timingSafeEqual(
  scryptSync(text, credential.salt, 32), credential.hash);
const networks = [
  { ssid: 'ZhipTech_Office', rssi: -43, secured: true }, { ssid: 'ZhipTech-Guest', rssi: -57, secured: false },
  { ssid: 'Workshop_2.4G', rssi: -70, secured: true },
];
const mockCards = [
  { id: '09123A01', name: 'เจ้าของบ้าน', enabled: true },
  { id: '8F20C309', name: 'พนักงาน', enabled: true },
  { id: '6AF10704', name: 'สมาชิก', enabled: true },
];
function exampleHistory() {
  const BangkokMidnight = Math.floor((now() + 25200) / 86400) * 86400 - 25200;
  const method = ['rfid', 'keypad', 'rfid', 'keypad', 'rfid'];
  const actors = ['เจ้าของบ้าน', 'Keypad PIN', 'Unregistered card', 'Keypad PIN', 'พนักงาน'];
  return Array.from({ length: 14 }, (_, index) => {
    const denied = index === 2 || index === 3;
    return { id: 14 - index, timestamp: Math.max(BangkokMidnight, now() - 120 - index * 140), uptime: 1600 - index * 90,
      method: method[index % 5], actor: actors[denied ? index : index < 5 ? index : [0, 1, 4][index % 3]],
      result: denied ? 'denied' : 'allowed', type: denied ? 'denied' : 'unlock' };
  });
}
function validLabel(text) {
  return typeof text === 'string' && !!text.trim() && Buffer.byteLength(text) <= 64 && !/[\x00-\x1f\x7f]/.test(text);
}
function csvCell(text) {
  const value = String(text).replace(/[\x00-\x1f\x7f]/g, '');
  return '"' + (/^\s*[=+@-]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"';
}
async function readBody(request, limit) {
  const buffers = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > limit) throw Object.assign(new Error('request too large'), { status: 413, code: 'request_too_large' });
    buffers.push(chunk);
  }
  return Buffer.concat(buffers);
}
async function readJson(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) {
    throw Object.assign(new Error('expected json'), { status: 415, code: 'expected_json' });
  }
  const bytes = await readBody(request, 2048);
  try {
    const body = JSON.parse(bytes.toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch { throw Object.assign(new Error('invalid json'), { status: 400, code: 'invalid_json' }); }
}
const hardHeaders = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'",
};
function send(response, code, body, type = 'application/json; charset=utf-8', extra = {}) {
  response.writeHead(code, { ...hardHeaders, 'Content-Type': type, ...extra });
  response.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}
const fail = (response, status, error) => send(response, status, { ok: false, error });
const ok = (response, status = 200) => send(response, status, { ok: true });
function localHost(request) {
  return /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(request.headers.host || '');
}

export function createDemoServer({ fresh = false, telegramResult = 'failed', pinSaveDelay = 0 } = {}) {
  let pin = fresh ? null : makeSecret('193857');
  let pinLength = fresh ? 0 : 6;
  let pinEntry = '';
  let lastPinKey = 0;
  const emptySetup = (phase = 'idle') => ({ phase, length: 0, first: '', entry: '', until: 0 });
  let pinSetup = emptySetup();
  const setupActive = () => ['entry', 'confirm', 'mismatch', 'saving'].includes(pinSetup.phase);
  const setupView = () => ({
    phase: pinSetup.phase, length: pinSetup.length, entered: pinSetup.entry.length, active: setupActive(),
  });
  let cards = fresh ? [] : structuredClone(mockCards);
  let events = fresh ? [] : exampleHistory();
  let nextId = events.length + 1;
  let version = '2.0.0';
  let boot = now() - (fresh ? 0 : 3550);
  let firstBootEvent = nextId;
  let browserBootEpoch = 0;
  let ntpSynced = !fresh;
  let remainingUntil = 0;
  let enrollUntil = 0;
  let uid = '';
  let nextUid = 1;
  let wifiAttempt = 0;
  let lockedUntil = 0;
  let wrongPins = 0;
  let scanUntil = 0;
  let telegramAt = 0;
  let telegram = 'disabled';
  let rebootAt = 0;
  let pendingFactory = false;
  let pendingVersion;
  const sessions = new Map();
  const defaults = () => ({ autoLock: 5, attempts: 5, lockoutSeconds: 60, telegramEnabled: false, token: '',
    adminChat: '', customerChat: '' });
  let config = defaults();
  const accessPoint = { ap: true, apSsid: 'ZhipTech-SmartDoorLock', apIp: '192.168.4.1', apOnly: false, needsChoice: true };
  let wifi = fresh ? { ...accessPoint, state: 'idle', ssid: '', ip: '' } :
    { ...accessPoint, needsChoice: false, state: 'connected', ssid: 'ZhipTech_Office', ip: '192.168.1.120', rssi: -43 };
  const clockSource = () => ntpSynced ? 'ntp' : browserBootEpoch ? 'browser' : 'none';
  const wallTime = () => ntpSynced ? now() : browserBootEpoch ? browserBootEpoch + now() - boot : null;
  const system = () => ({ version, uptime: now() - boot, heap: 183512, minimumHeap: 156840,
    synced: !!wallTime(), timeSource: clockSource(),
    nvs: true, historyPersistent: true, historyDropped: 0, otaCapacity });
  function append(method, type, result, actor) {
    events.unshift({ id: nextId++, timestamp: wallTime(), uptime: now() - boot, method, type, result, actor });
    if (events.length > 120) events.pop();
  }
  function backfillEvents() {
    const bootEpoch = wallTime() - (now() - boot);
    for (const event of events) {
      if (event.id < firstBootEvent) break;
      if (!event.timestamp) event.timestamp = bootEpoch + event.uptime;
    }
  }
  function acceptPinSetupKey(key) {
    if (pinSetup.phase === 'saving') return;
    if (pinSetup.phase === 'mismatch') pinSetup.phase = 'entry';
    pinSetup.entry += key;
    if (pinSetup.entry.length !== pinSetup.length) return;
    if (pinSetup.phase === 'entry') {
      pinSetup.first = pinSetup.entry;
      pinSetup.entry = '';
      pinSetup.phase = 'confirm';
    } else if (pinSetup.first === pinSetup.entry) {
      const candidate = pinSetup.entry;
      const saving = { ...emptySetup('saving'), length: pinSetup.length, until: Date.now() + 30_000 };
      pinSetup = saving;
      const commit = () => {
        if (pinSetup !== saving) return;
        pin = makeSecret(candidate);
        pinLength = saving.length;
        pinSetup = { ...emptySetup('saved'), length: pinLength };
        lockedUntil = wrongPins = 0;
        append('keypad', 'configuration', 'info', 'Keypad settings');
      };
      if (pinSaveDelay) setTimeout(commit, pinSaveDelay).unref();
      else commit();
    } else {
      pinSetup = { ...pinSetup, first: '', entry: '', phase: 'mismatch' };
    }
  }
  function tick() {
    if (remainingUntil && Date.now() >= remainingUntil) {
      remainingUntil = 0;
      append('system', 'lock', 'info', 'Auto Lock');
    }
    if (enrollUntil && Date.now() >= enrollUntil) { enrollUntil = 0; uid = ''; }
    if (setupActive() && Date.now() >= pinSetup.until) pinSetup = emptySetup(pinSetup.phase === 'saving' ? 'failed' : 'expired');
    if (pinEntry && Date.now() - lastPinKey >= 12000) pinEntry = '';
    if (rebootAt && Date.now() >= rebootAt) {
      rebootAt = 0;
      boot = now();
      firstBootEvent = nextId;
      browserBootEpoch = 0;
      pinSetup = emptySetup();
      pinEntry = '';
      remainingUntil = lockedUntil = 0;
      wrongPins = 0;
      sessions.clear();
      if (pendingVersion) { version = pendingVersion; pendingVersion = undefined; }
      if (pendingFactory) {
        pendingFactory = false;
        pin = null;
        pinLength = 0;
        cards = [];
        events = [];
        config = defaults();
        telegram = 'disabled';
        wifi = { ...accessPoint, state: 'idle', ssid: '', ip: '' };
      }
      ntpSynced = wifi.state === 'connected';
      append('system', 'boot', 'info', 'Startup');
    }
  }
  function sessionView(active) {
    return { authenticated: true, viaAp: true, storageReady: true, demo: true, clockNeedsSync: !wallTime(), csrf: active.csrf };
  }
  function newSession(response) {
    const value = token();
    const next = { csrf: token(), expires: Date.now() + 1800_000 };
    if (sessions.size >= 4) sessions.delete(sessions.keys().next().value);
    sessions.set(value, next);
    return send(response, 200, sessionView(next), undefined, { 'Set-Cookie': 'zdl_sid=' + value + '; Max-Age=1800; Path=/; HttpOnly; SameSite=Strict' });
  }
  function doorEvent(open, method, actor) {
    remainingUntil = open ? Date.now() + config.autoLock * 1000 : 0;
    append(method, open ? 'unlock' : 'lock', open ? 'allowed' : 'info', actor);
  }
  const restart = (factory = false, nextVersion) => {
    rebootAt = Date.now() + (nextVersion ? 2800 : 1200);
    pendingFactory = factory;
    pendingVersion = nextVersion;
  };
  return http.createServer(async (request, response) => {
    const method = request.method;
    try {
      tick();
      if (!localHost(request)) return fail(response, 403, 'invalid_host');
      const url = new URL(request.url, 'http://' + request.headers.host);
      const path = url.pathname;
      const sid = request.headers.cookie?.match(/(?:^|;\s*)zdl_sid=([a-f0-9]{48})(?:;|$)/)?.[1];
      const found = sessions.get(sid);
      const active = found?.expires > Date.now() ? found : undefined;
      const origin = request.headers.origin === url.origin;
      const mutating = method !== 'GET';
      if (method === 'GET' && (pages.has(path) || assets.has(path))) {
        if (path === '/login') return send(response, 302, '', 'text/plain', { Location: '/app' });
        const filename = pages.has(path) ? 'index.html' : path.slice(1);
        const bytes = await readFile(new URL(filename, web));
        const type = mime[extname(filename)];
        if (pages.has(path)) return send(response, 200, bytes, type);
        const tag = '"' + createHash('sha256').update(bytes).digest('hex').slice(0, 16) + '"';
        const cache = { 'Cache-Control': 'no-cache', ETag: tag };
        if (request.headers['if-none-match'] === tag) return send(response, 304, '', type, cache);
        return send(response, 200, bytes, type, cache);
      }
      if (!path.startsWith('/api/')) return fail(response, 404, 'page_not_found');
      if (rebootAt) return fail(response, 503, 'restarting');
      if (path === '/api/auth/session' && method === 'GET') {
        if ((request.headers.origin && !origin) || request.headers['sec-fetch-site'] === 'cross-site') {
          return fail(response, 403, 'invalid_origin_or_csrf');
        }
        return active ? send(response, 200, sessionView(active)) : newSession(response);
      }
      if (!active) return fail(response, 401, 'authentication_required');
      if (mutating && (!origin || active.csrf !== request.headers['x-csrf-token'])) {
        return fail(response, 403, 'invalid_origin_or_csrf');
      }
      if (path === '/api/time' && method === 'POST') {
        const { timestamp } = await readJson(request);
        if (!Number.isInteger(timestamp) || timestamp < 1704067200 || timestamp >= 4102444800) {
          return fail(response, 422, 'invalid_time');
        }
        if (!wallTime()) {
          browserBootEpoch = timestamp - (now() - boot);
          backfillEvents();
        }
        return ok(response);
      }
      if (path === '/api/status' && method === 'GET') {
        const day = Math.floor(((wallTime() || 0) + 25200) / 86400);
        const today = events.filter(event => event.timestamp && Math.floor((event.timestamp + 25200) / 86400) === day);
        return send(response, 200, {
          door: { locked: !remainingUntil, servo: true, rfid: true, remainingMs: Math.max(0, remainingUntil - Date.now()),
            lockoutMs: Math.max(0, lockedUntil - Date.now()), pinChecking: false },
          keypad: !!pin, pinLength, autoLock: config.autoLock, cards: cards.length, wifi, system: system(), telegram, recent: events.slice(0, 5),
          stats: { allowed: today.filter(event => event.result === 'allowed').length, denied: today.filter(event => event.result === 'denied').length,
            unknownTime: events.filter(event => !event.timestamp && event.result !== 'info').length },
        });
      }
      if (path === '/api/system' && method === 'GET') return send(response, 200, { ...system(), wifi });
      if (path === '/api/config' && method === 'GET') {
        return send(response, 200, { autoLock: config.autoLock, attempts: config.attempts, lockoutSeconds: config.lockoutSeconds,
          pinSet: !!pin, pinLength, telegramEnabled: config.telegramEnabled, telegramTokenSet: !!config.token,
          adminChat: config.adminChat, customerChat: config.customerChat, telegram, wifi });
      }
      if ((path === '/api/door/lock' || path === '/api/door/unlock') && method === 'POST') {
        doorEvent(path.endsWith('/unlock'), 'web', 'Administrator');
        return ok(response, 202);
      }
      if (path === '/api/cards' && method === 'GET') {
        return send(response, 200, { capacity: 40, enrollmentMs: Math.max(0, enrollUntil - Date.now()), uid, cards });
      }
      if (path === '/api/cards/enroll' && ['POST', 'DELETE'].includes(method)) {
        enrollUntil = method === 'POST' ? Date.now() + 30_000 : 0;
        uid = '';
        return ok(response, method === 'POST' ? 202 : 200);
      }
      if (path === '/api/demo/card' && method === 'POST') {
        if (!enrollUntil) return fail(response, 409, 'scan_required');
        if (!uid) uid = (0xAC0A0100 + nextUid++).toString(16).toUpperCase();
        return ok(response);
      }
      if (path === '/api/demo/keypad' && method === 'POST') {
        let { candidate, key } = await readJson(request);
        if (key !== undefined) {
          if (typeof key !== 'string' || !keypadSymbol.test(key)) return fail(response, 422, 'invalid_pin');
          if (setupActive()) { acceptPinSetupKey(key); return ok(response, 202); }
          if (!pin || lockedUntil > Date.now()) return ok(response, 202);
          lastPinKey = Date.now();
          pinEntry += key;
          if (pinEntry.length !== pinLength) return ok(response, 202);
          candidate = pinEntry;
          pinEntry = '';
        }
        if (!pin || lockedUntil > Date.now()) return fail(response, 409, 'door_unavailable');
        if (setupActive() || !pinValid(candidate) || candidate.length !== pinLength) {
          return fail(response, 422, 'invalid_pin');
        }
        if (checkSecret(candidate, pin)) { wrongPins = 0; doorEvent(true, 'keypad', 'Keypad PIN'); }
        else if (++wrongPins >= config.attempts) {
          wrongPins = 0;
          lockedUntil = Date.now() + config.lockoutSeconds * 1000;
          append('keypad', 'lockout', 'denied', 'Keypad PIN');
        } else append('keypad', 'denied', 'denied', 'Keypad PIN');
        return ok(response, 202);
      }
      if (path === '/api/keypad/setup') {
        if (method === 'POST') {
          const { length } = await readJson(request);
          if (!Number.isInteger(length) || length < 4 || length > 12) return fail(response, 422, 'invalid_pin_length');
          if (setupActive()) return fail(response, 409, 'pin_setup_unavailable');
          pinSetup = { ...emptySetup('entry'), length, until: Date.now() + 60_000 };
          pinEntry = '';
        } else if (method === 'DELETE') pinSetup = emptySetup();
        return send(response, 200, setupView());
      }
      const cardPath = /^\/api\/cards\/([0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})$/.exec(path);
      if ((path === '/api/cards' && method === 'POST') || (cardPath && ['DELETE', 'PUT'].includes(method))) {
        const create = method === 'POST';
        const body = method === 'DELETE' ? {} : await readJson(request);
        const id = create ? body.id : cardPath[1];
        const index = cards.findIndex(card => card.id === id);
        if (method !== 'DELETE' && (!validLabel(body.name) || typeof body.enabled !== 'boolean')) return fail(response, 422, 'invalid_card');
        if (create) {
          if (!uid || id !== uid) return fail(response, 409, 'scan_required');
          if (index >= 0) return fail(response, 409, 'duplicate_card');
          if (cards.length >= 40) return fail(response, 409, 'card_capacity');
          cards.push({ id, name: body.name.trim(), enabled: body.enabled });
          enrollUntil = 0; uid = '';
        } else {
          if (index < 0) return fail(response, 404, 'card_not_found');
          if (method === 'DELETE') cards.splice(index, 1);
          else cards[index] = { id, name: body.name.trim(), enabled: body.enabled };
        }
        append('web', 'configuration', 'info', method === 'DELETE' ? 'Card removed' : 'Card settings');
        return ok(response, create ? 201 : 200);
      }
      if (path === '/api/keypad' && method === 'PUT') {
        const body = await readJson(request);
        if (!Number.isInteger(body.attempts) || body.attempts < 3 || body.attempts > 10 ||
            !Number.isInteger(body.lockoutSeconds) || body.lockoutSeconds < 15 || body.lockoutSeconds > 900) {
          return fail(response, 422, 'invalid_limits');
        }
        if (body.pin) {
          if (!pinValid(body.pin)) return fail(response, 422, 'invalid_pin');
          if (body.pin !== body.confirm) return fail(response, 422, 'pin_mismatch');
          pin = makeSecret(body.pin);
          pinLength = body.pin.length;
          pinEntry = '';
          pinSetup = emptySetup();
        }
        config.attempts = body.attempts;
        config.lockoutSeconds = body.lockoutSeconds;
        lockedUntil = wrongPins = 0;
        append('web', 'configuration', 'info', 'Keypad settings');
        return ok(response);
      }
      if (path === '/api/history' && method === 'DELETE') { events = []; return ok(response); }
      if ((path === '/api/history' || path === '/api/history/export') && method === 'GET') {
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        const filters = ['method', 'result', 'type'];
        if (Buffer.byteLength(q) > 96) return fail(response, 422, 'query_too_long');
        const filtered = events.filter(event => filters.every(key => !url.searchParams.get(key) || url.searchParams.get(key) === event[key]) &&
          (!q || event.actor.toLowerCase().includes(q) || String(event.id) === q));
        if (path.endsWith('/export')) {
          const csv = ['\uFEFFid,timestamp_utc,uptime_seconds,method,actor,result,type',
            ...filtered.map(event => [event.id, event.timestamp ? new Date(event.timestamp * 1000).toISOString() : '',
              event.uptime, event.method, csvCell(event.actor), event.result, event.type].join(','))].join('\r\n') + '\r\n';
          return send(response, 200, csv, 'text/csv; charset=utf-8', { 'Content-Disposition': 'attachment; filename="zhiptech-access-history.csv"' });
        }
        const page = Number(url.searchParams.get('page') || 1);
        if (!Number.isInteger(page) || page < 1 || page > 12) return fail(response, 422, 'invalid_page');
        return send(response, 200, { total: filtered.length, page, pageSize: 10, synced: system().synced,
          events: filtered.slice((page - 1) * 10, page * 10) });
      }
      if (path === '/api/config' && method === 'PUT') {
        const body = await readJson(request);
        if (body.group === 'lock') {
          if (!Number.isInteger(body.autoLock) || body.autoLock < 1 || body.autoLock > 120) return fail(response, 422, 'invalid_auto_lock');
          config.autoLock = body.autoLock;
        } else if (body.group === 'telegram') {
          const token = body.clearToken ? '' : body.token || config.token;
          if (typeof body.enabled !== 'boolean' || (token && !/^\d{4,}:[\w-]{20,}$/.test(token)) ||
              !/^-?\d*$/.test(body.adminChat || '') || !/^-?\d*$/.test(body.customerChat || '') ||
              (body.enabled && (!token || !body.adminChat))) return fail(response, 422, 'invalid_telegram');
          config = { ...config, token, telegramEnabled: body.enabled, adminChat: body.adminChat, customerChat: body.customerChat };
          telegram = body.enabled ? 'ready' : 'disabled';
        } else return fail(response, 422, 'invalid_settings_group');
        append('web', 'configuration', 'info', 'System settings');
        return ok(response);
      }
      if (path === '/api/telegram/test' && method === 'POST') {
        if (!config.telegramEnabled) return fail(response, 409, 'telegram_disabled');
        if (Date.now() < telegramAt) return fail(response, 429, 'telegram_busy');
        telegramAt = Date.now() + 15_000;
        telegram = 'queued';
        setTimeout(() => {
          if (config.telegramEnabled) telegram = wifi.state === 'connected' ? telegramResult : 'offline';
        }, 550).unref();
        return ok(response, 202);
      }
      if (path === '/api/wifi/scan' && method === 'GET') {
        if (!scanUntil) scanUntil = Date.now() + 450;
        const scanning = scanUntil > Date.now();
        return send(response, 200, { scanning, failed: false, networks: scanning ? [] : networks });
      }
      if (path === '/api/wifi/status' && method === 'GET') return send(response, 200, wifi);
      if (path === '/api/wifi/offline' && method === 'POST') {
        ++wifiAttempt;
        wifi = { ...accessPoint, apOnly: true, needsChoice: false, state: 'idle', ssid: '', ip: '' };
        return ok(response);
      }
      if (path === '/api/wifi/connect' && method === 'POST') {
        const body = await readJson(request);
        if (!body.ssid || typeof body.ssid !== 'string' || Buffer.byteLength(body.ssid) > 32 ||
            typeof body.password !== 'string' || (body.password && !/^.{8,63}$|^[0-9A-Fa-f]{64}$/.test(body.password))) {
          return fail(response, 422, 'invalid_wifi_credentials');
        }
        if (wifi.state === 'connecting') return fail(response, 409, 'wifi_connecting');
        const previous = wifi;
        const attempt = ++wifiAttempt;
        wifi = { ...accessPoint, apOnly: previous.apOnly, needsChoice: previous.needsChoice, state: 'connecting', ssid: body.ssid, ip: '' };
        setTimeout(() => {
          if (attempt !== wifiAttempt) return;
          if (body.password === 'wrong-pass') {
            wifi = { ...accessPoint, apOnly: previous.apOnly, needsChoice: previous.needsChoice, state: 'failed', ssid: '', ip: '' };
            if (previous.state === 'connected') setTimeout(() => {
              if (attempt === wifiAttempt && wifi.state === 'failed') wifi = previous;
            }, 2000).unref();
          } else {
            wifi = { ...accessPoint, needsChoice: false, state: 'connected', ssid: body.ssid, ip: '192.168.1.120', rssi: -43 };
            ntpSynced = true;
            backfillEvents();
          }
        }, 2300).unref();
        return ok(response, 202);
      }
      if ((path === '/api/system/restart' || path === '/api/system/factory-reset') && method === 'POST') {
        const body = await readJson(request);
        const factory = path.endsWith('factory-reset');
        if (body.confirm !== true) return fail(response, 422, 'confirmation_required');
        if (remainingUntil) return fail(response, 409, 'lock_before_update');
        if (factory) ++wifiAttempt;
        restart(factory);
        return ok(response, 202);
      }
      if (path === '/api/firmware/update' && method === 'POST') {
        if (remainingUntil) return fail(response, 409, 'lock_before_update');
        const boundary = /boundary=([-\w]{1,80})$/.exec(request.headers['content-type'] || '')?.[1];
        if (!boundary) return fail(response, 415, 'missing_firmware');
        const payload = await readBody(request, otaCapacity + 1024);
        const start = payload.indexOf('\r\n\r\n');
        const end = payload.lastIndexOf('\r\n--' + boundary + '--');
        if (start < 0 || end <= start || !/filename="[^"\r\n]+\.bin"/.test(payload.subarray(0, start).toString())) {
          return fail(response, 415, 'firmware_extension');
        }
        const image = payload.subarray(start + 4, end);
        if (image.toString('ascii', 0, 8) !== 'ZDL2OTA1') return fail(response, 422, 'invalid_firmware_metadata');
        let key;
        try { key = createPublicKey(await readFile(new URL('../keys/ota-public.pem', import.meta.url))); }
        catch { return fail(response, 503, 'ota_begin'); }
        if (!verifyOta(image, key)) return fail(response, 422, 'firmware_signature');
        const nextVersion = image.toString('ascii', 28, 44).split('\0')[0];
        const parts = value => value.split('.').reduce((total, entry) => total * 1000 + Number(entry), 0);
        if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(nextVersion) || parts(nextVersion) < parts(version)) return fail(response, 422, 'firmware_version');
        append('web', 'update', 'info', 'Firmware update');
        restart(false, nextVersion);
        return send(response, 200, { ok: true, version: nextVersion, restartSeconds: 3 });
      }
      return fail(response, 404, 'endpoint_not_found');
    } catch (error) {
      if (!response.headersSent) fail(response, error.status || 500, error.code || 'internal_error');
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.ZDL_DEMO_PORT || 4177);
  createDemoServer({ fresh: process.argv.includes('--fresh') }).listen(port, '127.0.0.1', () => {
    console.log('ZhipTech Smart Door Lock DEMO · http://127.0.0.1:' + port + '/');
  });
}
