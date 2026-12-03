import * as THREE from 'three';
import type { Assets } from '../assets';
import type { RigidBody3D } from '../engine/rigid-body-3d';
import { PEDESTRIAN_CAR_REACTION, pedestrianCarContact, ragdollCar } from '../engine/pedestrian-contact';
import type { MapTerrain } from '../engine/map-terrain';
import type { CharacterCatalog } from './character-catalog';
import { skeletonCompatibility } from './character-catalog';
import type { SkinnedCharacter } from './skinned-character';

/** An animation an NPC can play: from humans.rpk, with a skeleton that fits the model. */
export interface NpcAnimationInfo { readonly id: number; readonly name: string; readonly own: boolean }

/** What an NPC does: an animation (or none, the rest pose), how fast, from where, playing or held. */
export interface NpcAnimationState {
  /** humans.rpk animation id; null stands in the rest pose. */
  id: number | null;
  /** 1 is the original speed; 0.5 half, 2 double. */
  speed: number;
  /** Seconds into the animation. Held there while `playing` is false: a fixed pose. */
  time: number;
  playing: boolean;
  loop: boolean;
}

export const DEFAULT_NPC_ANIMATION: NpcAnimationState = { id: null, speed: 1, time: 0, playing: true, loop: true };

/** Animations whose skeleton fits a model: its own family first (gambler_walk for gambler_w), then the rest. */
export function npcAnimations(catalog: CharacterCatalog, modelId: number): NpcAnimationInfo[] {
  const model = catalog.models.find(candidate => candidate.id === modelId);
  if (!model) return [];
  const base = model.family.replace(/_(w|jit)$/, '').split('/').at(-1)!.replace(/_(walk|jitter)$/, '');
  return catalog.animations.filter(animation => !skeletonCompatibility(model.bones, animation.bones))
    .map(animation => ({ id: animation.id, name: animation.name, own: animation.name.toLowerCase().startsWith(`${base}_`) }))
    .sort((a, b) => Number(b.own) - Number(a.own) || a.name.localeCompare(b.name));
}

/**
 * One placed person: a skinned character of humans.rpk standing in a group. It plays an animation
 * (or holds one frame), and a car that hits it knocks it over as a ragdoll, like walking pedestrians.
 */
export class WorldNpc {
  readonly root = new THREE.Group();
  readonly height: number;
  /** Bounds of the standing character in the group's space (feet at y 0). */
  readonly bounds: THREE.Box3;
  private state: NpcAnimationState = { ...DEFAULT_NPC_ANIMATION };
  private name = '';
  private duration = 0;
  private request = 0;
  private lastTime?: number;
  private previousCars = new WeakMap<RigidBody3D, THREE.Matrix4>();
  private falling = false;
  /** Knocked over by cars. */
  ragdoll = true;

  constructor(readonly character: SkinnedCharacter, private assets: Assets, private terrain?: MapTerrain) {
    const rest = new THREE.Box3().setFromObject(character.root);
    character.root.position.y = -rest.min.y;
    character.refresh();
    this.height = rest.getSize(new THREE.Vector3()).y;
    this.bounds = new THREE.Box3().setFromObject(character.root);
    // Moving limbs leave the rest bounds: draw the character even when only an arm is in view.
    for (const mesh of character.meshes) { mesh.computeBoundingSphere(); if (mesh.boundingSphere) mesh.boundingSphere.radius += 0.7; }
    this.root.add(character.root);
  }

  get fallen() { return this.character.isRagdoll || this.falling; }

  animation() { return { ...this.state, name: this.name, duration: this.duration, time: this.state.id === null ? 0 : this.character.playbackTime }; }

  async setAnimation(next: Partial<NpcAnimationState>) {
    const request = ++this.request, previous = this.state;
    const state: NpcAnimationState = { ...previous, ...next };
    state.speed = Number.isFinite(state.speed) ? Math.max(0, Math.min(10, state.speed)) : 1;
    state.time = Number.isFinite(state.time) ? Math.max(0, state.time) : 0;
    this.character.stopRagdoll(); this.falling = false;
    if (state.id !== previous.id || !this.name && state.id !== null) {
      if (state.id === null) {
        // The rest pose: setPose with no turn stops every animation.
        this.character.setPose(this.character.bone, this.character.axis, 0);
        this.name = ''; this.duration = 0;
      } else {
        const { clip } = await this.character.loadOriginalClip(this.assets, state.id);
        if (request !== this.request) return;
        this.character.playClip(clip, state.playing, state.loop);
        this.name = clip.name; this.duration = clip.duration;
      }
    }
    this.state = state;
    if (state.id === null) return;
    this.character.setPlaybackLoop(state.loop);
    this.character.setPlaybackSpeed(state.speed);
    // A new time (or a held pose) jumps there; otherwise playback carries on where it is.
    if (next.time !== undefined || next.id !== undefined || !state.playing) this.character.seek(Math.min(state.time, this.duration));
    this.character.setPlaybackPlaying(state.playing);
    this.lastTime = undefined;
  }

  /** Stand up again where the editor put it (after a fall). */
  reset() {
    if (!this.fallen) return;
    this.request++;
    this.character.stopRagdoll(); this.falling = false;
    const state = this.state;
    this.state = { ...state, id: null };
    this.name = '';
    void this.setAnimation(state);
  }

  /** One frame: play the animation, or fall and tumble after a hit. */
  update(now: number, cars: readonly RigidBody3D[], timeScale = 1) {
    const dt = this.lastTime === undefined ? 0 : Math.max(0, Math.min(0.1, (now - this.lastTime) / 1000 * Math.max(0, timeScale)));
    this.lastTime = now;
    if (!this.root.visible) return;
    if (this.character.isRagdoll) {
      this.character.setRagdollVehicles(cars.map(ragdollCar), dt);
      this.character.update(now, false);
      return;
    }
    if (timeScale <= 0) this.character.pauseSimulation(now); else this.character.update(now, false);
    if (!this.ragdoll || this.falling || !cars.length) { for (const car of cars) this.previousCars.set(car, car.matrix()); return; }
    this.root.updateWorldMatrix(true, false);
    const feet = new THREE.Vector3().setFromMatrixPosition(this.root.matrixWorld);
    for (const car of cars) {
      const matrix = car.matrix(), range = car.bounds.getSize(new THREE.Vector3()).length() * 0.5 + this.height + car.velocity.length() * dt + 2;
      const previous = this.previousCars.get(car) ?? matrix.clone();
      this.previousCars.set(car, matrix);
      if (car.position.distanceToSquared(feet) > range * range) continue;
      // A teleported or reset car must not sweep through everything between its old and new place.
      if (new THREE.Vector3().setFromMatrixPosition(previous).distanceTo(car.position) > car.velocity.length() * dt * 2 + 2) previous.copy(matrix);
      const hit = pedestrianCarContact(feet, this.height, 0.25, new THREE.Vector3(), car, previous);
      if (!hit) continue;
      this.falling = true;
      this.character.setPlaybackPlaying(false);
      this.root.updateWorldMatrix(true, true);
      this.character.setRagdollFloor(-this.character.root.position.y);
      const terrain = this.terrain;
      void this.character.startRagdoll({ velocity: new THREE.Vector3(), impulse: hit.impulse, point: hit.point,
        ground: terrain ? point => terrain.height(point.x, point.z, point.y + 1) : undefined }).then(() => {
        if (this.character.isRagdoll) car.impulse(hit.impulse.clone().multiplyScalar(-PEDESTRIAN_CAR_REACTION), hit.point);
        this.falling = false;
      }).catch(error => { this.falling = false; console.error('NPC ragdoll:', error); });
      break;
    }
  }

  dispose() { this.request++; this.character.dispose(); this.root.removeFromParent(); }
}
