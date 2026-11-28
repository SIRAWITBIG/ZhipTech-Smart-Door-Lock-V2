import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';

const files = ['index.html', 'css/app.css', 'js/theme.js', 'js/app.js', 'js/api.js',
  'js/icons.js', 'js/views.js', 'assets/shield.svg', 'assets/NotoSansThai.woff2', 'assets/OFL-NotoSansThai.txt',
  'assets/zhiptech-logo.svg', 'assets/zhiptech-favicon.svg'];
const mime = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml', woff2: 'font/woff2', txt: 'text/plain; charset=utf-8' };
const chunks = [];
const assets = [];
for (const [index, file] of files.entries()) {
  const bytes = await readFile(new URL('../web/' + file, import.meta.url));
  const compressed = gzipSync(bytes, { level: 9 });
  const gzip = compressed.length < bytes.length;
  const payload = gzip ? compressed : bytes;
  const etag = JSON.stringify('"' + createHash('sha256').update(payload).digest('hex').slice(0, 16) + '"');
  const name = 'asset_' + index;
  const rows = [];
  for (let at = 0; at < payload.length; at += 24) {
    rows.push('  ' + [...payload.subarray(at, at + 24)].join(', ') + ',');
  }
  chunks.push('static const uint8_t ' + name + '[] PROGMEM = {\n' + rows.join('\n') + '\n};');
  assets.push('  {"/' + file + '", "' + mime[basename(file).split('.').at(-1)] + '", ' +
    name + ', sizeof(' + name + '), ' + gzip + ', ' + etag + '},');
  console.log(file + ' ' + bytes.length + ' → ' + payload.length + ' bytes');
}
const generated = new URL('../src/generated/', import.meta.url);
await mkdir(generated, { recursive: true });
await writeFile(new URL('WebAssets.h', generated), [
  '#pragma once', '#include <Arduino.h>', 'namespace zdl {',
  'struct WebAsset { const char* path; const char* mime; const uint8_t* data; size_t size; bool gzip; const char* etag; };',
  ...chunks, 'static const WebAsset WEB_ASSETS[] = {', ...assets, '};',
  'constexpr size_t WEB_ASSET_COUNT = sizeof(WEB_ASSETS) / sizeof(WEB_ASSETS[0]);', '}', '',
].join('\n'));
