import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const privatePath = new URL('work/ota-signing/private.pem', root);
const publicPath = new URL('keys/ota-public.pem', root);
const generated = new URL('src/generated/', root);
const command = process.argv[2];

async function exists(path) {
  try { await access(path); return true; } catch { return false; }
}
export const otaMagic = 'ZDL2OTA1';
export const otaProject = 'zhiptech-zdl-v2';
export const headerSize = 128;
export const otaCapacity = 0x1d0000;
export function verifyOta(image, key) {
  if (image.length < headerSize ||
      image.toString('ascii', 0, 8) !== otaMagic ||
      image.toString('ascii', 12, 28).replace(/\0.*$/, '') !== otaProject ||
      image[44] < 8 || image[44] > 72 ||
      image.readUInt32LE(8) !== image.length - headerSize ||
      image.length - headerSize < 4096 || image.length - headerSize > otaCapacity ||
      image[headerSize] !== 0xe9 || image.readUInt16LE(headerSize + 12) !== 0) return false;
  return verify('sha256', Buffer.concat([image.subarray(0, 44), image.subarray(headerSize)]),
    key, image.subarray(45, 45 + image[44]));
}

if (command === 'prepare') {
  if (!(await exists(publicPath))) {
    if (await exists(privatePath)) throw new Error('Restore the matching public key before building.');
    await mkdir(new URL('keys/', root), { recursive: true });
    await mkdir(new URL('work/ota-signing/', root), { recursive: true });
    const pair = generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    await writeFile(privatePath, pair.privateKey, { mode: 0o600, flag: 'wx' });
    await writeFile(publicPath, pair.publicKey, { flag: 'wx' });
  }
  const publicKey = await readFile(publicPath, 'utf8');
  if (createPublicKey(publicKey).asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('OTA requires a prime256v1 public key.');
  }
  await mkdir(generated, { recursive: true });
  await writeFile(new URL('OtaPublicKey.h', generated),
    '#pragma once\nnamespace zdl {\nstatic constexpr char OTA_PUBLIC_KEY[] = R"PEM(' +
    publicKey + ')PEM";\n}\n');
} else if (command === 'sign') {
  const source = process.argv[3];
  const destination = process.argv[4];
  if (!source || !destination) throw new Error('Usage: node scripts/ota.mjs sign application.bin release.ota.bin');
  const signer = createPrivateKey(await readFile(privatePath));
  const publicKey = createPublicKey(await readFile(publicPath));
  if (!createPublicKey(signer).equals(publicKey)) throw new Error('Signing key mismatch.');
  const version = /VERSION\[\] = "([0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3})"/
    .exec(await readFile(new URL('src/Config.h', root), 'utf8'))?.[1];
  if (!version) throw new Error('Invalid firmware version.');
  const firmware = await readFile(source);
  const header = Buffer.alloc(headerSize);
  header.write(otaMagic, 0, 'ascii');
  header.writeUInt32LE(firmware.length, 8);
  header.write(otaProject, 12, 'ascii');
  header.write(version, 28, 'ascii');
  const signature = sign('sha256', Buffer.concat([header.subarray(0, 44), firmware]), signer);
  header[44] = signature.length;
  signature.copy(header, 45);
  const image = Buffer.concat([header, firmware]);
  if (!verifyOta(image, publicKey)) throw new Error('The signed archive failed validation.');
  await writeFile(destination, image);
  console.log('Signed OTA package ' + version + ' · ' + image.length + ' bytes');
}
