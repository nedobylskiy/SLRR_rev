import {
  AddEquation, BufferAttribute, DynamicDrawUsage, CustomBlending, DstColorFactor, OneFactor, Vector2, ZeroFactor, BufferGeometry, DataTexture, LinearFilter, Mesh, RedFormat, ShaderMaterial,
  ClampToEdgeWrapping, Matrix4, UnsignedByteType, Vector3, type Texture,
} from 'three';
import type { Assets } from '../assets';
import { decodeDdsImage } from '../formats/dds-image';
import type { TrafficLamp } from './traffic-lamps';

/**
 * Headlight light on the road without scene lights. The original lamp resources carry a
 * beam pattern (attv_texture, a gobo seen from the lamp) and a distance profile
 * (atth_texture). A flat mesh on the ground ahead of the car projects both per pixel and
 * adds the result, so traffic cars light the road the way the original did, at the cost
 * of one transparent draw per car and without recompiling any scene material.
 */

export const MAX_POOL_LAMPS = 2;
/** Brightness of the projected light (added in linear colour). */
const POOL_GAIN = 3;
/** Farthest road the pool covers ahead of the lamps, in metres. */
const MAX_POOL_LENGTH = 32;
/** Farthest the pool reaches sideways past the outer lamps, in metres. */
const MAX_POOL_HALF_WIDTH = 10;
/** Vertical half-extent of the beam pattern (tangent). Over the lamps' full 127° cone the
 * pattern's bright lower band would land a metre or two under the bumper; over ±24° it lies on
 * the road about 2–10 m ahead of lamps at bumper height, where low beams put it. */
const PATTERN_TAN_V = .45;
/** Horizontal half-extent of the pattern (tangent), at most ±50°. */
const PATTERN_TAN_H = 1.2;

export interface PoolLamp { position: Vector3; direction: Vector3; color: [number, number, number]; range: number; cone: number; beam: PoolBeam }
export interface PoolBeam { horizontal: string; vertical: string; color: [number, number, number]; range: number }

/** Stock traffic headlights are flare-only resources (no spot, no beam textures). They get the
 * racers' standard low beam: cars/racers.rpk spot lamps use these textures with phi 2.22 and range 80. */
export const STOCK_BEAM: Readonly<PoolBeam> & { cone: number } = Object.freeze({
  horizontal: 'cars/racers/textures/light_beams/attH.dds', vertical: 'cars/racers/textures/light_beams/attV.ptx',
  color: [.7, .7, .7] as [number, number, number], range: 80, cone: 2.22,
});

/** Front headlights (channel 4) in the car's frame: spot lamps with their own beam, or white
 * flare-only lamps ahead of the car centre with the stock beam. */
export function poolLamps(definitions: readonly TrafficLamp[]): PoolLamp[] {
  const lamps: PoolLamp[] = [];
  for (const { source, matrix, flags } of definitions) {
    if (!(flags & 4)) continue;
    const position = new Vector3(...source.position).applyMatrix4(matrix);
    let direction: Vector3, beam: PoolBeam, cone: number;
    if (source.beam) {
      direction = new Vector3(...source.direction).transformDirection(matrix);
      beam = source.beam; cone = source.cone;
    } else {
      // Forward is -Z; red/amber running lamps stay sprites.
      if (position.z >= 0 || Math.min(...source.color) < .6) continue;
      direction = new Vector3(0, 0, -1); beam = STOCK_BEAM; cone = STOCK_BEAM.cone;
    }
    // Same baseline aim as the player's spot: never above the horizon.
    direction.y = -Math.abs(direction.y) - .02; direction.normalize();
    lamps.push({ position, direction, color: beam.color, range: beam.range, cone, beam });
  }
  // A pair is enough: keep the outermost left and right lamps.
  lamps.sort((a, b) => a.position.x - b.position.x);
  return lamps.length > MAX_POOL_LAMPS ? [lamps[0], lamps[lamps.length - 1]] : lamps;
}

/** Ground rectangle (car frame, forward is -Z) that the lamps can reach. */
export function poolBounds(lamps: readonly PoolLamp[], groundY: number) {
  const front = Math.min(...lamps.map(lamp => lamp.position.z));
  const length = Math.min(MAX_POOL_LENGTH, Math.max(...lamps.map(lamp => lamp.range)));
  // Wide stock cones would make a huge, mostly black mesh: the bright part of the pattern is narrow.
  const spread = Math.min(MAX_POOL_HALF_WIDTH, Math.max(...lamps.map(lamp => patternExtent(lamp.cone).x)) * length);
  const left = Math.min(...lamps.map(lamp => lamp.position.x)) - spread;
  const right = Math.max(...lamps.map(lamp => lamp.position.x)) + spread;
  return { left, right, near: front + .2, far: front - length, y: groundY + .03, length };
}

export function patternExtent(cone: number): Vector2 {
  return new Vector2(Math.min(PATTERN_TAN_H, Math.tan(Math.min(cone, 2.6) / 2)), PATTERN_TAN_V);
}

/** The stock distance profile drops to its faint tail at about 78% of the range. Scaling the
 * range to the pool keeps that natural cut-off inside the mesh instead of at its far edge. */
export function poolRange(range: number, length: number): number {
  return Math.max(1, Math.min(range, length / .8));
}

const VERTEX = `
varying vec3 vLocal;
void main() { vLocal = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const FRAGMENT = `
uniform sampler2D pattern; uniform sampler2D falloff; uniform float gain; uniform int count; uniform vec2 sides;
uniform vec3 lampPosition[${MAX_POOL_LAMPS}]; uniform vec3 lampForward[${MAX_POOL_LAMPS}];
uniform vec3 lampColor[${MAX_POOL_LAMPS}]; uniform float lampRange[${MAX_POOL_LAMPS}]; uniform vec2 lampTan[${MAX_POOL_LAMPS}];
varying vec3 vLocal;
void main() {
  vec3 light = vec3(0.0);
  for (int i = 0; i < ${MAX_POOL_LAMPS}; i++) {
    if (i >= count) break;
    vec3 f = lampForward[i], v = vLocal - lampPosition[i];
    float depth = dot(v, f);
    if (depth <= 0.05) continue;
    vec3 r = normalize(cross(f, vec3(0.0, 1.0, 0.0))), u = cross(r, f);
    // Gobo coordinates: tangents across the pattern's extent; image top is up.
    vec2 uv = 0.5 + vec2(dot(v, r), dot(v, u)) / (depth * 2.0 * lampTan[i]);
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) continue;
    float beam = texture2D(pattern, uv).r;
    float reach = length(v) / lampRange[i];
    float distance = texture2D(falloff, vec2(clamp(reach, 0.0, 1.0), 0.5)).r;
    // Both textures end abruptly (the pattern's lower edge, the profile's cut at 78%): ease the
    // light in over the first metres and out before the cut so neither edge draws a line.
    distance *= smoothstep(1.0, 6.0, depth) * smoothstep(0.8, 0.45, reach);
    light += lampColor[i] * beam * distance;
  }
  // The distance profile ends inside the mesh; fade the sides so the rectangle never shows.
  light *= smoothstep(sides.x, sides.x + 3.0, vLocal.x) * smoothstep(sides.y, sides.y - 3.0, vLocal.x);
  // Blended as dst * (1 + light): the surface's own colour is lit, so dark asphalt stays dark
  // and bright markings light up, like illumination rather than a glowing sticker.
  gl_FragColor = vec4(light * gain, 1.0);
}`;

const textures = new WeakMap<Assets, Map<string, Promise<Texture>>>();
function cached(assets: Assets, path: string, load: () => Promise<Texture>): Promise<Texture> {
  let cache = textures.get(assets);
  if (!cache) { cache = new Map(); textures.set(assets, cache); }
  let pending = cache.get(path);
  if (!pending) {
    pending = load(); cache.set(path, pending);
    pending.catch(() => { if (cache!.get(path) === pending) cache!.delete(path); });
  }
  return pending;
}

function redTexture(width: number, height: number, red: Uint8Array): Texture {
  const texture = new DataTexture(red, width, height, RedFormat, UnsignedByteType);
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.wrapS = texture.wrapT = ClampToEdgeWrapping;
  texture.flipY = false; texture.needsUpdate = true;
  return texture;
}

/** PTX: JPEG colour plus JPEG alpha; the beam pattern is the alpha (both carry the same image). */
async function patternTexture(assets: Assets, path: string): Promise<Texture> {
  const bytes = await assets.read(path);
  let image: ImageBitmap;
  if (/\.ptx$/i.test(path)) {
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const colorSize = header.getUint32(20, true), alphaSize = header.getUint32(24, true);
    if (bytes.length < 36 || !alphaSize || 36 + colorSize + alphaSize > bytes.length) throw new Error(`Invalid beam pattern PTX: ${path}`);
    image = await createImageBitmap(new Blob([Uint8Array.from(bytes.subarray(36 + colorSize, 36 + colorSize + alphaSize))], { type: 'image/jpeg' }));
  } else if (/\.dds$/i.test(path)) {
    const dds = decodeDdsImage(bytes), red = new Uint8Array(dds.width * dds.height);
    for (let i = 0; i < red.length; i++) red[i] = dds.data[i * 4];
    return flipRows(redTexture(dds.width, dds.height, red), dds.width, dds.height);
  } else image = await createImageBitmap(new Blob([Uint8Array.from(bytes)]));
  try {
    const canvas = new OffscreenCanvas(image.width, image.height), context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Beam pattern canvas unavailable');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data, red = new Uint8Array(image.width * image.height);
    for (let i = 0; i < red.length; i++) red[i] = pixels[i * 4];
    // Canvas rows run top-down; the shader samples with v = 1 at the top of the image.
    return flipRows(redTexture(image.width, image.height, red), image.width, image.height);
  } finally { image.close(); }
}

function flipRows(texture: Texture, width: number, height: number): Texture {
  const data = (texture as DataTexture).image.data as Uint8Array, row = new Uint8Array(width);
  for (let y = 0; y < height >> 1; y++) {
    const a = y * width, b = (height - 1 - y) * width;
    row.set(data.subarray(a, a + width)); data.copyWithin(a, b, b + width); data.set(row, b);
  }
  texture.needsUpdate = true;
  return texture;
}

/** Distance profile: the first row of the DDS (256×4 in the stock game). */
async function falloffTexture(assets: Assets, path: string): Promise<Texture> {
  const bytes = await assets.read(path);
  const dds = decodeDdsImage(bytes), red = new Uint8Array(dds.width);
  for (let x = 0; x < dds.width; x++) red[x] = dds.data[x * 4];
  return redTexture(dds.width, 1, red);
}

/** Grid resolution: across, and along the road (rows bunch up near the lamps, where the
 * light is brightest and the road is closest to the camera). */
const POOL_COLUMNS = 7, POOL_ROWS = 10;
/** Lift above the road so the pool does not z-fight with it between grid vertices. */
const POOL_LIFT = .05;

/** Flat grid over the pool bounds, in the car frame. */
export function poolGrid(bounds: ReturnType<typeof poolBounds>): Float32Array {
  const positions = new Float32Array(POOL_COLUMNS * POOL_ROWS * 3);
  for (let row = 0, i = 0; row < POOL_ROWS; row++) {
    const t = (row / (POOL_ROWS - 1)) ** 1.4, z = bounds.near + (bounds.far - bounds.near) * t;
    for (let column = 0; column < POOL_COLUMNS; column++, i += 3) {
      positions[i] = bounds.left + (bounds.right - bounds.left) * column / (POOL_COLUMNS - 1);
      positions[i + 1] = bounds.y; positions[i + 2] = z;
    }
  }
  return positions;
}

function gridIndex(): number[] {
  const index: number[] = [];
  for (let row = 0; row < POOL_ROWS - 1; row++) for (let column = 0; column < POOL_COLUMNS - 1; column++) {
    const a = row * POOL_COLUMNS + column, b = a + 1, c = a + POOL_COLUMNS, d = c + 1;
    index.push(a, b, c, c, b, d);
  }
  return index;
}

export type GroundHeight = (x: number, z: number, reference: number) => number;
const point = new Vector3(), inverse = new Matrix4();

/**
 * Drape the pool over the road: each grid vertex drops (or rises) to the ground under it. The
 * car's matrix places the flat grid in the world; heights come from the map terrain, and the
 * result goes back to the car frame, where the lamps project. Vertices with no ground below
 * keep their flat height. The pool needs its own geometry (see ownLightPoolGeometry).
 */
export function conformLightPool(mesh: Mesh, carMatrix: Matrix4, height: GroundHeight): void {
  const rest = mesh.userData.poolRest as Float32Array | undefined;
  if (!rest) return;
  const attribute = mesh.geometry.getAttribute('position') as BufferAttribute, positions = attribute.array as Float32Array;
  inverse.copy(carMatrix).invert();
  for (let i = 0; i < rest.length; i += 3) {
    point.set(rest[i], rest[i + 1], rest[i + 2]).applyMatrix4(carMatrix);
    // Look from a little above, so a road rising ahead is found instead of the ground under it.
    const ground = height(point.x, point.z, point.y + 2);
    if (ground > -999) point.y = ground + POOL_LIFT;
    point.applyMatrix4(inverse);
    positions[i] = point.x; positions[i + 1] = point.y; positions[i + 2] = point.z;
  }
  attribute.needsUpdate = true;
  mesh.geometry.computeBoundingSphere();
}

/** A car's own copy of the shared pool: same material, own vertices to drape. */
export function ownLightPool(template: Mesh): Mesh {
  const mesh = template.clone();
  mesh.geometry = template.geometry.clone();
  // Object3D.clone copies userData through JSON, which turns typed arrays into plain objects.
  mesh.userData.poolRest = template.userData.poolRest;
  return mesh;
}

/** One light pool for a car model; clones of the returned mesh share geometry and material. */
export async function createLightPool(definitions: readonly TrafficLamp[], groundY: number, assets: Assets): Promise<Mesh | undefined> {
  const lamps = poolLamps(definitions);
  if (!lamps.length) return;
  // One pattern per pool: the lamps of a pair share their resource.
  const { vertical, horizontal } = lamps[0].beam;
  const [pattern, falloff] = await Promise.all([
    cached(assets, vertical, () => patternTexture(assets, vertical)),
    cached(assets, horizontal, () => falloffTexture(assets, horizontal)),
  ]);
  const bounds = poolBounds(lamps, groundY);
  const geometry = new BufferGeometry(), rest = poolGrid(bounds);
  geometry.setAttribute('position', new BufferAttribute(rest.slice(), 3).setUsage(DynamicDrawUsage));
  geometry.setIndex(gridIndex());
  geometry.computeBoundingSphere();
  const pad = <T>(values: T[], fill: T) => [...values, ...Array(MAX_POOL_LAMPS - values.length).fill(fill)];
  const material = new ShaderMaterial({
    vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false,
    blending: CustomBlending, blendEquation: AddEquation, blendSrc: DstColorFactor, blendDst: OneFactor,
    blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, fog: false, toneMapped: false,
    uniforms: {
      pattern: { value: pattern }, falloff: { value: falloff }, gain: { value: POOL_GAIN }, count: { value: lamps.length },
      sides: { value: new Vector2(bounds.left, bounds.right) },
      lampPosition: { value: pad(lamps.map(lamp => lamp.position), new Vector3()) },
      lampForward: { value: pad(lamps.map(lamp => lamp.direction), new Vector3(0, 0, -1)) },
      lampColor: { value: pad(lamps.map(lamp => new Vector3(...lamp.color)), new Vector3()) },
      lampRange: { value: pad(lamps.map(lamp => poolRange(lamp.range, bounds.length)), 1) },
      lampTan: { value: pad(lamps.map(lamp => patternExtent(lamp.cone)), new Vector2(1, 1)) },
    },
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'Headlight light pool'; mesh.renderOrder = 1; mesh.castShadow = mesh.receiveShadow = false;
  mesh.userData.lightFlags = 4; mesh.userData.trafficEffect = true; mesh.userData.poolRest = rest;
  return mesh;
}
