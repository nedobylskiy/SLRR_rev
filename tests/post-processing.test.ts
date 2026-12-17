import assert from 'node:assert/strict';
import test from 'node:test';
import {
  balanceExposureRange, DEFAULT_POST_FX, parsePostFx, POST_FX_STORAGE_KEY, postFxActive, PostFxStore,
} from '../src/render/post-fx-settings';
import { bloomLevelSizes, bloomNormalization } from '../src/render/post-processing';

test('post-processing settings default to off and clamp stored values', () => {
  assert.deepEqual(parsePostFx(null), DEFAULT_POST_FX);
  assert.deepEqual(parsePostFx('not json'), DEFAULT_POST_FX);
  assert.equal(postFxActive(DEFAULT_POST_FX), false);
  const parsed = parsePostFx(JSON.stringify({ bloom: true, bloomStrength: 9, exposure: -1, balance: 'yes', bloomRadius: Number.NaN }));
  assert.equal(parsed.bloom, true);
  assert.equal(parsed.bloomStrength, 4);
  assert.equal(parsed.exposure, .25);
  assert.equal(parsed.balance, false);
  assert.equal(parsed.bloomRadius, DEFAULT_POST_FX.bloomRadius);
  assert.equal(postFxActive({ ...DEFAULT_POST_FX, exposure: 1.2 }), true);
});

test('the shared store persists changes and notifies every panel', () => {
  const saved = new Map<string, string>();
  const storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => { saved.set(key, value); } };
  const store = new PostFxStore(storage), seen: boolean[] = [];
  const unsubscribe = store.subscribe(settings => seen.push(settings.bloom));
  store.update({ bloom: true });
  unsubscribe();
  store.update({ bloom: false });
  assert.deepEqual(seen, [false, true]);
  assert.equal(JSON.parse(saved.get(POST_FX_STORAGE_KEY)!).bloom, false);
  store.update({ balance: true });
  assert.equal(new PostFxStore(storage).get().balance, true);
});

test('bloom levels halve down to a short side of 8 px and keep brightness across radii', () => {
  assert.deepEqual(bloomLevelSizes(1920, 1080), [[960, 540], [480, 270], [240, 135], [120, 67], [60, 33], [30, 16]]);
  assert.deepEqual(bloomLevelSizes(40, 20), [[20, 10]]);
  assert.deepEqual(bloomLevelSizes(4, 4), [[2, 2]]);
  assert.equal(bloomNormalization(6, 0), 1);
  assert.equal(bloomNormalization(3, 1), 1 / 3);
  assert.ok(Math.abs(bloomNormalization(2, .5) - 1 / 1.5) < 1e-12);
});

test('the light balance range widens with strength and stays neutral at zero', () => {
  assert.deepEqual(balanceExposureRange(0), [1, 1]);
  assert.deepEqual(balanceExposureRange(1), [.5, 2.5]);
});
