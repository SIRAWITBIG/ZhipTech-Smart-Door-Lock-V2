# การทดสอบ / Testing

- รัน npm test เพื่อทดสอบ API จำลอง การจัดการบัตร การตรวจ PIN และ lockout, Wi-Fi, ผังแฟลช และการลองอัปโหลดซ้ำเมื่อ Serial ขาดช่วง / Run npm test for the simulated API, PIN lockout, flash layout, and serial retry tests.
- รันหลัง Build เพื่อทดสอบลายเซ็น OTA จากเฟิร์มแวร์ที่สร้างบนเครื่องด้วย / Run after a successful build to include signature checks on locally generated firmware.
- tests/browser.mjs ใช้ Playwright ตรวจแดชบอร์ดทั้งสองธีม มุมมองมือถือ และการโต้ตอบในโหมดจำลอง / Exercises the simulator in both themes and a mobile viewport.