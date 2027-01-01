/** Small, independently testable session rules; renderer and 3D are untouched. */
export const clone = value => JSON.parse(JSON.stringify(value));
export function applyPlayerIntent(state, userId, intent) {
  if (typeof userId !== 'string' || !userId) return false;
  const char = state.chars?.find(c => c.id === intent?.charId && c.playerId === userId);
  if (!char || !state.open) return false;
  if (intent.kind === 'speaking') { char.active = !!intent.value; return true; }
  if (intent.kind === 'emotion') {
    if (intent.value && !char.emotions?.some(e => e.name === intent.value)) return false;
    char.activeEmotion = String(intent.value || ''); return true;
  }
  if (intent.kind !== 'move' || !state.playerControl || char.locked || !intent.props) return false;
  let changed = false;
  for (const field of ['x','y','zIndex','scale','baseScale','_pinnedWidth']) {
    const value = intent.props[field];
    if (!Number.isFinite(value)) continue;
    const [min,max] = field.includes('cale') ? [0.01,100] : [-100000,100000];
    char[field] = Math.min(max,Math.max(min,value)); changed = true;
  }
  if (changed) char._pinned = true;
  return changed;
}

export class RevisionGate {
  constructor() { this.authority = null; this.epoch = 0; this.revision = -1; }
  accept(message, authorityId) {
    if (!authorityId || message.userId !== authorityId || !Number.isSafeInteger(message.revision) || message.revision < 0 || !Number.isSafeInteger(message.epoch) || message.epoch < 0) return false;
    if (this.authority === authorityId && (message.epoch < this.epoch || (message.epoch === this.epoch && message.revision <= this.revision))) return false;
    this.authority = authorityId; this.epoch = message.epoch; this.revision = message.revision; return true;
  }
}

export function sceneAssets(state) {
  const assets = new Set();
  const add = src => { if (typeof src === 'string' && src.trim() && !/^(?:javascript|file|vbscript):/i.test(src)) assets.add(src); };
  add(state.background);
  for (const char of state.chars || []) {
    if (char.visible === false) continue;
    add(char.img); add(char.activeImg);
    const emotion = char.emotions?.find(e=>e.name === char.activeEmotion); if (emotion) { add(emotion.img); add(emotion.activeImg); }
  }
  for (const item of [...(state.layers || []),...(state.interactiveImages || [])]) if (item.visible !== false) { add(item.src); add(item.hoverSrc); }
  return [...assets].slice(0,500);
}
export async function preloadAssets(state, {signal,timeout=10000,onProgress=()=>{}} = {}) {
  const assets = sceneAssets(state), failed = []; let completed = 0, cursor = 0;
  const load = src => new Promise(resolve => {
    if (signal?.aborted) { resolve(); return; }
    const video = /\.(?:mp4|webm|ogg|mov)(?:[?#]|$)/i.test(src);
    const el = video ? document.createElement('video') : new Image();
    let timer, done = false;
    const finish = ok => {
      if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener('abort',abort);
      el.onload = el.onerror = el.onloadeddata = null;
      if (video) { el.removeAttribute('src'); el.load(); }
      if (!ok && !signal?.aborted) failed.push(src);
      completed++; onProgress({completed,total:assets.length,failed:failed.length}); resolve();
    };
    const abort = ()=>finish(false);
    signal?.addEventListener('abort',abort,{once:true});
    timer = setTimeout(()=>finish(false),timeout); el.onerror = ()=>finish(false);
    if (video) { el.muted = true; el.preload = 'auto'; el.onloadeddata = ()=>finish(true); } else el.onload = ()=>finish(true);
    el.src = src;
  });
  await Promise.all(Array.from({length:Math.min(4,assets.length)},async()=>{ while(cursor < assets.length && !signal?.aborted) await load(assets[cursor++]); }));
  return {completed,total:assets.length,failed,aborted:!!signal?.aborted};
}

export function mergePresetItems(current, incoming) {
  const result = clone(current), ids = new Set(result.map(i=>i.id));
  for (const item of incoming) {
    const index = result.findIndex(i=>i.id === item.id);
    if (index >= 0) result[index] = clone(item);
    else { result.push(clone(item)); ids.add(item.id); }
  }
  return result;
}
