import { SpeechSegments } from './vn-audio.mjs';
import { TINYASR_MODEL_KEY, supportsTinyLanguage } from './vn-tinyasr-model.mjs';
const saved = () => { try { return globalThis.localStorage?.getItem(TINYASR_MODEL_KEY) === '1'; } catch { return false; } };
function remember(value) { try { if (value) localStorage.setItem(TINYASR_MODEL_KEY, '1'); else localStorage.removeItem(TINYASR_MODEL_KEY); } catch {} }

export const TinyASR = {
  worker: null, requests: new Map(), nextId: 0, loading: null, ready: false, status: '',
  get downloaded() { return saved(); },
  supports: supportsTinyLanguage,
  notify(status) { this.status = status; globalThis.dispatchEvent?.(new Event('vn-tinyasr-status')); },
  request(type, extra = {}) {
    if (!this.worker) {
      this.worker = new Worker(new URL('./vn-tinyasr-worker.mjs', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data }) => {
        if (data.type === 'progress') {
          const p = data.data, amount = p.total ? `${Math.round(p.loaded / p.total * 100)}%` : `${(p.loaded / 1048576).toFixed(1)} MiB`;
          this.notify(`TinyASR: ${p.file} ${amount}`); return;
        }
        const pending = this.requests.get(data.id); if (!pending) return; this.requests.delete(data.id);
        if (data.error) pending.reject(new Error(data.error)); else pending.resolve(data.result);
      };
      this.worker.onerror = event => this.cancel(event.message || 'TinyASR worker failed');
      this.worker.onmessageerror = () => this.cancel('TinyASR: ошибка связи с worker');
    }
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.requests.set(id, { resolve, reject });
      try { this.worker.postMessage({ id, type, ...extra }, extra.audio ? [extra.audio.buffer] : []); }
      catch (error) { this.requests.delete(id); reject(error); }
    });
  },
  load(allowDownload = false) {
    if (this.ready) return Promise.resolve();
    if (this.loading) return this.loading;
    this.notify(allowDownload ? 'TinyASR: скачивание модели…' : 'TinyASR: открытие модели из кэша…');
    const promise = this.request('load', { allowDownload }).then(() => {
      this.ready = true; remember(true); this.notify('TinyASR готов — распознавание локально');
      globalThis.navigator?.storage?.persist?.().catch(() => {});
    }).catch(error => {
      if (!allowDownload) remember(false); this.notify(`TinyASR: ${error.message}`); throw error;
    }).finally(() => { if (this.loading === promise) this.loading = null; this.notify(this.status); });
    this.loading = promise; this.notify(this.status); return promise;
  },
  download() { return this.load(true); },
  cancel(reason = 'Загрузка TinyASR отменена') {
    this.worker?.terminate(); this.worker = null; this.ready = false;
    for (const pending of this.requests.values()) pending.reject(new Error(reason));
    this.requests.clear(); this.notify(reason);
  },
};

export class TinySpeech {
  constructor(onText, onError, language, threshold) {
    this.onText = onText; this.onError = onError; this.language = language; this.threshold = threshold;
    this.stopped = false; this.queue = []; this.busy = false;
  }
  async start(context, stream) {
    if (!TinyASR.supports(this.language)) throw new Error('TinyASR поддерживает русский, английский и украинский.');
    await TinyASR.load(); if (this.stopped) return;
    await context.audioWorklet.addModule(new URL('./vn-audio-worklet.js', import.meta.url)); if (this.stopped) return;
    this.segments = new SpeechSegments(context.sampleRate, audio => {
      if (this.queue.length >= 3) { this.onError(new Error('TinyASR не успевает: говорите короче и делайте паузы.')); return; }
      this.queue.push(audio); this.drain();
    });
    this.source = context.createMediaStreamSource(stream); this.capture = new AudioWorkletNode(context, 'vn-capture');
    this.capture.port.onmessage = ({ data }) => { if (!this.stopped) this.segments.push(data, Math.max(0.004, this.threshold() / 1500)); };
    this.source.connect(this.capture); this.capture.connect(context.destination);
  }
  async drain() {
    if (this.busy || this.stopped) return; this.busy = true;
    while (this.queue.length && !this.stopped) {
      try {
        const result = await TinyASR.request('transcribe', { audio: this.queue.shift(), language: this.language });
        if (!this.stopped && result.text?.trim()) this.onText(result.text.trim());
      } catch (error) { if (!this.stopped) this.onError(error); this.queue = []; break; }
    }
    this.busy = false;
  }
  stop() {
    this.stopped = true; this.queue = [];
    this.source?.disconnect(); this.capture?.disconnect(); this.capture?.port.close();
  }
}
