import { setTimeout as wait } from 'node:timers/promises';

function failureReason(output) {
  if (/verification failed|digest mismatch|(?:md5|hash).*does not match/i.test(output)) return 'verification';
  if (/could not open|port is busy|access is denied|permissionerror/i.test(output)) return 'port';
  if (/failed to connect|no serial data received|wrong boot mode|invalid head of packet|packet content transfer stopped|serial exception|(?:read|write) failed|timed? out|timeout/i.test(output)) {
    return 'connection';
  }
  return 'command';
}

export function createFlash(run, initialBaud, log = console.log, pause = wait) {
  let baud = initialBaud;
  return async function flash(command, { session = false, after = 'no-reset-stub' } = {}) {
    const attempts = [
      { before: session ? 'no-reset-no-sync' : 'default-reset', baud, profile: 'esp32', tries: 3 },
      { before: session ? 'default-reset' : 'no-reset', baud: '115200', profile: 'esp32', tries: 3 },
      { before: 'default-reset', baud: '115200', profile: 'default', tries: 4 },
      { before: 'no-reset', baud: '115200', profile: 'esp32', tries: 12 },
    ];
    let reason;
    for (const [index, attempt] of attempts.entries()) {
      if (index > 0) {
        if (index === attempts.length - 1) {
          if (reason === 'port') break;
          log('Waiting for manual BOOT: hold BOOT, tap and release EN, then release BOOT.');
        } else {
          log(reason === 'port'
            ? 'Retrying the serial port. Close any Serial Monitor using this port.'
            : `Retrying ESP32 serial connection (${attempt.before}, ${attempt.profile}, ${attempt.baud} baud).`);
        }
        await pause(750);
      }
      const result = await run(command, { ...attempt, after });
      if (result.status === 0) {
        baud = attempt.baud;
        return result.output;
      }
      reason = failureReason(result.output);
      if (reason === 'verification' || reason === 'command') break;
    }
    const hint = reason === 'port'
      ? ' Close Serial Monitor and check the COM port in Device Manager.'
      : reason === 'connection'
        ? ' Check the USB data cable, power and BOOT/EN connection.'
        : '';
    throw Object.assign(new Error(`esptool failed at ${command[0]}.${hint}`), { reason });
  };
}
