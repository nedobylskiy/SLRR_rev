import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import type { Assets } from '../assets';
import { parseScxAsync } from '../formats/scx-worker-client';
import type { PartConfig } from '../formats/cfg';
import type { MapCollision } from '../engine/map-collision';
import { settleMapPropFrame, type MapProps } from '../engine/map-props';
import type { MapTerrain } from '../engine/map-terrain';
import { mapRenderResource, parseIcfg } from '../engine/map-objects';
import { poseMatrix } from '../engine/transforms';
import type { ParkedCar, ParkedCars, ParkedCarTemplate } from './parked-cars';
import type { RigidBody3D } from '../engine/rigid-body-3d';
import { loadCharacterCatalog } from './character-catalog';
import type { SkinnedCharacter } from './skinned-character';
import type { ParkedCarInput, ParkedCarState } from './parked-cars';
export type { ParkedCarInput as WorldCarInput, ParkedCarState as WorldCarState } from './parked-cars';
import { npcAnimations, WorldNpc, type NpcAnimationInfo, type NpcAnimationState } from './world-npc';
export type { NpcAnimationInfo, NpcAnimationState } from './world-npc';

/**
 * The world of engine mods: put the game's own objects and cars into the loaded map, move and turn
 * them, and give them collision or physics. Mods get it as `api.world` (docs/script-mods.md, "The
 * world"). Placed things live in the engine only: the Java game does not see them, and they go away
 * when another map loads (a mod that keeps a layout places it again on `onMap`).
 */

/** One thing that can be placed: a map object of objects.rpk, a car, or a person (NPC) of humans.rpk. */
export interface WorldCatalogItem {
  /** `pack:0xid`, stable across sessions: what a saved layout refers to. */
  readonly key: string;
  readonly kind: 'object' | 'car' | 'npc';
  readonly pack: string;
  readonly id: number;
  readonly name: string;
  /** objects.rpk folder (lamp, obstacles, tree, wall…), the car folder (cars/traffic…) or the people folder (people/pedestrians…). */
  readonly category: string;
}

/** Position in metres; rotation in degrees: x pitch, y yaw (heading), z roll, applied yaw first. */
export interface WorldPose { position: [number, number, number]; rotation: [number, number, number] }

export interface WorldSpawnOptions extends Partial<WorldPose> {
  /**
   * Objects: moved by hits (a rigid body that wakes when touched) instead of standing still; the default is what their CFG says.
   * Cars are always whole cars that wake when hit; true keeps one simulated from the start instead of asleep.
   */
  physics?: boolean;
  /** Static objects block cars. Default true. */
  collision?: boolean;
  /** Put the lowest point on the ground under `position`. Default false. */
  onGround?: boolean;
  /** NPCs: what they play (default: nothing, the rest pose). */
  animation?: Partial<NpcAnimationState>;
  /** NPCs: knocked over by cars as a ragdoll. Default true. */
  ragdoll?: boolean;
}

/** The person-only part of a placed NPC. */
export interface WorldNpcControls {
  /** The animation now: id (null = rest pose), name, duration (s), time (s), speed, playing, loop. */
  animation(): NpcAnimationState & { name: string; duration: number };
  /** Change any part: `{ id }` picks an animation, `{ time, playing: false }` holds a pose, `{ speed }`… */
  setAnimation(state: Partial<NpcAnimationState>): Promise<void>;
  /** Animations that fit this model, its own first. */
  animations(): Promise<NpcAnimationInfo[]>;
  readonly ragdoll: boolean;
  setRagdoll(enabled: boolean): void;
  /** Lying after a car hit it. */
  readonly fallen: boolean;
  /** Stand up again where it was put. */
  standUp(): void;
}

/** The car-only part of a placed car: drive it, record it, play a recording back. */
export interface WorldCarControls {
  /** Drive it: throttle -1 … 1 (negative reverses), steer -1 (left) … 1, brake 0 … 1. `null` lets go. */
  drive(input: ParkedCarInput | null): void;
  readonly driving: boolean;
  /** Body frame and wheels (spin, steer, spring) now: one sample of a recording. */
  state(): ParkedCarState;
  /** Show a recorded state without physics; `null` hands the car back to physics, asleep where it is. */
  replay(state: ParkedCarState | null): void;
  readonly replaying: boolean;
}

/** The edit camera: where it is, what it looks at, and its vertical field of view (degrees). */
export interface WorldCameraPose { position: [number, number, number]; target: [number, number, number]; fov: number }

export interface WorldObject {
  readonly id: number;
  readonly item: WorldCatalogItem;
  /** The group in the scene; change it through setPose, not directly. */
  readonly object3d: THREE.Object3D;
  /** Objects: can be moved by hits. Cars: simulated from the start rather than asleep until hit. */
  readonly physics: boolean;
  /** A car standing asleep (no physics until something hits it). Always false for objects. */
  readonly asleep: boolean;
  readonly collision: boolean;
  readonly visible: boolean;
  readonly removed: boolean;
  /** The current pose, including where a hit has pushed a physics object. */
  pose(): WorldPose;
  /** Move or turn. With `live` only the picture moves (while dragging); collision follows on the next call without it. */
  setPose(pose: Partial<WorldPose>, live?: boolean): void;
  setPhysics(enabled: boolean): void;
  setCollision(enabled: boolean): void;
  setVisible(visible: boolean): void;
  /** Drop onto the ground under the object. */
  settle(): void;
  /** World-space bounding box. */
  bounds(): THREE.Box3;
  /** Bounding box in the object's own axes (draw it under a group that carries `object3d.matrix`). */
  localBounds(): THREE.Box3;
  /** Set for NPCs: animation and ragdoll. */
  readonly npc?: WorldNpcControls;
  /** Set for cars: driving, recording and replay. */
  readonly car?: WorldCarControls;
  remove(): void;
}

export interface WorldHit { point: THREE.Vector3; normal: THREE.Vector3; distance: number; object?: WorldObject }

export interface WorldGizmo {
  attach(object: WorldObject): void;
  detach(): void;
  readonly attached?: WorldObject;
  setMode(mode: 'translate' | 'rotate'): void;
  setSpace(space: 'world' | 'local'): void;
  /** Snap steps: metres and degrees; 0 or undefined switches snapping off. */
  setSnap(move?: number, turn?: number): void;
  /** Called while the handles move the object (`done` on release). */
  onChange(listener: (object: WorldObject, done: boolean) => void): () => void;
}

export interface WorldMapInfo { readonly pack: string }

export interface ModWorld {
  /** The loaded map, or undefined before one loads. */
  map(): WorldMapInfo | undefined;
  /** Called after every map load (and at once if a map is already loaded). Returns an unsubscribe function. */
  onMap(listener: (map: WorldMapInfo) => void): () => void;
  /** Everything that can be placed. Built once per game folder. */
  catalog(): Promise<readonly WorldCatalogItem[]>;
  /** Animations an NPC model can play (its own first). */
  animations(item: WorldCatalogItem | string): Promise<NpcAnimationInfo[]>;
  spawn(item: WorldCatalogItem | string, options?: WorldSpawnOptions): Promise<WorldObject>;
  /** Objects placed by this mod and still in the world. */
  objects(): readonly WorldObject[];
  /** Ground height under x z, or undefined off the map. */
  groundHeight(x: number, z: number, fromY?: number): number | undefined;
  /** What is under a screen point (client pixels): a placed object or the ground. */
  raycast(clientX: number, clientY: number): WorldHit | undefined;
  /** Where the camera looks, a few metres ahead on the ground. */
  viewTarget(distance?: number): THREE.Vector3;
  /**
   * Edit mode: a free orbit camera (left drag turns, right drag pans, wheel zooms) and the gizmo.
   * The game keeps running; the map streams around the free camera. Returns the element that takes
   * the mouse in edit mode, for clicks of your own.
   */
  setEditing(enabled: boolean): HTMLElement | undefined;
  readonly editing: boolean;
  /** Called on a click (not a drag) in edit mode with what is under the pointer. */
  onClick(listener: (hit: WorldHit | undefined, event: PointerEvent) => void): () => void;
  /** Point the edit camera at a spot. */
  focus(point: THREE.Vector3 | [number, number, number], distance?: number): void;
  readonly gizmo: WorldGizmo;
  /** The edit camera now, or undefined outside edit mode. */
  cameraPose(): WorldCameraPose | undefined;
  /** Put the edit camera somewhere (fields left out stay). */
  setCameraPose(pose: Partial<WorldCameraPose>): void;
  /** Locked, the mouse no longer turns the edit camera (while a mod drives it, a camera replay say). */
  lockCamera(locked: boolean): void;
  /** The time of day the picture shows, seconds since midnight (a preview if one is set, else the game clock). */
  timeOfDay(): number;
  /**
   * Show another time of day (seconds since midnight) to see how the world looks then: night variants
   * of buildings, street lamps, car lights, pedestrians. Only the picture follows; the game clock (and
   * a career's day) does not change. `undefined` goes back to the game clock.
   */
  previewTimeOfDay(seconds: number | undefined): void;
}

/** What the viewer gives the world: its scene and the means to load models and switch cameras. */
export interface WorldHost {
  readonly scene: THREE.Scene;
  readonly container: HTMLElement;
  /** The camera the frame is drawn with. */
  camera(): THREE.PerspectiveCamera;
  generation(): number;
  /** One render model, built like a map object (centimetres scaled to metres). Cached: clone before use. */
  loadModel(assets: Assets, pack: string, renderId: number): Promise<THREE.Group>;
  /** A car as traffic builds it (model with wheel mounts, body box, mass, wheels). Cached: the parked cars clone it. */
  loadCar(assets: Assets, pack: string, id: number): Promise<ParkedCarTemplate>;
  /** Steps placed cars and feeds them the player's contacts. */
  readonly parkedCars: ParkedCars;
  /** A person of humans.rpk, its own copy (skinned meshes cannot be shared). */
  loadCharacter(assets: Assets, id: number): Promise<SkinnedCharacter>;
  /** Car bodies that can knock NPCs over: the player, traffic, placed cars. */
  vehicles(): RigidBody3D[];
  /** Game speed (0 while paused). */
  timeScale(): number;
  /** Seconds since midnight the picture follows. */
  timeOfDay(): number;
  /** Show this time of day instead of the game clock; undefined goes back to it. */
  previewTimeOfDay(seconds: number | undefined): void;
  /** Free camera on or off; returns its controls and the element that takes the mouse. */
  freeCamera(enabled: boolean): { camera: THREE.PerspectiveCamera; surface: HTMLElement; controls: { target: THREE.Vector3; enabled: boolean; update(): void } } | undefined;
}

interface LoadedMap { pack: string; assets: Assets; terrain: MapTerrain; collision: MapCollision; props?: MapProps; generation: number }
interface Blueprint {
  parts: { group: THREE.Group; matrix: THREE.Matrix4 }[];
  boxes: { matrix: THREE.Matrix4; half: THREE.Vector3 }[];
  /** Local bounds of the physical body (box bodies, else the picture). */
  body: THREE.Box3;
  /** Local bounds of the picture. */
  picture: THREE.Box3;
  mass: number;
  movable: boolean;
  /** Cars: the traffic template a whole car is built from. */
  car?: ParkedCarTemplate;
  /** NPCs: the person itself (never cached: each NPC has its own skeleton). */
  npc?: WorldNpc;
}

const toRadians = THREE.MathUtils.degToRad, toDegrees = THREE.MathUtils.radToDeg;
const round = (value: number, digits = 4) => Number(value.toFixed(digits));

export function poseToMatrix(pose: WorldPose): THREE.Matrix4 {
  const [x, y, z] = pose.rotation.map(toRadians);
  return poseMatrix({ position: pose.position, rotation: [y, x, z] });
}

export function matrixToPose(matrix: THREE.Matrix4): WorldPose {
  const position = new THREE.Vector3(), quaternion = new THREE.Quaternion(), scale = new THREE.Vector3();
  matrix.decompose(position, quaternion, scale);
  const euler = new THREE.Euler().setFromQuaternion(quaternion, 'YXZ');
  return { position: [round(position.x), round(position.y), round(position.z)], rotation: [round(toDegrees(euler.x), 3), round(toDegrees(euler.y), 3), round(toDegrees(euler.z), 3)] };
}

/** The placeable things of a game folder: objects.rpk map objects by folder, and every car pack. */
export async function buildWorldCatalog(assets: Assets): Promise<WorldCatalogItem[]> {
  const items: WorldCatalogItem[] = [];
  const decoder = new TextDecoder();
  // Map objects are ICFG payloads (the subtype follows the header); cars start with their kind
  // ('nati' native, 'scri' scripted); folders carry no data at all.
  const subtype = (data: Uint8Array) => {
    const head = decoder.decode(data.subarray(0, 4));
    return head === 'ICFG' ? decoder.decode(data.subarray(8, Math.max(8, data.indexOf(0, 8)))) : head;
  };
  if (assets.byPath.has('objects.rpk')) {
    const pack = await assets.pack('objects.rpk');
    let category = 'objects';
    for (const entry of pack.entries) {
      if (entry.type !== 8) continue;
      const kind = subtype(entry.data);
      if (kind === '') { category = entry.alias; continue; } // a folder entry
      // Ambience points and traffic lights are not things to look at.
      if (kind !== 'object' || /^ambience/i.test(category)) continue;
      try { if (!parseIcfg(entry.data).renders.some(render => mapRenderResource(render, 0))) continue; } catch { continue; }
      items.push({ key: `objects.rpk:0x${entry.typeId.toString(16)}`, kind: 'object', pack: 'objects.rpk', id: entry.typeId, name: entry.alias, category });
    }
  }
  const carPacks = [...assets.byPath.keys()].filter(path => /^cars\/(traffic|fake_racers|misc|racers)\/[^/]+\.rpk$/.test(path)).sort();
  for (const path of carPacks) try {
    const pack = await assets.pack(path), folder = path.split('/')[1];
    let inParts = false;
    for (const entry of pack.entries) {
      if (entry.type !== 8) continue;
      const kind = subtype(entry.data);
      // A racer pack lists its models first; folders (">Stock", ">pipes"…) of parts follow.
      if (kind === '' || kind === 'lod_') { inParts = true; continue; }
      // Traffic and plain cars: the native car at 0x6. Racers: each model (Baiern_CoupeSport…).
      const car = kind === 'nati' ? entry.typeId === 6 : kind === 'scri' && !inParts && !/_(models|vt)$/i.test(entry.alias);
      if (car) items.push({ key: `${path}:0x${entry.typeId.toString(16)}`, kind: 'car', pack: path, id: entry.typeId, name: entry.alias, category: `cars/${folder}` });
    }
  } catch (error) { console.warn(`World catalog ${path}:`, error); }
  // People: every humans.rpk model with a skeleton (pedestrians, drivers, the start girl).
  if (assets.byPath.has('humans.rpk')) try {
    for (const model of (await loadCharacterCatalog(assets)).models)
      items.push({ key: `humans.rpk:0x${model.id.toString(16)}`, kind: 'npc', pack: 'humans.rpk', id: model.id, name: model.name,
        category: `people/${model.path.replaceAll('\\', '/').split('/')[1] ?? 'other'}` });
  } catch (error) { console.warn('World catalog humans.rpk:', error); }
  return items;
}

/** CFG `body` shapes as collision boxes, and the mass that makes an object movable (cones, bins). */
async function cfgBodies(cfg: PartConfig, assets: Assets) {
  const boxes: Blueprint['boxes'] = [], movableBounds = new THREE.Box3();
  let mass = 0;
  for (const body of cfg.bodies) {
    if (body.collision === false) continue;
    const frame = poseMatrix(body), shape = body.shape[0]?.toLowerCase() ?? '';
    const half = body.shape.slice(1, 4).map(Number);
    if (shape === 'box' && half.length === 3 && half.every(n => Number.isFinite(n) && n > 0)) {
      boxes.push({ matrix: frame, half: new THREE.Vector3(...half as [number, number, number]) });
      if (body.mass > 0) movableBounds.union(new THREE.Box3(new THREE.Vector3(-half[0], -half[1], -half[2]), new THREE.Vector3(...half as [number, number, number])).applyMatrix4(frame));
    } else if (shape.endsWith('.scx') && body.mass > 0) try {
      const model = await parseScxAsync(await assets.read(body.shape[0])), point = new THREE.Vector3();
      for (const mesh of model.meshes) for (let i = 0; i < mesh.positions.length; i += 3) movableBounds.expandByPoint(point.fromArray(mesh.positions, i).multiplyScalar(0.01).applyMatrix4(frame));
    } catch { /* the picture's bounds stand in */ }
    if (body.mass > 0) mass += body.mass;
  }
  return { boxes, movableBounds, mass };
}

export class WorldMods {
  private host?: WorldHost;
  private loaded?: LoadedMap;
  private catalogs = new WeakMap<Assets, Promise<WorldCatalogItem[]>>();
  private blueprints = new WeakMap<Assets, Map<string, Promise<Blueprint>>>();
  private placed = new Set<Placed>();
  private nextId = 1;
  private mapListeners = new Set<(map: WorldMapInfo) => void>();
  private clickListeners = new Set<(hit: WorldHit | undefined, event: PointerEvent) => void>();
  private changeListeners = new Set<(object: WorldObject, done: boolean) => void>();
  private editState?: { surface: HTMLElement; camera: THREE.PerspectiveCamera; controls: { target: THREE.Vector3; enabled: boolean; update(): void }; detach: () => void };
  private transform?: TransformControls;
  private pivot = new THREE.Object3D();
  private attachedObject?: Placed;
  private gizmoMode: 'translate' | 'rotate' = 'translate';
  private gizmoSpace: 'world' | 'local' = 'world';
  private snap: [number | undefined, number | undefined] = [undefined, undefined];

  attach(host: WorldHost) { this.host = host; this.pivot.name = 'World mod gizmo pivot'; }

  /** The viewer finished a map. Mods that keep layouts place them again now. */
  mapReady(map: LoadedMap) {
    this.loaded = map;
    const info = { pack: map.pack };
    for (const listener of [...this.mapListeners]) try { listener(info); } catch (error) { console.error('World mod map listener:', error); }
  }

  /** A new game start: the mods that subscribed are about to run again. */
  reset() {
    this.setEditing(false);
    this.host?.previewTimeOfDay(undefined);
    for (const object of [...this.placed]) object.remove();
    this.mapListeners.clear(); this.clickListeners.clear(); this.changeListeners.clear();
  }

  /** The map is going away: its collision and props die with it, so placed things go too. */
  mapCleared() {
    this.gizmoDetach();
    for (const object of [...this.placed]) object.remove();
    this.loaded = undefined;
  }

  private require() {
    if (!this.host) throw new Error('The world is not ready: no viewer');
    if (!this.loaded || this.loaded.generation !== this.host.generation()) throw new Error('No map is loaded');
    return { host: this.host, map: this.loaded };
  }

  catalog(assets = this.loaded?.assets) {
    if (!assets) return Promise.reject(new Error('No map is loaded'));
    let catalog = this.catalogs.get(assets);
    if (!catalog) { catalog = buildWorldCatalog(assets); this.catalogs.set(assets, catalog); }
    return catalog;
  }

  private async blueprint(item: WorldCatalogItem, host: WorldHost, map: LoadedMap): Promise<Blueprint> {
    let cache = this.blueprints.get(map.assets);
    if (!cache) { cache = new Map(); this.blueprints.set(map.assets, cache); }
    let pending = cache.get(item.key);
    if (!pending) {
      pending = item.kind === 'car' ? this.carBlueprint(item, host, map.assets) : this.objectBlueprint(item, host, map.assets);
      cache.set(item.key, pending);
      pending.catch(() => cache!.delete(item.key));
    }
    return pending;
  }

  private async objectBlueprint(item: WorldCatalogItem, host: WorldHost, assets: Assets): Promise<Blueprint> {
    const resource = await assets.resource(item.pack, item.id);
    if (resource.entry.type !== 8) throw new Error(`${item.key} is not a map object`);
    const cfg = parseIcfg(resource.entry.data);
    // Like the map: the most detailed LOD, plus every render without a LOD (the pieces of one object).
    const near = cfg.renders.filter(render => render.lod).sort((a, b) => (b.lod![0] + b.lod![1]) - (a.lod![0] + a.lod![1]) || b.lod![1] - a.lod![1])[0];
    const parts: Blueprint['parts'] = [], picture = new THREE.Box3();
    for (const render of cfg.renders) {
      if (render.lod && render !== near) continue;
      const id = mapRenderResource(render, 0);
      if (!id) continue;
      const group = await host.loadModel(assets, resource.packPath, id), matrix = render.pose ? poseMatrix(render.pose) : new THREE.Matrix4();
      parts.push({ group, matrix });
      picture.union(new THREE.Box3().setFromObject(group).applyMatrix4(matrix));
    }
    if (!parts.length) throw new Error(`${item.name} has nothing to draw`);
    const { boxes, movableBounds, mass } = await cfgBodies(cfg, assets);
    const movable = mass > 0 && !movableBounds.isEmpty();
    return { parts, boxes, picture, body: movable ? movableBounds : picture.clone(), mass: Math.max(mass, 20), movable };
  }

  private async carBlueprint(item: WorldCatalogItem, host: WorldHost, assets: Assets): Promise<Blueprint> {
    const car = await host.loadCar(assets, item.pack, item.id);
    return { parts: [], boxes: [], picture: car.bounds.clone(), body: car.bounds.clone(), mass: car.mass, movable: false, car };
  }

  async spawn(item: WorldCatalogItem | string, options: WorldSpawnOptions = {}, owner = 'world'): Promise<WorldObject> {
    const { host, map } = this.require();
    const entry = typeof item === 'string' ? (await this.catalog(map.assets)).find(candidate => candidate.key.toLowerCase() === item.toLowerCase()) : item;
    if (!entry) throw new Error(`Nothing to place called ${String(item)}`);
    let blueprint: Blueprint;
    if (entry.kind === 'npc') {
      const npc = new WorldNpc(await host.loadCharacter(map.assets, entry.id), map.assets, map.terrain);
      if (this.loaded !== map || map.generation !== host.generation()) { npc.dispose(); throw new Error('The map changed while the object was loading'); }
      npc.ragdoll = options.ragdoll ?? true;
      try { await npc.setAnimation(options.animation ?? {}); } catch (error) { npc.dispose(); throw error; }
      blueprint = { parts: [], boxes: [], picture: npc.bounds.clone(), body: npc.bounds.clone(), mass: 70, movable: false, npc };
    } else blueprint = await this.blueprint(entry, host, map);
    if (this.loaded !== map || map.generation !== host.generation()) { blueprint.npc?.dispose(); throw new Error('The map changed while the object was loading'); }
    const placed = new Placed(this.nextId++, entry, blueprint, map, owner, options, this, host.parkedCars);
    this.placed.add(placed);
    host.scene.add(placed.object3d);
    return placed;
  }

  /** @internal */
  forget(object: Placed) {
    this.placed.delete(object);
    if (this.attachedObject === object) this.gizmoDetach();
  }

  async animations(item: WorldCatalogItem | string) {
    const { map } = this.require();
    const key = typeof item === 'string' ? item : item.key, match = /^humans\.rpk:0x([0-9a-f]+)$/i.exec(key);
    if (!match) return [];
    return npcAnimations(await loadCharacterCatalog(map.assets), Number.parseInt(match[1], 16));
  }

  /** One frame (from the viewer): NPCs play their animations and fall when cars hit them. */
  update(now: number) {
    if (!this.host) return;
    let cars: RigidBody3D[] | undefined;
    for (const object of this.placed) {
      const npc = object.npcBody;
      if (!npc) continue;
      cars ??= this.host.vehicles();
      npc.update(now, cars, this.host.timeScale());
    }
  }

  objects(owner?: string) { return [...this.placed].filter(object => owner === undefined || object.owner === owner); }

  groundHeight(x: number, z: number, fromY?: number) {
    const sample = this.loaded?.terrain.sample(x, z, fromY);
    return sample ? sample.height : undefined;
  }

  private ray(clientX: number, clientY: number) {
    const { host } = this.require(), rect = host.container.getBoundingClientRect();
    const camera = host.camera(), raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2((clientX - rect.left) / rect.width * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1), camera);
    return raycaster;
  }

  raycast(clientX: number, clientY: number, owner?: string): WorldHit | undefined {
    if (!this.loaded) return;
    const raycaster = this.ray(clientX, clientY), groups = this.objects(owner).filter(object => object.visible).map(object => object.object3d);
    const hit = raycaster.intersectObjects(groups, true)[0];
    const ground = this.marchGround(raycaster.ray, hit?.distance ?? 2000);
    if (hit && (!ground || hit.distance <= ground.distance)) {
      let node: THREE.Object3D | null = hit.object;
      while (node && !node.userData.worldObject) node = node.parent;
      const normal = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
      return { point: hit.point.clone(), normal, distance: hit.distance, object: node?.userData.worldObject as WorldObject | undefined };
    }
    return ground;
  }

  /** Walk the ray over the terrain until it goes under the ground, then bisect. */
  private marchGround(ray: THREE.Ray, limit: number): WorldHit | undefined {
    const terrain = this.loaded!.terrain, point = new THREE.Vector3();
    const below = (t: number) => { ray.at(t, point); const sample = terrain.sample(point.x, point.z, point.y + 0.5); return sample && point.y <= sample.height ? sample : undefined; };
    let previous = 0;
    for (let t = 0.5; t <= limit; t += Math.max(0.5, t * 0.02)) {
      if (!below(t)) { previous = t; continue; }
      let low = previous, high = t;
      for (let i = 0; i < 20; i++) { const mid = (low + high) / 2; if (below(mid)) high = mid; else low = mid; }
      ray.at(high, point);
      const sample = terrain.sample(point.x, point.z, point.y + 0.5);
      return { point: new THREE.Vector3(point.x, sample?.height ?? point.y, point.z), normal: sample?.normal.clone() ?? new THREE.Vector3(0, 1, 0), distance: high };
    }
  }

  viewTarget(distance = 12) {
    const camera = this.editState?.camera ?? this.host?.camera();
    if (!camera) return new THREE.Vector3();
    const forward = camera.getWorldDirection(new THREE.Vector3()), from = camera.getWorldPosition(new THREE.Vector3());
    if (this.loaded) {
      const ground = this.marchGround(new THREE.Ray(from, forward), 300);
      if (ground && ground.distance < 150) return ground.point;
    }
    const target = from.addScaledVector(forward.setY(0).normalize(), distance);
    const height = this.groundHeight(target.x, target.z, target.y + 50);
    if (height !== undefined) target.y = height;
    return target;
  }

  get editing() { return !!this.editState; }

  setEditing(enabled: boolean): HTMLElement | undefined {
    if (!this.host) return;
    if (!enabled) {
      if (!this.editState) return;
      this.gizmoDetach();
      this.editState.detach();
      this.editState = undefined;
      this.host.freeCamera(false);
      return;
    }
    if (this.editState) return this.editState.surface;
    const free = this.host.freeCamera(true);
    if (!free) return;
    const surface = free.surface;
    let down: { x: number; y: number; button: number } | undefined, dragging = false;
    const pointerDown = (event: PointerEvent) => { down = { x: event.clientX, y: event.clientY, button: event.button }; };
    const pointerUp = (event: PointerEvent) => {
      const start = down; down = undefined;
      if (!start || start.button !== 0 || dragging || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
      const hit = this.raycast(event.clientX, event.clientY);
      for (const listener of [...this.clickListeners]) try { listener(hit, event); } catch (error) { console.error('World mod click listener:', error); }
    };
    surface.addEventListener('pointerdown', pointerDown);
    surface.addEventListener('pointerup', pointerUp);
    const transform = new TransformControls(free.camera, surface);
    transform.setMode(this.gizmoMode); transform.setSpace(this.gizmoSpace);
    transform.setTranslationSnap(this.snap[0] ?? null); transform.setRotationSnap(this.snap[1] ? toRadians(this.snap[1]) : null);
    const helper = transform.getHelper(); helper.name = 'World mod gizmo';
    this.host.scene.add(this.pivot, helper);
    transform.addEventListener('dragging-changed', event => {
      dragging = !!event.value; free.controls.enabled = !event.value;
      if (!event.value && this.attachedObject) this.gizmoMoved(true);
    });
    transform.addEventListener('objectChange', () => { if (transform.dragging) this.gizmoMoved(false); });
    this.transform = transform;
    this.editState = { surface, camera: free.camera, controls: free.controls, detach: () => {
      surface.removeEventListener('pointerdown', pointerDown); surface.removeEventListener('pointerup', pointerUp);
      transform.detach(); transform.dispose(); helper.removeFromParent(); this.pivot.removeFromParent(); this.transform = undefined;
      free.controls.enabled = true;
    } };
    return surface;
  }

  focus(point: THREE.Vector3 | [number, number, number], distance = 14) {
    const state = this.editState;
    if (!state) return;
    const target = Array.isArray(point) ? new THREE.Vector3(...point) : point.clone();
    const back = state.camera.position.clone().sub(state.controls.target);
    if (back.lengthSq() < 1e-6) back.set(1, 0.7, 1);
    state.controls.target.copy(target);
    state.camera.position.copy(target).add(back.normalize().multiplyScalar(distance));
    state.controls.update();
  }

  cameraPose(): WorldCameraPose | undefined {
    const state = this.editState;
    if (!state) return undefined;
    const round = (v: THREE.Vector3) => [v.x, v.y, v.z] as [number, number, number];
    return { position: round(state.camera.position), target: round(state.controls.target), fov: state.camera.fov };
  }

  setCameraPose(pose: Partial<WorldCameraPose>) {
    const state = this.editState;
    if (!state) return;
    const finite = (v?: number[]) => v && v.length === 3 && v.every(Number.isFinite);
    if (finite(pose.position)) state.camera.position.set(...pose.position!);
    if (finite(pose.target)) state.controls.target.set(...pose.target!);
    if (pose.fov !== undefined && Number.isFinite(pose.fov)) { state.camera.fov = Math.max(5, Math.min(120, pose.fov)); state.camera.updateProjectionMatrix(); }
    state.camera.lookAt(state.controls.target);
    if (state.controls.enabled) state.controls.update();
  }

  lockCamera(locked: boolean) { if (this.editState) this.editState.controls.enabled = !locked; }

  onClick(listener: (hit: WorldHit | undefined, event: PointerEvent) => void) { this.clickListeners.add(listener); return () => { this.clickListeners.delete(listener); }; }
  onMap(listener: (map: WorldMapInfo) => void) {
    this.mapListeners.add(listener);
    if (this.loaded && this.host && this.loaded.generation === this.host.generation()) queueMicrotask(() => { if (this.mapListeners.has(listener) && this.loaded) listener({ pack: this.loaded.pack }); });
    return () => { this.mapListeners.delete(listener); };
  }

  private gizmoMoved(done: boolean) {
    const object = this.attachedObject;
    if (!object) return;
    this.pivot.updateMatrix();
    object.setPose(matrixToPose(this.pivot.matrix), !done);
    for (const listener of [...this.changeListeners]) try { listener(object, done); } catch (error) { console.error('World mod gizmo listener:', error); }
  }

  /** Keep the handles on the object when something else (numbers, a hit) moves it. */
  syncGizmo(object: Placed) {
    if (this.attachedObject !== object || this.transform?.dragging) return;
    object.object3d.matrix.decompose(this.pivot.position, this.pivot.quaternion, this.pivot.scale);
    this.pivot.scale.set(1, 1, 1); this.pivot.updateMatrixWorld(true);
  }

  private gizmoDetach() { this.transform?.detach(); this.attachedObject = undefined; }

  readonly gizmo: WorldGizmo = {
    attach: object => {
      if (!(object instanceof Placed) || object.removed) throw new Error('Not a placed object');
      this.attachedObject = object; this.syncGizmo(object);
      if (this.transform) this.transform.attach(this.pivot);
    },
    detach: () => this.gizmoDetach(),
    get attached() { return worldMods.attachedObject; },
    setMode: mode => { this.gizmoMode = mode; this.transform?.setMode(mode); },
    setSpace: space => { this.gizmoSpace = space; this.transform?.setSpace(space); },
    setSnap: (move, turn) => {
      this.snap = [move || undefined, turn || undefined];
      this.transform?.setTranslationSnap(move || null); this.transform?.setRotationSnap(turn ? toRadians(turn) : null);
    },
    onChange: listener => { this.changeListeners.add(listener); return () => { this.changeListeners.delete(listener); }; },
  };

  /** The `world` of one mod: its own objects; the camera, gizmo and map are shared. */
  forMod(owner: string): ModWorld {
    const world = this;
    return {
      map: () => world.loaded ? { pack: world.loaded.pack } : undefined,
      onMap: listener => world.onMap(listener),
      catalog: () => world.catalog(),
      animations: item => world.animations(item),
      spawn: (item, options) => world.spawn(item, options, owner),
      objects: () => world.objects(owner),
      groundHeight: (x, z, fromY) => world.groundHeight(x, z, fromY),
      raycast: (x, y) => world.raycast(x, y),
      viewTarget: distance => world.viewTarget(distance),
      setEditing: enabled => world.setEditing(enabled),
      get editing() { return world.editing; },
      onClick: listener => world.onClick(listener),
      focus: (point, distance) => world.focus(point, distance),
      gizmo: world.gizmo,
      cameraPose: () => world.cameraPose(),
      setCameraPose: pose => world.setCameraPose(pose),
      lockCamera: locked => world.lockCamera(locked),
      timeOfDay: () => world.host?.timeOfDay() ?? 12 * 3600,
      previewTimeOfDay: seconds => world.host?.previewTimeOfDay(seconds === undefined || !Number.isFinite(seconds) ? undefined : ((seconds % 86400) + 86400) % 86400),
    };
  }
}

class Placed implements WorldObject {
  /** A group holding the object's model; for a car, the car's own model, which its physics moves. */
  readonly object3d: THREE.Object3D;
  private parked?: ParkedCar;
  /** @internal the NPC's person, stepped by WorldMods.update */
  readonly npcBody?: WorldNpc;
  readonly npc?: WorldNpcControls;
  readonly car?: WorldCarControls;
  physics: boolean;
  collision: boolean;
  removed = false;
  private removers: (() => void)[] = [];
  /** Pose of the object when its physics prop was made; a hit moves it by a delta from here. */
  private propOrigin?: THREE.Matrix4;

  constructor(readonly id: number, readonly item: WorldCatalogItem, private blueprint: Blueprint, private map: LoadedMap,
    readonly owner: string, options: WorldSpawnOptions, private world: WorldMods, parkedCars: ParkedCars) {
    this.physics = options.physics ?? blueprint.movable;
    this.collision = options.collision ?? true;
    const start = poseToMatrix({ position: options.position ?? [0, 0, 0], rotation: options.rotation ?? [0, 0, 0] });
    if (blueprint.car) {
      this.parked = parkedCars.add(blueprint.car, map.terrain, map.collision, start, this.physics);
      this.object3d = this.parked.group;
      this.parked.onMove = () => this.world.syncGizmo(this);
      const parked = this.parked;
      this.car = {
        drive: input => parked.drive(input ?? undefined),
        get driving() { return parked.driving; },
        state: () => parked.state(),
        replay: state => parked.replay(state ?? undefined),
        get replaying() { return parked.replaying; },
      };
    } else if (blueprint.npc) {
      const npc = blueprint.npc, world2 = world;
      this.npcBody = npc;
      this.object3d = npc.root;
      this.npc = {
        animation: () => npc.animation(),
        setAnimation: state => npc.setAnimation(state),
        animations: () => world2.animations(item),
        get ragdoll() { return npc.ragdoll; },
        setRagdoll: enabled => { npc.ragdoll = enabled; if (!enabled) npc.reset(); },
        get fallen() { return npc.fallen; },
        standUp: () => npc.reset(),
      };
    } else this.object3d = new THREE.Group();
    this.object3d.name = `World ${item.kind} ${item.name} #${id}`;
    this.object3d.matrixAutoUpdate = false;
    this.object3d.userData.worldObject = this;
    for (const part of blueprint.parts) {
      const copy = part.group.clone(true);
      copy.matrixAutoUpdate = false; copy.matrix.copy(part.matrix);
      copy.traverse(node => { node.userData.worldObject = undefined; });
      this.object3d.add(copy);
    }
    this.object3d.matrix.copy(start);
    if (options.onGround) this.dropToGround(); else this.commit();
  }

  get visible() { return this.object3d.visible; }
  get asleep() { return !!this.parked?.asleep; }

  pose(): WorldPose { return matrixToPose(this.object3d.matrix); }

  setPose(next: Partial<WorldPose>, live = false) {
    if (this.removed) return;
    const pose = { ...this.pose(), ...next };
    this.object3d.matrix.copy(poseToMatrix(pose));
    this.object3d.matrixWorldNeedsUpdate = true;
    // A car follows even while dragging, or its physics would put it back.
    if (!live) this.commit(); else this.parked?.setFrame(this.object3d.matrix.clone());
    this.world.syncGizmo(this);
  }

  setPhysics(enabled: boolean) { if (this.physics !== enabled) { this.physics = enabled; this.commit(); } }
  setCollision(enabled: boolean) { if (this.collision !== enabled) { this.collision = enabled; this.commit(); } }
  setVisible(visible: boolean) { this.object3d.visible = visible; this.commit(); }

  settle() { this.dropToGround(); this.world.syncGizmo(this); }

  private dropToGround() {
    const frame = this.object3d.matrix, center = this.blueprint.picture.getCenter(new THREE.Vector3()).applyMatrix4(frame);
    const bottom = new THREE.Box3().copy(this.blueprint.picture).applyMatrix4(frame).min.y;
    const ground = this.map.terrain.sample(center.x, center.z, Math.max(center.y, bottom) + 30);
    if (ground) frame.elements[13] += ground.height - bottom;
    this.object3d.matrixWorldNeedsUpdate = true;
    this.commit();
  }

  bounds() { return this.blueprint.picture.clone().applyMatrix4(this.object3d.matrix); }
  localBounds() { return this.blueprint.picture.clone(); }

  /** Rebuild collision (and the physics body) for the current pose. */
  private commit() {
    for (const remove of this.removers.splice(0)) remove();
    this.propOrigin = undefined;
    if (this.npcBody) { if (this.object3d.visible) this.npcBody.reset(); return; }
    if (this.parked) {
      // A whole car: put its body where the picture is; physics decides when it moves.
      this.parked.setEnabled(this.object3d.visible && !this.removed);
      this.parked.setFrame(this.object3d.matrix.clone());
      this.parked.setAwake(this.physics, this.physics);
      return;
    }
    if (this.removed || !this.object3d.visible) return;
    const frame = this.object3d.matrix.clone();
    if (this.physics && this.map.props) {
      const origin = settleMapPropFrame(frame, this.blueprint.body, this.map.terrain);
      this.object3d.matrix.copy(origin); this.propOrigin = origin.clone();
      const prop = this.map.props.add(origin, this.blueprint.body, this.blueprint.mass, delta => {
        if (!this.propOrigin) return;
        this.object3d.matrix.multiplyMatrices(delta, this.propOrigin);
        this.object3d.matrixWorldNeedsUpdate = true;
        this.world.syncGizmo(this);
      });
      this.removers.push(() => prop.dispose());
    } else if (this.collision) {
      for (const box of this.blueprint.boxes) this.removers.push(this.map.collision.addBox(frame.clone().multiply(box.matrix), box.half));
    }
  }

  remove() {
    if (this.removed) return;
    this.removed = true;
    for (const remove of this.removers.splice(0)) remove();
    this.parked?.dispose();
    this.npcBody?.dispose();
    this.object3d.removeFromParent();
    this.world.forget(this);
  }
}

export const worldMods = new WorldMods();
