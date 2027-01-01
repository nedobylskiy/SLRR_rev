import * as THREE from 'three';
import type { CfgWheel } from '../formats/cfg';
import type { MapCollision } from '../engine/map-collision';
import type { RigidBody3D } from '../engine/rigid-body-3d';
import type { Terrain } from '../engine/suspension-3d';
import { TrafficVehicle } from '../engine/traffic-vehicle';
import { vehiclePairContact } from '../engine/vehicle-pair-test';
import { TrafficDamageView } from './traffic-damage-view';

/** The player's car as far as a parked car is concerned (Vehicle3D fits). */
export interface ParkedCarPeer {
  readonly body: RigidBody3D;
  vehicleContact(impulse: THREE.Vector3, point: THREE.Vector3, otherBounds: THREE.Box3, closing: number): void;
}

/** What a car is built from: the traffic template (model with named wheel mounts, body box, mass, wheels). */
export interface ParkedCarTemplate { group: THREE.Group; bounds: THREE.Box3; mass: number; wheels: readonly CfgWheel[] }

/** What a driver does with a placed car: throttle -1 (reverse) … 1, steer -1 (left) … 1, brake 0 … 1. */
export interface ParkedCarInput { throttle: number; steer: number; brake?: number }

/** Everything that shows where a car is and how its wheels stand: enough to play a recorded drive back. */
export interface ParkedCarState {
  /** Body frame (column-major 4×4, like THREE.Matrix4.elements). */
  frame: number[];
  /** Per wheel: spin (radians), steer (radians), spring length (metres). */
  wheels: [number, number, number][];
}

/** A whole car standing in the world: traffic physics (body, four sprung wheels, crush), no driver. */
export interface ParkedCar {
  /** The car's model; its matrix is the body frame. */
  readonly group: THREE.Group;
  readonly body: RigidBody3D;
  /** Sleeping: costs nothing and stands still until something hits it. */
  readonly asleep: boolean;
  /** Put the car somewhere and stop it (an editor move). */
  setFrame(frame: THREE.Matrix4): void;
  /** `keepAwake` simulates it all the time; otherwise it falls asleep again once it stands still. */
  setAwake(awake: boolean, keepAwake?: boolean): void;
  /** Off: no physics, no contacts (a hidden car). */
  setEnabled(enabled: boolean): void;
  /** Drive it (keeps it awake); undefined lets go, and it parks with the handbrake where it stops. */
  drive(input: ParkedCarInput | undefined): void;
  readonly driving: boolean;
  /** Where it is and how its wheels stand, for recording. */
  state(): ParkedCarState;
  /** Show a recorded state without physics (a replay); undefined hands the car back to physics, asleep where it is. */
  replay(state: ParkedCarState | undefined): void;
  readonly replaying: boolean;
  /** Called whenever physics moved the car. */
  onMove?: (frame: THREE.Matrix4) => void;
  dispose(): void;
}

const STEP = 1 / 120;
const clamp = (value: number, min: number, max: number) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : 0;
/** A parked car holds its handbrake: pushed, it slides and tips rather than rolling away. */
const PARKED = { throttle: 0, steer: 0, brake: true, brakeAxis: 0.6 };

interface Entry extends ParkedCar {
  vehicle: TrafficVehicle;
  damage: TrafficDamageView;
  wheels: { mount: THREE.Object3D; rotor: THREE.Object3D }[];
  enabled: boolean;
  keepAwake: boolean;
  quiet: number;
  sleeping: boolean;
  input?: ParkedCarInput;
  replayed: boolean;
}

/** Placed cars of engine mods (src/render/world-mods.ts). The viewer steps them and feeds the player's contacts. */
export class ParkedCars {
  private cars = new Set<Entry>();
  private accumulator = 0;

  add(template: ParkedCarTemplate, terrain: Terrain, collision: MapCollision | undefined, frame: THREE.Matrix4, awake = false): ParkedCar {
    const group = template.group.clone(true);
    group.matrixAutoUpdate = false;
    const vehicle = new TrafficVehicle(template.bounds.clone(), template.mass, template.wheels, terrain, collision);
    // Contacts with the ground through the body corners as well as the wheels: a pushed car can tip over.
    vehicle.setMode('impact');
    const wheels = template.wheels.map((_, i) => {
      const mount = group.getObjectByName(`Traffic wheel ${i}`);
      return mount ? { mount, rotor: mount.children[0] ?? mount } : undefined;
    }).filter((wheel): wheel is { mount: THREE.Object3D; rotor: THREE.Object3D } => !!wheel);
    const cars = this.cars;
    const entry: Entry = {
      group, body: vehicle.body, vehicle, damage: new TrafficDamageView(group, vehicle.crush), wheels,
      enabled: true, keepAwake: awake, quiet: 0, sleeping: !awake, replayed: false,
      get asleep() { return entry.sleeping; },
      get driving() { return !!entry.input; },
      get replaying() { return entry.replayed; },
      drive: input => {
        entry.input = input && { throttle: clamp(input.throttle, -1, 1), steer: clamp(input.steer, -1, 1), brake: clamp(input.brake ?? 0, 0, 1) };
        if (entry.input) { entry.replayed = false; entry.sleeping = false; entry.quiet = 0; }
      },
      state: () => ({ frame: [...vehicle.body.matrix().elements], wheels: vehicle.wheels.map(wheel => [wheel.spin, wheel.steer, wheel.length]) }),
      replay: state => {
        if (!state) { if (entry.replayed) { entry.replayed = false; entry.sleeping = !entry.keepAwake; entry.quiet = 0; } return; }
        entry.replayed = true; entry.input = undefined; entry.sleeping = true;
        vehicle.body.setFrame(new THREE.Matrix4().fromArray(state.frame));
        vehicle.body.velocity.setScalar(0); vehicle.body.momentum.setScalar(0); vehicle.body.omega.setScalar(0);
        state.wheels.forEach(([spin, steer, length], i) => {
          const wheel = vehicle.wheels[i];
          if (!wheel) return;
          wheel.spin = spin; wheel.steer = steer; wheel.length = length;
          wheel.center.copy(wheel.mount).add(new THREE.Vector3(0, -length, 0));
        });
        this.publish(entry, false);
      },
      setFrame: next => {
        vehicle.body.setFrame(next);
        vehicle.body.velocity.setScalar(0); vehicle.body.momentum.setScalar(0); vehicle.body.omega.setScalar(0);
        entry.quiet = 0;
        this.publish(entry, false);
      },
      setAwake: (next, keep = next) => { entry.keepAwake = keep; entry.sleeping = !next; entry.quiet = 0; },
      setEnabled: next => { entry.enabled = next; group.visible = next; },
      dispose: () => { cars.delete(entry); entry.damage.dispose(); group.removeFromParent(); },
    };
    entry.setFrame(frame);
    cars.add(entry);
    return entry;
  }

  get count() { return this.cars.size; }
  /** Bodies of the cars in the world (not hidden ones). */
  bodies() { return [...this.cars].filter(car => car.enabled).map(car => car.body); }
  get awake() { let n = 0; for (const car of this.cars) if (car.enabled && !car.sleeping) n++; return n; }

  /**
   * The player against every placed car, on each player physics tick like traffic. A hit wakes a
   * sleeping car: the same impulse the player gets back pushes and dents it.
   */
  contacts(peer: ParkedCarPeer | undefined) {
    if (!peer) return;
    for (const car of this.cars) if (car.enabled && !car.replayed) this.collide(peer.body, car, peer);
  }

  private collide(other: RigidBody3D, car: Entry, peer?: ParkedCarPeer, otherCar?: Entry) {
    const hit = vehiclePairContact(other, car.body);
    if (!hit) return;
    if (hit.impulse.lengthSq() > 1) {
      car.sleeping = false; car.quiet = 0;
      if (otherCar) { otherCar.sleeping = false; otherCar.quiet = 0; otherCar.vehicle.impact(hit.impulse, hit.point, hit.closing); }
      peer?.vehicleContact(hit.impulse, hit.point, car.body.bounds.clone().applyMatrix4(car.body.matrix()), hit.closing);
      car.vehicle.impact(hit.impulse.clone().negate(), hit.point, hit.closing);
    }
    // Push the pair apart by mass, like traffic.
    const total = 1 / other.mass + 1 / car.body.mass, correction = Math.min(0.15, Math.max(0, hit.depth - 0.002) * 0.6);
    if (peer || otherCar) other.position.addScaledVector(hit.normal, correction / other.mass / total);
    car.body.position.addScaledVector(hit.normal, -correction / car.body.mass / total);
  }

  update(dt: number) {
    const awake = [...this.cars].filter(car => car.enabled && !car.sleeping && !car.replayed);
    if (!awake.length) { this.accumulator = 0; return; }
    this.accumulator = Math.min(0.1, this.accumulator + Math.max(0, dt));
    while (this.accumulator >= STEP) {
      this.accumulator -= STEP;
      for (const car of awake) car.vehicle.step(STEP, car.input ? { throttle: car.input.throttle, steer: car.input.steer, brake: (car.input.brake ?? 0) > 0.2, brakeAxis: car.input.brake ?? 0 } : PARKED);
      // Placed cars push each other (and wake the one they hit).
      for (const car of awake) for (const other of this.cars) if (other !== car && other.enabled && !other.replayed && (other.sleeping || awake.indexOf(other) > awake.indexOf(car))) this.collide(car.body, other, undefined, car);
      for (const car of awake) {
        const still = car.body.velocity.lengthSq() < 0.02 && car.body.omega.lengthSq() < 0.02;
        car.quiet = still ? car.quiet + STEP : 0;
        if (!car.keepAwake && !car.input && car.quiet > 1.5) { car.sleeping = true; car.body.velocity.setScalar(0); car.body.momentum.setScalar(0); car.body.omega.setScalar(0); }
      }
    }
    for (const car of awake) this.publish(car, true);
  }

  private publish(car: Entry, moved: boolean) {
    car.group.matrix.copy(car.body.matrix()); car.group.matrixWorldNeedsUpdate = true;
    car.vehicle.wheels.forEach((wheel, i) => {
      const view = car.wheels[i];
      if (!view) return;
      view.mount.matrix.setPosition(wheel.center); view.mount.matrixWorldNeedsUpdate = true;
      view.rotor.rotation.set(-wheel.spin * (view.mount.userData.spinSign ?? 1), wheel.steer, 0, 'YXZ');
    });
    car.damage.update();
    if (moved) car.onMove?.(car.group.matrix);
  }

  dispose() { for (const car of [...this.cars]) car.dispose(); this.accumulator = 0; }
}
