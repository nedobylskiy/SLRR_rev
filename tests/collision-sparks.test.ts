import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { MAX_SPARK_CUES, sparkCue, SPARK_HIT_SPEED } from '../src/engine/spark-cue';
import { CollisionSparks, MAX_SPARKS, sparkColor, sparkCount } from '../src/render/collision-sparks';

const up = new Vector3(0, 1, 0);

test('slow contacts do not spark; hits and scrapes do, with the slide along the surface', () => {
  assert.equal(sparkCue(new Vector3(), up, new Vector3(2, -1, 0), 1), undefined);
  const scrape = sparkCue(new Vector3(1, 0, 2), up, new Vector3(12, -2, 0), 2)!;
  assert.deepEqual(scrape.slide.toArray(), [12, 0, 0]);
  assert.equal(scrape.strength, 8);
  const hit = sparkCue(new Vector3(), new Vector3(0, 0, 1), new Vector3(0, 0, -9), 9)!;
  assert.equal(hit.strength, (9 - SPARK_HIT_SPEED) * 1.5);
  assert.equal(sparkCue(new Vector3(Number.NaN, 0, 0), up, new Vector3(20, 0, 0), 0), undefined);
  assert.ok(MAX_SPARK_CUES > 0);
});

test('scrapes stream sparks per second, hits burst regardless of frame time', () => {
  const scrape = { closing: 0, slide: new Vector3(5, 0, 0) };
  let carry = 0, total = 0;
  for (let i = 0; i < 60; i++) { const result = sparkCount(scrape, 1 / 60, carry); carry = result.carry; total += result.count; }
  assert.ok(total >= 69 && total <= 70, `${total}`);
  assert.equal(sparkCount(scrape, 0, 0).count, 0);
  const hit = { closing: 8, slide: new Vector3() };
  assert.equal(sparkCount(hit, 1 / 240, 0).count, 45);
  assert.equal(sparkCount(hit, 1 / 30, 0).count, 45);
  assert.equal(sparkCount({ closing: 100, slide: new Vector3(100, 0, 0) }, 1, 0).count, 90);
});

test('sparks cool from white to red and go dark', () => {
  const [r1, g1, b1] = sparkColor(1), [r2, g2] = sparkColor(.4), dark = sparkColor(0);
  assert.ok(r1 > 5 && g1 > 4 && b1 > 2);
  assert.ok(r2 > g2 * 2);
  assert.deepEqual(dark, [0, 0, 0]);
});

test('sparks fly out of a scrape, fall, bounce on the ground and burn out', () => {
  let seed = 1;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const sparks = new CollisionSparks(random);
  const cue = sparkCue(new Vector3(0, .1, 0), up, new Vector3(15, 0, 0), 0)!;
  sparks.emit([cue], .1);
  const emitted = sparks.count;
  assert.ok(emitted > 50, `${emitted}`);
  const positions = (sparks.group.children[0] as any).geometry.getAttribute('position');
  let lowest = Infinity, ahead = 0;
  for (let step = 0; step < 30; step++) {
    sparks.update(1 / 60, () => 0);
    for (let i = 0; i < sparks.count; i++) { lowest = Math.min(lowest, positions.getY(i * 2)); if (positions.getX(i * 2) > 0) ahead++; }
  }
  assert.ok(lowest >= 0, 'no spark falls through the ground');
  assert.ok(ahead > 0, 'sparks travel along the slide');
  for (let step = 0; step < 120; step++) sparks.update(1 / 60, () => 0);
  assert.equal(sparks.count, 0);
  for (let i = 0; i < 40; i++) sparks.emit([{ ...cue, strength: 1000 }], 1);
  assert.equal(sparks.count, MAX_SPARKS);
  sparks.dispose();
});
