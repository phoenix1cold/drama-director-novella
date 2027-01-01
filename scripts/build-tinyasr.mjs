import { mkdir, writeFile } from 'node:fs/promises';
import { TINYASR_REVISION } from './vn-tinyasr-model.mjs';
const base = `https://raw.githubusercontent.com/dkaraush/tinyasr/${TINYASR_REVISION}/`;
const dest = new URL('./vendor/tinyasr/', import.meta.url);
await mkdir(dest, { recursive: true });
for (const [source, name] of [['web/tinyasr.wasm', 'tinyasr.wasm'], ['LICENSE', 'LICENSE']]) {
  const response = await fetch(base + source);
  if (!response.ok) throw new Error(`${source}: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (name.endsWith('.wasm') && !WebAssembly.validate(bytes)) throw new Error('Invalid TinyASR WASM');
  await writeFile(new URL(name, dest), bytes);
}
await writeFile(new URL('UPSTREAM.md', dest), `TinyASR by Dmitry Karaush / Telegram Messenger. Apache-2.0.\nSource: https://github.com/dkaraush/tinyasr\nRevision: ${TINYASR_REVISION}\nUnmodified single-thread SIMD web/tinyasr.wasm.\nModels use the same revision and license and download only on explicit user action.\n`);
console.log(`TinyASR runtime vendored at ${TINYASR_REVISION}; model weights are not bundled.`);
