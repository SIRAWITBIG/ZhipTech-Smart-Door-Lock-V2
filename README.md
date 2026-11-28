# ZhipTech Smart Door Lock V2

[ภาษาไทย](#ภาษาไทย) · [English](#english) · [ภาพหน้าจอ / Screenshots](#ภาพหน้าจอ--screenshots)

ระบบล็อกประตูต้นแบบที่ให้ ESP32 อ่านบัตร RFID และคีย์แพด ควบคุมเซอร์โว และให้บริการแดชบอร์ดจากตัวบอร์ด

An ESP32 door-lock prototype with RFID, a physical keypad, servo control, and a dashboard served by the device itself.

## ภาพหน้าจอ / Screenshots

ภาพจากโหมดจำลอง / Captured from the local simulator

| โหมดสว่าง / Light | โหมดมืด / Dark |
| --- | --- |
| ![แดชบอร์ดโหมดสว่าง](docs/images/dashboard-light.png) | ![Dashboard in dark mode](docs/images/dashboard-dark.png) |

<details>
<summary>มุมมองบนมือถือ / Mobile dashboard</summary>

<img src="docs/images/dashboard-mobile.png" width="390" alt="แดชบอร์ดบนมือถือ / Mobile dashboard">

</details>

## ภาษาไทย

### ความสามารถ

- ปลดล็อกด้วยบัตร RC522 หรือ PIN จากคีย์แพด 4×4 โดยไม่ต้องต่ออินเทอร์เน็ต มีการล็อกกลับอัตโนมัติและระงับชั่วคราวเมื่อกรอก PIN ผิดตามจำนวนครั้งที่ตั้งไว้
- ใช้ Wi-Fi ของ ESP32 โดยตรงหรือเชื่อม Wi-Fi บ้าน 2.4 GHz เพื่อสั่งงาน จัดการบัตร และดูประวัติจากแดชบอร์ด
- โค้ด Arduino C++ แยกงานควบคุมอุปกรณ์ออกจากเว็บและ Wi-Fi โดยบีบอัด HTML, CSS, JavaScript, SVG และฟอนต์ไว้ในเฟิร์มแวร์
- ใช้ NVS เก็บค่าตั้งและประวัติ รองรับ OTA ที่มีลายเซ็น และแจ้งเตือนผ่าน Telegram เมื่อตั้งค่าไว้

### ทดลองและลงบอร์ด

ใช้ Node.js 24 ขึ้นไป รัน `npm run preview` แล้วเปิด [โหมดจำลอง](http://127.0.0.1:4177/app) ใช้ `npm test` เพื่อรันชุดทดสอบ

1. สำหรับบอร์ดจริง ให้ใช้ Windows, Arduino CLI และ ESP32 Dev Module รุ่นดั้งเดิมพร้อมแฟลช 4 MiB ต่ออุปกรณ์ตาม [ผังสายและ GPIO](docs/WIRING.md)
2. คัดลอก `ZhipTechSecrets.example.h` เป็น `ZhipTechSecrets.h` แล้วตั้งรหัส Wi-Fi ของบอร์ดเอง
3. รัน `npm run build -- -Install` ครั้งแรก จากนั้นใช้ `npm run build` สำหรับรอบถัดไป อ่าน [คู่มืออัปโหลด CMD และ VS Code](docs/UPLOAD.md) ก่อนเลือกพอร์ตและโหมดอัปโหลด
4. เชื่อม `ZhipTech-SmartDoorLock` ด้วยรหัสที่ตั้งไว้ แล้วเปิด [แดชบอร์ดบนบอร์ด](http://192.168.4.1/)

ผู้ที่เข้าถึงแดชบอร์ดผ่าน AP หรือ LAN สามารถสั่งงานประตูผ่าน HTTP ได้ ใช้งานต้นแบบบนเครือข่ายที่ไว้ใจได้และจำกัดผู้เข้าถึง [สถาปัตยกรรมและข้อจำกัด](docs/ARCHITECTURE.md)

## English

### Features

- Use an RC522 card reader or a 4×4 keypad offline. The firmware supports automatic relocking and a configurable PIN lockout.
- Connect through the ESP32 access point or a 2.4 GHz LAN to control the lock, manage cards, and review access history.
- Arduino C++ separates hardware control from Wi-Fi and HTTP tasks. The application image embeds compressed HTML, CSS, JavaScript, SVGs, and fonts.
- NVS stores settings and history. The firmware supports signed OTA updates and optional Telegram notifications.

### Try it and flash a board

Install Node.js 24 or later, run `npm run preview`, and open the [local simulator](http://127.0.0.1:4177/app). Run `npm test` for the automated suite.

1. For hardware, use Windows, Arduino CLI, and a classic ESP32 Dev Module with 4 MiB flash. Follow the [wiring and GPIO map](docs/WIRING.md).
2. Copy `ZhipTechSecrets.example.h` to `ZhipTechSecrets.h` and choose your own access-point password.
3. Run `npm run build -- -Install` for the first build and `npm run build` afterward. Use the [upload guide](docs/UPLOAD.md) to select the serial port and installation mode.
4. Join `ZhipTech-SmartDoorLock` with your password and open the [device dashboard](http://192.168.4.1/).

The dashboard uses HTTP and grants control to clients that can reach it on the access point or LAN. Restrict access to trusted networks. [Architecture and limitations](docs/ARCHITECTURE.md)

## โครงสร้าง / Project layout

| Path | เนื้อหา / Contents |
| --- | --- |
| `Esp32_SmartDoorLock.ino`, [`src/`](src/) | เฟิร์มแวร์และการควบคุมอุปกรณ์ / Firmware and hardware control |
| [`web/`](web/) | แดชบอร์ด / Embedded dashboard |
| [`scripts/`](scripts/), [`tests/`](tests/) | สคริปต์ Build, ตัวจำลอง และชุดทดสอบ / Build scripts, simulator, and tests |
| [`docs/`](docs/) | ผังสาย วิธีอัปโหลด API และการทดสอบ / Wiring, upload, API, and testing |

Build ครั้งแรกสร้างกุญแจ OTA บนเครื่อง เก็บกุญแจส่วนตัวไว้สำหรับอัปเดตรุ่นถัดไป / The first build generates a local OTA signing key pair. Keep the private key to sign future updates for your boards.
