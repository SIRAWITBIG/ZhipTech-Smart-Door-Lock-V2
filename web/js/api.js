let csrf = '';
export function updateSession(session) {
  csrf = session.csrf || '';
}
const messages = {
  authentication_required: 'เซสชันหมดอายุ กรุณาเปิดหน้าใหม่',
  local_network_required: 'เชื่อมต่อ Wi-Fi ของ ESP32 หรือเครือข่ายเดียวกับอุปกรณ์',
  ap_required: 'เชื่อมต่อ Wi-Fi ของ ESP32 โดยตรงเพื่อใช้คำสั่งนี้',
  invalid_origin_or_csrf: 'คำขอถูกปฏิเสธ กรุณาเปิดหน้าใหม่จาก IP ของอุปกรณ์',
  storage_failed: 'บันทึกข้อมูลไม่ได้ ตรวจสอบหน่วยความจำ NVS',
  scan_required: 'แตะบัตรที่เครื่องอ่านใหม่ภายใน 30 วินาที',
  duplicate_card: 'บัตรนี้ลงทะเบียนแล้ว',
  card_not_found: 'ไม่พบบัตรที่เลือก',
  invalid_card: 'กรอกชื่อเจ้าของบัตร 1–64 ไบต์',
  card_capacity: 'หน่วยความจำบัตรเต็ม',
  rfid_unavailable: 'ESP32 ไม่พบเครื่องอ่าน RFID',
  invalid_pin: 'PIN ต้องมี 4–12 ตัว ใช้ได้ทุกปุ่ม 0–9, A–D, * และ #',
  pin_mismatch: 'PIN ทั้งสองช่องไม่ตรงกัน',
  invalid_pin_length: 'เลือกจำนวนหลักของ PIN ตั้งแต่ 4 ถึง 12',
  pin_setup_unavailable: 'คีย์แพดไม่พร้อม หรือกำลังตั้ง PIN อยู่',
  invalid_limits: 'ตั้งจำนวนครั้งที่กรอกผิดได้ 3–10 ครั้ง และระยะระงับ 15–900 วินาที',
  invalid_auto_lock: 'กำหนดเวลาล็อกอัตโนมัติ 1–120 วินาที',
  invalid_wifi_credentials: 'ตรวจสอบชื่อเครือข่ายและรหัสผ่าน Wi-Fi',
  wifi_connecting: 'รอให้การเชื่อมต่อครั้งปัจจุบันเสร็จก่อน',
  invalid_telegram: 'ตรวจสอบ Bot Token และ Chat ID',
  telegram_disabled: 'เปิดและบันทึกการแจ้งเตือนก่อนทดสอบ',
  telegram_busy: 'รอ 15 วินาทีก่อนส่งข้อความทดสอบอีกครั้ง',
  invalid_firmware_metadata: 'ไฟล์นี้ไม่มีข้อมูลกำกับเฟิร์มแวร์ที่รองรับ',
  firmware_version: 'เวอร์ชันของไฟล์ต่ำกว่าเฟิร์มแวร์บนอุปกรณ์',
  firmware_target: 'ไฟล์นี้ใช้กับบอร์ด ESP32 คนละรุ่น',
  firmware_signature: 'ตรวจสอบลายเซ็นเฟิร์มแวร์ไม่ผ่าน',
  firmware_length: 'ข้อมูลในไฟล์ไม่ครบหรือขนาดไม่ตรงกับข้อมูลกำกับ',
  ota_partition_size: 'พาร์ทิชัน OTA ไม่พร้อมหรือขนาดไฟล์เกินความจุ',
  lock_before_update: 'สั่งล็อกกลไกก่อนอัปเดตหรือรีสตาร์ตอุปกรณ์',
  door_unavailable: 'อุปกรณ์ยังไม่พร้อมรับคำสั่งกลไก',
  missing_firmware: 'เลือกไฟล์เฟิร์มแวร์ก่อนอัปโหลด',
  ota_begin: 'เริ่มเขียนพาร์ทิชัน OTA ไม่สำเร็จ',
  ota_write: 'เขียนข้อมูลลงพาร์ทิชัน OTA ไม่สำเร็จ',
  ota_finalize: 'ESP32 ตรวจสอบเฟิร์มแวร์หลังเขียนไม่ผ่าน',
  unauthorized_update: 'ไม่มีสิทธิ์อัปเดตเฟิร์มแวร์',
  upload_interrupted: 'การอัปโหลดถูกตัดการเชื่อมต่อ',
  firmware_extension: 'เลือกไฟล์เฟิร์มแวร์ .bin',
};
export class ApiError extends Error {
  constructor(code, status) {
    super(messages[code] || 'คำขอไม่สำเร็จ กรุณาลองอีกครั้ง');
    this.code = code;
    this.status = status;
  }
}

let sessionRefresh;
export async function syncDeviceClock(session) {
  if (session.clockNeedsSync) {
    await api('/time', { method: 'POST', body: { timestamp: Math.floor(Date.now() / 1000) },
      timeout: 1800, keepAuth: true }).catch(() => {});
  }
}
function refreshSession() {
  if (!sessionRefresh) {
    sessionRefresh = api('/auth/session', { keepAuth: true }).then(session => {
      updateSession(session);
      return syncDeviceClock(session);
    })
      .finally(() => { sessionRefresh = undefined; });
  }
  return sessionRefresh;
}

export async function api(path, { method = 'GET', body, timeout = 5500, keepAuth = false } = {}) {
  const headers = { Accept: 'application/json' };
  const options = { method, headers, cache: 'no-store', credentials: 'same-origin',
    signal: AbortSignal.timeout(timeout) };
  if (method !== 'GET' && csrf) headers['X-CSRF-Token'] = csrf;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const response = await fetch('/api' + path, options);
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && !keepAuth && result.error === 'authentication_required') {
      await refreshSession();
      return api(path, { method, body, timeout, keepAuth: true });
    }
    throw new ApiError(result.error, response.status);
  }
  return result;
}

export async function upload(file, onProgress) {
  await refreshSession();
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', '/api/firmware/update');
    request.setRequestHeader('X-CSRF-Token', csrf);
    request.responseType = 'json';
    request.timeout = 180000;
    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress(Math.round(100 * event.loaded / event.total));
    });
    request.addEventListener('load', () => {
      if (request.status >= 200 && request.status < 300 && request.response?.ok) resolve(request.response);
      else reject(new ApiError(request.response?.error, request.status));
    });
    request.addEventListener('error', () => reject(new ApiError('upload_interrupted', 0)));
    request.addEventListener('timeout', () => reject(new ApiError('upload_interrupted', 0)));
    const upload = new FormData();
    upload.set('firmware', file);
    request.send(upload);
  });
}
export const messageFor = (error) => error instanceof ApiError ? error.message : 'เชื่อมต่ออุปกรณ์ไม่ได้ กรุณาตรวจสอบเครือข่าย';
