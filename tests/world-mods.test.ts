import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import type { Assets } from '../src/assets';
import { MapCollision } from '../src/engine/map-collision';
import { MapProps } from '../src/engine/map-props';
import type { MapTerrain } from '../src/engine/map-terrain';
import { RigidBody3D } from '../src/engine/rigid-body-3d';
import { ParkedCars } from '../src/render/parked-cars';
import { WorldMods, matrixToPose, poseToMatrix, type WorldCatalogItem, type WorldHost } from '../src/render/world-mods';
import { modStorage } from '../src/runtime/script-mods';

test('a world pose (metres, degrees: pitch, yaw, roll) survives the trip through a matrix', () => {
  const pose = { position: [12.5, -3, 1400.25] as [number, number, number], rotation: [10, -135, 5] as [number, number, number] };
  assert.deepEqual(matrixToPose(poseToMatrix(pose)), pose);
  // Yaw turns about the up axis: 90° points the object's -Z (forward) along -X.
  const forward = new THREE.Vector3(0, 0, -1).transformDirection(poseToMatrix({ position: [0, 0, 0], rotation: [0, 90, 0] }));
  assert.ok(forward.distanceTo(new THREE.Vector3(-1, 0, 0)) < 1e-9);
});

test('placed cars are whole cars: asleep where put, woken by a hit, asleep again when still; a new map takes them away', async () => {
  const flat = { sample: () => ({ height: 0, normal: new THREE.Vector3(0, 1, 0) }), height: () => 0, normal: () => new THREE.Vector3(0, 1, 0) } as unknown as MapTerrain;
  const collision = new MapCollision(), props = new MapProps(collision, flat), scene = new THREE.Scene(), parkedCars = new ParkedCars();
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.2, 4.4)); body.position.y = 0.2;
  const car = new THREE.Group(); car.add(body);
  const wheels = [[-0.8, -0.1, -1.3], [0.8, -0.1, -1.3], [-0.8, -0.1, 1.3], [0.8, -0.1, 1.3]].map((position, i) => {
    const mount = new THREE.Group(); mount.name = `Traffic wheel ${i}`; mount.matrixAutoUpdate = false; mount.matrix.setPosition(...position as [number, number, number]);
    mount.add(new THREE.Group()); car.add(mount);
    return { position: position as [number, number, number], radius: 0.32 };
  });
  const bounds = new THREE.Box3(new THREE.Vector3(-0.9, -0.42, -2.2), new THREE.Vector3(0.9, 0.8, 2.2));
  let generation = 1, carLoads = 0;
  const host: WorldHost = {
    scene, container: {} as HTMLElement, camera: () => new THREE.PerspectiveCamera(), generation: () => generation,
    loadModel: async () => { throw new Error('no models in this test'); },
    loadCar: async () => { carLoads++; return { group: car, bounds, mass: 1200, wheels: wheels as never }; },
    parkedCars, freeCamera: () => undefined,
    loadCharacter: async () => { throw new Error('no people'); }, vehicles: () => [], timeScale: () => 1, timeOfDay: () => 43200, previewTimeOfDay: () => undefined,
  };
  const world = new WorldMods(); world.attach(host);
  const maps: string[] = [];
  world.onMap(map => maps.push(map.pack));
  world.mapReady({ pack: 'maps/test.rpk', assets: {} as Assets, terrain: flat, collision, props, generation });
  assert.deepEqual(maps, ['maps/test.rpk']);
  const taxi: WorldCatalogItem = { key: 'cars/traffic/taxi.rpk:0x6', kind: 'car', pack: 'cars/traffic/taxi.rpk', id: 6, name: 'taxi', category: 'cars/traffic' };
  const parked = await world.spawn(taxi, { position: [0, 3, 0], rotation: [0, 30, 0], onGround: true }, 'editor');
  assert.equal(parked.asleep, true, 'a placed car sleeps');
  assert.equal(parked.physics, false);
  assert.ok(Math.abs(parked.bounds().min.y) < 1e-6, 'onGround puts the wheels on the ground');
  assert.equal(scene.children.includes(parked.object3d), true);
  assert.equal(collision.boxes, 0, 'a car is a vehicle body, not a static box');
  const before = parked.pose();
  for (let i = 0; i < 60; i++) parkedCars.update(1 / 60);
  assert.deepEqual(parked.pose(), before, 'asleep, it does not move');
  // The player drives into its side at 8 m/s.
  const player = new RigidBody3D(1300, new THREE.Box3(new THREE.Vector3(-0.9, -0.4, -2.2), new THREE.Vector3(0.9, 0.8, 2.2)));
  player.setFrame(new THREE.Matrix4().makeTranslation(-2.6, 0.45, 0)); player.velocity.set(8, 0, 0);
  let felt = 0;
  const peer = { body: player, vehicleContact: () => { felt++; } };
  for (let i = 0; i < 30 && parked.asleep; i++) { player.integrate(1 / 120); parkedCars.contacts(peer); }
  assert.equal(parked.asleep, false, 'a hit wakes it');
  assert.ok(felt > 0, 'the player feels the hit');
  for (let i = 0; i < 30; i++) parkedCars.update(1 / 60);
  assert.ok(parked.pose().position[0] > before.position[0] + 0.05, 'and it is pushed away');
  for (let i = 0; i < 600 && !parked.asleep; i++) parkedCars.update(1 / 60);
  assert.equal(parked.asleep, true, 'standing still again, it goes back to sleep');
  parked.setPose({ position: [10, 0, 0] });
  assert.equal(parked.pose().position[0], 10, 'an editor move puts the body there');
  const running = await world.spawn(taxi, { position: [20, 0, 0], physics: true, onGround: true }, 'editor');
  assert.equal(carLoads, 1, 'one load per kind of car');
  assert.equal(running.asleep, false, 'physics: simulated from the start');
  for (let i = 0; i < 600; i++) parkedCars.update(1 / 60);
  assert.equal(running.asleep, false, 'and it never falls asleep');
  assert.ok(Math.abs(running.bounds().min.y) < 0.15, 'it rests on its wheels, not under or above the ground');
  running.setVisible(false);
  assert.equal(parkedCars.awake, 0, 'a hidden car is not simulated');
  assert.equal(world.objects('other').length, 0, 'each mod sees its own objects');
  world.mapCleared();
  assert.equal(parkedCars.count, 0);
  assert.equal(scene.children.length, 0);
  assert.equal(parked.removed, true);
  generation++;
  await assert.rejects(world.spawn(taxi), /No map is loaded/);
});

test('placed objects get CFG collision boxes that follow every move', async () => {
  const flat = { sample: () => ({ height: 0, normal: new THREE.Vector3(0, 1, 0) }) } as unknown as MapTerrain;
  const collision = new MapCollision(), scene = new THREE.Scene();
  const host: WorldHost = { scene, container: {} as HTMLElement, camera: () => new THREE.PerspectiveCamera(), generation: () => 1,
    loadModel: async () => new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1))) as THREE.Group,
    loadCar: async () => { throw new Error('no cars'); }, parkedCars: new ParkedCars(), freeCamera: () => undefined,
    loadCharacter: async () => { throw new Error('no people'); }, vehicles: () => [], timeScale: () => 1, timeOfDay: () => 43200, previewTimeOfDay: () => undefined };
  const cfg = 'render 0x10 0 0 0 0 0 0\nbody 0 0 0 0 0 0 0 box 0.5 1 0.5\n';
  const data = new Uint8Array([...new TextEncoder().encode('ICFG\0\0\0\0object\0'), ...new TextEncoder().encode(cfg)]);
  const assets = { resource: async () => ({ packPath: 'objects.rpk', entry: { type: 8, data } }) } as unknown as Assets;
  const world = new WorldMods(); world.attach(host);
  world.mapReady({ pack: 'maps/test.rpk', assets, terrain: flat, collision, generation: 1 });
  const pole: WorldCatalogItem = { key: 'objects.rpk:0x1', kind: 'object', pack: 'objects.rpk', id: 1, name: 'pole', category: 'lamp' };
  const object = await world.spawn(pole, { position: [5, 0, 0] });
  assert.equal(collision.boxes, 1);
  object.setPose({ position: [20, 0, 0] });
  assert.equal(collision.boxes, 1, 'moving replaces the box, it does not add one');
  assert.ok(collision.physicsBoxes()[0].matrix[12] > 19, 'the box moved with the object');
  object.setPose({ position: [30, 0, 0] }, true);
  assert.ok(collision.physicsBoxes()[0].matrix[12] < 21, 'a live (dragging) move leaves collision until the drop');
  object.setCollision(false);
  assert.equal(collision.boxes, 0);
  object.remove();
  assert.equal(scene.children.length, 0);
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

test('an NPC lists the animations that fit its skeleton (its own first), plays one at a speed, and holds a pose', async () => {
  const { npcAnimations, WorldNpc } = await import('../src/render/world-npc');
  const bones = [{ name: 'root', parent: -1 }, { name: 'hip', parent: 0 }];
  const catalog = {
    models: [{ id: 0x10, name: 'gambler_jit', family: 'gambler_jit', bones }],
    animations: [
      { id: 0x21, name: 'worker_walk', bones }, { id: 0x22, name: 'gambler_jitter', bones },
      { id: 0x23, name: 'dog_run', bones: [{ name: 'root', parent: -1 }] },
    ],
  } as never;
  assert.deepEqual(npcAnimations(catalog, 0x10).map(a => [a.name, a.own]), [['gambler_jitter', true], ['worker_walk', false]]);
  // A stand-in skinned character: records what the NPC asks of it.
  const calls: string[] = [];
  let time = 0, playing = false, speed = 1;
  const root = new THREE.Group(); root.add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.8, 0.3)));
  const character = {
    root, meshes: [], bone: 'root', axis: new THREE.Vector3(0, 1, 0), isRagdoll: false,
    get playbackTime() { return time; },
    refresh() {}, stopRagdoll() {}, update() { if (playing) time += 0.1 * speed; }, pauseSimulation() {},
    setPose: () => { calls.push('rest'); playing = false; time = 0; },
    loadOriginalClip: async (_: unknown, id: number) => ({ clip: { name: `clip${id}`, duration: 2 } }),
    playClip: (clip: { name: string }, play: boolean) => { calls.push(`play ${clip.name}`); playing = play; time = 0; },
    setPlaybackLoop() {}, setPlaybackSpeed: (value: number) => { speed = value; }, seek: (value: number) => { time = value; },
    setPlaybackPlaying: (value: boolean) => { playing = value; }, dispose() {},
  };
  const npc = new WorldNpc(character as never, {} as Assets);
  assert.ok(Math.abs(npc.bounds.min.y) < 1e-6, 'feet stand at the group origin');
  assert.ok(Math.abs(npc.height - 1.8) < 1e-6);
  await npc.setAnimation({ id: 0x22, speed: 2 });
  assert.deepEqual(calls, ['play clip34']);
  npc.update(0, []); npc.update(16, []);
  assert.ok(Math.abs(npc.animation().time - 0.4) < 1e-9, "two frames at double speed");
  await npc.setAnimation({ time: 1.25, playing: false });
  npc.update(32, []);
  assert.deepEqual({ ...npc.animation() }, { id: 0x22, speed: 2, time: 1.25, playing: false, loop: true, name: 'clip34', duration: 2 }, 'paused at 1.25 s: a fixed pose');
  await npc.setAnimation({ id: null });
  assert.equal(calls.at(-1), 'rest', 'no animation: the rest pose');
  assert.equal(npc.animation().duration, 0);
});

test('a mod previews another time of day without touching the game clock; a new start goes back to it', () => {
  let preview: number | undefined;
  const host = { scene: new THREE.Scene(), container: {} as HTMLElement, camera: () => new THREE.PerspectiveCamera(), generation: () => 1,
    loadModel: async () => new THREE.Group(), loadCar: async () => { throw new Error('no cars'); }, parkedCars: new ParkedCars(), freeCamera: () => undefined,
    loadCharacter: async () => { throw new Error('no people'); }, vehicles: () => [], timeScale: () => 1,
    timeOfDay: () => preview ?? 10 * 3600, previewTimeOfDay: (seconds: number | undefined) => { preview = seconds; } } as unknown as WorldHost;
  const world = new WorldMods(); world.attach(host);
  const editor = world.forMod('world-editor');
  assert.equal(editor.timeOfDay(), 36000);
  editor.previewTimeOfDay(25 * 3600);
  assert.equal(editor.timeOfDay(), 3600, 'wraps past midnight');
  editor.previewTimeOfDay(-3600);
  assert.equal(editor.timeOfDay(), 23 * 3600);
  editor.previewTimeOfDay(undefined);
  assert.equal(editor.timeOfDay(), 36000, 'undefined: the game clock again');
  editor.previewTimeOfDay(22 * 3600);
  world.reset();
  assert.equal(preview, undefined, 'a new game start drops the preview');
});

test('a placed car can be driven, recorded and played back without physics', () => {
  const flat = { sample: () => ({ height: 0, normal: new THREE.Vector3(0, 1, 0) }), height: () => 0, normal: () => new THREE.Vector3(0, 1, 0) } as unknown as MapTerrain;
  const group = new THREE.Group();
  const wheels = [[-0.8, -0.1, -1.3], [0.8, -0.1, -1.3], [-0.8, -0.1, 1.3], [0.8, -0.1, 1.3]].map(position => ({ position: position as [number, number, number], radius: 0.32 }));
  const bounds = new THREE.Box3(new THREE.Vector3(-0.9, -0.15, -2.2), new THREE.Vector3(0.9, 0.8, 2.2));
  const cars = new ParkedCars();
  const car = cars.add({ group, bounds, mass: 1200, wheels: wheels as never }, flat, undefined, new THREE.Matrix4().makeTranslation(0, 0.5, 0));
  for (let i = 0; i < 120; i++) cars.update(1 / 60);
  assert.equal(car.asleep, true);
  const recording: ReturnType<typeof car.state>[] = [];
  car.drive({ throttle: 1, steer: 0 });
  for (let i = 0; i < 180; i++) { cars.update(1 / 60); recording.push(car.state()); }
  const end = new THREE.Vector3().setFromMatrixPosition(car.body.matrix());
  assert.ok(end.z < -3, `throttle drives it forward (z ${end.z.toFixed(2)})`);
  assert.ok(Math.abs(recording.at(-1)!.wheels[0][0]) > 1, 'the wheels turn');
  car.drive(undefined);
  for (let i = 0; i < 600 && !car.asleep; i++) cars.update(1 / 60);
  assert.equal(car.asleep, true, 'let go, it brakes and parks');
  car.replay(recording[60]);
  assert.equal(car.replaying, true);
  const at = new THREE.Vector3().setFromMatrixPosition(car.body.matrix());
  assert.ok(at.distanceTo(new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().fromArray(recording[60].frame))) < 1e-9, 'replay puts it on the recorded frame');
  for (let i = 0; i < 60; i++) cars.update(1 / 60);
  assert.ok(new THREE.Vector3().setFromMatrixPosition(car.body.matrix()).distanceTo(at) < 1e-9, 'and physics leaves it there');
  assert.equal(group.children.length, 0);
  car.replay(undefined);
  assert.equal(car.replaying, false);
});
