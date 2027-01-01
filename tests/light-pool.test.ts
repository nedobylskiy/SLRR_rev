import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferAttribute, BufferGeometry, Matrix4, Mesh } from 'three';
import { conformLightPool, MAX_POOL_LAMPS, ownLightPool, patternExtent, poolBounds, poolGrid, poolLamps, poolRange, STOCK_BEAM } from '../src/render/light-pool';
import type { TrafficLamp } from '../src/render/traffic-lamps';
import type { VehicleLight } from '../src/engine/vehicle-light';

const lamp = (x: number, z: number, flags: number, color: [number, number, number] = [1, 1, 1], extra: Partial<VehicleLight> = {}): TrafficLamp => ({
  flags, matrix: new Matrix4().makeTranslation(x, .6, z),
  source: { texture: 't.ptx', color, alpha: 1, position: [0, 0, 0], direction: [0, 0, 1], cone: Math.PI, size: 1, offset: 0, ...extra },
});

test('traffic headlights are the white front lamps of channel 4 and get the stock beam', () => {
  const lamps = poolLamps([
    lamp(-.6, -2.4, 4), lamp(.6, -2.4, 4), lamp(-.2, -2.3, 4),
    lamp(-.6, 2.2, 4, [.94, .07, .01]), lamp(.6, 2.2, 1, [.94, .07, .01]), lamp(.6, -2.4, 16, [1, .6, 0]),
  ]);
  assert.equal(lamps.length, MAX_POOL_LAMPS);
  assert.deepEqual(lamps.map(l => l.position.x), [-.6, .6]);
  for (const l of lamps) {
    assert.equal(l.beam, STOCK_BEAM);
    assert.equal(l.cone, STOCK_BEAM.cone);
    assert.ok(l.direction.z < -.99 && l.direction.y < 0);
  }
});

test('a lamp with its own beam keeps its pattern, range and aim below the horizon', () => {
  const beam = { horizontal: 'h.dds', vertical: 'v.ptx', color: [.9, .9, .9] as [number, number, number], range: 150, innerCone: 1.4 };
  const [own] = poolLamps([lamp(0, -2, 4, [1, 1, 1], { beam, cone: 1.92, direction: [0, .3, -1] })]);
  assert.equal(own.beam, beam);
  assert.equal(own.range, 150);
  assert.ok(own.direction.y < 0);
});

test('the pool covers the road ahead, capped in length and width, and the profile ends inside it', () => {
  const lamps = poolLamps([lamp(-.6, -2.4, 4), lamp(.6, -2.4, 4)]);
  const bounds = poolBounds(lamps, -.7);
  assert.ok(Math.abs(bounds.y - -.67) < 1e-9);
  assert.equal(bounds.length, 32);
  assert.ok(Math.abs(bounds.far - (-2.4 - 32)) < 1e-9);
  assert.ok(Math.abs(bounds.right - (.6 + 10)) < 1e-9);
  assert.equal(poolRange(80, 32), 40);
  assert.equal(poolRange(20, 32), 20);
  assert.deepEqual(patternExtent(STOCK_BEAM.cone).toArray(), [1.2, .45]);
  assert.ok(Math.abs(patternExtent(.5).x - Math.tan(.25)) < 1e-12);
});

test('the pool drapes over a road that climbs ahead and keeps its height where there is no ground', () => {
  const bounds = poolBounds(poolLamps([lamp(-.6, -2.4, 4), lamp(.6, -2.4, 4)]), -.7);
  const rest = poolGrid(bounds);
  const template = new Mesh(new BufferGeometry().setAttribute('position', new BufferAttribute(rest.slice(), 3)));
  template.userData.poolRest = rest;
  const pool = ownLightPool(template);
  assert.notEqual(pool.geometry, template.geometry);
  assert.equal(pool.userData.poolRest, rest);
  // The car stands at (10, 5, 20) facing -Z; the road rises 1 m per 10 m ahead, and there is
  // no ground at all left of x = 4.
  const car = new Matrix4().makeTranslation(10, 5, 20);
  conformLightPool(pool, car, (x, z) => x < 4 ? -1000 : 5 - .7 + Math.max(0, (20 - z) * .1));
  const draped = pool.geometry.getAttribute('position');
  for (let i = 0; i < draped.count; i++) {
    const x = rest[i * 3], z = rest[i * 3 + 2], y = draped.getY(i);
    if (x + 10 < 4) assert.ok(Math.abs(y - rest[i * 3 + 1]) < 1e-6);
    else assert.ok(Math.abs(y - (-.7 + Math.max(0, -z * .1) + .05)) < 1e-5, `vertex ${i}`);
    assert.ok(Math.abs(draped.getX(i) - x) < 1e-6 && Math.abs(draped.getZ(i) - z) < 1e-6);
  }
  assert.equal(template.geometry.getAttribute('position').getY(0), rest[1]);
});
