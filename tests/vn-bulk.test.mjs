import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_CHARACTERS, assetPath, imageCandidates, actorCandidates, parseCharacterImport, buildRoster } from '../scripts/vn-bulk.mjs';

const makeFactory = () => {
  let id = 0;
  return (side, slot) => ({ id: `new-${++id}`, side, slot, x: 0, scale: 1, emotions: [] });
};
const opaqueModel = () => ({ url: 'models/hero.glb', extension: { arbitrary: ['preserve', { future: true }] } });
const backslash = String.fromCharCode(92);

test('asset paths allow Foundry paths and HTTP(S), trim whitespace and reject unsafe locations', () => {
  assert.equal(assetPath(' worlds/test/hero.webp '), 'worlds/test/hero.webp');
  assert.equal(assetPath('https://example.test/hero.webp?a=1#portrait'), 'https://example.test/hero.webp?a=1#portrait');
  assert.equal(assetPath(''), '');
  for (const path of ['javascript:alert(1)', 'DaTa:image/png;base64,x', 'vbscript:x', 'file:///tmp/a.png', ['C:', 'private', 'a.png'].join(backslash), 'C:/private/a.png', 'a'.repeat(4097)]) {
    assert.throws(() => assetPath(path), undefined, path.slice(0, 60));
  }
});

test('asset paths reject alternate URL schemes, network shares and embedded controls', () => {
  for (const path of ['ftp://example.test/a.png', 'blob:https://example.test/id', backslash.repeat(2) + ['server', 'share', 'a.png'].join(backslash), 'java' + String.fromCharCode(10) + 'script:alert(1)', 'worlds/test/' + String.fromCharCode(0) + 'hero.png']) {
    assert.throws(() => assetPath(path), undefined, JSON.stringify(path));
  }
});

test('image candidates deduplicate paths, ignore other file types, decode names and bound results', () => {
  const files = ['portraits/Ada_Lovelace.png', 'portraits/Ada_Lovelace.png', 'portraits/Jean%20Grey-Wave.WEBP?token=1', 'notes.txt', 'movie.mp4'];
  const before = structuredClone(files);
  const result = imageCandidates(files);
  assert.deepEqual(result.map(c => c.name), ['Ada Lovelace', 'Jean Grey Wave', 'movie']);
  assert.deepEqual(result.map(c => c.source), ['image', 'image', 'image']);
  assert.deepEqual(files, before);
  assert.equal(imageCandidates(Array.from({ length: MAX_CHARACTERS + 5 }, (_, i) => `p/${i}.png`)).length, MAX_CHARACTERS);
  assert.throws(() => imageCandidates(['file:///private/a.png']));
});

test('actor candidates assign exactly one eligible player owner and preserve their inputs', () => {
  const users = [{ id: 'gm', isGM: true }, { id: 'p1', isGM: false, character: { id: 'assigned' } }, { id: 'p2', isGM: false }];
  const actors = [
    { id: 'owned', name: 'Zeta', img: 'owned.png', ownership: { gm: 3, p2: 3 } },
    { id: 'assigned', name: 'Alpha', prototypeToken: { texture: { src: 'token.png' } }, folder: { name: 'Cast' }, ownership: { p1: 2 } },
    { id: 'shared', name: 'Shared', ownership: { p1: 3, p2: 3 } },
    { id: 'observer', name: 'Observer', ownership: { p2: 2 } },
    { id: 'gm-only', name: 'GM', ownership: { gm: 3 } },
    null, { name: 'No id' },
  ];
  const before = structuredClone({ actors, users });
  const result = actorCandidates(actors, users);
  assert.deepEqual(result.map(c => c.name), ['Alpha', 'GM', 'Observer', 'Shared', 'Zeta']);
  assert.equal(result.find(c => c.id === 'assigned').playerId, 'p1');
  assert.equal(result.find(c => c.id === 'assigned').img, 'token.png');
  assert.equal(result.find(c => c.id === 'assigned').folder, 'Cast');
  assert.equal(result.find(c => c.id === 'owned').playerId, 'p2');
  for (const id of ['shared', 'observer', 'gm-only']) assert.equal(result.find(c => c.id === id).playerId, null);
  assert.deepEqual({ actors, users }, before);
});

test('JSON imports accept supported wrappers, copy opaque 3D data and never mutate source rows', () => {
  const rows = [{ id: 'hero', name: 'Ada', img: 'hero.webp', activeImg: 'active.webp', emotions: [{ name: 'happy', img: 'happy.webp' }], model3d: opaqueModel() }];
  const before = structuredClone(rows);
  for (const document of [rows, { characters: rows }, { chars: rows }, { data: rows }, JSON.stringify({ characters: rows })]) {
    const [candidate] = parseCharacterImport(document);
    assert.equal(candidate.source, 'json');
    assert.equal(candidate.id, 'hero');
    assert.deepEqual(candidate.data.model3d, rows[0].model3d);
    candidate.data.model3d.extension.arbitrary.push('changed');
    assert.deepEqual(rows, before);
  }
  assert.equal(parseCharacterImport([{}])[0].name, 'Персонаж 1');
  assert.equal(parseCharacterImport([{ name: 'a'.repeat(250) }])[0].name.length, 200);
});

test('JSON imports reject malformed structures, excessive counts and non-finite numeric values', () => {
  for (const input of ['{', {}, { characters: {} }, [null], [[]], ['hero'], Array.from({ length: MAX_CHARACTERS + 1 }, () => ({})), ' '.repeat(5_000_001)]) assert.throws(() => parseCharacterImport(input));
  for (const key of ['x', 'y', 'scale', 'baseScale', 'zIndex']) {
    for (const value of [Infinity, -Infinity, NaN, 'not a number']) assert.throws(() => parseCharacterImport([{ [key]: value }]), undefined, `${key}: ${value}`);
  }
  for (const emotions of [{}, [null], Array.from({ length: 101 }, () => ({}))]) assert.throws(() => parseCharacterImport([{ emotions }]));
  for (const key of ['img', 'activeImg', 'hoverSrc', '_baseImg']) assert.throws(() => parseCharacterImport([{ [key]: 'javascript:alert(1)' }]));
  for (const key of ['img', 'activeImg']) assert.throws(() => parseCharacterImport([{ emotions: [{ name: 'bad', [key]: 'file:///bad.png' }] }]));
});

test('JSON imports reject coerced numeric values and array emotion records', () => {
  for (const value of [null, '', false, [], {}]) assert.throws(() => parseCharacterImport([{ x: value }]), undefined, JSON.stringify(value));
  assert.throws(() => parseCharacterImport([{ emotions: [[]] }]));
});

test('roster skips actor, image and JSON duplicates already present or repeated in one batch', () => {
  const existing = [
    { id: 'actor-existing', actorId: 'a1', img: 'one.png' },
    { id: 'image-existing', img: 'two.png' },
    { id: 'json-existing', importSourceId: 'json:j1' },
  ];
  const candidates = [
    { source: 'actor', id: 'a1', actorId: 'a1', name: 'Actor' },
    { source: 'image', id: 'two.png', img: 'two.png', name: 'Image' },
    ...parseCharacterImport([{ id: 'j1', name: 'JSON' }]),
    { source: 'actor', id: 'a2', actorId: 'a2', name: 'New actor' },
    { source: 'actor', id: 'a2', actorId: 'a2', name: 'Duplicate new actor' },
    ...imageCandidates(['three.png']), ...imageCandidates(['three.png']),
    ...parseCharacterImport([{ id: 'j2', name: 'New JSON' }, { id: 'j2', name: 'Duplicate new JSON' }]),
  ];
  const result = buildRoster(candidates, existing, makeFactory());
  assert.equal(result.added.length, 3);
  assert.equal(result.skipped.length, 6);
  assert.equal(result.chars.length, 6);
  assert.deepEqual(result.added.map(c => c.importSourceId), ['actor:a2', 'image:three.png', 'json:j2']);
  assert.equal(buildRoster(candidates.slice(0, 3), existing, makeFactory(), { skipDuplicates: false }).added.length, 3);
});

test('roster assigns fresh IDs/options and owns all data while preserving existing opaque model3d', () => {
  const existing = [{ id: 'old', side: 'right', model3d: opaqueModel() }];
  const candidates = parseCharacterImport([{ id: 'foreign-id', name: 'Hero', side: 'invalid', img: 'hero.webp', active: true, visible: true, playerId: 'p1', model3d: opaqueModel() }]);
  const before = structuredClone({ existing, candidates });
  const result = buildRoster(candidates, existing, makeFactory(), { side: 'right', visible: false });
  assert.equal(result.added[0].id, 'new-1');
  assert.equal(result.added[0].side, 'right');
  assert.equal(result.added[0].slot, 1);
  assert.equal(result.added[0].active, false);
  assert.equal(result.added[0].visible, false);
  assert.equal(result.added[0].playerId, 'p1');
  assert.deepEqual(result.chars[0].model3d, existing[0].model3d);
  assert.deepEqual({ existing, candidates }, before);
  result.chars[0].model3d.extension.arbitrary.push('new');
  result.added[0].model3d.extension.arbitrary.push('new');
  assert.deepEqual({ existing, candidates }, before);
});

test('roster enforces a 500 character atomic limit while permitting duplicate skips at capacity', () => {
  const existing = Array.from({ length: MAX_CHARACTERS - 1 }, (_, i) => ({ id: `old-${i}`, side: 'left' }));
  const before = structuredClone(existing);
  const candidates = imageCandidates(['one.png', 'two.png']);
  assert.throws(() => buildRoster(candidates, existing, makeFactory()));
  assert.deepEqual(existing, before);
  const full = buildRoster(candidates.slice(0, 1), existing, makeFactory());
  assert.equal(full.chars.length, MAX_CHARACTERS);
  const skipped = buildRoster(candidates.slice(0, 1), full.chars, makeFactory());
  assert.equal(skipped.added.length, 0);
  assert.equal(skipped.skipped.length, 1);
  assert.throws(() => buildRoster(candidates.slice(1), full.chars, makeFactory()));
});
