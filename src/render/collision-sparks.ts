import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, LineBasicMaterial, LineSegments, Vector3,
} from 'three';
import { SPARK_HIT_SPEED, SPARK_SCRAPE_SPEED, type SparkCue } from '../engine/spark-cue';

/**
 * Sparks from metal scraping the road, walls and other cars: short glowing streaks that
 * fall, slow down and bounce off the ground while cooling from white through orange to
 * red. One additive LineSegments draw for all of them; colours exceed 1 so the optional
 * bloom makes them glow. Everything is simulated on the CPU in fixed arrays.
 */

export const MAX_SPARKS = 1500;
const GRAVITY = 9.81, DRAG = 1.6, BOUNCE = .35, GROUND_FRICTION = .6;
/** A scrape throws this many sparks per second for each m/s of slide past the threshold. */
const SCRAPE_SPARKS = 40;
/** A hit bursts this many sparks at once for each m/s of closing speed past the threshold. */
const HIT_SPARKS = 6;
const MAX_SPARKS_PER_CUE = 60;
/** A streak shows the path of this many seconds behind the spark, up to MAX_STREAK metres. */
const STREAK_SECONDS = .022, MAX_STREAK = .7;

export type GroundHeight = (x: number, z: number, reference: number) => number;

/** Hot white-yellow, then orange, then dull red fading out; linear colour, HDR. */
export function sparkColor(heat: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const h = Math.min(1, Math.max(0, heat));
  if (h > .6) { const t = (h - .6) / .4; out[0] = 3 + t * 3; out[1] = 1.3 + t * 3.2; out[2] = .3 + t * 1.9; }
  else if (h > .25) { const t = (h - .25) / .35; out[0] = 1.2 + t * 1.8; out[1] = .18 + t * 1.12; out[2] = .02 + t * .28; }
  else { const t = h / .25; out[0] = 1.2 * t; out[1] = .18 * t; out[2] = .02 * t; }
  return out;
}

/** Number of sparks a contact throws this frame: a burst for a hit (one physics frame, so it
 * must not depend on the frame time) plus a steady stream while scraping. The fraction carries
 * over between frames. */
export function sparkCount(cue: Pick<SparkCue, 'closing' | 'slide'>, seconds: number, carry: number): { count: number; carry: number } {
  const hit = Math.max(0, cue.closing - SPARK_HIT_SPEED) * HIT_SPARKS;
  const scrape = Math.max(0, cue.slide.length() - SPARK_SCRAPE_SPEED) * SCRAPE_SPARKS * Math.max(0, seconds);
  const exact = Math.min(MAX_SPARKS_PER_CUE, hit + scrape) + carry;
  const count = Math.floor(exact);
  return { count, carry: exact - count };
}

export class CollisionSparks {
  readonly group = new Group();
  private readonly position = new Float32Array(MAX_SPARKS * 3);
  private readonly velocity = new Float32Array(MAX_SPARKS * 3);
  private readonly life = new Float32Array(MAX_SPARKS);
  private readonly lifetime = new Float32Array(MAX_SPARKS);
  private readonly vertices = new Float32Array(MAX_SPARKS * 6);
  private readonly colors = new Float32Array(MAX_SPARKS * 6);
  private readonly geometry = new BufferGeometry();
  private readonly material = new LineBasicMaterial({ vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false, fog: false });
  private alive = 0;
  private carry = 0;
  private readonly color: [number, number, number] = [0, 0, 0];
  private readonly scratch = new Vector3();

  constructor(private readonly random: () => number = Math.random) {
    this.geometry.setAttribute('position', new BufferAttribute(this.vertices, 3).setUsage(DynamicDrawUsage));
    this.geometry.setAttribute('color', new BufferAttribute(this.colors, 3).setUsage(DynamicDrawUsage));
    this.geometry.setDrawRange(0, 0);
    const lines = new LineSegments(this.geometry, this.material);
    lines.name = 'Collision sparks'; lines.frustumCulled = false; lines.renderOrder = 4;
    this.group.name = 'Collision sparks'; this.group.add(lines);
  }

  get count(): number { return this.alive; }

  /** Throw sparks for this frame's contacts. */
  emit(cues: readonly SparkCue[], seconds: number): void {
    for (const cue of cues) {
      const result = sparkCount(cue, seconds, this.carry);
      this.carry = result.carry;
      for (let i = 0; i < result.count; i++) this.spawn(cue);
    }
  }

  private spawn(cue: SparkCue): void {
    let index = this.alive;
    // Full: replace a random old spark rather than dropping the newest, brightest ones.
    if (index >= MAX_SPARKS) index = Math.floor(this.random() * MAX_SPARKS); else this.alive++;
    const r = this.random, slide = cue.slide, normal = cue.normal, sliding = slide.length();
    const v = this.scratch;
    // Scrapes throw sparks along the slide, hits spray them out of the surface.
    // Scrapes make a low, tight fan along the slide; only hard hits spray far out of the surface.
    v.copy(slide).multiplyScalar(.55 + r() * .6);
    v.addScaledVector(normal, .25 + r() * (.7 + cue.closing * .4));
    const spread = .5 + sliding * .07 + cue.closing * .25;
    v.x += (r() - .5) * 2 * spread; v.y += r() * spread * .35; v.z += (r() - .5) * 2 * spread;
    const o3 = index * 3;
    this.position[o3] = cue.point.x + normal.x * .02; this.position[o3 + 1] = cue.point.y + normal.y * .02; this.position[o3 + 2] = cue.point.z + normal.z * .02;
    this.velocity[o3] = v.x; this.velocity[o3 + 1] = v.y; this.velocity[o3 + 2] = v.z;
    this.lifetime[index] = this.life[index] = .25 + r() * .65;
  }

  /** Move, bounce and cool the sparks, then rebuild the streaks. */
  update(seconds: number, ground?: GroundHeight): void {
    const dt = Math.min(.05, Math.max(0, seconds)), p = this.position, v = this.velocity, drag = Math.exp(-DRAG * dt);
    for (let i = 0; i < this.alive;) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.remove(i); continue; }
      const o = i * 3;
      v[o] *= drag; v[o + 1] = v[o + 1] * drag - GRAVITY * dt; v[o + 2] *= drag;
      p[o] += v[o] * dt; p[o + 1] += v[o + 1] * dt; p[o + 2] += v[o + 2] * dt;
      if (ground && v[o + 1] < 0) {
        const height = ground(p[o], p[o + 2], p[o + 1] + .5);
        if (height > -999 && p[o + 1] < height) {
          p[o + 1] = height; v[o + 1] = -v[o + 1] * BOUNCE; v[o] *= GROUND_FRICTION; v[o + 2] *= GROUND_FRICTION;
          // Each bounce sheds heat.
          this.life[i] *= .8;
        }
      }
      i++;
    }
    this.rebuild();
  }

  private remove(i: number): void {
    const last = --this.alive;
    if (i === last) return;
    for (let k = 0; k < 3; k++) { this.position[i * 3 + k] = this.position[last * 3 + k]; this.velocity[i * 3 + k] = this.velocity[last * 3 + k]; }
    this.life[i] = this.life[last]; this.lifetime[i] = this.lifetime[last];
  }

  private rebuild(): void {
    const p = this.position, v = this.velocity, out = this.vertices, colors = this.colors;
    for (let i = 0; i < this.alive; i++) {
      const o = i * 3, w = i * 6;
      const speed = Math.hypot(v[o], v[o + 1], v[o + 2]), scale = speed > 0 ? Math.min(STREAK_SECONDS, MAX_STREAK / speed) : 0;
      out[w] = p[o]; out[w + 1] = p[o + 1]; out[w + 2] = p[o + 2];
      out[w + 3] = p[o] - v[o] * scale; out[w + 4] = p[o + 1] - v[o + 1] * scale; out[w + 5] = p[o + 2] - v[o + 2] * scale;
      const [r, g, b] = sparkColor(this.life[i] / this.lifetime[i], this.color);
      colors[w] = r; colors[w + 1] = g; colors[w + 2] = b;
      // The tail is the cooler, fading end of the streak.
      colors[w + 3] = r * .25; colors[w + 4] = g * .12; colors[w + 5] = b * .05;
    }
    this.geometry.setDrawRange(0, this.alive * 2);
    (this.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('color') as BufferAttribute).needsUpdate = true;
  }

  reset(): void { this.alive = 0; this.carry = 0; this.geometry.setDrawRange(0, 0); }

  dispose(): void { this.reset(); this.group.removeFromParent(); this.geometry.dispose(); this.material.dispose(); }
}
