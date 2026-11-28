import { api, messageFor, syncDeviceClock, updateSession, upload, ApiError } from './api.js';
import { icon } from './icons.js';
import { badge, brand, button, dashboard, deviceCard, escape, eventTable, hero, nav, pageCopy,
  safeIp, statusList, systemDetails, telegramStates, themeMenu, themeOptions } from './views.js';

const shell = document.querySelector('#shell');
const dialog = document.querySelector('#confirm');
const route = location.pathname;
let session = {};
let data;
let refreshStatus;
let refreshCards;
const find = (selector) => document.querySelector(selector);

function display(selector, markup) {
  const element = find(selector);
  if (!element || element.previousMarkup === markup) return;
  const focus = element.contains(document.activeElement) ? document.activeElement.dataset.action : '';
  element.innerHTML = markup;
  element.previousMarkup = markup;
  if (focus) [...element.querySelectorAll('[data-action]')].find(item => item.dataset.action === focus)?.focus();
}
function pollVisible(read) {
  let timer;
  let pending;
  let delay = 6000;
  function tick() {
    clearTimeout(timer);
    if (document.hidden) return;
    if (!pending) {
      pending = read().then(interval => { delay = interval; }).finally(() => {
        pending = undefined;
        if (!document.hidden) timer = setTimeout(tick, delay);
      });
    }
    return pending;
  }
  document.addEventListener('visibilitychange', tick);
  window.addEventListener('online', tick);
  return async () => {
    if (pending) await pending;
    return tick();
  };
}
function toast(text, error = false) {
  const note = document.createElement('p');
  note.className = 'toast' + (error ? ' error' : '');
  note.textContent = text;
  find('#notice').append(note);
  setTimeout(() => note.remove(), 4500);
}
function confirmAction(title, message, { destructive = false } = {}) {
  const focus = document.activeElement;
  find('#confirm-title').textContent = title;
  find('#confirm-message').textContent = message;
  const action = find('#confirm-submit');
  action.className = 'button ' + (destructive ? 'destructive' : 'primary');
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      const reply = dialog.returnValue === 'confirm';
      focus?.focus();
      resolve(reply);
    }, { once: true });
    dialog.showModal();
  });
}
function syncTheme() {
  const mode = window.zdlTheme.get();
  const selected = themeOptions.find(([value]) => value === mode);
  document.querySelectorAll('[data-theme-choice]').forEach(control => {
    const active = control.dataset.themeChoice === mode;
    control.setAttribute('aria-pressed', String(active));
    const mark = control.querySelector('.selected');
    if (mark) mark.hidden = !active;
  });
  const themeIcon = find('[data-theme-icon]');
  if (themeIcon) themeIcon.innerHTML = icon(selected[1], 19);
}
document.addEventListener('zdl-theme', syncTheme);
function applySession(next) {
  session = next;
  updateSession(next);
}
function link(path, text, symbol = 'arrow') {
  return `<a class="button secondary" href="${path}">${icon(symbol, 18)}${text}</a>`;
}
function panel(title, symbol, content, id = '') {
  return `<section class="surface"${id ? ` id="${id}"` : ''}><h2>${icon(symbol, 21)} ${title}</h2>${content}</section>`;
}
const demoTag = () => session.demo ? badge('โหมดจำลอง', 'demo') : '';
function layout(content) {
  const [title, intro] = pageCopy[route] ?? pageCopy['/app'];
  document.title = title + ' · ZhipTech';
  const links = nav.map(([url, symbol, text]) => `<a href="${url}"${url === route ? ' aria-current="page"' : ''}>${icon(symbol, 23)}${text}</a>`);
  shell.innerHTML = `<div class="layout">
    <button type="button" aria-label="ปิดเมนู" class="drawer-backdrop" id="drawer-backdrop" tabindex="-1" data-action="close-drawer"></button>
    <aside class="sidebar" id="sidebar">${brand({ sidebar: true })}
      <button type="button" class="drawer-close" data-action="close-drawer" aria-label="ปิดเมนู">${icon('close', 19)}</button>
      <nav class="nav" aria-label="เมนูหลัก">${links.slice(0, 6).join('')}</nav>
      <nav class="nav nav-secondary" aria-label="ข้อมูลอุปกรณ์">${links[6]}</nav>
      <div class="device-card" id="device">${deviceCard(null, false)}</div>
    </aside>
    <div class="workspace">
      <header class="topbar"><div><div class="title"><button id="nav-toggle" type="button" class="button nav-toggle" data-action="drawer"
        aria-controls="sidebar" aria-expanded="false" aria-label="เปิดเมนู">${icon('menu', 20)}</button><h1>${title}</h1>
        ${route === '/app' ? '<span class="brand-label">ZhipTech</span>' : ''}</div><p>${intro}</p></div>
        <div class="toolbar">${demoTag()}<span id="connection"></span>${themeMenu()}
        </div>
      </header>
      ${session.demo ? `<div class="mobile-demo">${demoTag()}</div>` : ''}
      <main class="content" id="main" tabindex="-1">${content}</main>
      <footer class="footer" id="footer"><span>${icon('chip', 17)} ESP32 Local Web Server</span><span>${session.demo ? 'โหมดจำลอง · ' : ''}ZhipTech Smart Door Lock V2</span></footer>
    </div></div>`;
  syncTheme();
}
function portal(title, intro, symbol, content) {
  document.title = title + ' · ZhipTech';
  shell.innerHTML = `<div class="login-layout"><header class="login-top">${brand()}<div class="toolbar">${demoTag()}${themeMenu()}</div></header>
   <main id="main" class="portal" tabindex="-1"><section class="surface"><div class="metric-tile">${icon(symbol, 28)}</div>
   <h1>${title}</h1><p class="muted">${intro}</p>${content}</section></main></div>`;
  syncTheme();
}
function mountDashboard() {
  layout(`<div id="hero"><div class="lock-hero"><div class="skeleton lock-tile"></div><div class="stack"><div class="skeleton"></div><div class="skeleton"></div></div></div></div><div id="dashboard" class="stack" aria-busy="true"><div class="skeleton"></div><p class="muted">กำลังโหลดสถานะอุปกรณ์…</p></div>`);
}
async function readStatus() {
  let online = false;
  try {
    data = await api('/status');
    online = true;
  } catch { /* Retain last-known values and disable door commands. */ }
  display('#hero', hero(data, online));
  find('#dashboard')?.removeAttribute('aria-busy');
  if (data) {
    display('#dashboard', dashboard(data, online));
    display('#footer', `<span>${icon('chip', 17)} ESP32 Local Web Server</span><span>${icon('map', 17)} IP · ${escape(data.wifi.ip || data.wifi.apIp || '—')}</span>
      <span>${icon('wifi', 17)} ${escape(data.wifi.ssid || data.wifi.apSsid)}</span><span>${session.demo ? 'โหมดจำลอง · ' : ''}ZhipTech Smart Door Lock V2</span>`);
  } else display('#dashboard', `<p class="error-box">ติดต่อ ESP32 ไม่ได้ ระบบจะลองเชื่อมต่ออีกครั้ง</p>`);
  display('#device', deviceCard(data, online));
  display('#connection', `<span class="badge online ${online ? 'success' : 'warning'}">${online ? 'ออนไลน์' : 'ออฟไลน์'}</span>`);
  if (!online) return 6000;
  if (data.door.pinChecking) return 350;
  return data.door.locked ? 3000 : 1000;
}
function setDrawer(open) {
  const sidebar = find('#sidebar');
  const trigger = find('#nav-toggle');
  if (!sidebar || !matchMedia('(max-width:720px)').matches && open) return;
  sidebar.toggleAttribute('data-open', open);
  find('#drawer-backdrop').toggleAttribute('data-open', open);
  trigger.setAttribute('aria-expanded', String(open));
  if (open) sidebar.querySelector('.drawer-close').focus();
  else trigger.focus();
}
document.addEventListener('keydown', event => {
  const sidebar = find('#sidebar[data-open]');
  if (event.key === 'Escape') {
    if (sidebar) setDrawer(false);
    else {
      const opened = find('.menu-wrap[open]');
      if (opened) { opened.open = false; opened.querySelector('summary').focus(); }
    }
  }
  if (event.key === 'Tab' && sidebar) {
    const candidates = [...sidebar.querySelectorAll('a,button')];
    const first = candidates[0];
    const last = candidates.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
});
function handleForm(id, handler) {
  find(id).addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const action = event.submitter || form.querySelector('[type=submit]');
    const info = form.querySelector('.text-error');
    if (info) info.textContent = '';
    if (action) action.disabled = true;
    try {
      await handler(new FormData(form), form);
    } catch (error) {
      const text = messageFor(error);
      if (info) { info.textContent = text; info.focus(); }
      else toast(text, true);
    } finally {
      if (action) action.disabled = false;
    }
  });
}
const errorText = '<p class="text-error" aria-live="polite" tabindex="-1"></p>';
const submit = (text, symbol = 'check') => `<button type="submit" class="button primary">${icon(symbol, 18)} ${text}</button>`;
const submitRow = (text, symbol) => `${errorText}<div class="actions">${submit(text, symbol)}</div>`;
const textInput = (label, name, attrs = '') => `<label>${label}<input name="${name}" ${attrs}></label>`;
function passwordInput(label, name, attrs) {
  const id = 'password-field-' + name;
  const toggleLabel = label.startsWith('ยืนยัน') ? 'รหัสผ่านช่องยืนยัน' : label;
  return `<div class="password-field"><label for="${id}">${label}</label>
    <div class="password-wrap"><input id="${id}" name="${name}" type="password" ${attrs}>
      <button class="password-toggle" type="button" aria-controls="${id}" aria-label="แสดง${toggleLabel}" data-password-label="${toggleLabel}">${icon('eye', 20)}</button>
    </div></div>`;
}
const check = (label, name, checked = false) => `<label class="check"><input type="checkbox" name="${name}"${checked ? ' checked' : ''}>${label}</label>`;
function connectionLink(wifi) {
  const local = safeIp(wifi.ip);
  return local && local !== location.hostname ? `<p class="hint">เมื่ออยู่ในเครือข่ายเดียวกัน เปิด <a href="http://${local}/app">${local}</a></p>` : '';
}
async function wifiSetup() {
  const wifi = await api('/wifi/status');
  const configure = new URLSearchParams(location.search).has('wifi');
  if (!configure && !wifi.needsChoice) return location.replace('/app');
  portal('ตั้งค่า Wi-Fi', 'เชื่อม Wi-Fi บ้าน 2.4 GHz หรือใช้งานผ่าน Wi-Fi ของ ESP32 โดยตรง', 'wifi', `<form id="wifi-form" class="stack">
    <div class="networks" id="networks" aria-busy="true"><p class="muted">กำลังค้นหาเครือข่าย…</p></div>
    ${textInput('ชื่อเครือข่าย (SSID)', 'ssid', 'required maxlength="32" autocomplete="off" spellcheck="false"')}
    ${passwordInput('รหัสผ่าน Wi-Fi', 'password', 'maxlength="64" autocomplete="off"')}
    <p class="hint">เว้นว่างสำหรับเครือข่ายที่ไม่ใช้รหัสผ่าน</p>
    ${errorText}<div class="actions">${submit('เชื่อมต่อ Wi-Fi', 'wifi')}
      ${session.viaAp ? button('ไม่ใช้ Wi-Fi บ้าน', 'arrow', 'offline') : link('/app', 'กลับไป Dashboard')}</div>
  </form>`);
  let selected = '';
  const scan = async () => {
    try {
      const result = await api('/wifi/scan');
      find('#networks').setAttribute('aria-busy', String(result.scanning));
      display('#networks', result.scanning ? '<p class="muted">กำลังค้นหาเครือข่าย…</p>' : result.networks.length ?
        result.networks.map(item => `<button type="button" aria-pressed="${selected === item.ssid}" data-ssid="${escape(item.ssid)}">
          ${icon(item.secured ? 'lock' : 'wifi', 17)}<span>${escape(item.ssid)}</span><small>${escape(item.rssi)} dBm</small></button>`).join('') :
        '<p class="muted">ยังไม่พบเครือข่ายใกล้เคียง กรอกชื่อเครือข่ายได้โดยตรง</p>');
      if (result.scanning) setTimeout(scan, 1050);
    } catch (error) {
      find('#networks').setAttribute('aria-busy', 'false');
      display('#networks', `<p class="text-error">${escape(messageFor(error))}</p>${button('ค้นหาใหม่', 'refresh', 'rescan')}`);
      find('[data-action=rescan]').onclick = () => void scan();
    }
  };
  find('#networks').addEventListener('click', event => {
    const network = event.target.closest('[data-ssid]');
    if (network) {
      selected = network.dataset.ssid;
      find('#wifi-form [name=ssid]').value = selected;
      find('#wifi-form [name=password]').focus();
      find('#networks').querySelectorAll('[data-ssid]').forEach(item => item.setAttribute('aria-pressed', String(item === network)));
    }
  });
  handleForm('#wifi-form', async form => {
    await api('/wifi/connect', { method: 'POST', body: { ssid: form.get('ssid'), password: form.get('password') } });
    location.assign('/connecting');
  });
  await scan();
}
async function connecting() {
  portal('กำลังเชื่อมต่อ Wi-Fi', 'ESP32 กำลังตรวจสอบเครือข่ายที่เลือก', 'wifi',
    '<div class="stack" id="connect-status" aria-live="polite"><p>รอสักครู่…</p></div>');
  const started = Date.now();
  const poll = async () => {
    try {
      const wifi = await api('/wifi/status');
      if (wifi.state === 'connected') {
        location.replace('/app');
        return;
      }
      if (wifi.state === 'failed' || wifi.state === 'idle') {
        display('#connect-status', `<p class="error-box">เชื่อมต่อเครือข่ายไม่สำเร็จ ตรวจสอบชื่อและรหัสผ่าน Wi-Fi</p>
          <div class="actions">${link('/?wifi=1', 'กลับไปตั้งค่า Wi-Fi', 'refresh')}${session.viaAp ? button('ไม่ใช้ Wi-Fi บ้าน', 'arrow', 'offline') : link('/app', 'เปิด Dashboard')}</div>`);
        return;
      }
      display('#connect-status', `<div class="wifi-wait" aria-hidden="true"></div><p>กำลังเชื่อมต่อ ${escape(wifi.ssid)}…</p>`);
    } catch {
      if (Date.now() - started > 8000) {
        display('#connect-status', `<p class="banner">เชื่อมต่อ Access Point ของอุปกรณ์ แล้วเปิดหน้าเชื่อมต่ออีกครั้ง</p>
          <a class="button secondary" href="http://192.168.4.1/connecting">เปิด 192.168.4.1</a>`);
      }
    }
    if (Date.now() - started < 60000) setTimeout(poll, 1200);
  };
  await poll();
}
async function cards() {
  layout(`<section class="surface stack"><div class="section-head"><h2>${icon('card')} บัตรที่ลงทะเบียน</h2>
    ${button('ลงทะเบียนบัตร', 'plus', 'enroll', 'primary')}</div><div id="enrollment"></div>
    <div id="card-list" aria-busy="true"><div class="skeleton"></div></div>
    <p class="hint">เครื่องอ่าน RC522 ตรวจสอบ UID ของบัตร UID ของบัตรบางชนิดสามารถคัดลอกได้</p></section>`);
  let enrollmentId = '';
  let list = [];
  refreshCards = pollVisible(async () => {
    try {
      const result = await api('/cards');
      list = result.cards;
      find('#card-list').removeAttribute('aria-busy');
      display('#card-list', `<p class="hint">ใช้พื้นที่ ${list.length} / ${result.capacity} บัตร</p>
        <div class="table-wrap" role="region" aria-label="ตารางบัตร RFID" tabindex="0"><table>
        <thead><tr><th scope="col">เจ้าของบัตร</th><th scope="col">UID</th><th scope="col">สิทธิ์</th><th scope="col">จัดการ</th></tr></thead><tbody>
        ${list.length ? list.map(card => `<tr><td>${escape(card.name)}</td><td>${escape(card.id)}</td><td>${badge(card.enabled ? 'เปิดใช้งาน' : 'ปิดสิทธิ์', card.enabled ? 'success' : 'neutral')}</td>
          <td><div class="table-actions"><button type="button" class="button secondary" data-edit="${escape(card.id)}" aria-label="แก้ไขบัตร ${escape(card.name)}">${icon('edit', 17)} แก้ไข</button>
          <button type="button" class="button destructive" data-remove="${escape(card.id)}" aria-label="ลบบัตร ${escape(card.name)}">${icon('trash', 17)} ลบ</button></div></td></tr>`).join('') :
          '<tr><td class="empty" colspan="4">ยังไม่มีบัตร RFID</td></tr>'}</tbody></table></div>`);
      const remaining = Math.ceil(result.enrollmentMs / 1000);
      if (result.uid && result.uid !== enrollmentId) {
        enrollmentId = result.uid;
        display('#enrollment', `<div class="banner"><strong>พบบัตร UID ${escape(result.uid)}</strong>
          <form class="stack" id="enroll-form">${textInput('ชื่อเจ้าของบัตร', 'name', 'required maxlength="64" autocomplete="off"')}
            ${check('เปิดสิทธิ์ใช้งาน', 'enabled', true)}${submitRow('บันทึกบัตร')}
            ${button('ยกเลิกการลงทะเบียน', 'close', 'cancel-enroll')}</form></div>`);
        handleForm('#enroll-form', async form => {
          await api('/cards', { method: 'POST', body: { id: result.uid, name: form.get('name'), enabled: form.has('enabled') } });
          toast('บันทึกบัตรแล้ว');
          await refreshCards();
        });
      } else if (!result.uid && remaining) {
        enrollmentId = '';
        display('#enrollment', `<div class="banner stack"><p>แตะบัตรที่เครื่องอ่าน · เหลือ ${remaining} วินาที</p>
          <div class="actions">${session.demo ? button('จำลองการแตะบัตร', 'radio', 'demo-card') : ''}
          ${button('ยกเลิก', 'close', 'cancel-enroll')}</div></div>`);
      } else if (!remaining && !find('#edit-form')) {
        enrollmentId = '';
        display('#enrollment', '');
      }
      return remaining ? 1200 : 6000;
    } catch (error) {
      display('#card-list', `<p class="error-box">${escape(messageFor(error))}</p>`);
      return 6000;
    }
  });
  find('#card-list').addEventListener('click', async event => {
    const edit = event.target.closest('[data-edit]');
    const remove = event.target.closest('[data-remove]');
    const id = edit?.dataset.edit ?? remove?.dataset.remove;
    const card = list.find(item => item.id === id);
    if (!card) return;
    if (remove) {
      if (!await confirmAction('ลบบัตร RFID', 'ลบสิทธิ์ของ ' + card.name + ' ออกจากอุปกรณ์?', { destructive: true })) return;
      try {
        await api('/cards/' + encodeURIComponent(id), { method: 'DELETE' });
        toast('ลบบัตรแล้ว');
        await refreshCards();
      } catch (error) { toast(messageFor(error), true); }
      return;
    }
    display('#enrollment', `<div class="banner"><strong>แก้ไขบัตร ${escape(id)}</strong>
      <form id="edit-form" class="stack">${textInput('ชื่อเจ้าของบัตร', 'name', 'required maxlength="64" autocomplete="off" value="' + escape(card.name) + '"')}
      ${check('เปิดสิทธิ์ใช้งาน', 'enabled', card.enabled)}${submitRow('บันทึกการแก้ไข')}
      ${button('ยกเลิกการแก้ไข', 'close', 'cancel-edit')}</form></div>`);
    find('#edit-form input').focus();
    handleForm('#edit-form', async form => {
      await api('/cards/' + encodeURIComponent(id), { method: 'PUT', body: { name: form.get('name'), enabled: form.has('enabled') } });
      toast('บันทึกการแก้ไขแล้ว');
      display('#enrollment', '');
      await refreshCards();
    });
  });
  await refreshCards();
}
async function keypad() {
  const [config, setup] = await Promise.all([api('/config'), api('/keypad/setup')]);
  function pinStatus(settings) {
    const legacyHint = settings.pinSet && !settings.pinLength
      ? '<p class="hint">ถ้าใช้ PIN เดิม ให้กด * ต่อท้ายครั้งแรกเพื่อให้อุปกรณ์จำจำนวนหลัก</p>' : '';
    return badge(settings.pinSet ? 'ตั้งค่า PIN แล้ว' : 'ยังไม่มี PIN', settings.pinSet ? 'success' : 'warning') + legacyHint;
  }
  layout(panel('PIN และการระงับชั่วคราว', 'keypad', `<div id="pin-status">${pinStatus(config)}</div>
    <form id="pin-setup-form" class="stack"><fieldset class="stack">
      ${textInput('จำนวนหลักของ PIN', 'length', 'type="number" min="4" max="12" required value="' + (config.pinLength || 6) + '"')}
      <p class="hint">กดรหัสบนคีย์แพดจริงสองรอบ ใช้ได้ทุกปุ่ม 0–9, A–D, * และ # ระบบตรวจอัตโนมัติเมื่อกดครบจำนวนปุ่ม</p>
      ${submitRow('เริ่มตั้ง PIN บนคีย์แพด', 'keypad')}
    </fieldset></form>
    <p class="hint" id="pin-setup-status" role="status"></p>
    <button type="button" class="button secondary" id="cancel-pin-setup" hidden>ยกเลิกการตั้ง PIN</button>
    <form id="pin-limits-form" class="stack">
      <div class="form-columns">
        ${textInput('จำนวนครั้งที่กรอกผิด', 'attempts', 'type="number" min="3" max="10" required value="' + config.attempts + '"')}
        ${textInput('ระยะระงับ (วินาที)', 'lockoutSeconds', 'type="number" min="15" max="900" required value="' + config.lockoutSeconds + '"')}</div>
      ${submitRow('บันทึกการตั้งค่าการระงับ')}
    </form>`));
  const endpoint = '/keypad/setup';
  let timer;
  let revision = 0;
  let active = false;
  const cancel = find('#cancel-pin-setup');
  const progressMessage = find('#pin-setup-status');
  function showSetup(status, notice = '') {
    const progress = status.entered + '/' + status.length;
    const messages = {
      entry: 'กด PIN รอบแรกบนคีย์แพด · ' + progress,
      confirm: 'กด PIN เดิมอีกครั้งบนคีย์แพด · ' + progress,
      mismatch: 'รหัสสองรอบไม่ตรงกัน ให้เริ่มกด PIN รอบแรกใหม่',
      saving: 'กำลังบันทึก PIN',
      saved: 'บันทึก PIN แล้ว กดครบ ' + status.length + ' หลักเพื่อปลดล็อก',
      failed: 'บันทึก PIN ไม่สำเร็จ กรุณาเริ่มใหม่',
      expired: 'หมดเวลาตั้ง PIN กรุณาเริ่มใหม่',
    };
    active = status.active;
    find('#pin-setup-form fieldset').disabled = active;
    cancel.hidden = !active;
    progressMessage.textContent = notice || messages[status.phase] || '';
    if (status.phase === 'saved') display('#pin-status', pinStatus({ pinSet: true, pinLength: status.length }));
    scheduleRefresh();
  }
  function scheduleRefresh() {
    clearTimeout(timer);
    if (active && !document.hidden) timer = setTimeout(refreshSetup, 800);
  }
  async function refreshSetup() {
    if (!active || document.hidden) return;
    const current = revision;
    try {
      const status = await api(endpoint, { timeout: 2200 });
      if (current !== revision) return;
      if (status.phase === 'idle') {
        const latest = await api('/config', { timeout: 2200 });
        if (current !== revision) return;
        display('#pin-status', pinStatus(latest));
        showSetup(status, 'การตั้ง PIN รอบนี้สิ้นสุดแล้ว ตรวจสถานะ PIN ด้านบนหรือเริ่มตั้งใหม่');
      } else showSetup(status);
    } catch {
      if (current === revision) {
        progressMessage.textContent = 'ESP32 ยังไม่ตอบสนอง กำลังลองเชื่อมต่อใหม่…';
        scheduleRefresh();
      }
    }
  }
  document.addEventListener('visibilitychange', scheduleRefresh);
  async function changeSetup(method, body) {
    ++revision;
    clearTimeout(timer);
    try { showSetup(await api(endpoint, { method, body })); }
    finally { scheduleRefresh(); }
  }
  showSetup(setup);
  handleForm('#pin-setup-form', form => changeSetup('POST', { length: Number(form.get('length')) }));
  cancel.addEventListener('click', async () => {
    cancel.disabled = true;
    try { await changeSetup('DELETE'); }
    catch (error) { toast(messageFor(error), true); }
    finally { cancel.disabled = false; }
  });
  handleForm('#pin-limits-form', async form => {
    await api('/keypad', { method: 'PUT', body: {
      attempts: Number(form.get('attempts')), lockoutSeconds: Number(form.get('lockoutSeconds')),
    } });
    toast('บันทึกการตั้งค่าการระงับแล้ว');
  });
}
const select = (label, name, options) => `<label>${label}<select name="${name}">${options.map(([value, caption]) => `<option value="${value}">${caption}</option>`).join('')}</select></label>`;
async function accessHistory() {
  layout(`<section class="surface"><div class="section-head"><h2>${icon('clock')} เหตุการณ์ทั้งหมด</h2><div class="actions">
    <a class="button secondary" id="csv" href="/api/history/export">${icon('download', 17)} ส่งออก CSV</a>
    ${button('ล้างประวัติ', 'trash', 'clear-history', 'destructive')}</div></div>
    <form class="filter" id="history-filter">
      ${textInput('ค้นหา', 'q', 'type="search" maxlength="96" autocomplete="off" placeholder="ชื่อหรือเลขเหตุการณ์…"')}
      ${select('วิธีการ', 'method', [['', 'ทั้งหมด'], ['rfid', 'RFID'], ['keypad', 'Keypad'], ['web', 'เว็บ'], ['system', 'ระบบ']])}
      ${select('ผล', 'result', [['', 'ทั้งหมด'], ['allowed', 'อนุญาต'], ['denied', 'ปฏิเสธ'], ['info', 'ข้อมูลระบบ']])}
      ${select('เหตุการณ์', 'type', [['', 'ทั้งหมด'], ['unlock', 'ปลดล็อก'], ['lock', 'ล็อก'], ['denied', 'ปฏิเสธ'], ['lockout', 'ระงับคีย์แพด'], ['update', 'อัปเดต'], ['boot', 'เริ่มระบบ'], ['configuration', 'ตั้งค่า']])}
      ${submit('ค้นหา', 'search')}</form><div id="history-results" aria-busy="true"><div class="skeleton"></div></div>
    </section>`);
  let page = 1;
  async function load() {
    const params = new URLSearchParams(new FormData(find('#history-filter')));
    find('#csv').href = '/api/history/export?' + params;
    params.set('page', page);
    try {
      const result = await api('/history?' + params);
      find('#history-results').removeAttribute('aria-busy');
      const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
      if (page > pages) { page = pages; return load(); }
      display('#history-results', `${eventTable(result.events, true)}
        ${result.synced ? '' : '<p class="hint">อุปกรณ์ยังไม่ซิงก์เวลา</p>'}
        <div class="pagination"><span class="muted">${result.total} รายการ · ${page}/${pages}</span>
        <button type="button" class="button secondary" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>ก่อนหน้า</button>
        <button type="button" class="button secondary" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>ถัดไป</button></div>`);
    } catch (error) { display('#history-results', `<p class="error-box">${escape(messageFor(error))}</p>`); }
  }
  handleForm('#history-filter', async () => { page = 1; await load(); });
  find('#history-results').onclick = async (event) => {
    const target = event.target.closest('[data-page]');
    if (target) { page = Number(target.dataset.page); await load(); }
  };
  find('[data-action=clear-history]').onclick = async () => {
    if (!await confirmAction('ล้างประวัติการเข้าถึง', 'ลบประวัติในอุปกรณ์ทั้งหมด?', { destructive: true })) return;
    try { await api('/history', { method: 'DELETE' }); page = 1; await load(); toast('ล้างประวัติแล้ว'); }
    catch (error) { toast(messageFor(error), true); }
  };
  await load();
}
async function settings() {
  const config = await api('/config');
  const { wifi } = config;
  layout(`<div class="sub-grid">
    ${panel('เครือข่าย Wi-Fi', 'wifi', `${statusList([
      ['wifi', 'SSID', escape(wifi.ssid || wifi.apSsid)], ['map', 'IP Address', escape(wifi.ip || wifi.apIp || '—')],
      ['radio', 'RSSI', Number.isFinite(wifi.rssi) ? escape(wifi.rssi) + ' dBm' : '—'],
    ])}<div class="actions">${link('/?wifi=1', 'เปลี่ยนเครือข่าย', 'wifi')}</div>
    ${connectionLink(wifi)}`, 'wifi-settings')}
    ${panel('ล็อกอัตโนมัติ', 'timer', `<form class="stack" id="lock-form">${textInput('เวลาหลังปลดล็อก (วินาที)', 'autoLock',
      'type="number" min="1" max="120" required value="' + config.autoLock + '"')}${submitRow('บันทึกเวลา')}</form>`, 'lock-settings')}
    ${panel('Telegram', 'telegram', `<p id="telegram-status" class="muted" aria-live="polite">${escape(telegramStates[config.telegram])}</p>
    <form id="telegram-form" class="stack">${check('เปิดการแจ้งเตือน', 'enabled', config.telegramEnabled)}
      ${textInput(config.telegramTokenSet ? 'Bot Token ใหม่ (เว้นว่างเพื่อใช้ค่าเดิม)' : 'Bot Token', 'token',
        'type="password" maxlength="95" autocomplete="off" spellcheck="false"')}
      ${check('ล้าง Bot Token ที่บันทึกไว้', 'clearToken')}
      <div class="form-columns">${textInput('Administrator Chat ID', 'adminChat', 'maxlength="23" autocomplete="off" value="' + escape(config.adminChat) + '"')}
      ${textInput('Customer Chat ID', 'customerChat', 'maxlength="23" autocomplete="off" value="' + escape(config.customerChat) + '"')}</div>
      ${errorText}<div class="actions">${submit('บันทึก Telegram')}${button('ส่งข้อความทดสอบ', 'telegram', 'test-telegram')}</div></form>`)}
    ${panel('รูปแบบหน้าจอ', 'sun', `<div class="actions">${themeOptions.map(([mode, symbol, label]) =>
      `<button class="button secondary" type="button" data-theme-choice="${mode}" aria-pressed="false">${icon(symbol, 18)} ${label}</button>`).join('')}</div>`)}
    ${panel('การบำรุงรักษา', 'power', `<div class="actions">${button('รีสตาร์ต ESP32', 'power', 'restart')}
      ${session.viaAp ? button('คืนค่าโรงงาน', 'trash', 'factory-reset', 'destructive') : ''}</div>`)}
  </div>`);
  async function configure(body) {
    await api('/config', { method: 'PUT', body });
    toast('บันทึกการตั้งค่าแล้ว');
  }
  handleForm('#lock-form', async form => configure({ group: 'lock', autoLock: Number(form.get('autoLock')) }));
  handleForm('#telegram-form', async (form, element) => {
    await configure({ group: 'telegram', enabled: form.has('enabled'), token: form.get('token'), clearToken: form.has('clearToken'),
      adminChat: form.get('adminChat'), customerChat: form.get('customerChat') });
    element.token.value = '';
    element.clearToken.checked = false;
    const latest = await api('/config');
    find('#telegram-status').textContent = telegramStates[latest.telegram];
  });
}
async function firmware() {
  const system = await api('/system');
  layout(panel('ติดตั้งเฟิร์มแวร์', 'upload', `${statusList([
    ['chip', 'เวอร์ชันปัจจุบัน', escape(system.version)], ['database', 'พื้นที่พาร์ทิชัน OTA', escape(system.otaCapacity.toLocaleString('th-TH')) + ' ไบต์'],
  ])}<form class="stack" id="update-form"><label class="file-target">ไฟล์เฟิร์มแวร์ที่ลงลายเซ็น (.ota.bin)
    <input type="file" name="firmware" accept=".bin,application/octet-stream" required></label>
    <p id="metadata" class="muted" aria-live="polite">เลือกไฟล์เพื่ออ่านข้อมูลกำกับ</p>
    <progress id="progress" max="100" value="0" aria-label="ความคืบหน้าการอัปโหลด" hidden></progress>
    <p id="update-status" class="muted" aria-live="polite"></p>
    ${submitRow('อัปโหลดและติดตั้ง', 'upload')}</form>`));
  const input = find('#update-form [name=firmware]');
  async function readManifest(file) {
    if (!file?.name.endsWith('.bin')) throw new ApiError('firmware_extension', 415);
    if (!system.otaCapacity || file.size > system.otaCapacity + 128) throw new ApiError('ota_partition_size', 413);
    const view = new Uint8Array(await file.slice(0, 128).arrayBuffer());
    const decode = (start, end) => new TextDecoder().decode(view.subarray(start, end)).split('\0')[0];
    if (view.length !== 128 || decode(0, 8) !== 'ZDL2OTA1' || decode(12, 28) !== 'zhiptech-zdl-v2') {
      throw new ApiError('invalid_firmware_metadata', 422);
    }
    if (new DataView(view.buffer).getUint32(8, true) !== file.size - 128) throw new ApiError('firmware_length', 422);
    return decode(28, 44);
  }
  input.addEventListener('change', async () => {
    find('#update-status').textContent = '';
    find('#progress').hidden = true;
    try {
      const file = input.files[0];
      if (!file) { find('#metadata').textContent = 'เลือกไฟล์เพื่ออ่านข้อมูลกำกับ'; return; }
      const version = await readManifest(file);
      find('#metadata').textContent = 'Smart Door Lock V2 · เวอร์ชัน ' + version + ' · ' + file.size.toLocaleString('th-TH') + ' ไบต์';
    } catch (error) { find('#metadata').textContent = messageFor(error); }
  });
  handleForm('#update-form', async form => {
    const file = form.get('firmware');
    const version = await readManifest(file);
    if (!await confirmAction('ยืนยันการติดตั้ง', 'ติดตั้งเฟิร์มแวร์เวอร์ชัน ' + version + ' และรีสตาร์ต ESP32?')) return;
    const progress = find('#progress');
    const status = find('#update-status');
    progress.hidden = false;
    progress.value = 0;
    status.textContent = 'กำลังอัปโหลด…';
    try {
      const result = await upload(file, percent => {
        progress.value = percent;
        status.textContent = percent < 100 ? 'กำลังอัปโหลด ' + percent + '%' : 'กำลังตรวจสอบและติดตั้ง…';
      });
      progress.value = 100;
      await reconnect(status, result.restartSeconds, 'ติดตั้งสำเร็จ');
    } catch (error) {
      status.textContent = 'ติดตั้งไม่สำเร็จ';
      throw error;
    }
  });
}
async function reconnect(output, seconds, label) {
  const until = Date.now() + Math.max(1, Number(seconds) || 2) * 1000;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  while (Date.now() < until) {
    output.textContent = label + ' · รีสตาร์ตใน ' + Math.ceil((until - Date.now()) / 1000) + ' วินาที';
    await sleep(450);
  }
  output.textContent = 'กำลังรออุปกรณ์กลับมาออนไลน์…';
  for (let attempt = 0; attempt < 18; attempt++) {
    await sleep(1400);
    try {
      await api('/auth/session', { timeout: 2600, keepAuth: true });
      location.assign('/app');
      return;
    } catch { /* Boot, Wi-Fi rejoin, and AP startup may take several seconds. */ }
  }
  output.textContent = 'ยังติดต่อไม่ได้ เชื่อมต่อ Wi-Fi ของอุปกรณ์แล้วเปิดหน้าใหม่';
}
async function about() {
  const system = await api('/system');
  layout(`<div class="sub-grid">${panel('ข้อมูลอุปกรณ์', 'chip', systemDetails(system))}
    ${panel('กลไกและการเข้าถึง', 'info', `<div class="stack">
      <p>ระบบรายงานตำแหน่งที่สั่งให้เซอร์โวไปยังตำแหน่งล็อกหรือปลดล็อก ตามสัญญาณที่ส่งออกจาก ESP32</p>
      <p>อุปกรณ์รุ่นนี้ไม่มีเซนเซอร์ยืนยันตำแหน่งประตูหรือตรวจสอบการเคลื่อนที่ของกลไก</p>
      <p>ใช้งานหน้าเว็บผ่าน IP ของอุปกรณ์บนเครือข่ายที่เชื่อถือได้ ระบบ RFID และคีย์แพดใช้งานได้เมื่ออินเทอร์เน็ตขาดการเชื่อมต่อ</p>
      <p>แดชบอร์ดใช้ฟอนต์ <a href="/assets/OFL-NotoSansThai.txt">Noto Sans Thai</a> ที่ฝังไว้ในอุปกรณ์</p></div>`)}
  </div>`);
}
const actions = {
  drawer: () => setDrawer(true),
  'close-drawer': () => setDrawer(false),
  'cancel-edit': () => display('#enrollment', ''),
  enroll: async () => { await api('/cards/enroll', { method: 'POST' }); await refreshCards(); },
  'cancel-enroll': async () => { await api('/cards/enroll', { method: 'DELETE' }); await refreshCards(); },
  'demo-card': async () => { await api('/demo/card', { method: 'POST' }); await refreshCards(); },
  offline: async () => { await api('/wifi/offline', { method: 'POST' }); location.assign('/app'); },
  unlock: async () => {
    await api('/door/unlock', { method: 'POST' }); toast('ส่งคำสั่งปลดล็อกแล้ว'); await refreshStatus();
  },
  lock: async () => { await api('/door/lock', { method: 'POST' }); toast('ส่งคำสั่งล็อกแล้ว'); await refreshStatus(); },
  'test-telegram': async () => {
    await api('/telegram/test', { method: 'POST' }); toast('เพิ่มข้อความทดสอบลงคิวแล้ว');
    const output = find('#telegram-status');
    for (let attempt = 0; attempt < 15; attempt++) {
      const result = await api('/config');
      output.textContent = telegramStates[result.telegram];
      if (!['queued', 'sending'].includes(result.telegram)) break;
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
  },
};
async function maintenance(factory) {
  const response = await confirmAction(factory ? 'คืนค่าโรงงาน' : 'รีสตาร์ต ESP32',
    factory ? 'ลบ Wi-Fi, บัตร, PIN และประวัติทั้งหมดจากอุปกรณ์?' : 'เริ่มการทำงานของ ESP32 ใหม่?',
    { destructive: factory });
  if (!response) return;
  await api('/system/' + (factory ? 'factory-reset' : 'restart'), {
    method: 'POST', body: { confirm: true }, keepAuth: true, timeout: 15000,
  });
  const state = document.createElement('p');
  state.setAttribute('role', 'status');
  find('#main').prepend(state);
  await reconnect(state, 2, 'อุปกรณ์รับคำสั่งแล้ว');
}
actions.restart = () => maintenance(false);
actions['factory-reset'] = () => maintenance(true);
document.addEventListener('click', async event => {
  const toggle = event.target.closest('[data-password-label]');
  if (toggle) {
    const field = document.getElementById(toggle.getAttribute('aria-controls'));
    const show = field.type === 'password';
    field.type = show ? 'text' : 'password';
    toggle.setAttribute('aria-label', (show ? 'ซ่อน' : 'แสดง') + toggle.dataset.passwordLabel);
    toggle.innerHTML = icon(show ? 'eyeOff' : 'eye', 20);
    return;
  }
  const choice = event.target.closest('[data-theme-choice]');
  if (choice) {
    window.zdlTheme.set(choice.dataset.themeChoice);
    choice.closest('details')?.removeAttribute('open');
  }
  document.querySelectorAll('.menu-wrap[open]').forEach(details => {
    if (!details.contains(event.target)) details.open = false;
  });
  const target = event.target.closest('[data-action]');
  const action = actions[target?.dataset.action];
  if (!action || target.disabled) return;
  target.disabled = true;
  try { await action(); }
  catch (error) { toast(messageFor(error), true); }
  finally { target.disabled = false; }
});

async function main() {
  applySession(await api('/auth/session'));
  await syncDeviceClock(session);
  if (route === '/') return wifiSetup();
  if (route === '/login') return location.replace('/app');
  if (route === '/connecting') return connecting();
  if (route === '/app') {
    mountDashboard();
    refreshStatus = pollVisible(readStatus);
    await refreshStatus();
    return;
  }
  const routes = { '/cards': cards, '/keypad': keypad, '/history': accessHistory, '/settings': settings, '/update': firmware, '/about': about };
  if (routes[route]) {
    await routes[route]();
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
    return;
  }
  location.replace('/app');
}
main().catch(error => {
  portal('ติดต่ออุปกรณ์ไม่ได้', 'ตรวจสอบการเชื่อมต่อแล้วลองใหม่', 'wifi',
    `<p class="error-box">${escape(messageFor(error))}</p><div class="actions">${link(route, 'ลองใหม่', 'refresh')}</div>`);
});
