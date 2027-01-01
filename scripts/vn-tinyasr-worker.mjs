import { modelBytes, unpackModel, supportsTinyLanguage, tinyLanguage } from './vn-tinyasr-model.mjs';

// Single-thread SIMD build: no SharedArrayBuffer, COOP/COEP, or service worker required.
let wasm, model = 0;
const memory = () => new Uint8Array(wasm.memory.buffer);
function str(pointer) {
  if (!pointer) return '';
  const bytes = memory(); let end = pointer; while (bytes[end]) end++;
  return new TextDecoder().decode(bytes.subarray(pointer, end));
}
function put(bytes) { const pointer = wasm.tinyasr_alloc(bytes.length); memory().set(bytes, pointer); return pointer; }
async function load(allowDownload) {
  if (model) return true;
  const assets = [];
  for (const file of ['en-ru-uk.tzf.gz', 'silero_vad.onnx.gz']) {
    assets.push(await unpackModel(await modelBytes(file, { allowDownload, progress: data => postMessage({ type: 'progress', data }) })));
  }
  const response = await fetch(new URL('./vendor/tinyasr/tinyasr.wasm', import.meta.url));
  if (!response.ok) throw new Error('TinyASR runtime отсутствует. Выполните npm run build:tinyasr.');
  const instance = await WebAssembly.instantiate(await response.arrayBuffer(), { env: { now: () => performance.now() / 1000 } });
  wasm = instance.instance.exports;
  const [audioModel, vad] = assets, a = put(audioModel), v = put(vad), err = wasm.tinyasr_alloc(512);
  try {
    model = wasm.tinyasr_load(a, audioModel.length, v, vad.length, err, 512);
    if (!model) throw new Error(str(err) || 'TinyASR: не удалось открыть модель');
  } finally {
    wasm.tinyasr_dealloc(a, audioModel.length); wasm.tinyasr_dealloc(v, vad.length); wasm.tinyasr_dealloc(err, 512);
  }
  return true;
}
function transcribe(audio, language) {
  if (!model) throw new Error('TinyASR model is not loaded');
  if (!supportsTinyLanguage(language)) throw new Error('TinyASR поддерживает русский, английский и украинский.');
  const lang = new TextEncoder().encode(tinyLanguage(language) + String.fromCharCode(0));
  const lp = put(lang), err = wasm.tinyasr_alloc(512); let file = 0;
  try {
    file = wasm.tinyasr_file_new(model, lp, 1, err, 512);
    if (!file) throw new Error(str(err) || 'TinyASR: не удалось начать распознавание');
    const words = [];
    const drain = () => { for (let result; (result = wasm.tinyasr_file_next(file));) words.push(...JSON.parse(str(result))); };
    for (let off = 0; off < audio.length; off += 80000) {
      const chunk = audio.subarray(off, off + 80000), p = wasm.tinyasr_alloc(chunk.byteLength);
      try { new Float32Array(wasm.memory.buffer, p, chunk.length).set(chunk); wasm.tinyasr_file_push(file, p, chunk.length); drain(); }
      finally { wasm.tinyasr_dealloc(p, chunk.byteLength); }
    }
    wasm.tinyasr_file_finish(file); drain();
    return { text: words.map((word, i) => (i && !word.join ? ' ' : '') + word.text).join('').trim() };
  } finally {
    if (file) wasm.tinyasr_file_free(file);
    wasm.tinyasr_dealloc(lp, lang.length); wasm.tinyasr_dealloc(err, 512);
  }
}
let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      const result = data.type === 'load' ? await load(data.allowDownload === true) : transcribe(data.audio, data.language);
      postMessage({ id: data.id, result });
    } catch (error) { postMessage({ id: data.id, error: error.message || String(error) }); }
  });
};
