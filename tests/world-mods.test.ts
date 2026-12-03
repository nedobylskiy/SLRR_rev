import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import type { Assets } from '../src/assets';
import { MapCollision } from '../src/engine/map-collision';
import { MapProps } from '../src/engine/map-props';
import type { MapTerrain } from '../src/engine/map-terrain';
import { WorldMods, matrixToPose, poseToMatrix, type WorldCatalogItem, type WorldHost } from '../src/render/world-mods';
import { modStorage } from '../src/runtime/script-mods';

test('a world pose (metres, degrees: pitch, yaw, roll) survives the trip through a matrix', () => {
  const pose = { position: [12.5, -3, 1400.25] as [number, number, number], rotation: [10, -135, 5] as [number, number, number] };
  assert.deepEqual(matrixToPose(poseToMatrix(pose)), pose);
  // Yaw turns about the up axis: 90° points the object's -Z (forward) along -X.
  const forward = new THREE.Vector3(0, 0, -1).transformDirection(poseToMatrix({ position: [0, 0, 0], rotation: [0, 90, 0] }));
  assert.ok(forward.distanceTo(new THREE.Vector3(-1, 0, 0)) < 1e-9);
});

test('placed cars sleep as a solid box or get a physics body; moving rebuilds collision; a new map takes them away', async () => {
  const flat = { sample: () => ({ height: 0, normal: new THREE.Vector3(0, 1, 0) }) } as unknown as MapTerrain;
  const collision = new MapCollision(), props = new MapProps(collision, flat), scene = new THREE.Scene();
  const body = new THREE.Mesh(new THREE.BoxGeometry(2, 1.4, 4.5)); body.position.y = 0.4;
  const car = new THREE.Group(); car.add(body);
  let generation = 1, carLoads = 0;
  const host: WorldHost = {
    scene, container: {} as HTMLElement, camera: () => new THREE.PerspectiveCamera(), generation: () => generation,
    loadModel: async () => { throw new Error('no models in this test'); },
    loadCar: async () => { carLoads++; return { group: car, bounds: new THREE.Box3().setFromObject(car), mass: 1200 }; },
    freeCamera: () => undefined,
  };
  const world = new WorldMods(); world.attach(host);
  const maps: string[] = [];
  world.onMap(map => maps.push(map.pack));
  world.mapReady({ pack: 'maps/test.rpk', assets: {} as Assets, terrain: flat, collision, props, generation });
  assert.deepEqual(maps, ['maps/test.rpk']);
  const taxi: WorldCatalogItem = { key: 'cars/traffic/taxi.rpk:0x6', kind: 'car', pack: 'cars/traffic/taxi.rpk', id: 6, name: 'taxi', category: 'cars/traffic' };
  const sleeping = await world.spawn(taxi, { position: [5, 3, -10], rotation: [0, 30, 0], onGround: true }, 'editor');
  assert.equal(sleeping.physics, false, 'a car sleeps unless asked for physics');
  assert.equal(collision.boxes, 1, 'a sleeping car is one static box');
  assert.ok(Math.abs(sleeping.bounds().min.y) < 1e-6, 'onGround puts the lowest point on the ground');
  assert.equal(scene.children.includes(sleeping.object3d), true);
  sleeping.setPose({ position: [20, 0, 0] });
  assert.equal(collision.boxes, 1, 'moving replaces the box, it does not add one');
  assert.ok(collision.physicsBoxes()[0].matrix[12] > 19, 'the box moved with the car');
  sleeping.setPose({ position: [30, 0, 0] }, true);
  assert.ok(collision.physicsBoxes()[0].matrix[12] < 21, 'a live (dragging) move leaves collision until the drop');
  const physical = await world.spawn(taxi, { position: [0, 0, 0], physics: true }, 'editor');
  assert.equal(carLoads, 1, 'one load per kind of car');
  assert.equal(physical.physics, true);
  assert.deepEqual(collision.physicsBoxes().map(box => box.interactive), [false, true], 'the physics car is a box that wakes when touched');
  physical.setPhysics(false);
  assert.deepEqual(collision.physicsBoxes().map(box => box.interactive), [false, false]);
  physical.setVisible(false);
  assert.equal(collision.boxes, 1, 'a hidden object has no collision');
  assert.equal(world.objects('editor').length, 2);
  assert.equal(world.objects('other').length, 0, 'each mod sees its own objects');
  world.mapCleared();
  assert.equal(collision.boxes, 0);
  assert.equal(scene.children.length, 0);
  assert.equal(sleeping.removed, true);
  generation++;
  await assert.rejects(world.spawn(taxi), /No map is loaded/);
});

test('a mod keeps JSON data under its own prefix', () => {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); },
    key: (i: number) => [...data.keys()][i] ?? null, get length() { return data.size; } };
  const editor = modStorage('world-editor', storage), other = modStorage('other', storage);
  editor.set('layout:maps/city.rpk', { nodes: [1, 2] });
  other.set('x', 1);
  assert.deepEqual(editor.get('layout:maps/city.rpk'), { nodes: [1, 2] });
  assert.deepEqual(editor.keys(), ['layout:maps/city.rpk']);
  assert.equal(data.has('slrr-mod-data:world-editor:layout:maps/city.rpk'), true);
  editor.remove('layout:maps/city.rpk');
  assert.equal(editor.get('layout:maps/city.rpk'), undefined);
  assert.equal(other.get('x'), 1);
});
