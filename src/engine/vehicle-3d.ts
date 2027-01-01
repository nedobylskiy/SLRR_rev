import { applyAssemblyDamage, damageParts, validateVehicleDamage, type VehicleDamageState } from './vehicle-damage';
import { MAX_SPARK_CUES, SPARK_SCRAPE_SPEED, sparkCue, type SparkCue } from './spark-cue';
const SPARK_GROUND_NORMAL = new Vector3(0, 1, 0);
/** How far (m) the coarse chassis box contact may be from real body metal and still spark. */
const SPARK_BODY_REACH = 0.6;
/** Hull vertices higher than this above the ground under the car's centre skip the ground test;
 * points along hull edges skip everything above HULL_EDGE_REACH. */
const HULL_GROUND_REACH = 0.8, HULL_EDGE_REACH = 0.35;
/** Lateral skin (m) of a hull point against map walls. */
const HULL_WALL_SKIN = 0.05;
/** How far above its query height MapTerrain still reports a surface (made for tyres on curbs). */
const TERRAIN_STEP_REACH = 0.5;
/** Body points and panel nodes take ground only up to this far above where they were last tick
 * (a fast landing still lands); anything higher is the side of a curb, met as a wall. */
const HULL_GROUND_STEP = 0.1;
const PANEL_GROUND_STEP = 0.05;
import {REFERENCE_PHYSICS_HZ,XPBD_ITERATIONS,COLLISION_GEOMETRY_HZ,DAMAGE_SAMPLE_HZ,physicsTickBudget} from './physics-timing';
import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import { CarCrashDemo } from './car-crash-demo';
import { RigidBody3D, boxContact, orientedBoxContact } from './rigid-body-3d';
import { Suspension3D, TestTerrain, type Terrain } from './suspension-3d';
import { DeformablePanel, PANEL_GROUND_CLEARANCE, type PanelBinding, type Triple } from './deformable-panel';
import { TriangleSurface, createContactProfile, type SurfaceRange } from './triangle-surface';
import type { EnginePart } from './world';
import type { DrivingInput } from './driving-demo';
import { PanelActivity } from './panel-activity';
import { DeformedFrame } from './deformed-frame';
import { slotMatrix } from './slot-frames';
import { FixedClock } from '../runtime/fixed-clock';
import { DriveTelemetry } from './drive-telemetry';
import type { MapCollision } from './map-collision';
import {PanelCollisionSkin,RigidCollisionSkin} from './panel-collision-skin';
import { evaluateHull, hullRecipe, type HullRecipe } from './hull-points';

interface ReleaseGuard { axis: 0 | 1 | 2; sign: number; minimum: Float64Array; frame: Matrix4; inverse: Matrix4; normal: Vector3 }
export interface SoftBodyPart { part: EnginePart; panel: DeformablePanel; activity: PanelActivity; center: Vector3; inverseBasis: Matrix4; root: boolean; guard?: ReleaseGuard; mountVersion?: number }
/** `points`: the part's own shape (local), for its ground contacts while installed: the corners of
 * its bounds stand far off a slanted windshield or a curved light and met the road on a roll. */
export interface RigidPart { part: EnginePart; body: RigidBody3D; previous: Matrix4; peakForce: number; points?: Vector3[] }
/** Most shape points an installed rigid part tests against the ground. */
const RIGID_CONTACT_POINTS = 96;
/** An installed rigid part flush with the body (glass at the roof line, a light in the bumper) is
 * carried by the body on the road: only this much deeper (m) is the part itself crushed. */
const RIGID_GROUND_SLACK = 0.03;
export interface PanelWork {
  part_id:number; cfg:string; nodes:number; beams:number; active_steps:number; rigid_steps:number;
  solve_ms:number; constraints_ms:number; contacts_ms:number; ground_ms:number; surfaces_ms:number; sleep_ms:number; loose_ms:number;
  geometry_ms:number; geometry_triangles:number; max_internal_speed:number; wakes:Record<string,number>; sleep:Record<string,number>;
}
interface Geometry { part: EnginePart; triangles: number[]; bindings?: PanelBinding[]; skin?:PanelCollisionSkin; rigidSkin?:RigidCollisionSkin; cache?:{start:number;count:number;connected:boolean;shape:number;local?:Matrix4} }
export const vehiclePartMass = (p: EnginePart) => {
  const type = p.parent?.definition.config.slots.find(s => s.id === p.parentSlot)?.type;
  const minimum = type !== undefined && type >= 101 && type <= 104 ? 14 : p.definition.mechanics ? ({ suspension: 12, spring: 3, shock: 3, brake: 8, sway: 4, engine: 4 }[p.definition.mechanics.kind]) : 0.1;
  return Math.max(minimum, p.definition.config.bodies.reduce((s, b) => s + b.mass, 0));
};
const mass = vehiclePartMass;
/** Installed vehicle mass comes from physical CFG bodies; surrogate loose-part masses are only a fallback. */
export const vehicleAssemblyMass = (parts: Iterable<EnginePart>) => {
  const installed = [...parts], physical = installed.reduce((sum, part) => sum + part.definition.config.bodies.reduce((bodySum, body) => bodySum + body.mass, 0), 0);
  return physical > 0 ? physical : installed.reduce((sum, part) => sum + vehiclePartMass(part), 0);
};
export const vehicleAssemblyCenter = (root: EnginePart) => {
  const parts = [...root.world.parts.values()], total = vehicleAssemblyMass(parts), center = new Vector3();
  const hasPhysicalMass = parts.some(part => part.definition.config.bodies.some(body => body.mass > 0));
  const inverse = root.matrix().invert();
  for (const part of parts) {
    const frame = inverse.clone().multiply(part.matrix());
    if (part.definition.config.bodies.length) for (const body of part.definition.config.bodies)
      center.addScaledVector(new Vector3(...body.position).applyMatrix4(frame), body.mass);
    else if (!hasPhysicalMass) center.addScaledVector(new Vector3().setFromMatrixPosition(frame), mass(part));
  }
  return center.multiplyScalar(1 / total);
};
export const DEFAULT_CHASSIS_CRUMPLE = 0.6;
// A modest increase in attachment failure load, independent of panel elasticity.
const PANEL_MOUNT_STRENGTH_SCALE = 1.1;
/** Wake reasons from the chassis' own motion; impacts, impulses and contacts keep full panel windows. */
const BODY_SHOCK_WAKES = new Set(['linear_acceleration', 'angular_acceleration', 'centrifugal_load']);
const boundsOf = (samples: ArrayLike<number>) => { const box = new Box3(); for (let i = 0; i < samples.length; i += 3) box.expandByPoint(new Vector3().fromArray(samples, i)); return box; };
const centerOf = (p: ArrayLike<number>) => { const out = new Vector3(); for (let i = 0; i < p.length; i += 3) out.add(new Vector3().fromArray(p, i)); return out.multiplyScalar(3 / p.length); };
// Attachment frames are reconstructed through matrix products/inverses. Ignore
// roundoff only; compare to the last generated frame so real motion accumulates.
const sameCollisionFrame=(a:Matrix4|undefined,b:Matrix4)=>!!a&&a.elements.every((value,i)=>Math.abs(value-b.elements[i])<=1e-10);
function basis(panel: DeformablePanel) {
  const p = panel.positions, point = (x: number, z: number) => new Vector3().fromArray(p, (z * panel.nx + x) * 3);
  const x = point(panel.nx - 1, 0).sub(point(0, 0)).normalize(), z = point(0, panel.nz - 1).sub(point(0, 0)).normalize(), y = new Vector3().crossVectors(z, x).normalize(); z.crossVectors(x, y).normalize(); return new Matrix4().makeBasis(x, y, z);
}

/** Full rigid chassis motion with ray suspension and separate deformable or rigid detachable parts. */
export class Vehicle3D extends CarCrashDemo {
  readonly physicsRegistration:{part:EnginePart;samples:number[];triangles:number[]}[]=[];
  physicsRecipe(){return {samples:this.physicsHoodSamples,tree:this.originalTree,triangles:this.triangleSource??[]};}
  readonly physicsHoodSamples:number[];
  readonly telemetry = new DriveTelemetry(this);
  get physicsDt() { return this.clock.dt; }
  get simulationTime(){return this.clock.tick*this.clock.dt;}
  get simulationPendingSeconds(){return this.clock.pendingSeconds;}
  get simulationTargetSeconds(){return this.clock.requestedSeconds;}
  get maxPhysicsSteps(){return this.clock.maxSteps;}
  replayInput?: (time:number)=>DrivingInput;
  beforeReplayTick?: (time:number)=>void;
  /** Capture the assembly before suspension travel/spin, so replay does not apply them twice. */
  assemblyLocal(part:EnginePart){
    const saved=this.originalTree.find(row=>row.part===part);
    return part!==this.root&&saved&&saved.parent===part.parent?saved.local.clone():part.local.clone();
  }
  /** Recorded body motion must also carry the world-space panel cages while the solver is paused. */
  syncRecordedPose(){
    for(const state of this.soft.values()){
      const frame=state.part.matrix();
      state.panel.setAnchorFrame(frame.elements);
      state.activity.carry(state.panel.clock.dt,frame,this.body);
    }
    for(const state of this.rigid.values())if(state.part.parent){
      const frame=state.part.matrix();state.body.setFrame(frame);state.previous.copy(frame);
      state.body.velocity.copy(this.body.pointVelocity(state.body.position));state.body.setAngularVelocity(this.body.omega);
    }
    const frame=this.root.matrix();this.bodySurface?.setFrames(frame,frame);
    this.lastVelocity.copy(this.body.velocity);this.lastOmega.copy(this.body.omega);
  }
  advanceVersion=0;
  /** Parked native cars retain collision hulls while their simulation is asleep. */
  sleeping=false;
  sleepWhenResting=false;
  private sleepQuietSeconds=0;
  wakePhysics(){this.sleeping=false;this.sleepQuietSeconds=0;}
  sleepPhysics(){this.sleeping=true;this.sleepQuietSeconds=0;this.body.velocity.set(0,0,0);this.body.momentum.set(0,0,0);}
  updatePhysicsSleep(dt:number){
    if(!this.sleepWhenResting||this.sleeping)return;
    const moving=this.body.velocity.lengthSq()>.01||this.body.omega.lengthSq()>.0025
      ||[...this.soft.values()].some(s=>s.activity.internalSpeed>.1)
      ||[...this.rigid.values()].some(s=>!s.part.parent&&(s.body.velocity.lengthSq()>.01||s.body.omega.lengthSq()>.0025));
    this.sleepQuietSeconds=moving?0:this.sleepQuietSeconds+dt;
    if(this.sleepQuietSeconds>=2)this.sleepPhysics();
  }
  private profileFrame=false;
  readonly panelWork=new Map<EnginePart,PanelWork>();
  private panelWorkFor(s:SoftBodyPart){
    if(!this.profileFrame)return;
    let row=this.panelWork.get(s.part);
    if(!row){row={part_id:s.part.id,cfg:s.part.definition.cfgPath,nodes:s.panel.positions.length/3,beams:s.panel.beams.length,active_steps:0,rigid_steps:0,solve_ms:0,constraints_ms:0,contacts_ms:0,ground_ms:0,surfaces_ms:0,sleep_ms:0,loose_ms:0,geometry_ms:0,geometry_triangles:0,max_internal_speed:0,wakes:{},sleep:{}};this.panelWork.set(s.part,row);}
    return row;
  }
  private wakePanel(s:SoftBodyPart,reason:string,work:PanelWork|undefined){
    // Whole-body accelerations reach every panel at once; only panels that then strain stay awake.
    s.activity.wake(BODY_SHOCK_WAKES.has(reason));if(work)work.wakes[reason]=(work.wakes[reason]??0)+1;
  }
  readonly contactProfile=createContactProfile();
  readonly timings = { panelSurfaceContacts:0,panelGround:0,nodeSteps:0,beamIterations:0,panelConstraints:0,panelContacts:0,panelUpload:0,panelIntegration:0,looseContacts:0,suspension: 0, contacts: 0, panels: 0, other: 0, panelSolve: 0, panelSurface: 0, panelSleep: 0, ticks: 0, activePanels: 0, surfaceTriangles:0,surfaceParts:0,surfaceVertices:0,surfaceBuilds:0,surfaceRefits:0,surfaceUpdates: 0 };
  readonly body: RigidBody3D;
  collisionCue?: { speed: number; impulse: number; position: Vector3 };
  /** Metal contacts of this physics frame for spark effects: the strongest few scrapes and hits. */
  sparkCues: SparkCue[] = [];
  private spawn?: { position: Vector3; yaw: number };
  readonly suspension: Suspension3D;
  readonly soft = new Map<EnginePart, SoftBodyPart>();
  readonly rigid = new Map<EnginePart, RigidPart>();
  private geometry: Geometry[] = [];
  private originalTree: { part: EnginePart; parent?: EnginePart; parentSlot?: number; ownSlot?: number; local: Matrix4 }[];
  private originalObstacle: { min: Triple; max: Triple };
  private rigidSurface?: TriangleSurface;
  private triangleSource?: number[];
  private surfaceCoordinates: number[] = [];
  private hull?: { recipe: HullRecipe; version: number; local: Vector3[]; active: Uint8Array; world: Vector3[]; vertices: Vector3[] };
  private lastVelocity = new Vector3();
  private lastOmega = new Vector3();
  private surfaceDirty = false;
  private pendingShock = false;
  private readonly contactPeers = new Map<Vehicle3D,number>();
  private readonly freeContactBuffers = new WeakMap<Float64Array, { points: Vector3[]; current: Float64Array; previous: Float64Array }>();
  private readonly freeContactPoint = new Vector3();
  private pendingReleaseVelocity = new Map<EnginePart, Vector3>();
  private structuralMounts = new Map<EnginePart, { parent: EnginePart; field: DeformedFrame; ownInverse: Matrix4 }>();
  private wheelMounts: DeformedFrame[] = [];
  private wheelDamageReference: { damage: Matrix4; hardpoint: Vector3 }[] = [];
  private engineHull = new Box3();
  private surfaceTick = -Infinity;
  private readonly groundMayReach = (bounds: Box3) => this.terrain.mayReach?.(bounds) ?? true;
  private chassisCrumple = DEFAULT_CHASSIS_CRUMPLE;
  setChassisCrumple(value: number) {
    if (!Number.isFinite(value) || value < 0.5 || value > 1.5) throw new Error('Invalid chassis crumple multiplier');
    this.chassisCrumple = value;
  }
  captureDamage(): VehicleDamageState {
    const rows=new Map(this.originalTree.map(row=>[row.part,row]));
    const pathOf=(part:EnginePart):number[]=>{
      if(part===this.root)return [];
      const row=rows.get(part);
      if(!row?.parent||row.parentSlot===undefined)throw new Error('Cannot identify damaged part attachment');
      return [...pathOf(row.parent),row.parentSlot];
    };
    return {version:1,parts:this.originalTree.map(row=>{
      const part=row.part,frame=part.matrix(),soft=this.soft.get(part),panel=soft?.panel.captureDamage(frame);
      if(panel){
        const rotation=frame.clone().invert().setPosition(0,0,0),v=new Vector3();
        for(let i=0;i<panel.velocities.length;i+=3){
          v.copy(this.body.pointVelocity(new Vector3().fromArray(soft!.panel.positions,i))).applyMatrix4(rotation);
          panel.velocities[i]-=v.x;panel.velocities[i+1]-=v.y;panel.velocities[i+2]-=v.z;
        }
      }
      const wheel=this.suspension.wheels.find(w=>w.part===part);
      return {path:pathOf(part),resource:{...part.definition.key},condition:part.condition,connected:this.connected(part),
        local:(wheel?wheel.damage.clone().multiply(wheel.frame).multiply(wheel.inverseOwn):part.local).toArray(),panel,rigidForce:this.rigid.get(part)?.peakForce};
    }),wheels:this.suspension.wheels.map(w=>({damage:w.damage.toArray(),hardpoint:w.hardpoint.toArray(),condition:w.mountCondition}))};
  }
  restoreDamage(damage:VehicleDamageState) {
    validateVehicleDamage(damage);applyAssemblyDamage(this.root,damage);
    for(const [part,state] of damageParts(this.root,damage)){
      const soft=this.soft.get(part);
      if(soft&&state.panel){
        const frame=part.matrix();soft.panel.restoreDamage(state.panel,frame);
        part.condition=Math.min(part.condition,soft.panel.deformationCondition);
        for(let i=0;i<soft.panel.velocities.length;i+=3){
          const v=this.body.pointVelocity(new Vector3().fromArray(soft.panel.positions,i));
          soft.panel.velocities[i]+=v.x;soft.panel.velocities[i+1]+=v.y;soft.panel.velocities[i+2]+=v.z;
        }
        soft.activity.reset(frame);soft.mountVersion=-1;
      }
      const rigid=this.rigid.get(part);if(rigid){rigid.body.setFrame(part.matrix());rigid.previous.copy(part.matrix());rigid.peakForce=state.rigidForce??0;}
    }
    damage.wheels.forEach((state,i)=>{const w=this.suspension.wheels[i];if(w){w.damage.fromArray(state.damage);w.hardpoint.fromArray(state.hardpoint);w.mountCondition=state.condition;}});
    this.body.setMass(vehicleAssemblyMass([...this.root.world.parts.values()].filter(p=>this.connected(p))));
    this.configureStructure();this.invalidateSurfaceCache();this.updateSurface();
  }
  /** Condition for the OSD body silhouette, including chassis and permanent deformation. */
  get osdDamageCondition() {
    const chassis = this.soft.get(this.root);
    const deformation = chassis?.panel.deformationCondition ?? 1;
    return Math.max(0, Math.min(1, this.root.condition, deformation));
  }
  private configureStructure() {
    this.structuralMounts.clear(); this.wheelMounts = [];
    this.wheelDamageReference=this.suspension.wheels.map(w=>({damage:w.damage.clone(),hardpoint:w.hardpoint.clone()}));
    for (const s of this.originalTree) {
      const parent = s.parent && this.soft.get(s.parent), slot = s.parent?.definition.config.slots.find(v => v.id === s.parentSlot), own = s.part.definition.config.slots.find(v => v.id === s.ownSlot);
      if (!parent || !slot || !own || slot.type === 11 || slot.type !== undefined && slot.type >= 101 && slot.type < 200) continue;
      this.structuralMounts.set(s.part, { parent: parent.part, field: new DeformedFrame(parent.panel, parent.part.matrix(), s.part.local.clone().multiply(s.part.slotFrame(own))), ownInverse: s.part.slotFrame(own).invert() });
    }
    const chassis = this.soft.get(this.root);
    if (chassis) this.wheelMounts = this.suspension.wheels.map(w => new DeformedFrame(chassis.panel, this.root.matrix(), new Matrix4().setPosition(w.hardpoint)));
  }
  private moveMounts(parent: EnginePart) {
    const soft = this.soft.get(parent)!;
    if (soft.mountVersion === soft.panel.shapeVersion) return;
    soft.mountVersion = soft.panel.shapeVersion;
    const frame = parent.matrix();
    for (const [child, mount] of this.structuralMounts) if (mount.parent === parent && child.parent === parent) {
      child.local.copy(mount.field.local(frame)).multiply(mount.ownInverse);
      if (parent === this.root) this.suspension.setMechanicalBase(child, child.local);
    }
    if (parent !== this.root) return;
    this.wheelMounts.forEach((mount, index) => {
      const current = mount.local(frame), delta = current.clone().multiply(mount.original.clone().invert());
      const shift = new Vector3().setFromMatrixPosition(current).distanceTo(new Vector3().setFromMatrixPosition(mount.original));
      this.suspension.deform(index, delta, Math.max(0, 1 - shift / 0.3));
      const baseline=this.wheelDamageReference[index],wheel=this.suspension.wheels[index];
      if(baseline){wheel.damage.multiply(baseline.damage);wheel.hardpoint.copy(baseline.hardpoint).applyMatrix4(delta);}
    });
  }
  /** Rigid chassis correction must not swallow the impact before local panels receive their load. */
  private damageImpact(impulse: Vector3, point: Vector3, obstacle: Box3, predicted: Matrix4, previous: Matrix4) {
    if (impulse.lengthSq() < 1) return;
    const delta = predicted.clone().multiply(previous.clone().invert()), probe = new Vector3(), nearest = new Vector3();
    const candidates: { part: EnginePart; panel?: DeformablePanel; point: Vector3; weight: number }[] = [];
    for (const s of this.soft.values()) {
      if (s.root || !s.part.parent) continue;
      let distance = Infinity; const hit = new Vector3();
      for (let i = 0; i < s.panel.positions.length; i += 3) {
        probe.fromArray(s.panel.positions, i).applyMatrix4(delta); obstacle.clampPoint(probe, nearest); const d = probe.distanceToSquared(nearest);
        if (d < distance) { distance = d; hit.copy(probe); }
      }
      const weight = Math.exp(-distance / (0.22 * 0.22)); if (weight > 0.01) candidates.push({ part: s.part, panel: s.panel, point: hit, weight });
    }
    const root = this.soft.get(this.root);
    const total = candidates.reduce((sum, c) => sum + c.weight, 0), energy = impulse.lengthSq() / (2 * this.body.mass);
    const structuralShare = Math.max(0, Math.min(1, (energy - 2500) / 15000));
    root?.panel.impulseAt(impulse.clone().multiplyScalar(this.chassisCrumple * structuralShare).toArray() as Triple, point.toArray() as Triple, 0.65);
    for (const c of candidates) {
      const share = c.weight / Math.max(1, total);
      c.panel?.impulseAt(impulse.clone().multiplyScalar(0.3 * share * structuralShare).toArray() as Triple, c.point.toArray() as Triple, 0.3);
      // Soft panels lose condition through their actual permanent deformation.
      // Draining health from the coarse chassis impulse could set it to zero
      // before the first node solve, forcibly tearing every mount off an intact
      // panel. Mount loads below decide physical detachment instead.
      c.part.condition = Math.min(c.part.condition, c.panel!.deformationCondition);
      const releaseVelocity = impulse.clone().multiplyScalar(-0.2 * Math.sqrt(c.weight) * structuralShare / this.body.mass).clampLength(0, 1.2);
      if (releaseVelocity.lengthSq() > (this.pendingReleaseVelocity.get(c.part)?.lengthSq() ?? 0)) this.pendingReleaseVelocity.set(c.part, releaseVelocity);
    }
    if (root) root.part.condition = Math.max(0, root.part.condition - energy * 0.35 / (mass(root.part) * 150));
    // Transfer collision energy to nearby installed hardware. The engine is shielded by the body;
    // wheel hardware near the contact receives more of the load.
    for (const part of this.root.world.parts.values()) {
      const kind = part.definition.mechanics?.kind;
      if (!kind || !this.connected(part)) continue;
      const position = new Vector3().setFromMatrixPosition(part.matrix()).applyMatrix4(delta);
      const distance = Math.hypot(position.x - point.x, position.z - point.z);
      const reach = kind === 'engine' ? 1.1 : 0.65;
      const weight = Math.exp(-((distance / reach) ** 2)) * (kind === 'engine' ? 0.5 : 1);
      const threshold = kind === 'engine' ? 120000 : kind === 'suspension' ? 55000 : 40000;
      // Component damage accumulates across impacts; taking only the worst single hit
      // kept the engine block nearly pristine even after the chassis had failed.
      part.condition = Math.max(0, part.condition - energy * weight / threshold);
    }
  }
  constructor(root: EnginePart, hood: EnginePart, samples: number[], chassisBounds: Box3, readonly terrain: Terrain & { ramp: boolean } = new TestTerrain(), readonly mapCollision?: MapCollision,readonly physicsFrequency=REFERENCE_PHYSICS_HZ,readonly panelSolver:'ror'|'xpbd'='ror') {
    // Force beams use their own material and a coarse physical cage. The full
    // render mesh is skinned separately; XPBD remains an offline reference.
    super(root, hood, samples, chassisBounds, { solver:panelSolver,stiffness: panelSolver==='ror'?117000:500000, resolution:panelSolver==='ror'?[5,7]:[7,9],thickness: 0.12, plasticRate: 1, yieldStrain: panelSolver==='ror'?.04:.012, mountStrength: (panelSolver==='ror'?225000:60000) * PANEL_MOUNT_STRENGTH_SCALE,frequency:physicsFrequency });
    this.physicsHoodSamples=Array.from(samples);
    this.clock = new FixedClock(this.physicsFrequency,physicsTickBudget(this.physicsFrequency));
    this.originalTree = [...root.world.parts.values()].map(part => ({ part, parent: part.parent, parentSlot: part.parentSlot, ownSlot: part.ownSlot, local: part.local.clone() }));
    const total = vehicleAssemblyMass(root.world.parts.values()), center = vehicleAssemblyCenter(root);
    this.body = new RigidBody3D(total, chassisBounds, center); this.body.setFrame(root.matrix()); this.suspension = new Suspension3D(root, this.body, this.terrain);
    this.originalObstacle = { min: [...this.obstacle.min], max: [...this.obstacle.max] };
    if (hood !== root) this.addSoft(hood, this.panel, false);
  }
  private addSoft(part: EnginePart, panel: DeformablePanel, root: boolean) {
    // Terrain queries accept surfaces up to TERRAIN_STEP_REACH above `fromY`, so a tyre sees the
    // curb it climbs. A panel node is no tyre: a curb top above where the node was is a wall beside
    // it, not ground to lift it onto, or a sill next to a curb is crushed upwards at walking speed.
    panel.groundHeight = (x, z, fromY) => this.terrain.height(x, z, fromY - TERRAIN_STEP_REACH + PANEL_GROUND_STEP);
    // Bind reference basis before moving targets into the world.
    const old = panel.positions.slice(); panel.reset();
    if (part === this.hood && part !== this.root) { const inverse = part.matrix().invert(); for (let i = 0; i < panel.positions.length; i += 3) new Vector3().fromArray(panel.positions, i).applyMatrix4(inverse).toArray(panel.positions, i); }
    const activity = new PanelActivity(panel); activity.reset(part.matrix());
    const soft: SoftBodyPart = { part, panel, activity, center: centerOf(panel.positions), inverseBasis: basis(panel).invert(), root };
    panel.positions.set(old); this.soft.set(part, soft);
    if (panel !== this.panel) panel.colliders.push(this.obstacle);
    if (!root && panel !== this.panel) panel.surfaces.push({ project: (p, previous, i) => !part.parent ? this.rigidSurface?.project(p, previous, i) : undefined });
    if (!root) panel.surfaces.push({ project: (p, _previous, i) => this.guardContact(soft, p, i) });
    panel.surfaces.push({project:(p,previous,i)=>{
      for(const [peer,expires]of this.contactPeers){
        if(this.simulationTime>expires||peer.root.world.disposed)continue;
        const hit=peer.bodySurface?.project(p,previous,i);
        if(hit)return {...hit,impulse:(j:Triple,point:Triple)=>peer.applyLocalizedImpulse(new Vector3(...j).negate(),new Vector3(...point))};
      }
      return undefined;
    }});
  }
  register(part: EnginePart, samples: number[], triangles: number[]) {
    this.physicsRegistration.push({part,samples:Array.from(samples),triangles:Array.from(triangles)});
    const file = part.definition.cfgPath.split('/').at(-1) ?? '';
    const isRoot = part === this.root, isWheel = this.suspension.wheels.some(w => w.part === part);
    const engineBlock = this.suspension.mechanics?.block, isEngine = part.definition.mechanics?.kind === 'engine';
    if (isEngine && engineBlock && samples.length) {
      const relative = engineBlock.matrix().invert().multiply(part.matrix());
      for (let i = 0; i < samples.length; i += 3) this.engineHull.expandByPoint(new Vector3().fromArray(samples, i).applyMatrix4(relative));
      const cluster = this.rigid.get(engineBlock);
      if (cluster) cluster.body.bounds.copy(this.engineHull);
    }
    const metal = isRoot || /hood|trunk|door|quarterpanel|bumper|sideskirt/i.test(file);
    const rigid = isWheel || isEngine && part === engineBlock || !!part.definition.mechanics && !isEngine || /headlight|taillight|window|windshield/i.test(file);
    if (metal && (part !== this.hood || isRoot)) {
      const own = part.definition.config.slots.find(s => s.id === part.ownSlot);
      const panel = new DeformablePanel(samples, { solver:this.panelSolver,mass: mass(part), mount: own ? [...own.position] : [0, 0, 0], volume: true, resolution: isRoot ? [5, 7] : this.panelSolver==='ror'?[3,3]:[4,5],frequency:this.physicsFrequency, stiffness: this.panelSolver==='ror'?(isRoot?1080000:240000*Math.min(1,mass(part)/15)):(isRoot?900000:750000), yieldStrain: isRoot ? (this.panelSolver==='ror'?.016:.003) : (this.panelSolver==='ror'?.04:.018), mountStrength: isRoot ? 1e15 : Math.max(12000, mass(part) * 2000) * PANEL_MOUNT_STRENGTH_SCALE * (this.panelSolver==='ror'?1.6:1), gravity: isRoot ? 0 : 9.81, anchorLayout: isRoot ? 'central-four' : 'panel', contactTriangles: triangles });
      this.addSoft(part, panel, isRoot); panel.setAnchorFrame(part.matrix().elements); panel.reset();
    } else if (rigid && samples.length && !this.rigid.has(part)) {
      const body = new RigidBody3D(mass(part), isEngine && !this.engineHull.isEmpty() ? this.engineHull.clone() : boundsOf(samples)); body.setFrame(part.matrix()); this.rigid.set(part, { part, body, previous: part.matrix(), peakForce: 0, points: shapePoints(samples) });
    }
    const soft = this.soft.get(part);
    if (!part.definition.mechanics && !isWheel) {
      const skin=soft?new PanelCollisionSkin(soft.panel,triangles):undefined;
      this.geometry.push({part,triangles,skin,rigidSkin:!soft&&triangles.length?new RigidCollisionSkin(triangles):undefined,bindings:skin?.bindings});
      this.hull=undefined;
    }
  }
  override setBodyTriangles(triangles: ArrayLike<number>) { super.setBodyTriangles(triangles, true); this.triangleSource = Array.from(triangles); this.rigidSurface = this.bodySurface;this.invalidateSurfaceCache(); this.configureStructure(); }
  private invalidateSurfaceCache(){for(const g of this.geometry)g.cache=undefined;}
  private relativeFrame(part:EnginePart,frame:Matrix4){
    frame.identity();if(part===this.root)return frame;
    frame.copy(part.local);for(let parent=part.parent;parent&&parent!==this.root;parent=parent.parent)frame.premultiply(parent.local);
    return frame;
  }
  private updateSurface() {
    if (!this.geometry.length) return;
    const started=performance.now(),triangles=this.surfaceCoordinates,relative=new Matrix4(),ranges:SurfaceRange[]=[];
    let count=0;for(const g of this.geometry)if(g.part!==this.hood&&!g.part.definition.mechanics)count+=g.triangles.length;
    if(!count)return;
    triangles.length=count;let start=0,inverse:Matrix4|undefined;
    for(const g of this.geometry){
      if(g.part===this.hood||g.part.definition.mechanics)continue;
      const length=g.triangles.length,connected=this.connected(g.part),shape=g.bindings?this.soft.get(g.part)!.panel.shapeVersion:-1;
      const local=connected?this.relativeFrame(g.part,relative):undefined,cached=g.cache;
      const changed=!cached||cached.start!==start||cached.count!==length||cached.connected!==connected
        ||connected&&(cached.shape!==shape||!sameCollisionFrame(cached.local,local!));
      if(changed&&length){
        const state=this.soft.get(g.part),work=state?this.panelWorkFor(state):undefined,geometryStart=work?performance.now():0;
        if(!connected)triangles.fill(0,start,start+length);
        else if(g.skin){
          inverse??=this.root.matrix().invert();
          this.timings.surfaceVertices+=g.skin.write(this.soft.get(g.part)!.panel,inverse,triangles,start);
        }else this.timings.surfaceVertices+=g.rigidSkin!.write(local!,triangles,start);
        ranges.push({start,count:length});this.timings.surfaceParts++;
        if(work){work.geometry_ms+=performance.now()-geometryStart;work.geometry_triangles+=length/9;}
      }
      if(changed)g.cache={start,count:length,connected,shape,local:local?.clone()};start+=length;
    }
    if(this.bodySurface?.coordinateLength===count){
      if(ranges.length){
        const all=ranges.reduce((n,r)=>n+r.count,0)===count;
        this.bodySurface.refit(triangles,all?undefined:ranges);this.timings.surfaceRefits++;this.timings.surfaceTriangles+=this.bodySurface.lastRefitTriangles;this.timings.surfaceUpdates++;
      }
    }else{super.setBodyTriangles(triangles,true);this.rigidSurface=this.bodySurface;this.timings.surfaceBuilds++;this.timings.surfaceTriangles+=count/9;this.timings.surfaceUpdates++;}
    if(this.bodySurface)this.bodySurface.profile=this.profileFrame?this.contactProfile:undefined;
    this.surfaceTick=this.clock.tick+1;this.timings.panelSurface+=performance.now()-started;
  }
  /** The car's contact points against the map in its root frame: the vertices and face samples of
   * the physical hulls of every attached part, following dents and lost parts. Without
   * registered hulls (bare test cars) the chassis box corners stand in. */
  private hullPoints(): { local: readonly Vector3[]; active?: Uint8Array; vertexCount: number } {
    const coordinates = this.hullCoordinates();
    if (!coordinates) {
      const b = this.body.bounds, local: Vector3[] = [];
      for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) local.push(new Vector3(x, y, z));
      return { local, vertexCount: 8 };
    }
    if (!this.hull || this.hull.recipe.coordinates !== coordinates.length) {
      const recipe = hullRecipe(coordinates);
      this.hull = { recipe, version: -1, local: [], active: new Uint8Array(recipe.triangle.length), world: Array.from({ length: recipe.triangle.length }, () => new Vector3()), vertices: [] };
    }
    if (this.hull.version !== this.hullVersion) { evaluateHull(this.hull.recipe, coordinates, this.hull.local, this.hull.active); this.hull.version = this.hullVersion; }
    return { local: this.hull.local, active: this.hull.active, vertexCount: this.hull.recipe.vertexCount };
  }
  /** The physical hull triangles in the root frame, laid out like the body collision surface but
   * kept apart from it: each part is rewritten only when it moved relative to the root, dented
   * (panel shape changed) or came loose, so attached deformation never rebuilds the whole surface. */
  private hullCoordinates(): number[] | undefined {
    let count = 0;
    for (const g of this.geometry) if (this.inHull(g)) count += g.triangles.length;
    if (!count) return;
    const out = this.hullBuffer, relative = new Matrix4();
    if (out.length !== count) { out.length = count; out.fill(0); this.hullCache.clear(); }
    let start = 0, inverse: Matrix4 | undefined;
    for (const g of this.geometry) {
      if (!this.inHull(g)) continue;
      const length = g.triangles.length, connected = this.connected(g.part), soft = g.skin ? this.soft.get(g.part) : undefined;
      const shape = soft ? soft.panel.shapeVersion : -1, local = connected ? this.relativeFrame(g.part, relative) : undefined, cached = this.hullCache.get(g);
      const changed = !cached || cached.start !== start || cached.connected !== connected
        || connected && (cached.shape !== shape || !g.skin && !sameCollisionFrame(cached.local, local!));
      if (changed && length) {
        if (!connected) out.fill(0, start, start + length);
        else if (g.skin && soft) { inverse ??= this.root.matrix().invert(); g.skin.write(soft.panel, inverse, out, start, true); }
        else g.rigidSkin!.write(local!, out, start);
        this.hullCache.set(g, { start, connected, shape, local: local?.clone() });
        this.hullVersion++;
      }
      start += length;
    }
    return out;
  }
  /** Parts with CFG physical bodies only: a part without any (exhaust pipes, radiator, steering
   * wheel) gets a render-bounds box for car-to-car hits, but against the map that box is a slab
   * that is not there; a long exhaust pipe's box spans the whole floor just above the road. */
  private inHull(g: Geometry) { return g.part !== this.hood && !g.part.definition.mechanics && g.part.definition.config.bodies.length > 0; }
  private readonly hullBefore = new Vector3();
  /** Per hull point: the ground height found under it last tick (-1000: none). */
  private hullSupport = new Float64Array(0);
  private readonly hullBuffer: number[] = [];
  private readonly hullCache = new Map<Geometry, { start: number; connected: boolean; shape: number; local?: Matrix4 }>();
  private hullVersion = 0;
  private readonly groundCandidates: { index: number; height: number; normal: Vector3; x: number; z: number }[] = [];
  private readonly wallCandidates: number[] = [];
  private readonly vertexBuffer: Vector3[] = [];
  /** World positions of the active hull vertices, for convex tests against map boxes. */
  private hullVertices(local: readonly Vector3[], active: Uint8Array, count: number, matrix: Matrix4): Vector3[] {
    const out = this.vertexBuffer; let n = 0;
    for (let i = 0; i < count; i++) if (active[i]) { if (n >= out.length) out.push(new Vector3()); out[n++].copy(local[i]).applyMatrix4(matrix); }
    out.length = n;
    return out;
  }
  private connected(part: EnginePart) { for (let p: EnginePart | undefined = part; p; p = p.parent) if (p === this.root) return true; return false; }
  private subtreeMass(part: EnginePart): number { let total = mass(part); for (const child of part.children.values()) total += this.subtreeMass(child); return total; }
  override velocity() { return this.body ? this.body.velocity.clone() : super.velocity(); }
  override pointVelocity(point: Vector3) { return this.body ? this.body.pointVelocity(point) : super.pointVelocity(point); }
  override applyImpulse(j: Vector3, point: Vector3) {
    this.wakePhysics();
    if (this.body) { this.body.impulse(j, point); if (j.length() / this.body.mass / this.clock.dt > 25) this.pendingShock = true; }
    else super.applyImpulse(j, point);
  }
  /** Contact impulse from another moving vehicle, shared with the impact damage model. */
  private applyLocalizedImpulse(impulse:Vector3,point:Vector3){
    const velocity=this.body.velocity.clone(),omega=this.body.omega;
    this.body.impulse(impulse,point);
    // damageImpact distributes this collision to the chassis and nearby panels.
    // Do not count the same rigid velocity jump as a second, whole-car shock on
    // the next tick. Suspension/ground loads and unrelated impulses still wake
    // panels through the normal acceleration test.
    this.lastVelocity.add(this.body.velocity.clone().sub(velocity));
    this.lastOmega.add(this.body.omega.sub(omega));
  }
  vehicleContact(impulse:Vector3, point:Vector3, otherBounds:Box3, closingSpeed:number,other?:Vehicle3D) {
    this.wakePhysics();
    if(other&&other!==this)this.contactPeers.set(other,this.simulationTime+.25);
    this.applyLocalizedImpulse(impulse,point);
    const frame=this.body.matrix();
    this.damageImpact(impulse,point,otherBounds,frame,frame);
    this.impactSpeed=Math.max(this.impactSpeed,closingSpeed);
    this.recordCollision(impulse,point,closingSpeed);
    if(impulse.lengthSq()>0)this.recordSpark(point,impulse.clone().normalize(),this.body.pointVelocity(point),closingSpeed,true);
  }
  override reset(speed = 0) {
    this.telemetry?.stop('vehicle_reset');
    super.reset(speed);
    this.collisionCue = undefined;
    if (!this.body) return;
    if (this.spawn) {
      this.driving.position.x = this.spawn.position.x;
      this.driving.position.z = this.spawn.position.z;
      this.driving.position.y += this.spawn.position.y;
      this.driving.yaw = this.spawn.yaw;
      this.driving.sync();
    }
    this.clock = new FixedClock(this.physicsFrequency,physicsTickBudget(this.physicsFrequency));
    for (const s of this.originalTree) if (s.parent && s.part.parent !== s.parent) { if (s.part.parent) this.root.world.detach(s.part); this.root.world.install(s.parent, s.parentSlot!, s.part, s.ownSlot!); }
    for (const s of this.originalTree) if (s.part !== this.root) s.part.local.copy(s.local);
    for (const s of this.originalTree) s.part.condition = 1;
    this.body.setMass(vehicleAssemblyMass(this.root.world.parts.values())); this.body.setFrame(this.root.matrix()); this.body.velocity.z = -speed; this.suspension.reset(); this.terrain.ramp = false;
    this.lastVelocity.copy(this.body.velocity); this.lastOmega.copy(this.body.omega); this.surfaceDirty = this.pendingShock = false; this.pendingReleaseVelocity.clear();
    this.contactPeers.clear();
    this.surfaceTick = -Infinity;
    this.obstacle.min.splice(0, 3, ...this.originalObstacle.min); this.obstacle.max.splice(0, 3, ...this.originalObstacle.max);
    for (const s of this.soft.values()) { s.guard = undefined; s.panel.setAnchorFrame(s.part.matrix().elements); s.panel.reset(); s.activity.reset(s.part.matrix()); for (let i = 0; i < s.panel.velocities.length; i += 3) this.body.pointVelocity(new Vector3().fromArray(s.panel.positions, i)).toArray(s.panel.velocities, i); }
    for (const r of this.rigid.values()) { r.body.setMass(mass(r.part)); r.body.center.copy(r.body.bounds.getCenter(new Vector3())); r.body.setFrame(r.part.matrix()); r.previous.copy(r.part.matrix()); r.peakForce = 0; }
    if (this.triangleSource) { super.setBodyTriangles(this.triangleSource, true); this.rigidSurface = this.bodySurface;this.invalidateSurfaceCache(); }
    this.configureStructure();
  }
  /** Initialize suspension support before publishing a new vehicle, without damage ticks. */
  settleSpawn(){
    const dt=this.physicsDt;
    for(let tick=0;tick<Math.ceil(1.5/dt);tick++){
      this.suspension.step(dt,{throttle:0,steer:0,brake:false});
      this.body.integrate(dt);
      const hull=this.hullPoints(),matrix=this.body.matrix(),point=new Vector3();let deepest=0,at:Vector3|undefined,normal:Vector3|undefined;
      for(let i=0;i<hull.local.length;i++){
        if(hull.active&&!hull.active[i])continue;
        point.copy(hull.local[i]).applyMatrix4(matrix);
        const height=this.terrain.height(point.x,point.z,point.y+.3);
        if(point.y>=height)continue;
        const n=this.terrain.normal(point.x,point.z,point.y+.3);
        this.body.contact(point,n,height-point.y,0,0.6,false);
        if(height-point.y>deepest){deepest=height-point.y;at=point.clone();normal=n;}
      }
      if(at&&normal)this.body.pushOut(at,normal,deepest*.6);
      this.syncBody();
    }
    this.body.velocity.set(0,0,0);this.body.setAngularVelocity(new Vector3());
    this.lastVelocity.set(0,0,0);this.lastOmega.set(0,0,0);this.pendingShock=false;
    this.syncRecordedPose();this.invalidateSurfaceCache();
  }
  placeAt(position: Vector3, yaw: number) { this.spawn = { position: position.clone(), yaw }; this.reset(); }
  disableObstacle() {
    this.originalObstacle.min.splice(0, 3, 100000, 100000, 100000);
    this.originalObstacle.max.splice(0, 3, 100001, 100001, 100001);
    this.obstacle.min.splice(0, 3, ...this.originalObstacle.min);
    this.obstacle.max.splice(0, 3, ...this.originalObstacle.max);
  }
  jump() { this.reset(14); this.terrain.ramp = true; this.obstacle.min[0] += 20; this.obstacle.max[0] += 20; }
  rearCrash(speed = 50 / 3.6) { this.reset(speed); this.body.velocity.z = speed; const dz = 16; this.obstacle.min[2] += dz; this.obstacle.max[2] += dz; this.lastVelocity.copy(this.body.velocity); }
  override dropOnRoof() { super.dropOnRoof(); this.body.setMass(vehicleAssemblyMass([...this.root.world.parts.values()].filter(p => this.connected(p)))); }
  roll() { this.reset(); this.body.impulse(new Vector3(this.body.mass * 5, this.body.mass * 2, 0), this.body.position.clone().add(new Vector3(0, 1, 0))); }
  private syncBody() {
    this.root.local.copy(this.body.matrix()); this.driving.position.setFromMatrixPosition(this.root.local); this.driving.speed = this.body.velocity.dot(new Vector3(0, 0, -1).applyQuaternion(this.body.orientation)); this.suspension.sync();
  }
  private releaseFailedWheels() {
    let released = false;
    this.suspension.wheels.forEach((wheel, index) => {
      if (wheel.part.parent !== this.root) return;
      const strut = this.suspension.mechanics?.component(index, 'strut');
      if (wheel.part.condition > 0 && wheel.mountCondition > 0 && strut !== 0) return;
      const frame = wheel.part.matrix(), rigid = this.rigid.get(wheel.part);
      wheel.part.condition = 0;
      if (rigid) {
        rigid.body.setFrame(frame);
        rigid.body.velocity.copy(this.body.pointVelocity(rigid.body.position));
        rigid.body.setAngularVelocity(this.body.omega);
        rigid.previous.copy(frame);
      }
      this.root.world.detach(wheel.part);
      released = true;
    });
    return released;
  }
  /** Probe first so a hard impact can wake XPBD before any rigid proxy impulse is applied. */
  private freeContacts(body: RigidBody3D, previous: Matrix4, obstacle: Box3, apply: boolean, shape?: Float64Array, guard?: ReleaseGuard) {
    if(!this.profileFrame)return this.freeContactsCore(body,previous,obstacle,apply,shape,guard);
    const start=performance.now();try{return this.freeContactsCore(body,previous,obstacle,apply,shape,guard);}finally{this.timings.looseContacts+=performance.now()-start;}
  }
  private freeContactsCore(body: RigidBody3D, previous: Matrix4, obstacle: Box3, apply: boolean, shape?: Float64Array, guard?: ReleaseGuard) {
    let speed = 0;
    let groundImpulse = 0;
    const supportCenter = new Vector3(), supportOrigin = new Vector3(), supportOffset = new Vector3();
    let supportCount = 0, supportSquared = 0;
    const solve = (point: Vector3, normal: Vector3, depth: number, carrier = false, correctPosition = true) => {
      const relative = body.pointVelocity(point); if (carrier) relative.sub(this.body.pointVelocity(point));
      speed = Math.max(speed, -relative.dot(normal));
      if (apply) { const impulse = body.contact(point, normal, depth, 0.18, 0.6, correctPosition, carrier ? this.body : undefined); if (carrier) this.applyLocalizedImpulse(impulse.negate(), point); }
    };
    const contact = boxContact(body, obstacle); if (contact) solve(contact.point, contact.normal, contact.depth);
    // The detached panel may overlap the chassis proxy while its actual skin is
    // still outside it. Use the physical surface for shaped panels instead.
    if (!shape) {
      const chassis = this.body.matrix().multiply(new Matrix4().setPosition(this.body.bounds.getCenter(new Vector3())));
      const shell = orientedBoxContact(body, chassis, this.body.bounds.getSize(new Vector3()).multiplyScalar(0.5));
      if (shell) solve(shell.point, shell.normal, shell.depth, true);
    }
    const matrix = body.matrix(), inverse = matrix.clone().invert();
    const swept = body.bounds.clone().applyMatrix4(matrix).union(body.bounds.clone().applyMatrix4(previous)), nearBody = this.rigidSurface?.intersectsWorld(swept);
    let buffers = shape && this.freeContactBuffers.get(shape);
    if (shape && !buffers) {
      buffers = { points: Array.from({ length: shape.length / 3 }, () => new Vector3()), current: new Float64Array(shape.length), previous: new Float64Array(shape.length) };
      this.freeContactBuffers.set(shape, buffers);
    }
    const points = buffers?.points ?? body.corners();
    const projected = buffers?.current ?? new Float64Array(points.length * 3), before = buffers?.previous ?? new Float64Array(points.length * 3);
    let ground: { point: Vector3; normal: Vector3; depth: number } | undefined;
    let surface: { point: Vector3; normal: Vector3; depth: number } | undefined;
    let guarded: { point: Vector3; depth: number } | undefined;
    if (shape) { const delta = matrix.clone().multiply(previous.clone().invert()); for (let i = 0; i < shape.length; i += 3) points[i / 3].fromArray(shape, i).applyMatrix4(delta); }
    for (let index = 0; index < points.length; index++) {
      const point = points[index];
      if (guard) {
        const local = point.clone().applyMatrix4(guard.inverse), depth = guard.minimum[index] - guard.sign * local.getComponent(guard.axis);
        if (depth > 0) {
          if (!apply) solve(point, guard.normal, depth, true);
          else if (!guarded || depth > guarded.depth) guarded = { point, depth };
        }
      }
      const sample = this.terrain.sample?.(point.x, point.z, point.y);
      const height = sample?.height ?? this.terrain.height(point.x, point.z, point.y);
      if (apply && shape && point.y <= height + PANEL_GROUND_CLEARANCE) {
        if (!supportCount) supportOrigin.copy(point);
        supportOffset.copy(point).sub(supportOrigin);
        supportCenter.add(supportOffset); supportSquared += supportOffset.lengthSq(); supportCount++;
      }
      if (point.y < height) {
        const normal = sample?.normal ?? this.terrain.normal(point.x, point.z, point.y), depth = height - point.y;
        if (!apply) solve(point, normal, depth);
        else {
          const relative = body.pointVelocity(point);
          speed = Math.max(speed, -relative.dot(normal));
          // A loose part dragging over the road throws sparks.
          this.recordSpark(point, normal, relative, Math.max(0, -relative.dot(normal)));
          groundImpulse += body.contact(point, normal, depth, 0.18, 0.6, false).length();
          if (!ground || depth > ground.depth) ground = { point, normal, depth };
        }
      }
      if (!nearBody) continue;
      const old = this.freeContactPoint.copy(point).applyMatrix4(inverse).applyMatrix4(previous);
      const offset = index * 3;
      point.toArray(projected, offset); old.toArray(before, offset);
      const hit = this.rigidSurface?.project(projected, before, offset);
      if (hit) {
        const normal = new Vector3(...hit.normal), depth = this.freeContactPoint.fromArray(projected, offset).sub(point).dot(normal);
        if (!apply) solve(point, normal, depth, true);
        else { solve(point, normal, depth, true, false); if (!surface || depth > surface.depth) surface = { point, normal, depth }; }
      }
    }
    // A rigid panel has many shape points. Correcting the whole body for each point
    // sums the same penetration repeatedly and can launch it metres into the air.
    if (ground) body.position.addScaledVector(ground.normal, Math.max(0, ground.depth - 0.001) * 0.6);
    if (ground && shape && groundImpulse > 0) {
      // Point friction cannot resist twisting around a single support point.
      // A metal panel contacts through a finite patch: bound its torsional
      // friction by the normal impulse, rather than damping free-flight spin.
      const radius = Math.sqrt(Math.max(0, supportSquared / supportCount - supportCenter.multiplyScalar(1 / supportCount).lengthSq()));
      const spin = body.omega.dot(ground.normal);
      const stoppingImpulse = Math.abs(spin) / ground.normal.dot(body.inverseWorld(ground.normal));
      body.momentum.addScaledVector(ground.normal, -Math.sign(spin) * Math.min(stoppingImpulse, 0.6 * groundImpulse * radius));
    }
    if (surface) body.position.addScaledVector(surface.normal, Math.max(0, surface.depth - 0.001) * 0.6);
    if (guarded && guard) solve(guarded.point, guard.normal, Math.min(guarded.depth, 0.08), true);
    return { speed, supported: !!ground || !!surface || !!guarded };
  }
  private releasePanel(s: SoftBodyPart) {
    const center = centerOf(s.panel.positions);
    const name = s.part.definition.cfgPath.split('/').at(-1) ?? '';
    const axis: 0 | 1 | 2 = /hood|trunk/i.test(name) ? 1 : /bumper/i.test(name) ? 2 : /quarterpanel|door|sideskirt/i.test(name) ? 0 : (() => {
      const size = boundsOf(s.panel.positions).getSize(new Vector3()).toArray();
      return size.indexOf(Math.min(...size)) as 0 | 1 | 2;
    })();
    const frame = this.body.matrix(), inverse = frame.clone().invert(), bodyCenter = this.body.bounds.getCenter(new Vector3());
    const sign = center.clone().applyMatrix4(inverse).getComponent(axis) >= bodyCenter.getComponent(axis) ? 1 : -1;
    const face = sign * this.body.bounds[sign > 0 ? 'max' : 'min'].getComponent(axis), minimum = new Float64Array(s.panel.positions.length / 3);
    for (let i = 0; i < minimum.length; i++) {
      const local = new Vector3().fromArray(s.panel.positions, i * 3).applyMatrix4(inverse);
      minimum[i] = Math.min(sign * local.getComponent(axis), face);
    }
    const normal = new Vector3().setComponent(axis, sign).transformDirection(frame);
    s.guard = { axis, sign, minimum, frame, inverse, normal };
    const releaseVelocity = this.pendingReleaseVelocity.get(s.part) ?? new Vector3();
    this.pendingReleaseVelocity.delete(s.part);
    const carrier = this.body.pointVelocity(center);
    s.panel.setReleaseVelocity(carrier.add(releaseVelocity).toArray() as Triple);
    if (releaseVelocity.lengthSq() > 0) this.body.impulse(releaseVelocity.clone().multiplyScalar(-s.panel.options.mass), center);
  }
  private updateGuard(s: SoftBodyPart) {
    const guard = s.guard; if (!guard) return;
    guard.frame.copy(this.body.matrix()); guard.inverse.copy(guard.frame).invert();
    guard.normal.set(0, 0, 0).setComponent(guard.axis, guard.sign).transformDirection(guard.frame);
    const local = centerOf(s.panel.positions).applyMatrix4(guard.inverse), face = this.body.bounds[guard.sign > 0 ? 'max' : 'min'].getComponent(guard.axis);
    if (guard.sign * (local.getComponent(guard.axis) - face) > 0.3 || [0, 1, 2].some(axis => axis !== guard.axis && (local.getComponent(axis) < this.body.bounds.min.getComponent(axis) - 0.3 || local.getComponent(axis) > this.body.bounds.max.getComponent(axis) + 0.3))) s.guard = undefined;
  }
  private guardContact(s: SoftBodyPart, positions: Float64Array, offset: number) {
    const guard = s.guard; if (!guard || s.part.parent) return;
    const point = new Vector3().fromArray(positions, offset).applyMatrix4(guard.inverse), axis = guard.axis;
    const depth = guard.minimum[offset / 3] - guard.sign * point.getComponent(axis);
    if (depth <= 0) return;
    point.setComponent(axis, point.getComponent(axis) + guard.sign * depth).applyMatrix4(guard.frame).toArray(positions, offset);
    return { normal: guard.normal.toArray() as Triple, point: point.toArray() as Triple, velocity: this.body.pointVelocity(point).toArray() as Triple, restitution: 0, friction: 0.5, impulse: (impulse: Triple, at: Triple) => this.applyImpulse(new Vector3(...impulse).negate(), new Vector3(...at)) };
  }
  private recordCollision(impulse: Vector3 | number, position: Vector3, speed: number) {
    const magnitude = typeof impulse === 'number' ? impulse : impulse.length();
    if (speed < 1.6 || magnitude < 180) return;
    if (!this.collisionCue || speed * magnitude > this.collisionCue.speed * this.collisionCue.impulse)
      this.collisionCue = { speed, impulse: magnitude, position: position.clone() };
  }
  /** `chassis`: the contact is on the coarse chassis box and must be moved onto real body metal. */
  private recordSpark(point: Vector3, normal: Vector3, pointVelocity: Vector3, closing: number, chassis = false) {
    const cue = sparkCue(point, normal, pointVelocity, closing);
    if (!cue || chassis && !this.onBodySurface(cue.point)) return;
    const cues = this.sparkCues;
    if (cues.length < MAX_SPARK_CUES) { cues.push(cue); return; }
    let weakest = 0;
    for (let i = 1; i < cues.length; i++) if (cues[i].strength < cues[weakest].strength) weakest = i;
    if (cue.strength > cues[weakest].strength) cues[weakest] = cue;
  }
  /** Moves a contact point of the coarse, never-crumpling chassis box onto the nearest node of the
   * real (possibly dented) body. False when no body metal is near: after a frontal crash the box
   * corner sticks out ahead of the crushed bumper, and sparks there would fly from thin air. */
  private onBodySurface(point: Vector3): boolean {
    let best = SPARK_BODY_REACH * SPARK_BODY_REACH, bx = 0, by = 0, bz = 0, panels = false, found = false;
    for (const s of this.soft.values()) {
      if (!s.root && !s.part.parent) continue;
      panels = true;
      const p = s.panel.positions;
      for (let i = 0; i < p.length; i += 3) {
        const dx = p[i] - point.x, dy = p[i + 1] - point.y, dz = p[i + 2] - point.z, d = dx * dx + dy * dy + dz * dz;
        if (d < best) { best = d; found = true; bx = p[i]; by = p[i + 1]; bz = p[i + 2]; }
      }
    }
    // A car without soft panels keeps the box contact as it is.
    if (!panels) return true;
    if (!found) return false;
    point.set(bx, by, bz);
    return true;
  }
  controlInput?: (dt:number)=>DrivingInput;
  beginPhysicsFrame(){
    this.collisionCue = undefined;
    this.sparkCues = [];
    this.advanceVersion++;
    this.profileFrame=this.telemetry.status.recording;
    this.panelWork.clear();
    this.suspension.workProfile.setEnabled(this.profileFrame);
    for(const key of Object.keys(this.contactProfile) as (keyof typeof this.contactProfile)[])this.contactProfile[key]=0;
    if(this.bodySurface)this.bodySurface.profile=this.profileFrame?this.contactProfile:undefined;
    for(const key of Object.keys(this.timings) as (keyof typeof this.timings)[])this.timings[key]=0;
  }
  override advance(seconds: number, input: DrivingInput, continuingFrame=false) {
    if (this.root.world.disposed) throw new Error('3D world disposed');
    if (![input.throttle, input.steer].every(Number.isFinite)) throw new Error('Finite vehicle input required');
    if(!continuingFrame)this.beginPhysicsFrame();
    return this.clock.advance(seconds, tick => {
      // Restore a reference checkpoint before sampling previous frames or detecting shocks.
      this.beforeReplayTick?.((tick-1)*this.clock.dt);
      let sectionStart = performance.now();
      this.timings.ticks++;
      const dt = this.clock.dt, previous = this.root.matrix();
      let detached = this.releaseFailedWheels();
      let tickInput=this.replayInput?.((tick-1)*dt)??this.controlInput?.(dt)??input;
      if(input.transmissionLocked)tickInput={...tickInput,transmissionLocked:true,clutch:true,gearUp:false,gearDown:false,brake:true,brakeAxis:1,serviceBrakeAxis:1};
      this.suspension.step(dt, tickInput); this.body.integrate(dt);
      this.timings.suspension += performance.now() - sectionStart; sectionStart = performance.now();
      const incomingVelocity = this.body.velocity.clone(), incomingOmega = this.body.omega, predicted = this.body.matrix();
      const obstacle = new Box3(new Vector3(...this.obstacle.min), new Vector3(...this.obstacle.max));
      const hull = this.hullPoints(), local = hull.local, world = this.hull?.world ?? local.map(() => new Vector3());
      const fallback = !hull.active;
      // Broad phase once per tick: which points are near the ground, and near a map wall.
      const ground = this.groundCandidates, walls = this.wallCandidates;
      ground.length = 0; walls.length = 0;
      {
        const matrix = this.body.matrix(), position = this.body.position;
        const below = this.terrain.height(position.x, position.z, position.y);
        if (this.hullSupport.length !== local.length) this.hullSupport = new Float64Array(local.length).fill(-1000);
        const support = this.hullSupport;
        for (let i = 0; i < local.length; i++) {
          if (hull.active && !hull.active[i]) continue;
          const p = world[i].copy(local[i]).applyMatrix4(matrix), vertex = i < hull.vertexCount;
          // Points along hull edges only matter right at the ground (sills, floor, bumper lips on a
          // curb); hull vertices also catch walls higher up.
          const above = below > -999 ? p.y - below : 0;
          const last = support[i];
          support[i] = -1000;
          if (!vertex && above > HULL_EDGE_REACH) continue;
          if (above <= HULL_GROUND_REACH) {
            // From where the point was, or from the ground it last stood on if it has since been
            // pushed deeper (a hard landing, a roll): a sunken point keeps its road under it.
            const from = Math.max(Math.min(p.y, this.hullBefore.copy(local[i]).applyMatrix4(previous).y), last > -999 ? last : -Infinity) - TERRAIN_STEP_REACH + HULL_GROUND_STEP;
            const hit = this.terrain.sample?.(p.x, p.z, from), height = hit ? hit.height : this.terrain.height(p.x, p.z, from);
            support[i] = height;
            if (height > -999 && p.y < height + .25) ground.push({ index: i, height, normal: hit?.normal ?? this.terrain.normal(p.x, p.z, p.y), x: p.x, z: p.z });
          }
          if (this.mapCollision?.contact(p, fallback ? .3 : .25, false, .1)) walls.push(i);
        }
      }
      const press = new Vector3(), pressNormal = new Vector3();
      // Position-only corrections against the ground (body and tyres), composed in world space.
      const groundShift = new Matrix4();
      const shiftedByGround = (correct: () => void) => { const before = this.body.matrix(); correct(); groundShift.premultiply(this.body.matrix().multiply(before.invert())); };
      for (let iteration = 0; iteration < 4; iteration++) {
        const matrix = this.body.matrix();
        // Every contact point gets its velocity impulse; the position is corrected once per pass,
        // at the depth-weighted centre of the contacts by the deepest one, so a dozen floor points
        // on the road do not each push the car out by their own depth.
        let weight = 0, deepest = 0; press.set(0, 0, 0); pressNormal.set(0, 0, 0);
        for (const g of ground) {
          const p = world[g.index].copy(local[g.index]).applyMatrix4(matrix);
          // The body stands on the same skin as its panel nodes (PANEL_GROUND_CLEARANCE). A hull a
          // centimetre lower left every panel lying on the road pressed against its stiff mounts
          // until they tore, with the car just resting on its roof.
          const height = g.height + PANEL_GROUND_CLEARANCE - (g.normal.x * (p.x - g.x) + g.normal.z * (p.z - g.z)) / g.normal.y, depth = (height - p.y) * g.normal.y;
          if (depth <= 0) continue;
          const normal = g.normal, pointVelocity = this.body.pointVelocity(p);
          const speed = Math.max(0, -pointVelocity.dot(normal));
          const j = this.body.contact(p, normal, depth, 0.12, 0.6, false);
          this.recordCollision(j, p, speed);
          // A hull point on the ground is the body scraping the road.
          if (iteration === 0) this.recordSpark(p, normal, pointVelocity, speed, fallback);
          // Routine contact with uneven terrain stays rigid; only a genuinely hard landing dents the body.
          if (speed > 8 && j.length() > this.body.mass * 0.5)
            this.soft.get(this.root)?.panel.impulseAt(j.clone().multiplyScalar(0.02).toArray() as Triple, p.toArray() as Triple);
          weight += depth; deepest = Math.max(deepest, depth); press.addScaledVector(p, depth); pressNormal.addScaledVector(normal, depth);
        }
        if (deepest > .001) shiftedByGround(() => this.body.pushOut(press.multiplyScalar(1 / weight), pressNormal.normalize(), (deepest - .001) * .6));
        weight = 0; deepest = 0; press.set(0, 0, 0); pressNormal.set(0, 0, 0);
        for (const index of walls) {
          const p = world[index].copy(local[index]).applyMatrix4(matrix);
          // The box corners need a broad lateral probe; real hull points only a thin skin. Neither may
          // reach down through the ground clearance: a curb below the body is wheel support.
          const wall = this.mapCollision?.contact(p, fallback ? 0.2 : HULL_WALL_SKIN, false, 0.02);
          if (!wall) continue;
          const pointVelocity = this.body.pointVelocity(wall.point), speed = Math.max(0, -pointVelocity.dot(wall.normal));
          if (iteration === 0) this.recordSpark(wall.point, wall.normal, pointVelocity, speed, fallback);
          const j=this.body.contact(wall.point, wall.normal, wall.depth, 0.18, 0.6, false);
          this.recordCollision(j, wall.point, speed);
          this.impactSpeed=Math.max(this.impactSpeed,speed);
          this.reboundSpeed=Math.max(this.reboundSpeed,this.body.velocity.length());
          this.damageImpact(j,wall.point,wall.bounds,predicted,previous);
          weight += wall.depth; deepest = Math.max(deepest, wall.depth); press.addScaledVector(wall.point, wall.depth); pressNormal.addScaledVector(wall.normal, wall.depth);
        }
        if (deepest > .001 && pressNormal.lengthSq() > 1e-12) this.body.pushOut(press.multiplyScalar(1 / weight), pressNormal.normalize(), (deepest - .001) * .6);
        const vertices = hull.active ? this.hullVertices(hull.local, hull.active, hull.vertexCount, this.body.matrix()) : undefined;
        const mapBody = this.mapCollision?.bodyContact(this.body, vertices);
        if (mapBody) {
          const pointVelocity = this.body.pointVelocity(mapBody.point), speed = Math.max(0, -pointVelocity.dot(mapBody.normal));
          if (iteration === 0) this.recordSpark(mapBody.point, mapBody.normal, pointVelocity, speed, fallback);
          const j = this.body.contact(mapBody.point, mapBody.normal, mapBody.depth, 0.22);
          this.recordCollision(j, mapBody.point, speed);
          this.impactSpeed = Math.max(this.impactSpeed, speed);
          this.reboundSpeed = Math.max(this.reboundSpeed, this.body.velocity.length());
          this.damageImpact(j, mapBody.point, mapBody.bounds, predicted, previous);
        }
        const c = boxContact(this.body, obstacle, vertices);
        if (c) {
          const pointVelocity = this.body.pointVelocity(c.point), speed = Math.max(0, -pointVelocity.dot(c.normal));
          if (iteration === 0) this.recordSpark(c.point, c.normal, pointVelocity, speed, fallback);
          const j = this.body.contact(c.point, c.normal, c.depth, 0.22);
          this.recordCollision(j, c.point, speed);
          this.impactSpeed = Math.max(this.impactSpeed, speed); this.reboundSpeed = Math.max(this.reboundSpeed, this.body.velocity.length());
          this.damageImpact(j, c.point, obstacle, predicted, previous);
        }
      }
      this.timings.contacts += performance.now() - sectionStart; sectionStart = performance.now();
      shiftedByGround(() => this.suspension.resolveGroundContacts());
      this.syncBody(); this.bodySurface?.setFrames(previous, this.root.matrix());
      // The ground pushed the body out by position alone (no velocity): carry deforming panels by the
      // same rigid shift. As anchor motion it reached their nodes as a jolt of hundreds of g, and a
      // centimetre of ground correction bent doors and sills on a slow roll. (Corrections against
      // walls and cars stay anchor motion: there the panels at the front are meant to take it.)
      const correction = groundShift;
      const shifted = Math.abs(correction.elements[12]) + Math.abs(correction.elements[13]) + Math.abs(correction.elements[14]) > 1e-7
        || Math.abs(correction.elements[0] - 1) + Math.abs(correction.elements[5] - 1) + Math.abs(correction.elements[10] - 1) > 1e-9;
      const omega = this.body.omega;
      // Gravity and normal suspension load alone do not require a node solve. Hard accelerations,
      // angular shocks and centrifugal loads can deform panels or overload their attachments.
      const shockReason=this.pendingShock?'external_impulse':this.body.velocity.distanceTo(this.lastVelocity)/dt>25?'linear_acceleration':omega.distanceTo(this.lastOmega)/dt>10?'angular_acceleration':omega.lengthSq()*3>25?'centrifugal_load':undefined;
      const shock = !!shockReason;
      this.pendingShock = false;
      const ordered = [...this.soft.values()].sort((a, b) => Number(b.root) - Number(a.root) || Number(!!b.part.parent) - Number(!!a.part.parent) || Number(a.part === this.hood) - Number(b.part === this.hood));
      for(const [peer,expires]of this.contactPeers){
        if(this.simulationTime>expires||peer.root.world.disposed){this.contactPeers.delete(peer);continue;}
      }
      const movingCarrier = this.body.velocity.lengthSq() > 0.0001 || omega.lengthSq() > 0.0001;
      const sweptCarrier = movingCarrier ? this.body.bounds.clone().applyMatrix4(previous).union(this.body.bounds.clone().applyMatrix4(this.root.matrix())).expandByScalar(0.3) : undefined;
      let freeSurfaceUpdated = false;
      for (const s of ordered) {
        const work=this.panelWorkFor(s);
        const attached = !!s.part.parent || s.root, frame = s.part.matrix();
        if (!attached) this.updateGuard(s);
        if (!s.root && s.part.condition === 0) s.panel.mounts.forEach(m => { m.broken = true; });
        if (attached && shifted && s.activity.deforming) s.panel.shiftRigid(correction.elements);
        if (attached) s.panel.setAnchorFrame(frame.elements);
        if (attached && !s.activity.deforming) {
          if(s.activity.forced)this.wakePanel(s,'local_impulse',work);
          else if(!s.root&&s.part.condition===0&&attached)this.wakePanel(s,'failed_attachment',work);
          else if(attached&&shock)this.wakePanel(s,shockReason!,work);
          else if(attached&&s.activity.threatened(frame,obstacle,this.groundMayReach))this.wakePanel(s,s.activity.threatReason,work);
        }
        if (!attached && (s.activity.deforming || !s.activity.freeBody)) s.activity.makeRigid(frame);
        if (!attached) {
          const free = s.activity.freeBody!, old = free.matrix();
          if (s.activity.resting && free.velocity.lengthSq() === 0 && free.momentum.lengthSq() === 0 && (!sweptCarrier || !free.bounds.clone().applyMatrix4(old).intersectsBox(sweptCarrier))) continue;
          // Sleeping debris above does not consume the body collision mesh.
          // Refresh only for an awake loose part, before its first contact query.
          if (!freeSurfaceUpdated && this.surfaceDirty && tick - this.surfaceTick >= this.physicsFrequency/COLLISION_GEOMETRY_HZ) { this.updateSurface(); this.surfaceDirty = false; freeSurfaceUpdated = true; }
          free.integrate(dt);
          const looseStart=work?performance.now():0;
          const contact = this.freeContacts(free, old, obstacle, true, s.panel.positions, s.guard);
          s.part.local.copy(free.matrix()); s.activity.carry(dt, s.part.local, free); s.activity.rest(dt, contact.supported);
          if(work)work.loose_ms+=performance.now()-looseStart;
        } else if (!s.activity.deforming) s.activity.carry(dt, frame, this.body);
        if (!s.activity.deforming) { if(work)work.rigid_steps++; if (attached) this.moveMounts(s.part); continue; }
        // Active loose XPBD cages also query the body surface during advance().
        if (!attached && !freeSurfaceUpdated && this.surfaceDirty && tick - this.surfaceTick >= this.physicsFrequency/COLLISION_GEOMETRY_HZ) { this.updateSurface(); this.surfaceDirty = false; freeSurfaceUpdated = true; }
        this.timings.activePanels++;
        const solveStart = performance.now();
        s.panel.profiling=this.profileFrame;
        s.panel.advance(dt);
        if(work){const p=s.panel.profile;work.active_steps+=p.steps;work.solve_ms+=performance.now()-solveStart;work.constraints_ms+=p.constraints;work.contacts_ms+=p.contacts;work.ground_ms+=p.groundMs;work.surfaces_ms+=p.surfaceMs;}
        if(this.profileFrame){const p=s.panel.profile;this.timings.nodeSteps+=s.panel.positions.length/3*p.steps;this.timings.beamIterations+=s.panel.beams.length*p.beamPasses;this.timings.panelConstraints+=p.constraints;this.timings.panelContacts+=p.contacts;this.timings.panelUpload+=p.upload;this.timings.panelIntegration+=p.integration;this.timings.panelSurfaceContacts+=p.surfaceMs;this.timings.panelGround+=p.groundMs;}
        if (attached) this.surfaceDirty = true;
        this.timings.panelSolve += performance.now() - solveStart;
        // A panel scraping the road (a hanging bumper, a loose door) throws sparks.
        const slide = s.panel.groundSlide(SPARK_SCRAPE_SPEED);
        if (slide) this.recordSpark(new Vector3(...slide.point), SPARK_GROUND_NORMAL, new Vector3(...slide.velocity), 0);
        if (attached && s.panel.collisionImpact) {
          const hit = s.panel.collisionImpact;
          this.recordCollision(Math.max(hit.impulse, this.body.mass * hit.speed * 0.25), new Vector3(...hit.point), hit.speed);
        }
        if (tick % (this.physicsFrequency/DAMAGE_SAMPLE_HZ) === 0) {
          s.part.condition = Math.min(s.part.condition, s.panel.deformationCondition);
        }
        if (!s.root && !s.panel.attached) s.part.condition = 0;
        if (!s.root && s.part.condition === 0 && s.part.parent) { this.root.world.detach(s.part); this.releasePanel(s); detached = true; }
        if (s.part.parent || s.root) this.moveMounts(s.part);
        if (!s.root && !s.part.parent) {
          const frame = basis(s.panel).multiply(s.inverseBasis), center = centerOf(s.panel.positions); frame.setPosition(center.sub(s.center.clone().applyMatrix4(frame))); s.part.local.copy(frame);
        }
        const sleepStart = performance.now();
        s.activity.settle(dt, s.part.matrix(), !!s.part.parent || s.root);
        if(work){work.sleep_ms+=performance.now()-sleepStart;const reason=s.activity.sleepReason;work.sleep[reason]=(work.sleep[reason]??0)+1;work.max_internal_speed=Math.max(work.max_internal_speed,s.activity.internalSpeed);}
        this.timings.panelSleep += performance.now() - sleepStart;
      }
      this.timings.panels += performance.now() - sectionStart; sectionStart = performance.now();
      if (!freeSurfaceUpdated && this.surfaceDirty && tick - this.surfaceTick >= this.physicsFrequency/COLLISION_GEOMETRY_HZ && (this.contactPeers.size > 0 || [...this.rigid.values()].some(r => !r.part.parent))) {
        this.updateSurface(); this.surfaceDirty = false;
      }
      for (const r of this.rigid.values()) {
        const wasAttached = !!r.part.parent;
        if (wasAttached && (this.suspension.wheels.some(w => w.part === r.part) || r.part.definition.mechanics && (r.part !== this.suspension.mechanics?.block || r.part.condition > 0))) continue;
        const mount = r.part.definition.config.slots.find(s => s.id === r.part.ownSlot), mountPoint = mount ? new Vector3(...mount.position).applyMatrix4(r.part.matrix()) : r.body.position.clone();
        const size = r.body.bounds.getSize(new Vector3()), bracket = Math.max(0.02, Math.min(size.x, size.y, size.z) * 0.2);
        const load = (j: Vector3, point: Vector3) => (j.length() + new Vector3().crossVectors(point.clone().sub(mountPoint), j).length() / bracket) / dt;
        if (wasAttached) { r.body.setFrame(r.part.matrix()); r.body.velocity.copy(incomingVelocity).add(new Vector3().crossVectors(incomingOmega, r.body.position.clone().sub(this.body.position))); r.body.setAngularVelocity(incomingOmega); }
        else r.body.integrate(dt);
        if (wasAttached && r.part.condition === 0) {
          if (r.part === this.suspension.mechanics?.block) { r.body.center.copy(r.body.bounds.getCenter(new Vector3())); r.body.setMass(this.subtreeMass(r.part)); r.body.setFrame(r.part.matrix()); r.body.velocity.copy(incomingVelocity); r.body.setAngularVelocity(incomingOmega); }
          this.root.world.detach(r.part); detached = true;
        }
        // Interior hardware is loaded by the chassis impact above. Its render bounds may overlap
        // the chassis and the ground; resolve physical contacts once it actually breaks loose.
        if (wasAttached && r.part.definition.mechanics) { r.previous.copy(r.body.matrix()); continue; }
        const contact = boxContact(r.body, obstacle);
        if (contact) {
          const j = r.body.contact(contact.point, contact.normal, contact.depth);
          r.peakForce = Math.max(r.peakForce, load(j, contact.point));
          if (wasAttached) r.part.condition = Math.min(r.part.condition, Math.max(0, 1 - r.peakForce / 1800));
          if (r.part.parent && r.part.condition === 0) { this.root.world.detach(r.part); detached = true; }
        }
        if (r.part.parent) for (const point of r.points ? r.points.map(p => p.clone().applyMatrix4(r.part.matrix())) : r.body.corners()) {
          const h = this.terrain.height(point.x, point.z, point.y) - RIGID_GROUND_SLACK;
          if (point.y < h) { const j = r.body.contact(point, this.terrain.normal(point.x, point.z, point.y), h - point.y); r.peakForce = Math.max(r.peakForce, load(j, point)); r.part.condition = Math.min(r.part.condition, Math.max(0, 1 - r.peakForce / 1800)); if (r.part.condition === 0) { this.root.world.detach(r.part); detached = true; break; } }
        }
        if (!r.part.parent) {
          for (const point of r.body.corners()) {
            const h = this.terrain.height(point.x, point.z, point.y); if (point.y < h) r.body.contact(point, this.terrain.normal(point.x, point.z, point.y), h - point.y);
          }
          const corners = r.body.corners(), old = r.previous;
          for (const p of corners) {
            const local = p.clone().applyMatrix4(r.body.matrix().invert()), prev = local.applyMatrix4(old), current = new Float64Array(p.toArray()), contact = this.rigidSurface?.project(current, new Float64Array(prev.toArray()), 0);
            if (contact) { const n = new Vector3(...contact.normal), j = r.body.contact(p, n, new Vector3().fromArray(current).sub(p).dot(n)); this.body.impulse(j.negate(), p); }
          }
          r.part.local.copy(r.body.matrix());
        }
        r.previous.copy(r.body.matrix());
      }
      if (detached) { const omega = this.body.omega; this.body.setMass(vehicleAssemblyMass([...this.root.world.parts.values()].filter(p => this.connected(p)))); this.body.setAngularVelocity(omega); this.updateSurface(); }
      // Retain the dirty flag until a loose part needs collision geometry. Topology
      // changes above still rebuild immediately, removing detached-part ghost faces.
      this.suspension.sync();
      this.lastVelocity.copy(this.body.velocity); this.lastOmega.copy(this.body.omega);
      this.telemetry.tick(dt, tickInput);
      this.timings.other += performance.now() - sectionStart;
    });
  }
  override dispose() {
    this.telemetry.stop('vehicle_dispose');
    if(!this.root.world.disposed)this.reset();
  }
}

/** Up to RIGID_CONTACT_POINTS of a part's sample points, spread over the mesh. */
function shapePoints(samples: ArrayLike<number>): Vector3[] | undefined {
  const count = samples.length / 3;
  if (count < 8) return undefined;
  const step = Math.max(1, Math.ceil(count / RIGID_CONTACT_POINTS)), points: Vector3[] = [];
  for (let i = 0; i < count; i += step) points.push(new Vector3(samples[i * 3], samples[i * 3 + 1], samples[i * 3 + 2]));
  return points;
}
