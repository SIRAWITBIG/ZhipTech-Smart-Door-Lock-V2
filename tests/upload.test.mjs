import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFlash } from '../scripts/flash-serial.mjs';

function harness(...results) {
  const calls = [];
  const messages = [];
  const run = async (command, options) => {
    calls.push({ command, ...options });
    const output = results.shift();
    assert.notEqual(output, undefined, 'unexpected serial attempt');
    return { status: output ? 2 : 0, output };
  };
  const flash = createFlash(run, '460800', message => messages.push(message), async () => {});
  return { flash, calls, messages };
}

test('recovers when the ESP32 reports no serial data and keeps the recovered baud', async () => {
  const { flash, calls } = harness('Failed to connect to ESP32: No serial data received.', '', '');
  const layout = ['verify-flash', '0x8000', 'partitions.bin'];
  await flash(layout);
  await flash(['write-flash', '0x10000', 'app.bin'], { session: true });
  assert.deepEqual(calls.slice(0, 2).map(call => call.command), [layout, layout]);
  assert.deepEqual(calls.map(({ before, baud }) => [before, baud]), [
    ['default-reset', '460800'], ['no-reset', '115200'], ['no-reset-no-sync', '115200'],
  ]);
});

test('reconnects after a dropped write and reboots as part of the final verification', async () => {
  const { flash, calls } = harness('Packet content transfer stopped', '', '');
  const write = ['write-flash', '0x10000', 'app.bin'];
  await flash(write, { session: true });
  await flash(['verify-flash', '0x10000', 'app.bin'], { session: true, after: 'hard-reset' });
  assert.deepEqual(calls.map(({ command, before, baud, after }) => [command[0], before, baud, after]), [
    ['write-flash', 'no-reset-no-sync', '460800', 'no-reset-stub'],
    ['write-flash', 'default-reset', '115200', 'no-reset-stub'],
    ['verify-flash', 'no-reset-no-sync', '115200', 'hard-reset'],
  ]);
  assert.deepEqual(calls[1].command, write);
});

test('a layout digest mismatch stops immediately', async () => {
  const { flash, calls } = harness('Verification failed (digest mismatch).');
  await assert.rejects(flash(['verify-flash', '0x8000', 'partitions.bin']), { reason: 'verification' });
  assert.equal(calls.length, 1);
});

test('offers manual BOOT with no reset only after automatic retries', async () => {
  const { flash, calls, messages } = harness('No serial data received.', 'Wrong boot mode detected', 'Failed to connect', '');
  await flash(['flash-id']);
  assert.equal(calls[2].profile, 'default');
  assert.equal(calls[3].before, 'no-reset');
  assert.ok(calls[3].tries > calls[2].tries);
  assert.ok(messages.at(-1).includes('hold BOOT'));
});

test('a persistently busy port prompts for Serial Monitor instead of manual BOOT', async () => {
  const { flash, calls, messages } = harness(...Array(3).fill('Could not open COM5, the port is busy.'));
  await assert.rejects(flash(['flash-id']), /Close Serial Monitor/);
  assert.equal(calls.length, 3);
  assert.ok(messages.every(message => !message.includes('hold BOOT')));
});
