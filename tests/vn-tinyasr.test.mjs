import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { modelBytes, supportsTinyLanguage, TINYASR_MODEL_KEY, TINYASR_CACHE } from '../scripts/vn-tinyasr-model.mjs';
import { TinyASR, TinySpeech, Whisper, LocalSpeech, resolveSpeechProvider, mountSTTSettings } from '../scripts/vn-whisper.mjs';

function fakeCache(initial = null) {
  const entries = new Map(initial ? [['cached', initial]] : []); let writes = 0;
  return {
    get writes() { return writes; },
    async open(name) {
      assert.equal(name, TINYASR_CACHE);
      return { match: async () => entries.get('cached')?.clone(), put: async (url, response) => { entries.set('cached', response); writes++; } };
    },
  };
}

test('TinyASR supports the exact bundled languages and exports the existing API', () => {
  for (const language of ['ru-RU', 'en_US', 'uk', 'EN-us']) assert.equal(supportsTinyLanguage(language), true);
  for (const language of ['de', 'fr', '', undefined]) assert.equal(supportsTinyLanguage(language), false);
  assert.equal(typeof LocalSpeech, 'function'); assert.equal(typeof mountSTTSettings, 'function');
});

test('provider selection respects explicit choices and falls back for unsupported languages', () => {
  const storage = globalThis.localStorage, values = new Map();
  globalThis.localStorage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  try {
    Whisper.provider = 'auto'; assert.equal(resolveSpeechProvider('ru'), 'browser');
    values.set(TINYASR_MODEL_KEY, '1'); assert.equal(resolveSpeechProvider('ru'), 'tinyasr');
    assert.equal(resolveSpeechProvider('de'), 'browser');
    values.set('dd-vn-whisper-tiny-ready', '1'); assert.equal(resolveSpeechProvider('de'), 'whisper');
    Whisper.provider = 'tinyasr'; assert.equal(resolveSpeechProvider('en'), 'tinyasr'); assert.equal(resolveSpeechProvider('fr'), 'whisper');
    for (const choice of ['off', 'browser', 'whisper']) { Whisper.provider = choice; assert.equal(resolveSpeechProvider('ru'), choice); }
  } finally { if (storage === undefined) delete globalThis.localStorage; else globalThis.localStorage = storage; }
});

test('cache-only startup never fetches missing model weights', async () => {
  let fetched = false;
  await assert.rejects(modelBytes('en-ru-uk.tzf.gz', { cacheStorage: fakeCache(), fetcher: async () => { fetched = true; } }), /не скачан/);
  assert.equal(fetched, false);
  const bytes = new Uint8Array([31, 139, 8, 0]);
  assert.deepEqual(await modelBytes('en-ru-uk.tzf.gz', { cacheStorage: fakeCache(new Response(bytes)), fetcher: () => { throw new Error('network unavailable'); } }), bytes);
});

test('explicit model download reports progress and commits only a complete gzip response', async () => {
  const cacheStorage = fakeCache(), progress = [], bytes = new Uint8Array([31, 139, 8, 0, 1]);
  const result = await modelBytes('en-ru-uk.tzf.gz', { allowDownload: true, cacheStorage, progress: p => progress.push(p), fetcher: async () => new Response(bytes, { headers: { 'content-length': bytes.length } }) });
  assert.deepEqual(result, bytes); assert.equal(cacheStorage.writes, 1); assert.equal(progress.at(-1).loaded, bytes.length);
  const broken = fakeCache();
  await assert.rejects(modelBytes('silero_vad.onnx.gz', { allowDownload: true, cacheStorage: broken, fetcher: async () => new Response('not a model') }), /gzip/);
  assert.equal(broken.writes, 0);
  const interrupted = fakeCache();
  await assert.rejects(modelBytes('silero_vad.onnx.gz', { allowDownload: true, cacheStorage: interrupted, fetcher: async () => new Response(new ReadableStream({ start(controller) { controller.error(new Error('cancelled')); } })) }), /cancelled/);
  assert.equal(interrupted.writes, 0);
});

test('cancelling TinyASR terminates its worker and rejects pending work', async () => {
  let terminated = false;
  TinyASR.worker = { terminate() { terminated = true; } }; TinyASR.ready = true;
  const pending = new Promise((resolve, reject) => TinyASR.requests.set(123, { resolve, reject }));
  TinyASR.cancel(); await assert.rejects(pending, /отменена/);
  assert.equal(terminated, true); assert.equal(TinyASR.ready, false); assert.equal(TinyASR.requests.size, 0);
});

test('stopping TinySpeech drops a late transcript and disconnects capture', async () => {
  const original = TinyASR.request; let finish, emitted = false, disconnected = 0;
  TinyASR.request = () => new Promise(resolve => { finish = resolve; });
  try {
    const speech = new TinySpeech(() => { emitted = true; }, error => { throw error; }, 'ru-RU', () => 18);
    speech.source = { disconnect() { disconnected++; } };
    speech.capture = { disconnect() { disconnected++; }, port: { close() { disconnected++; } } };
    speech.queue.push(new Float32Array(16000)); const draining = speech.drain(); speech.stop(); finish({ text: 'late transcript' }); await draining;
    assert.equal(emitted, false); assert.equal(disconnected, 3); assert.equal(speech.queue.length, 0);
  } finally { TinyASR.request = original; }
});

test('vendored SIMD WASM instantiates without shared memory and exposes inference calls', async () => {
  const bytes = await readFile(new URL('../scripts/vendor/tinyasr/tinyasr.wasm', import.meta.url));
  const { instance } = await WebAssembly.instantiate(bytes, { env: { now: () => performance.now() / 1000 } });
  for (const name of ['tinyasr_load', 'tinyasr_alloc', 'tinyasr_dealloc', 'tinyasr_file_new', 'tinyasr_file_push', 'tinyasr_file_finish', 'tinyasr_file_next', 'tinyasr_file_free']) assert.equal(typeof instance.exports[name], 'function', name);
  assert.equal(instance.exports.memory.buffer instanceof SharedArrayBuffer, false);
});
