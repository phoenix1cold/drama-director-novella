/**
 * Portable scene documents and editing history. No Foundry, DOM, or 3D runtime
 * dependencies: authored scene3d/model3d JSON is copied without interpretation.
 */
export const SCENE_SCHEMA = 'ddvn.scene';
export const SCENE_VERSION = 2;
export const LIBRARY_SCHEMA = 'ddvn.library';
export const PROJECT_LIMITS = Object.freeze({
  bytes: 8 * 1024 * 1024, depth: 48, nodes: 150000, items: 4000,
  records: 500, cues: 2000, choices: 20, text: 20000, name: 160,
});
export const LAYOUT_FIELDS = Object.freeze([
  'id', 'visible', 'locked', 'x', 'y', 'zIndex', 'scale', 'baseScale',
  'opacity', 'width', 'height', 'side', 'slot', 'mirror', '_pinned', '_pinnedWidth',
]);
const LEGACY_TRANSFORMS = new Set(['id', 'visible', 'x', 'y', 'zIndex', 'scale', 'baseScale', 'opacity', 'width', 'height']);
const LAYOUT_SCENE_FIELDS = ['background', 'bgFit', 'bgColor', 'dimBg', 'depthMode', 'depthScaleMultiplier', 'depthYMultiplier', 'horizonLine', 'horizonY', 'hideHorizonLine'];
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const stamp = value => {
  const date = value === undefined ? new Date() : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError('Invalid document date.');
  return date.toISOString();
};
export function projectId(prefix = 'item') {
  return `${prefix}-${globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 11)}`}`;
}

/** Validate before cloning/parsing; bounds also apply to opaque extension data. */
export function cloneProjectJSON(value, limits = PROJECT_LIMITS) {
  let nodes = 0;
  const ancestors = new Set();
  function visit(item, depth) {
    if (++nodes > limits.nodes) throw new RangeError('Document contains too many values.');
    if (depth > limits.depth) throw new RangeError('Document nesting is too deep.');
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return item;
    if (typeof item === 'number' && Number.isFinite(item)) return item;
    if (typeof item !== 'object') throw new TypeError('Documents must contain only JSON values.');
    if (ancestors.has(item)) throw new TypeError('Circular document data is not supported.');
    const proto = Object.getPrototypeOf(item);
    if (!Array.isArray(item) && proto !== Object.prototype && proto !== null) throw new TypeError('Document objects must be plain JSON objects.');
    ancestors.add(item);
    let result;
    if (Array.isArray(item)) {
      if (item.length > limits.items) throw new RangeError('Document array is too large.');
      result = item.map(child => visit(child, depth + 1));
    } else {
      result = {};
      for (const [key, child] of Object.entries(item)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') throw new TypeError('Unsafe document key.');
        result[key] = visit(child, depth + 1);
      }
    }
    ancestors.delete(item);
    return result;
  }
  const copy = visit(value, 0);
  if (new TextEncoder().encode(JSON.stringify(copy)).length > limits.bytes) throw new RangeError('Document exceeds the 8 MB size limit.');
  return copy;
}
function parseJSON(value) {
  if (typeof value !== 'string') return cloneProjectJSON(value);
  if (new TextEncoder().encode(value).length > PROJECT_LIMITS.bytes) throw new RangeError('Document exceeds the 8 MB size limit.');
  try { return cloneProjectJSON(JSON.parse(value)); }
  catch (error) {
    if (error instanceof SyntaxError) throw new TypeError('This file does not contain valid JSON.');
    throw error;
  }
}
function shortText(value, label, max = PROJECT_LIMITS.name, fallback = '') {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'string') throw new TypeError(`${label} must be text.`);
  if (value.length > max) throw new RangeError(`${label} is too long (maximum ${max} characters).`);
  return value;
}
function itemArrays(state) {
  for (const key of ['chars', 'layers', 'interactiveImages']) {
    if (state[key] !== undefined && !Array.isArray(state[key])) throw new TypeError(`${key} must be a list.`);
    const ids = new Set();
    for (const item of state[key] ?? []) {
      if (!isObject(item) || typeof item.id !== 'string' || !item.id || item.id.length > 250) throw new TypeError(`${key} entries need a valid ID.`);
      if (ids.has(item.id)) throw new TypeError(`Duplicate ${key} ID: ${item.id}`);
      ids.add(item.id);
    }
  }
}
function resolveLegacyItems(items = [], master = [], label) {
  if (!Array.isArray(master)) throw new TypeError(`${label} master must be a list.`);
  const definitions = new Map(master.map(item => [item.id, item]));
  return items.map(item => {
    const transformOnly = Object.keys(item).every(key => LEGACY_TRANSFORMS.has(key));
    if (!transformOnly) return item;
    const definition = definitions.get(item.id);
    if (!definition) throw new TypeError(`Cannot migrate ${label} “${item.id}”: its master definition is missing.`);
    return { ...cloneProjectJSON(definition), ...item };
  });
}

/** Convert raw old scene saves into a fully portable versioned document. */
export function migrateLegacySnapshot(raw, { masterLayers = [], masterIimgs = [], kind = 'full', createdAt } = {}) {
  const source = parseJSON(raw);
  if (!isObject(source)) throw new TypeError('Scene must be a JSON object.');
  if (source.schema !== undefined) return validateSnapshot(source);
  itemArrays(source);
  source.chars ??= [];
  source.layers = resolveLegacyItems(source.layers, masterLayers, 'layer');
  source.interactiveImages = resolveLegacyItems(source.interactiveImages, masterIimgs, 'interactive image');
  return createSnapshot(source, { kind, createdAt });
}

/** Full saves own their definitions; layout saves carry only matching-ID placement. */
export function createSnapshot(state, { kind = 'full', createdAt, masterLayers, masterIimgs } = {}) {
  if (!['full', 'layout'].includes(kind)) throw new TypeError('Scene kind must be full or layout.');
  const copy = cloneProjectJSON(state);
  if (!isObject(copy)) throw new TypeError('Scene state must be a JSON object.');
  itemArrays(copy);
  for (const key of ['chars', 'layers', 'interactiveImages']) copy[key] ??= [];
  if (masterLayers) copy.layers = resolveLegacyItems(copy.layers, masterLayers, 'layer');
  if (masterIimgs) copy.interactiveImages = resolveLegacyItems(copy.interactiveImages, masterIimgs, 'interactive image');
  let data = copy;
  if (kind === 'layout') {
    data = {};
    for (const key of LAYOUT_SCENE_FIELDS) if (own(copy, key)) data[key] = copy[key];
    for (const key of ['chars', 'layers', 'interactiveImages']) data[key] = copy[key].map(item => Object.fromEntries(LAYOUT_FIELDS.filter(field => own(item, field)).map(field => [field, item[field]])));
  }
  return { schema: SCENE_SCHEMA, version: SCENE_VERSION, kind, createdAt: stamp(createdAt), state: data };
}

export function validateSnapshot(value) {
  const doc = parseJSON(value);
  if (!isObject(doc) || doc.schema !== SCENE_SCHEMA) throw new TypeError('Unrecognized scene document schema.');
  if (doc.version !== SCENE_VERSION) throw new TypeError(`Unsupported scene version: ${doc.version}`);
  if (!['full', 'layout'].includes(doc.kind) || !isObject(doc.state)) throw new TypeError('Invalid scene document.');
  itemArrays(doc.state);
  for (const key of ['chars', 'layers', 'interactiveImages']) {
    if (!Array.isArray(doc.state[key])) throw new TypeError(`Scene is missing ${key}.`);
    if (doc.kind === 'layout') for (const item of doc.state[key]) {
      if (Object.keys(item).some(field => !LAYOUT_FIELDS.includes(field))) throw new TypeError('Layout documents may contain placement fields only.');
    }
  }
  if (doc.kind === 'layout' && Object.keys(doc.state).some(key => !LAYOUT_SCENE_FIELDS.includes(key) && !['chars', 'layers', 'interactiveImages'].includes(key))) throw new TypeError('Invalid layout scene field.');
  doc.createdAt = stamp(doc.createdAt);
  return doc;
}

/** Apply layout without introducing objects, replacing art, or interpreting 3D data. */
export function applySnapshot(current, snapshot) {
  const doc = validateSnapshot(snapshot);
  if (doc.kind === 'full') return cloneProjectJSON(doc.state);
  const result = cloneProjectJSON(current);
  for (const key of LAYOUT_SCENE_FIELDS) if (own(doc.state, key)) result[key] = doc.state[key];
  for (const key of ['chars', 'layers', 'interactiveImages']) {
    const positions = new Map(doc.state[key].map(item => [item.id, item]));
    result[key] = (result[key] ?? []).map(item => ({ ...item, ...(positions.get(item.id) ?? {}) }));
  }
  return result;
}

export function createSceneRecord(snapshot, { id = projectId('scene'), name = 'Untitled scene', folder = '', tags = [], thumbnail = '', createdAt, updatedAt } = {}) {
  const doc = validateSnapshot(snapshot);
  const created = stamp(createdAt);
  const record = {
    id: shortText(id, 'Record ID', 250), name: shortText(name, 'Scene name').trim() || 'Untitled scene',
    folder: shortText(folder, 'Folder').trim(), tags: normalizeTags(tags),
    thumbnail: shortText(thumbnail, 'Thumbnail', 2048), createdAt: created, updatedAt: stamp(updatedAt ?? created),
    snapshot: doc,
  };
  if (!record.id) throw new TypeError('Scene record needs an ID.');
  return record;
}
export function normalizeTags(tags) {
  if (typeof tags === 'string') tags = tags.split(',');
  if (!Array.isArray(tags) || tags.length > 40) throw new TypeError('Tags must be a list with at most 40 entries.');
  return [...new Set(tags.map(tag => shortText(tag, 'Tag', 60).trim()).filter(Boolean))];
}
export function validateLibrary(records) {
  const data = parseJSON(records);
  if (!Array.isArray(data) || data.length > PROJECT_LIMITS.records) throw new RangeError(`Library must contain at most ${PROJECT_LIMITS.records} scenes.`);
  const ids = new Set();
  return data.map(record => {
    if (!isObject(record)) throw new TypeError('Scene library entries must be objects.');
    const next = createSceneRecord(record.snapshot, record);
    if (ids.has(next.id)) throw new TypeError(`Duplicate scene record ID: ${next.id}`);
    ids.add(next.id);
    return next;
  });
}
export function duplicateSceneRecord(record, { name = `${record.name} (copy)`, id = projectId('scene'), now } = {}) {
  return createSceneRecord(record.snapshot, { ...record, id, name, createdAt: now, updatedAt: now });
}
export function updateSceneRecord(record, changes, now) {
  return createSceneRecord(changes.snapshot ?? record.snapshot, { ...record, ...changes, id: record.id, createdAt: record.createdAt, updatedAt: stamp(now) });
}
export function exportLibrary(records, { pretty = true } = {}) {
  return JSON.stringify({ schema: LIBRARY_SCHEMA, version: 1, scenes: validateLibrary(records) }, null, pretty ? 2 : 0);
}
export function importLibrary(value, { existing = [], regenerateIds = true } = {}) {
  const data = parseJSON(value);
  let records;
  if (data?.schema === LIBRARY_SCHEMA && data.version === 1) records = validateLibrary(data.scenes);
  else if (data?.schema === SCENE_SCHEMA) records = [createSceneRecord(validateSnapshot(data))];
  else throw new TypeError('Expected a Drama Director scene or scene library JSON file.');
  const all = validateLibrary(existing);
  for (const record of records) {
    if (regenerateIds || all.some(item => item.id === record.id)) record.id = projectId('scene');
    all.push(record);
  }
  return validateLibrary(all);
}

/** Bounded immutable-value history with gesture coalescing and explicit groups. */
export class SceneHistory {
  constructor(initial, { limit = 60, coalesceMs = 450, now = () => Date.now() } = {}) {
    this.limit = Math.max(2, Math.min(500, Math.floor(limit) || 60));
    this.coalesceMs = coalesceMs; this.now = now; this.transaction = null;
    this.reset(initial);
  }
  get state() { return cloneProjectJSON(this.transaction?.pending ?? this.entries[this.index].value); }
  get canUndo() { return this.index > 0 || (this.transaction && JSON.stringify(this.transaction.pending) !== JSON.stringify(this.entries[this.index].value)); }
  get canRedo() { return !this.transaction && this.index < this.entries.length - 1; }
  get undoLabel() { return this.transaction?.label ?? (this.canUndo ? this.entries[this.index].label : ''); }
  get redoLabel() { return this.canRedo ? this.entries[this.index + 1].label : ''; }
  reset(value) {
    this.entries = [{ value: cloneProjectJSON(value), label: '', key: null, time: this.now() }];
    this.index = 0; this.transaction = null; return this.state;
  }
  record(value, { label = 'Edit scene', coalesceKey = null, checkpoint = false } = {}) {
    const next = cloneProjectJSON(value);
    if (this.transaction) { this.transaction.pending = next; return this.state; }
    const current = this.entries[this.index];
    if (JSON.stringify(next) === JSON.stringify(current.value)) { if (checkpoint) current.key = null; return this.state; }
    const time = this.now();
    const wasAtEnd = this.index === this.entries.length - 1;
    this.entries.splice(this.index + 1);
    if (!checkpoint && coalesceKey && this.index > 0 && wasAtEnd && current.key === coalesceKey && time - current.time <= this.coalesceMs) {
      this.entries[this.index] = { value: next, label, key: coalesceKey, time };
    } else {
      this.entries.push({ value: next, label, key: checkpoint ? null : coalesceKey, time });
      this.index++;
      if (this.entries.length > this.limit) { this.entries.shift(); this.index--; }
    }
    return this.state;
  }
  begin(label = 'Edit scene') {
    if (this.transaction) throw new Error('A history transaction is already active.');
    this.transaction = { label, pending: this.state }; return this.state;
  }
  commit() {
    if (!this.transaction) return this.state;
    const { pending, label } = this.transaction; this.transaction = null;
    return this.record(pending, { label, checkpoint: true });
  }
  cancel() { this.transaction = null; return this.state; }
  checkpoint(value = this.state, label = 'Edit scene') { return this.record(value, { label, checkpoint: true }); }
  undo() { this.commit(); if (this.index > 0) this.index--; this.entries[this.index].key = null; return this.state; }
  redo() { this.commit(); if (this.index < this.entries.length - 1) this.index++; this.entries[this.index].key = null; return this.state; }
}
export function createHistory(initial, options) { return new SceneHistory(initial, options); }

/** Autosave revisions are independent of runtime state and safe to persist as JSON. */
export function createAutosaveRing(initial = [], { limit = 10, now = () => new Date().toISOString() } = {}) {
  const size = Math.max(1, Math.min(50, Math.floor(limit) || 10));
  let revisions = cloneProjectJSON(initial);
  if (!Array.isArray(revisions)) throw new TypeError('Autosave revisions must be a list.');
  for (const revision of revisions) {
    if (!isObject(revision) || !Number.isSafeInteger(revision.revision) || revision.revision < 1) throw new TypeError('Invalid autosave revision.');
    revision.snapshot = validateSnapshot(revision.snapshot);
    revision.createdAt = stamp(revision.createdAt);
  }
  revisions.sort((a, b) => a.revision - b.revision);
  if (new Set(revisions.map(item => item.revision)).size !== revisions.length) throw new TypeError('Duplicate autosave revision.');
  revisions = revisions.slice(-size);
  const add = (snapshot, { label = 'Autosave' } = {}) => {
    const doc = validateSnapshot(snapshot), previous = revisions.at(-1);
    if (previous && previous.snapshot.kind === doc.kind && JSON.stringify(previous.snapshot.state) === JSON.stringify(doc.state)) return cloneProjectJSON(previous);
    const revision = { revision: (previous?.revision ?? 0) + 1, createdAt: stamp(now()), label: shortText(label, 'Revision label'), snapshot: doc };
    revisions.push(revision); revisions = revisions.slice(-size); return cloneProjectJSON(revision);
  };
  return {
    add, push: add,
    get revisions() { return cloneProjectJSON(revisions); },
    get latest() { return revisions.length ? cloneProjectJSON(revisions.at(-1)) : null; },
    get(revision) { const match = revisions.find(item => item.revision === revision); return match ? cloneProjectJSON(match) : null; },
    clear() { revisions = []; },
  };
}

export function normalizeCue(raw = {}) {
  if (!isObject(raw)) throw new TypeError('Cue must be an object.');
  const color = shortText(raw.color ?? raw.speakerColor, 'Speaker color', 16, '#ffe066');
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new TypeError('Speaker color must be a six-digit hex color.');
  const delayMs = raw.delayMs === '' || raw.delayMs == null ? 0 : Number(raw.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > 600000) throw new RangeError('Cue delay must be between 0 and 600000 milliseconds.');
  if (raw.choices !== undefined && (!Array.isArray(raw.choices) || raw.choices.length > PROJECT_LIMITS.choices)) throw new RangeError('A cue may have at most 20 choices.');
  const cue = {
    id: shortText(raw.id ?? projectId('cue'), 'Cue ID', 250),
    title: shortText(raw.title, 'Cue title', 160),
    speaker: shortText(raw.speaker ?? raw.speakerName, 'Speaker', 160),
    text: shortText(raw.text ?? raw.replica, 'Dialogue', PROJECT_LIMITS.text),
    color, emotion: shortText(raw.emotion, 'Emotion', 160),
    characterId: shortText(raw.characterId, 'Character ID', 250),
    delayMs: Math.round(delayMs), nextCueId: shortText(raw.nextCueId, 'Next cue', 250),
    notes: shortText(raw.notes, 'GM notes', PROJECT_LIMITS.text),
    choices: (raw.choices ?? []).map(choice => {
      if (!isObject(choice)) throw new TypeError('Cue choices must be objects.');
      return { id: shortText(choice.id ?? projectId('choice'), 'Choice ID', 250), label: shortText(choice.label, 'Choice label', 500), nextCueId: shortText(choice.nextCueId, 'Next cue', 250) };
    }),
  };
  if (!cue.id || cue.choices.some(choice => !choice.id)) throw new TypeError('Cues and choices need IDs.');
  if (new Set(cue.choices.map(choice => choice.id)).size !== cue.choices.length) throw new TypeError('Duplicate choice ID.');
  return cue;
}
export function validateCues(raw) {
  if (!Array.isArray(raw) || raw.length > PROJECT_LIMITS.cues) throw new RangeError(`A sequence may contain at most ${PROJECT_LIMITS.cues} cues.`);
  const cues = raw.map(normalizeCue);
  if (new Set(cues.map(cue => cue.id)).size !== cues.length) throw new TypeError('Duplicate cue ID.');
  const ids = new Set(cues.map(cue => cue.id));
  for (const cue of cues) {
    if (cue.nextCueId && !ids.has(cue.nextCueId)) throw new TypeError(`Cue “${cue.title || cue.id}” points to a missing next cue.`);
    for (const choice of cue.choices) if (choice.nextCueId && !ids.has(choice.nextCueId)) throw new TypeError(`Choice “${choice.label}” points to a missing cue.`);
  }
  return cues;
}
/** Deliberately excludes GM notes from any player-facing callback. */
export function publicCue(raw) { const { notes, ...cue } = normalizeCue(raw); return cue; }
export function nextCue(cues, id, choiceId) {
  const sequence = validateCues(cues), index = sequence.findIndex(cue => cue.id === id);
  if (index < 0) return sequence[0] ?? null;
  const cue = sequence[index];
  const choice = choiceId ? cue.choices.find(item => item.id === choiceId) : null;
  if (choiceId && !choice) throw new TypeError('Unknown cue choice.');
  const nextId = choice?.nextCueId || cue.nextCueId;
  return cloneProjectJSON(nextId ? sequence.find(item => item.id === nextId) : sequence[index + 1] ?? null);
}
export function exportCues(cues) { return JSON.stringify({ schema: 'ddvn.cues', version: 1, cues: validateCues(cues) }, null, 2); }
export function importCues(value) {
  const doc = parseJSON(value);
  if (doc?.schema !== 'ddvn.cues' || doc.version !== 1) throw new TypeError('Expected a Drama Director cue sequence JSON file.');
  return validateCues(doc.cues);
}
