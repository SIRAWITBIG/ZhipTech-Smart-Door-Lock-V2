# REST API

Base URL เป็น IP ของ ESP32 เช่น `http://192.168.4.1` สำหรับการตั้งค่าใน Access Point ใช้ JSON UTF-8 สำหรับคำขอที่มี payload และตอบข้อผิดพลาดในรูป `{"ok":false,"error":"code"}`

## เซสชันและการป้องกันคำขอ

หน้าเว็บเรียก `GET /api/auth/session` เพื่อเปิดเซสชันอัตโนมัติจาก AP หรือวง LAN เดียวกับ ESP32 และเก็บ CSRF token ในหน่วยความจำของแท็บ คุกกี้ `zdl_sid` เป็น HttpOnly และ SameSite=Strict อายุสูงสุด 30 นาที คำสั่งที่เปลี่ยนสถานะต้องส่งคุกกี้, `X-CSRF-Token` และ `Origin` ตรงกับ IP ที่เปิดหน้าเว็บ ระบบตอบ 401 เมื่อไม่มีเซสชันหรือหมดอายุ และ 403 เมื่อเครือข่าย, Origin หรือ CSRF ไม่ผ่าน

| Method และ Route | การใช้งาน |
|---|---|
| GET `/api/auth/session` | `authenticated, viaAp, storageReady, demo, csrf` |
| GET `/api/status` | `door, autoLock, keypad, pinLength, cards, wifi, telegram, system, recent, stats` |
| POST `/api/time` | `{timestamp}` เป็น Unix seconds ใช้เวลาเบราว์เซอร์สำหรับประวัติเมื่อยังไม่มีเวลาที่ใช้งานได้ |
| GET `/api/system` | เวอร์ชัน, uptime, heap, minimum heap, NTP, NVS, พื้นที่ OTA และ Wi-Fi |
| POST `/api/door/lock` · `/api/door/unlock` | ตอบ 202 เมื่อคำสั่งเข้าคิว กลไกรายงานผลผ่าน `/api/status` |
| GET `/api/cards` | `{capacity,enrollmentMs,uid,cards:[{id,name,enabled}]}` |
| POST · DELETE `/api/cards/enroll` | เริ่มหรือยกเลิกช่วงแตะบัตร 30 วินาที |
| POST `/api/cards` | `{id,name,enabled}` ต้องมี UID ตรงกับบัตรที่เพิ่งแตะ ตอบ 201 |
| PUT `/api/cards/:id` | `{name,enabled}` แก้ไขบัตร |
| DELETE `/api/cards/:id` | ลบบัตรตาม UID |
| PUT `/api/keypad` | `{attempts,lockoutSeconds}` ตั้งจำนวนครั้ง 3–10 และเวลาระงับ 15–900 วินาที รองรับ `pin,confirm` สำหรับไคลเอนต์เดิม |
| GET / POST / DELETE `/api/keypad/setup` | อ่านสถานะ เริ่มตั้ง PIN ด้วย `{length}` 4–12 ตัว หรือยกเลิก ตอบ `{phase,length,entered,active}` โดยแสดงเฉพาะจำนวนตัว รองรับครบ 16 ปุ่ม |
| GET `/api/history` | `q,method,result,type,page` เป็น query parameters ตอบ `{events,total,page,pageSize,synced}` |
| GET `/api/history/export` | รับตัวกรองเดิม ส่ง CSV UTF-8 พร้อม BOM และ timestamp UTC |
| DELETE `/api/history` | ล้างเหตุการณ์ทั้งหมดตามคำยืนยันบน UI |
| GET `/api/config` | ค่าเวลา, สถานะ PIN, การจำกัดครั้ง, สถานะ Telegram, Chat IDs และ Wi-Fi |
| PUT `/api/config` | `{group:"lock",autoLock}` 1–120 วินาที หรือ `{group:"telegram",enabled,token,clearToken,adminChat,customerChat}` |
| GET `/api/wifi/scan` | `{scanning,failed,networks:[{ssid,rssi,secured}]}` |
| POST `/api/wifi/connect` | `{ssid,password}` ตอบ 202 เมื่อเริ่มเชื่อมต่อ บันทึกเมื่อเชื่อมต่อสำเร็จ |
| POST `/api/wifi/offline` | บันทึกโหมดใช้ AP โดยตรงและตัดการเชื่อมต่อ Wi-Fi บ้าน เรียกจาก AP เท่านั้น |
| GET `/api/wifi/status` | `state,ssid,ip,rssi?,ap,apOnly,needsChoice,apSsid,apIp` |
| POST `/api/telegram/test` | ตอบ 202 เมื่อเพิ่มคำขอส่งลงคิว |
| POST `/api/firmware/update` | Multipart field `firmware` เป็นไฟล์ OTA ที่ลงลายเซ็น ตอบ `{ok,version,restartSeconds}` เมื่อ commit แล้ว |
| POST `/api/system/restart` | `{confirm:true}` ตอบ 202 เมื่อจัดคิวรีสตาร์ต |
| POST `/api/system/factory-reset` | `{confirm:true}` ล้าง namespace ของระบบแล้วจัดคิวรีสตาร์ต เรียกจาก AP เท่านั้น |

รหัส PIN, รหัสผ่าน Wi-Fi บ้าน และ Telegram Token ส่งผ่าน API ตอนตั้งค่าเท่านั้น การอ่านค่าที่เก็บไว้จะแสดงเฉพาะสถานะที่เกี่ยวข้อง รหัส Access Point กำหนดในไฟล์สเก็ตช์

`door.locked` หมายถึงเป้าหมายล่าสุดของคำสั่งเซอร์โว `remainingMs` และ `lockoutMs` มีหน่วยเป็นมิลลิวินาที ข้อมูลประวัติมี `id,timestamp,uptime,method,actor,result,type` โดย `timestamp` เป็น Unix seconds หรือ `null` เมื่อยังระบุเวลาปฏิทินไม่ได้ เมื่อซิงก์เวลาแล้วจะคำนวณเวลาย้อนให้เหตุการณ์ในรอบบูตปัจจุบัน `system.timeSource` เป็น `ntp`, `browser` หรือ `none` ส่วนสถิติรายวันใช้วันตามเวลาไทยและนับในกรอบประวัติที่ยังถูกเก็บไว้

ตัวกรองเหตุการณ์รองรับ `method=rfid|keypad|web|system`, `result=allowed|denied|info` และ `type=boot|unlock|lock|denied|lockout|configuration|update` การแบ่งหน้าใช้ 10 รายการต่อหน้า สูงสุด 12 หน้า
