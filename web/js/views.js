import { icon, mechanismIcon } from './icons.js';

export const escape = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);

export const nav = [
  ['/app', 'home', 'ภาพรวม'],
  ['/cards', 'card', 'จัดการบัตร RFID'],
  ['/keypad', 'keypad', 'ตั้งค่าคีย์แพด'],
  ['/history', 'clock', 'ประวัติการเข้าถึง'],
  ['/settings', 'settings', 'ตั้งค่าระบบ'],
  ['/update', 'upload', 'อัปเดตเฟิร์มแวร์'],
  ['/about', 'info', 'เกี่ยวกับระบบ'],
];
export const pageCopy = {
  '/app': ['Smart Door Lock', 'ระบบควบคุมการเข้า–ออกด้วย RFID และ Keypad (ESP32)'],
  '/cards': ['จัดการบัตร RFID', 'ลงทะเบียนบัตร เปิดสิทธิ์ หรือแก้ไขชื่อเจ้าของบัตร'],
  '/keypad': ['ตั้งค่าคีย์แพด', 'จัดการ PIN และการระงับชั่วคราวเมื่อกรอกผิด'],
  '/history': ['ประวัติการเข้าถึง', 'ค้นหาเหตุการณ์และส่งออกข้อมูลเป็น CSV'],
  '/settings': ['ตั้งค่าระบบ', 'จัดการ Wi-Fi กลไกล็อก และการแจ้งเตือน'],
  '/update': ['อัปเดตเฟิร์มแวร์', 'ติดตั้งเฟิร์มแวร์ที่ลงลายเซ็นสำหรับ ZhipTech Smart Door Lock V2'],
  '/about': ['เกี่ยวกับระบบ', 'ESP32 Local Web Server'],
};
export const themeOptions = [['light', 'sun', 'โหมดสว่าง'], ['dark', 'moon', 'โหมดมืด'], ['system', 'monitor', 'ตามระบบ']];
export const brand = ({ sidebar = false } = {}) => `<a class="brand" href="/" aria-label="ZhipTech Smart Door Lock">
  ${sidebar
    ? '<img class="sidebar-logo" src="/assets/zhiptech-logo.svg" width="585" height="195" alt="">'
    : '<img class="brand-mark" src="/assets/shield.svg" width="46" height="46" alt=""><span><strong>ZhipTech</strong><small>Smart Door Lock</small></span>'}
  </a>`;
export function themeMenu() {
  return `<details class="menu-wrap theme"><summary aria-label="เปลี่ยนธีม">
    <span data-theme-icon>${icon('monitor', 19)}</span><span class="theme-label">เปลี่ยนธีม</span>${icon('down', 17)}</summary>
    <div class="menu-panel">${themeOptions.map(([value, symbol, label]) => `<button type="button" data-theme-choice="${value}" aria-pressed="false">${icon(symbol, 20)}${label}<span class="selected" hidden>${icon('check', 17)}</span></button>`).join('')}</div></details>`;
}
export const resultLabel = { allowed: 'อนุญาต', denied: 'ปฏิเสธ', info: 'ข้อมูลระบบ' };
const events = { boot: 'เริ่มระบบ', unlock: 'ปลดล็อก', lock: 'ล็อก', denied: 'ปฏิเสธ', lockout: 'ระงับคีย์แพด', update: 'อัปเดต', configuration: 'เปลี่ยนการตั้งค่า' };
const actors = {
  'Administrator': 'ผู้ดูแลระบบ', 'Unregistered card': 'บัตรที่ยังไม่ลงทะเบียน',
  'Keypad PIN': 'คีย์แพด', 'Auto Lock': 'ล็อกอัตโนมัติ', 'Startup': 'เปิดอุปกรณ์',
  'Administrator created': 'สร้างบัญชีผู้ดูแล', 'Card removed': 'ลบบัตร',
  'Card settings': 'ตั้งค่าบัตร', 'Keypad settings': 'ตั้งค่าคีย์แพด', 'System settings': 'ตั้งค่าระบบ',
  'Firmware update': 'อัปเดตเฟิร์มแวร์', 'Controller unavailable': 'กลไกยังไม่พร้อม',
};
export const telegramStates = {
  ready: 'พร้อมส่งแจ้งเตือน', disabled: 'ปิดใช้งาน', queued: 'อยู่ในคิว', sending: 'กำลังส่ง',
  sent: 'ส่งล่าสุดสำเร็จ', offline: 'Wi-Fi ไม่พร้อม', 'time-unsynced': 'รอซิงก์เวลา', failed: 'ส่งล่าสุดไม่สำเร็จ',
};
export function badge(label, tone = 'neutral', symbol = '') {
  return `<span class="badge ${tone}">${symbol ? icon(symbol, 15) : ''}${escape(label)}</span>`;
}
export function button(label, symbol, action, variant = 'secondary') {
  return `<button type="button" class="button ${variant}" data-action="${action}">${symbol ? icon(symbol, 18) : ''}${label}</button>`;
}
export const dateFormat = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'medium',
});
export function eventTable(rows, full = false) {
  const methods = { rfid: ['card', 'RFID'], keypad: ['keypad', 'Keypad'], web: ['monitor', 'เว็บ'], system: ['chip', 'ระบบ'] };
  const data = rows.map((event) => {
    const [symbol, method] = methods[event.method] || methods.system;
    const date = event.timestamp ? new Date(event.timestamp * 1000) : null;
    const stamp = date
      ? `<time datetime="${date.toISOString()}">${dateFormat.format(date)}</time>`
      : `<span class="muted" title="ก่อนซิงก์เวลา">หลังบูต ${duration(event.uptime)}</span>`;
    const status = badge(resultLabel[event.result], event.result === 'allowed' ? 'success' : event.result === 'denied' ? 'danger' : 'neutral',
      event.result === 'allowed' ? 'check' : event.result === 'denied' ? 'close' : '');
    return `<tr><td>${stamp}</td><td><span class="method">${icon(symbol, 17)}${method}</span></td>
      <td>${escape(Object.hasOwn(actors, event.actor) ? actors[event.actor] : event.actor)}</td>${full ? `<td>${escape(events[event.type])}</td>` : ''}<td>${status}</td></tr>`;
  });
  return `<div class="table-wrap" role="region" aria-label="ตารางประวัติการเข้าถึง" tabindex="0"><table class="event-table ${full ? 'all-events' : 'recent-events'}">
    <thead><tr><th scope="col">เวลา</th><th scope="col">วิธีการ</th><th scope="col">รายละเอียด</th>${full ? '<th scope="col">เหตุการณ์</th>' : ''}<th scope="col">ผลการเข้าถึง</th></tr></thead>
    <tbody>${data.length ? data.join('') : `<tr><td colspan="${full ? 5 : 4}" class="empty">ไม่มีเหตุการณ์ที่ตรงกับรายการ</td></tr>`}</tbody></table></div>`;
}
export function duration(value) {
  const seconds = Math.max(0, Math.floor(value || 0));
  if (seconds < 60) return seconds + ' วิ.';
  if (seconds < 3600) return Math.floor(seconds / 60) + ' นาที';
  if (seconds < 86400) return Math.floor(seconds / 3600) + ' ชม. ' + Math.floor(seconds / 60) % 60 + ' นาที';
  return Math.floor(seconds / 86400) + ' วัน ' + Math.floor(seconds / 3600) % 24 + ' ชม.';
}
const kb = bytes => `${(bytes / 1024).toLocaleString('th-TH', { maximumFractionDigits: 1 })} KB`;
export const safeIp = value => /^(?:\d{1,3}\.){3}\d{1,3}$/.test(value || '') ? value : '';
export function deviceCard(data, online) {
  return `<strong ${online ? '' : 'data-down'}>${icon('chip', 19)} ESP32 ${online ? 'Online' : 'Offline'}</strong>
    <div>IP · ${escape(data?.wifi.ip || data?.wifi.apIp || '—')}</div>
    <div>เฟิร์มแวร์ · ${data?.system.version ? 'v' + escape(data.system.version) : '—'}</div>
    <div>ทำงานต่อเนื่อง · ${data ? duration(data.system.uptime) : '—'}</div>`;
}
const prefixed = (symbol, label, detail) => [symbol, label, detail];
export function statusList(items) {
  return `<dl class="status-list">${items.map(([symbol, key, detail]) =>
    `<div><dt>${icon(symbol, 18)}${key}</dt><dd>${detail}</dd></div>`).join('')}</dl>`;
}
export function systemDetails(system) {
  return statusList([
    ['chip', 'เฟิร์มแวร์', escape(system.version)],
    ['clock', 'เวลาทำงาน', duration(system.uptime)],
    ['database', 'Free Heap', kb(system.heap)],
    ['activity', 'Minimum Free Heap', kb(system.minimumHeap)],
    ['clock', 'เวลาประวัติ', badge(system.timeSource === 'browser' ? 'จากมือถือหรือคอม' :
      system.synced ? 'ซิงก์ NTP แล้ว' : 'ยังไม่ซิงก์', system.synced ? 'success' : 'warning')],
    ['database', 'พื้นที่ OTA', kb(system.otaCapacity)],
    ['database', 'บันทึกใน NVS', badge(system.historyPersistent ? 'พร้อม' : 'ตรวจสอบ', system.historyPersistent ? 'success' : 'warning')],
    ['info', 'เหตุการณ์ตกหล่น', escape(system.historyDropped)],
  ]);
}
function metric(href, symbol, title, value, caption, color = '', green = false) {
  return `<a class="metric" href="${href}"><span class="metric-tile ${color}">${icon(symbol, 29)}</span>
    <span class="metric-copy"><span>${title}</span><strong class="${green ? 'green' : ''}">${escape(value)}</strong><small>${escape(caption)}</small></span>
    <span class="metric-arrow">${icon('chevron', 17)}</span></a>`;
}
export function hero(data, online) {
  if (!data) return `<div class="lock-hero unavailable"><div class="lock-tile">${mechanismIcon(true)}</div><div class="lock-copy">
    <h2>ออฟไลน์</h2><p>กำลังรอข้อมูลจากอุปกรณ์</p></div></div>`;
  const { door } = data;
  const kind = !door.servo ? 'unavailable' : door.locked ? 'locked' : 'unlocked';
  const title = !door.servo ? 'กลไกไม่พร้อม' : door.locked ? 'ล็อกแล้ว' : 'ปลดล็อกแล้ว';
  const secondary = !door.servo ? 'ESP32 ยังไม่พร้อมส่งสัญญาณเซอร์โว' :
    door.locked ? 'สั่งกลไกไปที่ตำแหน่งล็อก' : 'สั่งกลไกไปที่ตำแหน่งปลดล็อก';
  const status = !online ? badge('ข้อมูลล่าสุด', 'warning') : !door.servo ? badge('ตรวจสอบเซอร์โว', 'warning') :
    door.locked ? badge('ส่งคำสั่งแล้ว', 'success', 'check') : badge('ล็อกอัตโนมัติใน ' + Math.ceil(door.remainingMs / 1000) + ' วินาที', 'warning', 'timer');
  const blocked = !online || !door.servo ? ' disabled' : '';
  return `<section class="lock-hero ${kind}"><div class="lock-tile">${mechanismIcon(door.locked)}</div>
    <div class="lock-copy"><h2>${title}</h2><p>${secondary}</p>${status}</div>
    <div class="lock-actions"><button type="button" data-action="unlock" class="button primary door-button"${blocked}>${icon('unlock')}ปลดล็อกประตู</button>
    <button type="button" data-action="lock" class="button secondary door-button"${blocked}>${icon('lock')}ล็อกประตู</button></div></section>`;
}
export function dashboard(data, online) {
  const { door, stats, wifi, system } = data;
  const checking = online && door.pinChecking;
  const keypad = checking ? 'กำลังตรวจ PIN' : door.lockoutMs ? 'ระงับชั่วคราว' : data.keypad ? 'พร้อมใช้งาน' : 'ยังไม่มี PIN';
  const keypadHint = data.pinLength ? 'ตรวจทันทีเมื่อกดครบ ' + data.pinLength + ' ตัว' :
    data.keypad ? 'PIN เดิมให้กด * ครั้งแรก' : 'ตั้ง PIN บนคีย์แพดจริง';
  const connected = wifi.state === 'connected';
  return `<section class="metrics" aria-label="สถานะฟังก์ชันหลัก">
    ${metric('/cards', 'card', 'บัตร RFID', data.cards + ' บัตร', 'บัตรที่ลงทะเบียน')}
    ${metric('/keypad', 'keypad', 'คีย์แพด', keypad, keypadHint, 'violet', data.keypad && !door.lockoutMs && !checking)}
    ${metric('/settings#lock-settings', 'timer', 'ล็อกอัตโนมัติ', (door.locked ? data.autoLock : Math.ceil(door.remainingMs / 1000)) + ' วินาที', 'หลังจากปลดล็อก', 'violet')}
    ${metric('/settings#wifi-settings', 'wifi', 'Wi-Fi', connected ? 'เชื่อมต่อแล้ว' : wifi.ap ? 'Access Point' : 'ไม่ได้เชื่อมต่อ', wifi.ssid || wifi.apSsid, 'green', connected)}
  </section>
  <div class="dash-grid">
    <section class="surface"><div class="section-head"><h2>${icon('clock', 25)} ประวัติการเข้าถึงล่าสุด</h2><a class="button secondary" href="/history">ดูทั้งหมด ${icon('chevron', 16)}</a></div>
      ${eventTable(data.recent)}
      ${system.synced ? '' : '<p class="hint">อุปกรณ์ยังไม่ซิงก์เวลา เหตุการณ์จะแสดงเวลาที่ผ่านไปหลังบูต</p>'}
    </section>
    <div class="dash-aside">
      <section class="surface"><h2>${icon('stats', 21)} สถิติการใช้งานวันนี้</h2>
        <div class="stat-row"><div class="stat success"><strong>${icon('circleCheck', 18)}${system.synced ? stats.allowed : '—'}</strong><small>อนุญาต</small></div>
        <div class="stat danger"><strong>${icon('circleX', 18)}${system.synced ? stats.denied : '—'}</strong><small>ปฏิเสธ</small></div>
        <div class="stat"><strong>${icon('stats', 18)}${system.synced ? stats.allowed + stats.denied : '—'}</strong><small>รวมทั้งหมด</small></div></div>
        ${stats.unknownTime ? `<p class="hint">${stats.unknownTime} เหตุการณ์ยังไม่มีเวลาปฏิทิน</p>` : ''}</section>
      <section class="surface"><h2>${icon('activity', 21)} สถานะระบบ</h2>
      ${statusList([
        prefixed('radio', 'เครื่องอ่าน RC522', badge(door.rfid ? 'พบอุปกรณ์' : 'ตรวจไม่พบ', door.rfid ? 'success' : 'warning')),
        prefixed('settings', 'สัญญาณเซอร์โว', badge(door.servo ? 'พร้อม' : 'ตรวจสอบ', door.servo ? 'success' : 'warning')),
        prefixed('bulb', 'ไฟสถานะและ Buzzer', 'ตั้งค่า GPIO แล้ว'),
        prefixed('database', 'NVS · Free Heap', system.nvs ? kb(system.heap) : 'ตรวจสอบ'),
        prefixed('telegram', 'Telegram', escape(telegramStates[data.telegram] || '—')),
      ])}</section>
    </div>
  </div>`;
}
