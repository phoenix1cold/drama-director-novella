import test from 'node:test';
import assert from 'node:assert/strict';
import { createSnapshot, validateSnapshot, applySnapshot, migrateLegacySnapshot, cloneProjectJSON, createSceneRecord, duplicateSceneRecord, updateSceneRecord, exportLibrary, importLibrary, validateLibrary, SceneHistory, createAutosaveRing, normalizeCue, validateCues, nextCue, publicCue, exportCues, importCues } from '../scripts/vn-projects.mjs';
import { mountProjectUI } from '../scripts/vn-project-ui.mjs';
const state = () => ({ background: 'scene.webp', chars: [{ id: 'char-1', name: 'Ada', x: 10, emotion: 'happy', model3d: { url: 'hero.glb', custom: [1, 2] } }], layers: [{ id: 'layer-1', src: 'mist.webp', x: 20 }], interactiveImages: [{ id: 'image-1', src: 'door.webp', x: 30 }], scene3d: { version: 3, arbitrary: { future: true } } });
const snapshot = () => createSnapshot(state(), { createdAt: '2027-01-01T00:00:00Z' });
test('full snapshots preserve opaque 3D definitions and own their data', () => { const source = state(), doc = createSnapshot(source); source.chars[0].model3d.custom.push(3); assert.deepEqual(doc.state.chars[0].model3d.custom, [1, 2]); assert.deepEqual(applySnapshot({}, doc).scene3d, source.scene3d); });
test('layout snapshots move matching objects and preserve assets and 3D', () => {
  const layout = createSnapshot(state(), { kind: 'layout' }); assert.equal(layout.state.chars[0].name, undefined); assert.equal(layout.state.scene3d, undefined);
  const current = state(); current.chars[0].x = 99; current.chars[0].name = 'New name'; current.layers.push({ id: 'other', src: 'new.webp', x: 77 });
  const updated = applySnapshot(current, layout); assert.equal(updated.chars[0].x, 10); assert.equal(updated.chars[0].name, 'New name'); assert.deepEqual(updated.scene3d, current.scene3d); assert.equal(updated.layers[1].src, 'new.webp');
});
test('legacy transform saves resolve definitions and reject missing masters', () => {
  const raw = { layers: [{ id: 'l', x: 12 }], interactiveImages: [] }; assert.throws(() => migrateLegacySnapshot(raw), /master definition/);
  const doc = migrateLegacySnapshot(raw, { masterLayers: [{ id: 'l', src: 'fog.webp', x: 0 }] }); assert.equal(doc.state.layers[0].src, 'fog.webp'); assert.equal(doc.state.layers[0].x, 12);
});
test('validation rejects versions, duplicate IDs and non-layout fields', () => {
  assert.throws(() => validateSnapshot({ ...snapshot(), version: 999 }), /version/); const duplicate = state(); duplicate.chars.push({ ...duplicate.chars[0] }); assert.throws(() => createSnapshot(duplicate), /Duplicate/);
  const layout = createSnapshot(state(), { kind: 'layout' }); layout.state.chars[0].src = 'injected.webp'; assert.throws(() => validateSnapshot(layout), /placement/);
});
test('untrusted JSON rejects unsafe keys, cycles and excessive nesting', () => {
  assert.throws(() => cloneProjectJSON({ ['__' + 'proto__']: { polluted: true } }), /Unsafe/); const cyclic = {}; cyclic.self = cyclic; assert.throws(() => cloneProjectJSON(cyclic), /Circular/);
  let deep = {}; for (let i = 0; i < 55; i++) deep = { deep }; assert.throws(() => cloneProjectJSON(deep), /deep/); assert.equal({}.polluted, undefined);
});
test('library normalizes tags, duplicates independently and roundtrips', () => {
  const record = createSceneRecord(snapshot(), { name: 'Arrival', folder: 'Chapter 1', tags: 'night, moon,night' }); assert.deepEqual(record.tags, ['night', 'moon']);
  const duplicate = duplicateSceneRecord(record); assert.notEqual(duplicate.id, record.id); duplicate.snapshot.state.chars[0].name = 'Changed'; assert.equal(record.snapshot.state.chars[0].name, 'Ada');
  const imported = importLibrary(exportLibrary([record]), { existing: [record] }); assert.equal(imported.length, 2); assert.notEqual(imported[0].id, imported[1].id);
  const renamed = updateSceneRecord(record, { name: 'Welcome' }); assert.equal(renamed.id, record.id); assert.equal(renamed.createdAt, record.createdAt); assert.throws(() => validateLibrary([record, record]), /Duplicate/);
});
test('scene documents import into a library without a wrapper', () => { assert.equal(importLibrary(JSON.stringify(snapshot()))[0].snapshot.schema, 'ddvn.scene'); });
test('history coalesces gestures, preserves checkpoints and discards redo branches', () => {
  let clock = 0; const history = new SceneHistory({ x: 0 }, { now: () => clock }); history.record({ x: 1 }, { coalesceKey: 'drag' }); clock += 10; history.record({ x: 2 }, { coalesceKey: 'drag' });
  assert.equal(history.entries.length, 2); assert.deepEqual(history.undo(), { x: 0 }); assert.deepEqual(history.redo(), { x: 2 }); history.checkpoint({ x: 3 }, 'Save'); history.undo(); history.record({ x: 4 }); assert.equal(history.canRedo, false);
});
test('history transactions cancel or commit as one undo step', () => {
  const history = new SceneHistory({ value: 0 }); history.begin('Gesture'); history.record({ value: 1 }); history.record({ value: 2 }); history.cancel(); assert.deepEqual(history.state, { value: 0 });
  history.begin('Gesture'); history.record({ value: 3 }); history.commit(); assert.equal(history.undoLabel, 'Gesture'); assert.deepEqual(history.undo(), { value: 0 });
});
test('autosave ring bounds revisions and suppresses unchanged scene data', () => {
  const ring = createAutosaveRing([], { limit: 2 }), first = ring.add(snapshot()); assert.equal(ring.add(snapshot()).revision, first.revision);
  for (let x = 1; x < 4; x++) { const doc = snapshot(); doc.state.chars[0].x = x; ring.add(doc); } assert.deepEqual(ring.revisions.map(item => item.revision), [3, 4]);
  const latest = ring.latest; latest.snapshot.state.chars[0].x = -1; assert.equal(ring.latest.snapshot.state.chars[0].x, 3);
});
test('cues accept legacy text and exclude GM notes from playback', () => {
  const cue = normalizeCue({ id: 'a', speakerName: 'Ada', replica: 'Welcome', notes: 'Secret', delayMs: '1500' }); assert.equal(cue.speaker, 'Ada'); assert.equal(cue.text, 'Welcome'); assert.equal(cue.delayMs, 1500);
  assert.equal(Object.hasOwn(publicCue(cue), 'notes'), false); assert.equal(cue.notes, 'Secret'); assert.throws(() => normalizeCue({ color: 'red' }), /color/); assert.throws(() => normalizeCue({ delayMs: -1 }), /delay/);
});
test('cue choices follow explicit links and sequential links, and roundtrip', () => {
  const cues = validateCues([{ id: 'a', choices: [{ id: 'choose-c', label: 'Go', nextCueId: 'c' }] }, { id: 'b', nextCueId: 'a' }, { id: 'c' }]); assert.equal(nextCue(cues, 'a').id, 'b'); assert.equal(nextCue(cues, 'a', 'choose-c').id, 'c');
  assert.equal(nextCue(cues, 'b').id, 'a'); assert.equal(nextCue(cues, 'c'), null); assert.deepEqual(importCues(exportCues(cues)), cues); assert.throws(() => nextCue(cues, 'a', 'missing'), /Unknown/);
});
test('cue validation rejects missing links and duplicate choices', () => { assert.throws(() => validateCues([{ id: 'a', nextCueId: 'missing' }]), /missing/); assert.throws(() => normalizeCue({ choices: [{ id: 'x' }, { id: 'x' }] }), /Duplicate/); });
test('UI imports without browser globals and accepts absent hosts', () => { const ui = mountProjectUI(); ui.refresh(); ui.destroy(); });
