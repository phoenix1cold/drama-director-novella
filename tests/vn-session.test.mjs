import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlayerIntent, RevisionGate, sceneAssets, mergePresetItems } from '../scripts/vn-session.mjs';

const session = () => ({ open: true, playerControl: true, chars: [
  { id: 'mine', playerId: 'p1', x: 1, y: 2, scale: 1, locked: false, name: 'Ada', model3d: { future: ['keep'] }, emotions: [{ name: 'happy', img: 'happy.png' }], activeEmotion: '' },
  { id: 'theirs', playerId: 'p2', x: 3, name: 'Other' },
  { id: 'unassigned', playerId: null, x: 4 },
] });

test('players can change speaking and allowlisted emotions of their assigned character only', () => {
  const state = session();
  assert.equal(applyPlayerIntent(state, 'p1', { charId: 'mine', kind: 'speaking', value: true }), true);
  assert.equal(state.chars[0].active, true);
  assert.equal(applyPlayerIntent(state, 'p1', { charId: 'mine', kind: 'emotion', value: 'happy' }), true);
  assert.equal(state.chars[0].activeEmotion, 'happy');
  assert.equal(applyPlayerIntent(state, 'p1', { charId: 'mine', kind: 'emotion', value: '' }), true);
  assert.equal(state.chars[0].activeEmotion, '');
  for (const intent of [{ kind: 'speaking', value: true }, { kind: 'emotion', value: 'happy' }, { kind: 'move', props: { x: 99 } }]) {
    const before = structuredClone(state);
    assert.equal(applyPlayerIntent(state, 'p1', { charId: 'theirs', ...intent }), false);
    assert.equal(applyPlayerIntent(state, 'p1', { charId: 'unassigned', ...intent }), false);
    assert.deepEqual(state, before);
  }
});

test('unassigned, absent and unauthenticated users cannot submit player intents', () => {
  const state = session(), before = structuredClone(state);
  for (const userId of [null, undefined, '', 'unknown']) assert.equal(applyPlayerIntent(state, userId, { charId: 'unassigned', kind: 'speaking', value: true }), false);
  assert.equal(applyPlayerIntent(state, 'p1', { charId: 'missing', kind: 'move', props: { x: 50 } }), false);
  assert.equal(applyPlayerIntent(state, 'p1', null), false);
  assert.deepEqual(state, before);
});

test('closed sessions reject every player operation without mutating state', () => {
  const state = session(); state.open = false; const before = structuredClone(state);
  for (const intent of [{ kind: 'speaking', value: true }, { kind: 'emotion', value: 'happy' }, { kind: 'move', props: { x: 99 } }]) assert.equal(applyPlayerIntent(state, 'p1', { charId: 'mine', ...intent }), false);
  assert.deepEqual(state, before);
});

test('movement requires permission and an unlocked assigned character', () => {
  for (const flags of [{ playerControl: false }, { locked: true }]) {
    const state = session(); Object.assign(state, 'playerControl' in flags ? flags : {}); Object.assign(state.chars[0], 'locked' in flags ? flags : {});
    const before = structuredClone(state);
    assert.equal(applyPlayerIntent(state, 'p1', { charId: 'mine', kind: 'move', props: { x: 80 } }), false);
    assert.deepEqual(state, before);
    assert.equal(applyPlayerIntent(state, 'p1', { charId: 'mine', kind: 'speaking', value: true }), true);
    assert.equal(applyPlayerIntent(state, 'p1', { charId: 'mine', kind: 'emotion', value: 'happy' }), true);
  }
});

test('movement accepts only finite placement fields, clamps them and preserves arbitrary character data', () => {
  const state = session(), other = structuredClone(state.chars[1]);
  const intent = { charId: 'mine', kind: 'move', props: { x: 999999, y: -999999, zIndex: 7, scale: -5, baseScale: 999, _pinnedWidth: 550, name: 'Injected', playerId: 'attacker', locked: true, model3d: null, active: true } };
  const beforeIntent = structuredClone(intent);
  assert.equal(applyPlayerIntent(state, 'p1', intent), true);
  const char = state.chars[0];
  assert.equal(char.x, 100000); assert.equal(char.y, -100000); assert.equal(char.zIndex, 7);
  assert.equal(char.scale, 0.01); assert.equal(char.baseScale, 100); assert.equal(char._pinnedWidth, 550); assert.equal(char._pinned, true);
  assert.equal(char.name, 'Ada'); assert.equal(char.playerId, 'p1'); assert.equal(char.locked, false); assert.deepEqual(char.model3d, { future: ['keep'] }); assert.equal(char.active, undefined);
  assert.deepEqual(state.chars[1], other); assert.deepEqual(intent, beforeIntent);
});

test('invalid movement, unknown actions and unlisted emotions are rejected without changes', () => {
  const state = session(), before = structuredClone(state);
  const intents = [
    { kind: 'move' }, { kind: 'move', props: {} },
    { kind: 'move', props: { x: NaN, y: Infinity, scale: '2', name: 'No' } },
    { kind: 'rename', value: 'No' }, { kind: 'emotion', value: 'angry' }, { kind: 'emotion', value: 'HAPPY' }, { kind: 'emotion', value: { name: 'happy' } },
  ];
  for (const intent of intents) assert.equal(applyPlayerIntent(state, 'p1', { charId: 'mine', ...intent }), false);
  assert.deepEqual(state, before);
});

const message = (revision, epoch = 100, userId = 'gm') => ({ revision, epoch, userId });
test('revision gate accepts increasing revisions and rejects duplicates or reordered states', () => {
  const gate = new RevisionGate();
  assert.equal(gate.accept(message(0), 'gm'), true);
  assert.equal(gate.accept(message(2), 'gm'), true);
  for (const revision of [2, 1, 0]) assert.equal(gate.accept(message(revision), 'gm'), false);
  assert.equal(gate.revision, 2); assert.equal(gate.epoch, 100);
  assert.equal(gate.accept(message(3), 'gm'), true);
});

test('revision gate trusts only the current authority and rejects invalid revision metadata', () => {
  const gate = new RevisionGate();
  assert.equal(gate.accept(message(2), 'gm'), true);
  for (const [packet, authority] of [
    [message(99, 100, 'player'), 'gm'], [message(99), null], [message(99), ''],
    ...[-1, 0.5, NaN, Infinity, '3', Number.MAX_SAFE_INTEGER + 1].map(revision => [message(revision), 'gm']),
    ...[NaN, Infinity, '100', undefined].map(epoch => [{ userId: 'gm', revision: 3, epoch }, 'gm']),
  ]) assert.equal(gate.accept(packet, authority), false);
  assert.deepEqual({ authority: gate.authority, epoch: gate.epoch, revision: gate.revision }, { authority: 'gm', epoch: 100, revision: 2 });
});

test('revision gate starts fresh on newer epochs and authority changes, then rejects stale packets', () => {
  const gate = new RevisionGate();
  assert.equal(gate.accept(message(50, 100), 'gm'), true);
  assert.equal(gate.accept(message(0, 101), 'gm'), true);
  assert.equal(gate.accept(message(999, 100), 'gm'), false);
  assert.equal(gate.accept(message(0, 1, 'next-gm'), 'next-gm'), true);
  assert.equal(gate.accept(message(999, 999, 'gm'), 'next-gm'), false);
  assert.equal(gate.accept(message(1, 1, 'next-gm'), 'next-gm'), true);
});

test('revision gate rejects negative and fractional epochs', () => {
  const gate = new RevisionGate();
  for (const epoch of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) assert.equal(gate.accept(message(0, epoch), 'gm'), false);
  assert.equal(gate.authority, null);
});

test('asset collection deduplicates visible assets, includes selected emotions and bounds work', () => {
  const state = { background: 'bg.png', chars: [{ img: 'hero.png', activeImg: 'hero-active.png', activeEmotion: 'happy', emotions: [{ name: 'happy', img: 'happy.png' }, { name: 'sad', img: 'sad.png' }] }, { visible: false, img: 'hidden.png' }], layers: [{ src: 'bg.png', hoverSrc: 'hover.png' }, { visible: false, src: 'hidden-layer.png' }], interactiveImages: [{ src: 'door.png' }, { src: 'javascript:bad' }] };
  assert.deepEqual(sceneAssets(state), ['bg.png', 'hero.png', 'hero-active.png', 'happy.png', 'hover.png', 'door.png']);
  assert.equal(sceneAssets({ layers: Array.from({ length: 600 }, (_, i) => ({ src: `image-${i}.png` })) }).length, 500);
});

test('preset merge updates matching IDs and deep copies both existing and incoming opaque data', () => {
  const current = [{ id: 'keep', model3d: { extra: ['keep'] } }, { id: 'replace', x: 1 }];
  const incoming = [{ id: 'replace', x: 2 }, { id: 'new', model3d: { extra: ['new'] } }];
  const before = structuredClone({ current, incoming });
  const result = mergePresetItems(current, incoming);
  assert.deepEqual(result.map(c => c.id), ['keep', 'replace', 'new']); assert.equal(result[1].x, 2);
  result[0].model3d.extra.push('changed'); result[2].model3d.extra.push('changed');
  assert.deepEqual({ current, incoming }, before);
});
