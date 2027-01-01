import type {CpuWorkProfile} from '../runtime/cpu-work-profile';
import { Box3, Matrix4, Triangle, Vector3 } from 'three';
import type { ScxModel } from '../formats/scx';
import { orientedBoxContact, type RigidBody3D } from './rigid-body-3d';

interface Wall { triangle: Triangle; normal: Vector3; minY: number; maxY: number; bounds: Box3 }
interface StaticBox { id:number; interact?: (body:RigidBody3D,hit:NonNullable<ReturnType<typeof orientedBoxContact>>)=>void; matrix: Matrix4; inverse: Matrix4; half: Vector3; bounds: Box3 }

/** Static, two-sided side contacts from original map meshes. Road support is handled by MapTerrain. */
export class MapCollision {
  private readonly cells = new Map<string, Wall[]>();
  private readonly boxCells = new Map<string, StaticBox[]>();
  private readonly allBoxes: StaticBox[] = [];
  private readonly allWalls: Wall[] = [];
  private readonly size = 8;
  walls = 0;
  boxes = 0;
  revision=0;
  private nextBoxId=1;
  physicsBoxes(){return this.allBoxes.map(b=>({id:b.id,matrix:b.matrix.toArray(),half:b.half.toArray(),interactive:!!b.interact}));}
  physicsWalls(){return this.allWalls.flatMap(w=>[...w.triangle.a.toArray(),...w.triangle.b.toArray(),...w.triangle.c.toArray()]);}
  interactPhysicsBox(id:number,body:RigidBody3D,hit:NonNullable<ReturnType<typeof orientedBoxContact>>){this.allBoxes.find(b=>b.id===id)?.interact?.(body,hit);}
  replacePhysicsBoxes(rows:ReturnType<MapCollision['physicsBoxes']>,interact?:(id:number,body:RigidBody3D,hit:NonNullable<ReturnType<typeof orientedBoxContact>>)=>void){
    this.allBoxes.length=0;this.boxCells.clear();this.boxes=0;
    for(const row of rows)this.addBox(new Matrix4().fromArray(row.matrix),new Vector3().fromArray(row.half),row.interactive?(body,hit)=>interact?.(row.id,body,hit):undefined);
  }
  /** Original CFG `body ... box hx hy hz`, placed by the map object pose. */
  addBox(matrix: Matrix4, half: Vector3, interact?:StaticBox["interact"]) {
    if (![half.x, half.y, half.z].every(n => Number.isFinite(n) && n > 0)) return () => {};
    const bounds = new Box3(new Vector3(-half.x, -half.y, -half.z), half.clone()).applyMatrix4(matrix);
    const box: StaticBox = { id:this.nextBoxId++,interact, matrix: matrix.clone(), inverse: matrix.clone().invert(), half: half.clone(), bounds };
    const x0 = Math.floor((bounds.min.x - 0.3) / this.size), x1 = Math.floor((bounds.max.x + 0.3) / this.size);
    const z0 = Math.floor((bounds.min.z - 0.3) / this.size), z1 = Math.floor((bounds.max.z + 0.3) / this.size);
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > 4096) return () => {};
    const keys: string[] = [];
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const key = `${x},${z}`, list = this.boxCells.get(key) ?? [];
      if (!list.length) this.boxCells.set(key, list);
      list.push(box);
      keys.push(key);
    }
    this.allBoxes.push(box);
    this.boxes++;
    this.revision++;
    let removed = false;
    return () => {
      if (removed) return;
      removed = true;
      for (const key of keys) {
        const list = this.boxCells.get(key)!;
        list.splice(list.indexOf(box), 1);
        if (!list.length) this.boxCells.delete(key);
      }
      this.allBoxes.splice(this.allBoxes.indexOf(box), 1);
      this.boxes--;
      this.revision++;
    };
  }
  add(model: ScxModel) {
    for (const mesh of model.meshes) {
      const p = mesh.positions, indices = mesh.indices;
      for (let i = 0; i < indices.length; i += 3) {
        const point = (index: number) => new Vector3(p[index * 3] * 0.01, p[index * 3 + 1] * 0.01, p[index * 3 + 2] * 0.01);
        const triangle = new Triangle(point(indices[i]), point(indices[i + 1]), point(indices[i + 2]));
        const normal = triangle.getNormal(new Vector3());
        if (normal.lengthSq() < 0.5 || Math.abs(normal.y) > 0.7) continue;
        const vertices = [triangle.a, triangle.b, triangle.c];
        const minY = Math.min(...vertices.map(v => v.y)), maxY = Math.max(...vertices.map(v => v.y));
        if (maxY < -20 || minY > 50) continue;
        const x0 = Math.floor((Math.min(...vertices.map(v => v.x)) - 0.3) / this.size);
        const x1 = Math.floor((Math.max(...vertices.map(v => v.x)) + 0.3) / this.size);
        const z0 = Math.floor((Math.min(...vertices.map(v => v.z)) - 0.3) / this.size);
        const z1 = Math.floor((Math.max(...vertices.map(v => v.z)) + 0.3) / this.size);
        if ((x1 - x0 + 1) * (z1 - z0 + 1) > 4096) continue;
        const wall = { triangle, normal, minY, maxY, bounds: new Box3().setFromPoints(vertices) };
        for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
          const key = `${x},${z}`, list = this.cells.get(key) ?? [];
          if (!list.length) this.cells.set(key, list);
          list.push(wall);
        }
        this.allWalls.push(wall);
        this.walls++;
      }
    }
  }
  forEachBox(visit: (matrix: Matrix4, half: Vector3) => void) { for (const box of this.allBoxes) visit(box.matrix, box.half); }
  forEachWall(visit: (triangle: Triangle) => void) { for (const wall of this.allWalls) visit(wall.triangle); }
  /** Conservative support bounds for sleeping panel cages; exact rays run only nearby. */
  maySupport(bounds: Box3): boolean {
    for (let x = Math.floor(bounds.min.x / this.size); x <= Math.floor(bounds.max.x / this.size); x++)
      for (let z = Math.floor(bounds.min.z / this.size); z <= Math.floor(bounds.max.z / this.size); z++)
        for (const box of this.boxCells.get(`${x},${z}`) ?? []) {
          const b = box.bounds;
          if (b.max.y >= bounds.min.y - 0.025 && b.min.y <= bounds.max.y + 0.5
            && b.max.x >= bounds.min.x && b.min.x <= bounds.max.x && b.max.z >= bounds.min.z && b.min.z <= bounds.max.z) return true;
        }
    return false;
  }

  /** Downward wheel support from original CFG boxes, respecting their object and body poses. */
  support(x: number, z: number, fromY: number,profile?:CpuWorkProfile): { height: number; normal: Vector3 } | undefined {
    profile?.add('object_support_queries_count');
    const boxes = this.boxCells.get(`${Math.floor(x / this.size)},${Math.floor(z / this.size)}`);
    if (!boxes) return;
    const origin = new Vector3(x, fromY, z), direction = new Vector3(0, -1, 0);
    let best: { height: number; normal: Vector3 } | undefined;
    for (const box of boxes) {
      if(box.interact)continue;
      profile?.add('object_box_candidates_count');
      if (x < box.bounds.min.x || x > box.bounds.max.x || z < box.bounds.min.z || z > box.bounds.max.z || fromY < box.bounds.min.y) continue;
      profile?.add('object_box_ray_tests_count');
      const local = origin.clone().applyMatrix4(box.inverse), ray = direction.clone().transformDirection(box.inverse);
      let near = -Infinity, far = Infinity, face = new Vector3();
      for (let axis = 0; axis < 3; axis++) {
        const o = local.getComponent(axis), d = ray.getComponent(axis), half = box.half.getComponent(axis);
        if (Math.abs(d) < 1e-10) { if (Math.abs(o) > half) { far = -Infinity; break; } continue; }
        const a = (-half - o) / d, b = (half - o) / d;
        const entry = Math.min(a, b), exit = Math.max(a, b);
        if (entry > near) { near = entry; face.set(0, 0, 0).setComponent(axis, a < b ? -1 : 1); }
        far = Math.min(far, exit);
      }
      if (near < 0 || near > far || !Number.isFinite(near)) continue;
      const normal = face.transformDirection(box.matrix);
      if (normal.y <= 0.1) continue;
      const height = fromY - near;
      if (!best || height > best.height) best = { height, normal };
    }
    return best;
  }
  /** CFG bodies are tested against the complete chassis, so thin tree trunks cannot slip between corner probes. */
  bodyContact(body: RigidBody3D, vertices: readonly Vector3[] = body.corners()): { point: Vector3; normal: Vector3; depth: number; bounds: Box3 } | undefined {
    const bounds = new Box3().setFromPoints(vertices as Vector3[]), candidates = new Set<StaticBox>();
    const x0 = Math.floor(bounds.min.x / this.size), x1 = Math.floor(bounds.max.x / this.size);
    const z0 = Math.floor(bounds.min.z / this.size), z1 = Math.floor(bounds.max.z / this.size);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      for (const box of this.boxCells.get(`${x},${z}`) ?? []) candidates.add(box);
    }
    let nearest: { point: Vector3; normal: Vector3; depth: number; bounds: Box3 } | undefined;
    for (const box of candidates) {
      if (!bounds.intersectsBox(box.bounds)) continue;
      const hit = orientedBoxContact(body, box.matrix, box.half, vertices);
      if(hit&&box.interact){box.interact(body,hit);continue;}
      if (hit && (!nearest || hit.depth > nearest.depth)) nearest = { ...hit, bounds: box.bounds };
    }
    return nearest;
  }
  /** Point probes can keep a broad lateral skin without extending a chassis
   * down through its actual ground clearance. Sphere callers retain radius padding. */
  contact(point: Vector3, radius = 0.2, includeBoxes = true, verticalPadding = radius): { point: Vector3; normal: Vector3; depth: number; bounds: Box3 } | undefined {
    const list = this.cells.get(`${Math.floor(point.x / this.size)},${Math.floor(point.z / this.size)}`);
    const boxes = includeBoxes ? this.boxCells.get(`${Math.floor(point.x / this.size)},${Math.floor(point.z / this.size)}`) : undefined;
    if (!list && !boxes) return;
    let nearest: { point: Vector3; normal: Vector3; depth: number; bounds: Box3 } | undefined;
    const closest = new Vector3(), sliceA = new Vector3(), sliceB = new Vector3();
    for (const wall of list ?? []) {
      const b=wall.bounds;
      if(point.x<b.min.x-radius||point.x>b.max.x+radius||point.z<b.min.z-radius||point.z>b.max.z+radius)continue;
      if (point.y < wall.minY - verticalPadding || point.y > wall.maxY + verticalPadding) continue;
      if (verticalPadding < radius) {
        // Slice at the chassis height, not the triangle-wide height range: a
        // long curb on a grade can have a high far end but be low right here.
        const y = Math.max(wall.minY, Math.min(wall.maxY, point.y));
        let count = 0;
        for(let i=0;i<3;i++){
          const u=i===0?wall.triangle.a:i===1?wall.triangle.b:wall.triangle.c;
          const v=i===0?wall.triangle.b:i===1?wall.triangle.c:wall.triangle.a;
          if ((u.y < y && v.y < y) || (u.y > y && v.y > y)) continue;
          const flat=Math.abs(v.y-u.y)<1e-10;
          for(let endpoint=0;endpoint<(flat?2:1);endpoint++){
            const t=flat?endpoint:(y-u.y)/(v.y-u.y);
            const x=u.x+(v.x-u.x)*t,z=u.z+(v.z-u.z)*t;
            if(!count){sliceA.set(x,y,z);count=1;}
            else if((x-sliceA.x)**2+(z-sliceA.z)**2>1e-14){sliceB.set(x,y,z);count=2;}
          }
        }
        if (!count) continue;
        closest.copy(sliceA);
        if (count>1) {
          const dx=sliceB.x-sliceA.x,dz=sliceB.z-sliceA.z;
          const t=Math.max(0,Math.min(1,((point.x-sliceA.x)*dx+(point.z-sliceA.z)*dz)/(dx*dx+dz*dz)));
          closest.x+=dx*t; closest.z+=dz*t;
        }
      } else wall.triangle.closestPointToPoint(point, closest);
      const d2 = point.distanceToSquared(closest);
      if (d2 >= radius * radius) continue;
      const distance = Math.sqrt(d2), normal = distance > 1e-7
        ? point.clone().sub(closest).divideScalar(distance)
        : wall.normal.clone().multiplyScalar(Math.sign(point.clone().sub(wall.triangle.a).dot(wall.normal)) || 1);
      const depth = radius - distance;
      if (!nearest || depth > nearest.depth) nearest = { point: closest.clone(), normal, depth, bounds: wall.bounds };
    }
    for (const box of boxes ?? []) {
      if(box.interact)continue;
      const b=box.bounds;
      if(point.x<b.min.x-radius||point.x>b.max.x+radius||point.z<b.min.z-radius||point.z>b.max.z+radius)continue;
      if (point.y < box.bounds.min.y - verticalPadding || point.y > box.bounds.max.y + verticalPadding) continue;
      const local = point.clone().applyMatrix4(box.inverse);
      closest.copy(local).clamp(box.half.clone().negate(), box.half);
      const delta = local.clone().sub(closest), distance = delta.length();
      if (distance >= radius) continue;
      let normal: Vector3, depth: number;
      if (distance > 1e-8) { normal = delta.divideScalar(distance); depth = radius - distance; }
      else {
        const margins = [box.half.x - Math.abs(local.x), box.half.y - Math.abs(local.y), box.half.z - Math.abs(local.z)];
        const axis = margins.indexOf(Math.min(...margins)); normal = new Vector3().setComponent(axis, Math.sign(local.getComponent(axis)) || 1);
        closest.setComponent(axis, normal.getComponent(axis) * box.half.getComponent(axis)); depth = radius + margins[axis];
      }
      normal.transformDirection(box.matrix);
      // The next candidate reuses `closest`; a retained contact must own its point.
      const hit = { point: closest.clone().applyMatrix4(box.matrix), normal, depth, bounds: box.bounds };
      if (!nearest || hit.depth > nearest.depth) nearest = hit;
    }
    return nearest;
  }
}
