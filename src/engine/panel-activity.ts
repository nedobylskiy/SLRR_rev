import { Box3, Matrix3, Matrix4, Vector3 } from 'three';
import { DeformablePanel, PANEL_GROUND_CLEARANCE, type Triple } from './deformable-panel';
import { RigidBody3D } from './rigid-body-3d';

/** Brief body-shock wake: settle time before judging, then consecutive quiet time needed to sleep. */
export const BRIEF_CHECK_S = 0.05, BRIEF_QUIET_S = 0.05;

/** A rigid, dent-preserving shape between impacts; XPBD wakes for contacts and attachment loads. */
export class PanelActivity {
  deforming = false;
  private quietTicks = 0;
  private activeTicks = 0;
  private impulseVersion = 0;
  readonly frame = new Matrix4();
  freeBody?: RigidBody3D;
  resting = false;
  sleepReason: 'minimum_active_time'|'internal_motion'|'mount_load'|'quiet_window'|'sleeping' = 'sleeping';
  internalSpeed = 0;
  threatReason: 'ground'|'obstacle' = 'ground';
  private restTicks = 0;
  /**
   * Woken only by the carrier body's acceleration, not by a touch on this panel. Most such wakes (a kerb, a
   * steering flick) strain nothing, and the full impact windows made each one cost every panel 0.7 s of
   * solving. A brief panel sleeps after a short check unless it actually moves or loads its mounts.
   */
  private brief = false;
  constructor(readonly panel: DeformablePanel) {}
  reset(frame: Matrix4) { this.frame.copy(frame); this.deforming = false; this.quietTicks = this.activeTicks = this.restTicks = 0; this.resting = false; this.freeBody = undefined; this.impulseVersion = this.panel.impulseVersion; }
  get forced() { return this.impulseVersion !== this.panel.impulseVersion; }
  wake(brief = false) { this.deforming = true; this.brief = brief; this.activeTicks = this.quietTicks = this.restTicks = 0; this.resting = false; this.freeBody = undefined; }
  /** A supported, still rigid fragment needs no repeated gravity/contact solve. */
  rest(dt: number, supported: boolean) {
    const body = this.freeBody;
    this.restTicks = supported && body && body.velocity.lengthSq() < 0.0025 && body.omega.lengthSq() < 0.01 ? this.restTicks + 1 : 0;
    this.resting = this.restTicks * dt >= 0.5;
    if (this.resting && body) { body.velocity.set(0, 0, 0); body.setAngularVelocity(new Vector3()); }
  }
  /** Conservative swept cage bounds, used only to wake the exact node/contact solver. */
  threatened(nextFrame: Matrix4, obstacle: Box3, groundMayReach?: (bounds: Box3) => boolean) {
    const delta = nextFrame.clone().multiply(this.frame.clone().invert()), box = new Box3(), point = new Vector3(), p = this.panel.positions;
    for (let i = 0; i < p.length; i += 3) {
      point.fromArray(p, i); box.expandByPoint(point); box.expandByPoint(point.applyMatrix4(delta));
    }
    if (box.intersectsBox(obstacle)) {this.threatReason='obstacle';return true;}
    if (groundMayReach && !groundMayReach(box)) return false;
    // Solver contacts settle at +15 mm. A +25 mm wake shell immediately woke
    // those same quiet nodes again. Allow 1 mm of resting jitter, then wake on
    // new penetration; impulses, shocks and obstacle tests remain independent.
    for (let i = 0; i < p.length; i += 3) {
      point.fromArray(p, i).applyMatrix4(delta);
      // A cage node standing off the real surface (contactGap) meets the road only with its metal.
      const gap = this.panel.contactGap(i / 3);
      if (Math.min(p[i + 1], point.y) < this.panel.groundHeight(point.x, point.z, p[i + 1] + gap) + PANEL_GROUND_CLEARANCE - gap - 0.001) {this.threatReason='ground';return true;}
    }
    return false;
  }
  carry(dt: number, frame: Matrix4, body: RigidBody3D) {
    const delta = frame.clone().multiply(this.frame.clone().invert());
    this.panel.advanceRigid(dt, delta.elements, body.velocity.toArray() as Triple, body.omega.toArray() as Triple, body.position.toArray() as Triple);
    this.frame.copy(frame);
  }
  /** Fit motion to all nodes, separating rigid spin from internal vibration. */
  motion() {
    const p = this.panel.positions, v = this.panel.velocities, count = p.length / 3, center = new Vector3(), velocity = new Vector3(), point = new Vector3(), relative = new Vector3(), angular = new Vector3();
    for (let i = 0; i < p.length; i += 3) { center.add(point.fromArray(p, i)); velocity.add(point.fromArray(v, i)); }
    center.multiplyScalar(1 / count); velocity.multiplyScalar(1 / count);
    let xx = 0, yy = 0, zz = 0, xy = 0, xz = 0, yz = 0;
    for (let i = 0; i < p.length; i += 3) {
      point.fromArray(p, i).sub(center); relative.fromArray(v, i).sub(velocity); angular.add(new Vector3().crossVectors(point, relative));
      xx += point.y * point.y + point.z * point.z; yy += point.x * point.x + point.z * point.z; zz += point.x * point.x + point.y * point.y;
      xy -= point.x * point.y; xz -= point.x * point.z; yz -= point.y * point.z;
    }
    const inertia = new Matrix3().set(xx, xy, xz, xy, yy, yz, xz, yz, zz);
    const omega = angular.applyMatrix3(inertia.invert());
    let internal = 0;
    for (let i = 0; i < p.length; i += 3) {
      point.fromArray(p, i).sub(center); relative.crossVectors(omega, point).add(velocity);
      relative.x -= v[i]; relative.y -= v[i + 1]; relative.z -= v[i + 2]; internal += relative.lengthSq();
    }
    return { center, velocity, omega, internalSpeed: Math.sqrt(internal / count) };
  }
  /** Freeze the current dented shape and retain only its fitted rigid motion. */
  makeRigid(frame:Matrix4) {
    const motion=this.motion(),inverse=frame.clone().invert(),bounds=new Box3(),point=new Vector3();
    for(let i=0;i<this.panel.positions.length;i+=3)bounds.expandByPoint(point.fromArray(this.panel.positions,i).applyMatrix4(inverse));
    const body=new RigidBody3D(this.panel.options.mass,bounds,motion.center.clone().applyMatrix4(inverse));
    body.setFrame(frame);body.velocity.copy(motion.velocity);body.setAngularVelocity(motion.omega);
    this.freeBody=body;this.frame.copy(frame);this.deforming=false;this.resting=false;this.restTicks=0;
    this.impulseVersion=this.panel.impulseVersion;this.sleepReason='sleeping';
  }
  settle(dt: number, frame: Matrix4, attached: boolean) {
    if(!attached){this.makeRigid(frame);return;}
    // A direct hit during the brief check is an impact on this panel: give it the full windows.
    if (this.brief && (this.forced || this.panel.collisionImpact)) this.brief = false;
    this.impulseVersion = this.panel.impulseVersion;
    this.frame.copy(frame); this.activeTicks++;
    const overloaded = this.panel.mounts.some(m => !m.broken && m.force > this.panel.mountStrength * 0.5);
    if (this.brief) {
      const motion = this.motion();
      if (overloaded || motion.internalSpeed >= 0.3) this.brief = false;
      else {
        this.internalSpeed = motion.internalSpeed;
        if (this.activeTicks * dt < BRIEF_CHECK_S) { this.sleepReason = 'minimum_active_time'; return; }
        this.quietTicks = motion.internalSpeed < 0.03 ? this.quietTicks + 1 : 0;
        if (this.quietTicks * dt < BRIEF_QUIET_S) { this.sleepReason = motion.internalSpeed < 0.03 ? 'quiet_window' : 'internal_motion'; return; }
        this.deforming = false; this.brief = false; this.sleepReason = 'sleeping'; return;
      }
    }
    if (this.activeTicks * dt < (attached ? 0.5 : 0.25)) { this.sleepReason='minimum_active_time';this.internalSpeed=0; return; }
    const motion = this.motion();
    this.internalSpeed=motion.internalSpeed;
    this.sleepReason=overloaded?'mount_load':motion.internalSpeed >= (attached ? 0.03 : 0.12)?'internal_motion':'quiet_window';
    // Brief small vibrations spend quiet credit instead of restarting the full
    // window. A real impact or overloaded mount still clears it immediately.
    this.quietTicks = overloaded || motion.internalSpeed >= 0.3 ? 0
      : motion.internalSpeed < 0.03 ? this.quietTicks + 1 : Math.max(0,this.quietTicks-2);
    if (this.quietTicks * dt < 0.2) return;
    this.deforming = false;
    this.sleepReason='sleeping';
  }
}
