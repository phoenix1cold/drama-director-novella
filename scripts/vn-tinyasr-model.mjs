// All runtime and model assets use the same upstream revision (Apache-2.0).
export const TINYASR_REVISION = '388ffb2eb7d3ba39d9c6b39272f2d6a47b1dc454';
export const TINYASR_CACHE = `dd-vn-tinyasr-${TINYASR_REVISION}`;
export const TINYASR_MODEL_KEY = `dd-vn-tinyasr-${TINYASR_REVISION}-ready`;
export const TINYASR_BASE = `https://raw.githubusercontent.com/dkaraush/tinyasr/${TINYASR_REVISION}/models/`;
export const TINYASR_FILES = ['en-ru-uk.tzf.gz', 'silero_vad.onnx.gz'];
export const tinyLanguage = language => String(language || '').toLowerCase().split(/[-_]/)[0];
export const supportsTinyLanguage = language => ['en', 'ru', 'uk'].includes(tinyLanguage(language));

/** A cache miss never starts a model download unless explicitly permitted. */
export async function modelBytes(file, { allowDownload = false, progress = () => {}, cacheStorage = globalThis.caches, fetcher = globalThis.fetch } = {}) {
  if (!TINYASR_FILES.includes(file)) throw new Error('Unknown TinyASR model file');
  if (!cacheStorage) throw new Error('Для TinyASR нужен кэш браузера (HTTPS или localhost).');
  const cache = await cacheStorage.open(TINYASR_CACHE), url = TINYASR_BASE + file;
  const cached = await cache.match(url);
  if (cached) return new Uint8Array(await cached.arrayBuffer());
  if (!allowDownload) throw new Error('TinyASR не скачан. Откройте STT → «Скачать TinyASR».');
  const response = await fetcher(url);
  if (!response.ok) throw new Error(`TinyASR ${file}: HTTP ${response.status}`);
  const total = Number(response.headers.get('content-length')) || 0, chunks = [];
  let loaded = 0;
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      chunks.push(value); loaded += value.byteLength; progress({ file, loaded, total });
    }
  } else { const bytes = new Uint8Array(await response.arrayBuffer()); chunks.push(bytes); loaded = bytes.length; }
  const bytes = new Uint8Array(loaded); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) throw new Error(`TinyASR ${file}: повреждённый gzip`);
  // Commit only a complete response; interrupted downloads cannot look cached.
  await cache.put(url, new Response(bytes, { headers: { 'content-type': 'application/gzip' } }));
  progress({ file, loaded, total: total || loaded });
  return bytes;
}

export async function unpackModel(bytes) {
  if (typeof DecompressionStream !== 'function') throw new Error('Браузер не поддерживает распаковку TinyASR. Используйте Whisper.');
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
