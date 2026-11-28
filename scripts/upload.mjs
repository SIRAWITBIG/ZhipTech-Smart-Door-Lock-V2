import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createFlash } from './flash-serial.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const tools = join(root, 'work', 'arduino-data', 'packages', 'esp32');
const esptool = join(tools, 'tools', 'esptool_py', '5.1.0', 'esptool.exe');
const bootloader = join(root, 'work', 'workspace-build', 'Esp32_SmartDoorLock.ino.bootloader.bin');
const partitions = join(root, 'work', 'workspace-build', 'Esp32_SmartDoorLock.ino.partitions.bin');
const selector = join(tools, 'hardware', 'esp32', '3.3.4', 'tools', 'partitions', 'boot_app0.bin');
const application = join(root, 'outputs', 'zhiptech-door-lock.app.bin');
const factory = join(root, 'outputs', 'zhiptech-door-lock.factory.bin');
const manifestPath = join(root, 'outputs', 'SHA256SUMS.txt');
const flashCapacity = 0x400000;
const backupChunkSize = 0x40000;
const appAddress = '0x10000';
const appCapacity = 0x1d0000;
const nvsAddress = '0x3b0000';
const nvsCapacity = 0x30000;

function readBuildImage(filename, manifest) {
  const image = readFileSync(filename);
  const expected = manifest.find(([, name]) => name === basename(filename))?.[0];
  if (createHash('sha256').update(image).digest('hex') !== expected?.toLowerCase()) {
    throw new Error(`Build SHA-256 does not match ${filename}. Run npm run build first.`);
  }
  return image;
}

async function upload(args) {
  const { positionals, values } = parseArgs({
    args, allowPositionals: true,
    options: {
      install: { type: 'boolean' },
      backup: { type: 'string' },
      fast: { type: 'boolean' },
      reboot: { type: 'boolean' },
    },
  });
  const [port, baud = '460800'] = positionals;
  if (positionals.length > 2 || !/^COM[1-9]\d*$/i.test(port ?? '') || !['115200', '460800'].includes(baud)) {
    throw new Error('Usage: npm run upload -- COM6 [115200|460800] [--fast | --install [--backup PATH]] [--reboot]');
  }

  const install = values.install;
  const fast = values.fast;
  if (fast && install) {
    throw new Error('--fast is for updates on boards that already use the project flash layout.');
  }
  if (values.backup !== undefined && (!install || !values.backup.trim())) {
    throw new Error('--backup requires --install and a full flash backup path.');
  }
  const verifiedBackupPath = values.backup ? resolve(root, values.backup) : null;
  if (verifiedBackupPath && statSync(verifiedBackupPath).size !== flashCapacity) {
    throw new Error('The supplied backup must contain exactly 4 MB of flash.');
  }
  const layout = ['0x8000', partitions, '0xe000', selector];
  const parts = ['0x1000', bootloader, ...layout, appAddress, application];
  const files = [esptool, partitions, selector, application, manifestPath];
  if (install) files.push(bootloader, factory);
  for (const file of files) {
    if (!existsSync(file)) throw new Error(`Missing file: ${file}. Run npm run build first.`);
  }
  const manifest = readFileSync(manifestPath, 'utf8').trim().split(/\r?\n/)
    .map(line => line.trim().split(/\s+/));
  const image = readBuildImage(application, manifest);
  if (image.length === 0 || image.length > appCapacity) {
    throw new Error('Application size is outside the app0 partition capacity.');
  }
  if (install) {
    const merged = readBuildImage(factory, manifest);
    if (merged.length !== flashCapacity) throw new Error('The factory build must target 4 MB of flash.');
    for (let i = 0; i < parts.length; i += 2) {
      const address = Number(parts[i]);
      const component = readFileSync(parts[i + 1]);
      if (!component.length || !merged.subarray(address, address + component.length).equals(component)) {
        throw new Error(`Build component differs from the factory image at ${parts[i]}.`);
      }
    }
  }

  const temp = join(root, 'work', 'tmp');
  mkdirSync(temp, { recursive: true });
  function runEsptool(command, { before, after, baud, profile, tries }) {
    const env = { ...process.env, TEMP: temp, TMP: temp,
      ESPTOOL_CFGFILE: join(root, 'scripts', `esptool-${profile}.cfg`) };
    return new Promise((resolve, reject) => {
      const child = spawn(esptool, [
        '--chip', 'esp32', '--port', port.toUpperCase(), '--baud', baud,
        '--before', before, '--after', after, '--connect-attempts', String(tries), ...command,
      ], { cwd: root, env, stdio: ['inherit', 'pipe', 'pipe'] });
      let output = '';
      for (const [stream, destination] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
        stream.setEncoding('utf8');
        stream.on('data', chunk => {
          output = (output + chunk).slice(-32768);
          destination.write(chunk);
        });
      }
      child.once('error', reject);
      child.once('close', (status, signal) => {
        if (signal) reject(new Error(`esptool was interrupted by ${signal}.`));
        else resolve({ status, output });
      });
    });
  }

  const flash = createFlash(runEsptool, baud);
  const session = { session: true };
  const verification = { session: true, after: values.reboot ? 'hard-reset' : 'no-reset-stub' };
  async function saveFlashBackup(filename, address, size) {
    const chunkFile = join(dirname(filename), 'flash-segment.bin');
    const full = Buffer.alloc(size);
    const segments = Math.ceil(size / backupChunkSize);
    for (let offset = 0; offset < size; offset += backupChunkSize) {
      const chunkSize = Math.min(backupChunkSize, size - offset);
      const segment = offset / backupChunkSize + 1;
      console.log(`Backing up ${basename(filename)}: segment ${segment}/${segments}.`);
      await flash(['read-flash', String(address + offset), String(chunkSize), chunkFile], session);
      const chunk = readFileSync(chunkFile);
      if (chunk.length !== chunkSize) throw new Error('Flash backup segment is incomplete.');
      chunk.copy(full, offset);
    }
    writeFileSync(filename, full, { flag: 'wx' });
    unlinkSync(chunkFile);
  }

  if (install) {
    const flashInfo = await flash(['flash-id']);
    if (!/Detected flash size:\s*4MB\b/i.test(flashInfo)) {
      throw new Error('Initial installation requires a 4 MB ESP32.');
    }
  } else {
    try {
      await flash(['verify-flash', ...layout]);
    } catch (error) {
      if (error.reason === 'verification') {
        throw new Error('The flash layout or boot selector differs. No firmware was written. For initial setup or a board updated via OTA, see docs/UPLOAD.md.');
      }
      throw new Error(`${error.message}\nThe layout could not be checked. No firmware was written.`);
    }
  }

  let backup;
  if (verifiedBackupPath) {
    backup = dirname(verifiedBackupPath);
    console.log(`Checking existing backup: ${verifiedBackupPath}`);
  } else if (!fast) {
    const backupRoot = join(root, 'backups');
    mkdirSync(backupRoot, { recursive: true });
    backup = mkdtempSync(join(backupRoot, `manual-${port.toUpperCase()}-`));
    console.log(`Saving backups to ${backup}`);
  }
  if (install) {
    const fullBackup = verifiedBackupPath ?? join(backup, 'previous-full-flash.bin');
    if (!verifiedBackupPath) await saveFlashBackup(fullBackup, 0, flashCapacity);
    const previous = readFileSync(fullBackup);
    if (previous.length !== flashCapacity) throw new Error('Full flash backup is incomplete.');
    try {
      await flash(['verify-flash', '0x0', fullBackup], session);
    } catch (error) {
      if (!verifiedBackupPath) throw error;
      throw new Error(`${error.message}\nNo firmware was written. Run again without --backup to read a fresh copy.`);
    }
    const table = readFileSync(partitions);
    const oldTable = previous.subarray(0x8000, 0x8000 + table.length);
    const nvsStart = Number(nvsAddress);
    const oldNvs = previous.subarray(nvsStart, nvsStart + nvsCapacity);
    if (!oldTable.equals(table) && oldNvs.some(byte => byte !== 0xff)) {
      throw new Error('The new NVS range contains existing data. Backup verified. No firmware was written.');
    }
    console.log('Writing the bootloader, partition table, boot selector and application.');
    await flash(['write-flash', ...parts], session);
    console.log('Verifying the installed firmware.');
    await flash(['verify-flash', ...parts], verification);
  } else {
    const verify = ['verify-flash', appAddress, application];
    if (backup) {
      const oldApp = join(backup, 'app0.bin');
      const oldNvs = join(backup, 'zdl-nvs.bin');
      await saveFlashBackup(oldApp, Number(appAddress), appCapacity);
      console.log('Backing up device settings (NVS).');
      await flash(['read-flash', nvsAddress, String(nvsCapacity), oldNvs], session);
      if (statSync(oldNvs).size !== nvsCapacity) {
        throw new Error('Flash backup is incomplete.');
      }
      verify.push(nvsAddress, oldNvs);
    } else {
      console.log('Fast update selected. Skipping a new flash backup.');
    }
    console.log('Writing the new application to app0.');
    await flash(['write-flash', appAddress, application], session);
    console.log(backup ? 'Verifying the uploaded application and preserved settings.' : 'Verifying the uploaded application.');
    await flash(verify, verification);
  }
  console.log(backup ? `Verified. Backup: ${backup}.` : 'Verified.');
  if (values.reboot) {
    console.log('Restart requested. If the ESP32 stays in download mode, press EN once.');
  } else {
    console.log('Press EN once to boot.');
  }
}

try {
  await upload(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
