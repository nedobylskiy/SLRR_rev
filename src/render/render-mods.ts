import * as THREE from 'three';
import { DDSLoader } from 'three/addons/loaders/DDSLoader.js';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';
import { ptxTexture } from './ptx-texture';

/**
 * Render mods: script mods that replace textures and materials of the game's models, and draw
 * their own shaders (animated water, refraction) without changing game files or engine code.
 * Mods register here at boot; the viewer consults the registry whenever it builds a model.
 */

/** Which textures or meshes a rule applies to: an asset path (case and slashes ignored), a
 * RegExp tested against the normalized path, or a predicate. */
export type RenderMatch = string | RegExp | ((path: string) => boolean);

/** Where a replacement texture comes from. */
export type TextureSource =
  | string // a file of the game folder ('mods/water/water.png') or a URL (https:, data:, blob:)
  | Blob | ArrayBuffer | Uint8Array
  | THREE.Texture // used as is: a CanvasTexture or VideoTexture can animate
  | (() => TextureSource | Promise<TextureSource>);

export interface MaterialPatchContext {
  readonly mesh: THREE.Mesh;
  /** The material the game built (MeshStandardMaterial with the original texture as `map`). */
  readonly material: THREE.Material;
  /** Normalized asset path of the mesh's diffuse texture, if any. */
  readonly texture?: string;
  /** Mesh (SCX part) name. */
  readonly name: string;
  /** 'map' for map geometry, 'object' for everything else (cars, props, garage). */
  readonly kind: 'map' | 'object';
  readonly three: typeof THREE;
  /** Shared uniforms (time, scene colour, resolution); put them into your ShaderMaterial. */
  readonly uniforms: RenderModUniforms;
  /** Draw meshes with the returned material after the rest of the frame, so `uniforms.slrrSceneColor`
   * holds what is behind them. They no longer cast shadows or show in car reflections. */
  useSceneColor(): void;
  /** Treat meshes with the returned material as a horizontal mirror (water, wet floor): each frame the
   * scene is drawn once more, mirrored about the nearest such surface, into `uniforms.slrrReflection`.
   * Read it with `slrrReflectionLinear` from `RenderMods.shaderChunk`. Implies `useSceneColor`. */
  useReflection(): void;
}

/** Returns a replacement material, or nothing to keep the (possibly edited) original. */
export type MaterialPatcher = (context: MaterialPatchContext) => THREE.Material | void;

export interface RenderModUniforms {
  /** Seconds since the page started. */
  slrrTime: { value: number };
  /** The frame drawn so far (everything except scene-colour meshes), in the same colour encoding
   * as the frame being drawn: copy it to the output unchanged and nothing changes. */
  slrrSceneColor: { value: THREE.Texture | null };
  /** 1 when `slrrSceneColor` holds linear colour (post-processing on), 0 when it holds the
   * sRGB-encoded canvas. Decode with `slrrSceneToLinear` from `RenderMods.shaderChunk`. */
  slrrSceneColorLinear: { value: number };
  /** Drawing-buffer size in pixels; `gl_FragCoord.xy / slrrResolution` is the screen UV. */
  slrrResolution: { value: THREE.Vector2 };
  /** Depth of the frame drawn so far (post-processing on), for `slrrSceneDistance`. */
  slrrSceneDepth: { value: THREE.Texture | null };
  /** 1 when `slrrSceneDepth` is there. Without post-processing the canvas depth cannot be read. */
  slrrSceneDepthAvailable: { value: number };
  /** Main camera near and far planes. */
  slrrCameraNearFar: { value: THREE.Vector2 };
  /** The mirrored scene (linear colour) for `useReflection` materials. */
  slrrReflection: { value: THREE.Texture | null };
  /** World position → reflection texture coordinates (projective). */
  slrrReflectionMatrix: { value: THREE.Matrix4 };
  /** 1 when `slrrReflection` holds this frame's mirror image (0 when the camera is below the mirror). */
  slrrReflectionAvailable: { value: number };
}

/** Settings of the shared reflection pass. */
export interface ReflectionSettings {
  /** Fraction of the drawing-buffer size the mirror image is drawn at. */
  scale: number;
}

export interface FrameInfo { time: number; dt: number; camera: THREE.Camera; renderer: THREE.WebGLRenderer; scene: THREE.Scene }

/** Layer of meshes drawn in the scene-colour pass. The main camera does not draw it in the first pass. */
export const SCENE_COLOR_LAYER = 29;

const normalize = (path: string) => path.replace(/\\/g, '/').replace(/^\.?\//, '').toLowerCase();

function matcher(match: RenderMatch): (path: string) => boolean {
  if (typeof match === 'string') { const wanted = normalize(match); return path => path === wanted || path.endsWith(`/${wanted}`); }
  if (match instanceof RegExp) return path => { match.lastIndex = 0; return match.test(path); };
  return match;
}

interface TextureRule { test: (path: string) => boolean; source: TextureSource }
interface MaterialRule { test: (path: string, name: string) => boolean; patch: MaterialPatcher }

export class RenderMods {
  readonly uniforms: RenderModUniforms = {
    slrrTime: { value: 0 }, slrrSceneColor: { value: null }, slrrSceneColorLinear: { value: 0 }, slrrResolution: { value: new THREE.Vector2(1, 1) },
    slrrSceneDepth: { value: null }, slrrSceneDepthAvailable: { value: 0 }, slrrCameraNearFar: { value: new THREE.Vector2(.1, 1000) },
    slrrReflection: { value: null }, slrrReflectionMatrix: { value: new THREE.Matrix4() }, slrrReflectionAvailable: { value: 0 },
  };
  /** Shared reflection pass settings; lower `scale` for speed. */
  readonly reflection: ReflectionSettings = { scale: .5 };
  /**
   * GLSL declarations of the shared uniforms plus helpers. Paste into a fragment shader; finish with
   * `#include <colorspace_fragment>` so the output matches the frame.
   * - `vec3 slrrSceneLinear(vec2 screenUv)`: the frame behind, linear RGB.
   * - `float slrrSceneDistance(vec2 screenUv)`: view distance of what is behind at that pixel
   *   (1e6 when the depth cannot be read); compare with `slrrFragmentDistance()` to tell what lies in
   *   front of this surface.
   * - `vec3 slrrReflectionLinear(vec3 worldPosition, vec2 offset)`: the mirror image (useReflection).
   */
  readonly shaderChunk = `
uniform float slrrTime;
uniform sampler2D slrrSceneColor;
uniform float slrrSceneColorLinear;
uniform vec2 slrrResolution;
uniform sampler2D slrrSceneDepth;
uniform float slrrSceneDepthAvailable;
uniform vec2 slrrCameraNearFar;
uniform sampler2D slrrReflection;
uniform mat4 slrrReflectionMatrix;
uniform float slrrReflectionAvailable;
vec3 slrrSceneLinear(vec2 screenUv) {
  vec3 c = texture2D(slrrSceneColor, screenUv).rgb;
  if (slrrSceneColorLinear > 0.5) return c;
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
float slrrDepthToDistance(float depth) {
  float n = slrrCameraNearFar.x, f = slrrCameraNearFar.y;
  return n * f / (f - depth * (f - n));
}
float slrrSceneDistance(vec2 screenUv) {
  if (slrrSceneDepthAvailable < 0.5) return 1e6;
  return slrrDepthToDistance(texture2D(slrrSceneDepth, screenUv).r);
}
float slrrFragmentDistance() { return slrrDepthToDistance(gl_FragCoord.z); }
vec3 slrrReflectionLinear(vec3 worldPosition, vec2 offset) {
  vec4 p = slrrReflectionMatrix * vec4(worldPosition, 1.0);
  return texture2D(slrrReflection, clamp(p.xy / p.w + offset, 0.001, 0.999)).rgb;
}
`;
  /** Reads a file of the game folder; set by the game once assets are mounted. */
  readFile?: (path: string) => Promise<Uint8Array>;
  /** Whether the game folder has this file; set with `readFile`. */
  fileExists?: (path: string) => boolean;
  /** True when the game folder (mods included) has the file: for optional files a mod ships. */
  hasFile(path: string): boolean { return this.fileExists?.(path) ?? false; }
  /** Decodes texture bytes by file extension, as the viewer does for game textures. */
  decode: (bytes: Uint8Array, path: string) => Promise<THREE.Texture> = decodeTexture;
  private textureRules: TextureRule[] = [];
  private materialRules: MaterialRule[] = [];
  private frameListeners: ((frame: FrameInfo) => void)[] = [];
  private cache = new Map<TextureSource, Promise<THREE.Texture>>();
  private extraTextures = new Map<TextureSource, Promise<THREE.Texture>>();
  private readonly sceneColorMaterials = new Set<THREE.Material>();
  private readonly reflectionMaterials = new Set<THREE.Material>();
  private readonly boxes = new WeakMap<THREE.Object3D, THREE.Box3>();
  private readonly cameraPosition = new THREE.Vector3();
  private readonly mirrorCamera = new THREE.PerspectiveCamera();
  private readonly mirrorPlane = new THREE.Plane();
  private readonly planeNormal = new THREE.Vector3(0, 1, 0);
  private readonly clipPlane = new THREE.Vector4();
  private readonly q = new THREE.Vector4();
  private reflectionTarget?: THREE.WebGLRenderTarget;
  private mirrorHeight?: number;
  private readonly notReflected: THREE.Object3D[] = [];
  /** Bumped when rules change, so callers can tell that models built earlier are stale. */
  revision = 0;

  /** Replace every texture whose path matches. Returns a function that removes the rule (models built
   * before keep their texture until they are rebuilt). */
  replaceTexture(match: RenderMatch, source: TextureSource): () => void {
    const rule = { test: matcher(match), source };
    this.textureRules.push(rule); this.revision++;
    return () => { this.textureRules = this.textureRules.filter(r => r !== rule); this.revision++; };
  }

  /** Patch the material of every mesh whose diffuse texture path matches (or, with `{ mesh }`,
   * whose SCX part name matches). */
  patchMaterial(match: RenderMatch | { texture?: RenderMatch; mesh?: RenderMatch }, patch: MaterialPatcher): () => void {
    const spec = typeof match === 'object' && !(match instanceof RegExp) ? match : { texture: match };
    const texture = spec.texture === undefined ? undefined : matcher(spec.texture);
    const mesh = spec.mesh === undefined ? undefined : (() => { const m = spec.mesh!; return typeof m === 'string' ? (n: string) => n.toLowerCase() === m.toLowerCase() : matcher(m); })();
    const rule: MaterialRule = { test: (path, name) => (!texture || texture(path)) && (!mesh || mesh(name)), patch };
    this.materialRules.push(rule); this.revision++;
    return () => { this.materialRules = this.materialRules.filter(r => r !== rule); this.revision++; };
  }

  /** Called once per rendered frame, before drawing: animate uniforms, textures, materials. */
  onFrame(listener: (frame: FrameInfo) => void): () => void {
    this.frameListeners.push(listener);
    return () => { this.frameListeners = this.frameListeners.filter(l => l !== listener); };
  }

  /**
   * Loads an extra texture for a material (normal, roughness, detail map) from the same sources as
   * `replaceTexture`. It comes back linear (`NoColorSpace`) with repeat wrapping, as normal and
   * roughness maps need; set `colorSpace = three.SRGBColorSpace` for colour images. Loaded once per
   * source; clone it to give meshes different tiling (clones share the GPU image).
   */
  loadTexture(source: TextureSource): Promise<THREE.Texture> {
    let texture = this.extraTextures.get(source);
    if (!texture) {
      texture = this.load(source).then(loaded => {
        loaded.wrapS = loaded.wrapT = THREE.RepeatWrapping; loaded.needsUpdate = true;
        return loaded;
      });
      this.extraTextures.set(source, texture); texture.catch(() => this.extraTextures.delete(source));
    }
    return texture;
  }

  /**
   * World-space triangles of every mesh in `scene` whose diffuse texture matches: 9 floats per
   * triangle. Instanced and merged map meshes are expanded, hidden (culled) meshes included.
   * `minUp` keeps only triangles whose normal points at least that much up (0.7 ≈ slopes under 45°),
   * whichever way they wind. For scattering grass, stones or decals over a surface type.
   */
  surfaceTriangles(scene: THREE.Object3D, match: RenderMatch, options: { minUp?: number } = {}): Float32Array {
    const test = matcher(match), minUp = options.minUp ?? -1, out: number[] = [];
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), ab = new THREE.Vector3(), ac = new THREE.Vector3();
    const world = new THREE.Matrix4(), instance = new THREE.Matrix4();
    scene.traverse(object => {
      const mesh = object as THREE.Mesh, material = mesh.material;
      if (!mesh.isMesh || !material || Array.isArray(material)) return;
      const path = material.userData.slrrTexturePath as string | undefined;
      if (!path || !test(path)) return;
      const position = mesh.geometry.getAttribute('position'), index = mesh.geometry.index;
      if (!position) return;
      const count = index ? index.count : position.count, instanced = (mesh as THREE.InstancedMesh).isInstancedMesh ? mesh as THREE.InstancedMesh : undefined;
      mesh.updateWorldMatrix(true, false);
      for (let copy = 0; copy < (instanced ? instanced.count : 1); copy++) {
        world.copy(mesh.matrixWorld);
        if (instanced) { instanced.getMatrixAt(copy, instance); world.multiply(instance); }
        for (let i = 0; i + 2 < count; i += 3) {
          a.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(world);
          b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1).applyMatrix4(world);
          c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2).applyMatrix4(world);
          if (minUp > -1) {
            const normal = ab.subVectors(b, a).cross(ac.subVectors(c, a)), length = normal.length();
            if (!(length > 0) || Math.abs(normal.y) / length < minUp) continue;
          }
          out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
        }
      }
    });
    return Float32Array.from(out);
  }

  /** @internal The replacement for a texture path, or undefined. */
  textureFor(path: string): Promise<THREE.Texture> | undefined {
    const normalized = normalize(path);
    const rule = [...this.textureRules].reverse().find(r => r.test(normalized));
    if (!rule) return undefined;
    let texture = this.cache.get(rule.source);
    if (!texture) { texture = this.load(rule.source); this.cache.set(rule.source, texture); texture.catch(() => this.cache.delete(rule.source)); }
    return texture;
  }

  /** @internal Applies the material rules to a mesh the viewer just built. */
  patch(mesh: THREE.Mesh, kind: 'map' | 'object'): void {
    if (!this.materialRules.length || Array.isArray(mesh.material)) return;
    // The viewer records the original texture path: a replaced texture no longer carries it.
    const material0 = mesh.material as THREE.Material, map = (material0 as THREE.MeshStandardMaterial).map;
    const texture: string | undefined = material0.userData.slrrTexturePath ?? (map?.name ? normalize(map.name) : undefined);
    let sceneColor = false, reflection = false;
    for (const rule of this.materialRules) {
      if (!rule.test(texture ?? '', mesh.name)) continue;
      const material = mesh.material as THREE.Material;
      const replaced = rule.patch({ mesh, material, texture, name: mesh.name, kind, three: THREE, uniforms: this.uniforms,
        useSceneColor: () => { sceneColor = true; }, useReflection: () => { sceneColor = reflection = true; } });
      if (replaced && replaced !== material) {
        // Keeps the original texture path, so later rules and surfaceTriangles still find the mesh.
        if (texture && replaced.userData.slrrTexturePath === undefined) replaced.userData.slrrTexturePath = texture;
        mesh.material = replaced;
      }
    }
    // Marked on the final material: the map later copies meshes into instanced and merged meshes
    // that share the material but not the mesh's layers.
    const material = mesh.material as THREE.Material;
    if (sceneColor) { this.sceneColorMaterials.add(material); material.addEventListener('dispose', () => this.sceneColorMaterials.delete(material)); }
    if (reflection) { this.reflectionMaterials.add(material); material.addEventListener('dispose', () => this.reflectionMaterials.delete(material)); }
  }

  /** @internal True when some material asked for the scene colour (the viewer then draws in two passes). */
  get sceneColorWanted(): boolean { return this.sceneColorMaterials.size > 0; }

  /** @internal Moves every visible object drawn with a scene-colour material onto SCENE_COLOR_LAYER,
   * and picks the mirror plane: the top of the reflective object nearest to the camera. */
  assignSceneColorLayer(scene: THREE.Object3D, camera?: THREE.Camera): void {
    const materials = this.sceneColorMaterials, mirrors = this.reflectionMaterials;
    let nearest = Infinity;
    this.mirrorHeight = undefined;
    if (camera) camera.getWorldPosition(this.cameraPosition);
    this.notReflected.length = 0;
    scene.traverseVisible(object => {
      if (object.userData.slrrNoReflection) this.notReflected.push(object);
      const material = (object as THREE.Mesh).material;
      if (!material || Array.isArray(material) || !materials.has(material)) return;
      if (object.layers.mask !== 1 << SCENE_COLOR_LAYER) object.layers.set(SCENE_COLOR_LAYER);
      if (!camera || !mirrors.has(material)) return;
      const box = this.worldBox(object as THREE.Mesh), distance = box.distanceToPoint(this.cameraPosition);
      if (distance < nearest) { nearest = distance; this.mirrorHeight = box.max.y; }
    });
  }

  /** @internal Draws the mirrored scene for `useReflection` materials. Call before the main passes. */
  renderReflection(renderer: THREE.WebGLRenderer, scene: THREE.Object3D, camera: THREE.Camera, width: number, height: number, type: THREE.TextureDataType): void {
    const u = this.uniforms, h = this.mirrorHeight, view = camera as THREE.PerspectiveCamera;
    u.slrrReflectionAvailable.value = 0;
    if (!this.reflectionMaterials.size || h === undefined || !view.isPerspectiveCamera || this.cameraPosition.y <= h + .01) return;
    const w = Math.max(1, Math.round(width * this.reflection.scale)), hh = Math.max(1, Math.round(height * this.reflection.scale));
    let target = this.reflectionTarget;
    if (!target || target.texture.type !== type) {
      target?.dispose();
      target = this.reflectionTarget = new THREE.WebGLRenderTarget(w, hh, { type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true });
    } else if (target.width !== w || target.height !== hh) target.setSize(w, hh);
    // Mirror the camera about the plane y = h (as three's Reflector does).
    const mirror = this.mirrorCamera, e = view.matrixWorld.elements, p = this.cameraPosition;
    mirror.position.set(p.x, 2 * h - p.y, p.z);
    mirror.up.set(e[4], -e[5], e[6]);
    mirror.lookAt(p.x - e[8], 2 * h - (p.y - e[9]), p.z - e[10]);
    mirror.far = view.far; mirror.near = view.near;
    mirror.updateMatrixWorld();
    mirror.projectionMatrix.copy(view.projectionMatrix);
    u.slrrReflectionMatrix.value.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1)
      .multiply(mirror.projectionMatrix).multiply(mirror.matrixWorldInverse);
    // Oblique near plane at the mirror: nothing below the surface shows up in the reflection.
    const plane = this.mirrorPlane.set(this.planeNormal, -h).applyMatrix4(mirror.matrixWorldInverse);
    const clip = this.clipPlane.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant), m = mirror.projectionMatrix.elements;
    const q = this.q.set((Math.sign(clip.x) + m[8]) / m[0], (Math.sign(clip.y) + m[9]) / m[5], -1, (1 + m[10]) / m[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    m[2] = clip.x; m[6] = clip.y; m[10] = clip.z + 1; m[14] = clip.w;
    mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
    mirror.layers.mask = camera.layers.mask & ~(1 << SCENE_COLOR_LAYER);
    const previous = renderer.getRenderTarget(), autoReset = renderer.info.autoReset, shadows = renderer.shadowMap.autoUpdate, autoClear = renderer.autoClear;
    renderer.info.autoReset = false; renderer.shadowMap.autoUpdate = false; renderer.autoClear = true;
    // Objects marked `userData.slrrNoReflection` (dense grass, particles) stay out of the mirror.
    const hidden = this.notReflected;
    for (const object of hidden) object.visible = false;
    try { renderer.setRenderTarget(target); renderer.render(scene, mirror); }
    finally { for (const object of hidden) object.visible = true; renderer.setRenderTarget(previous); renderer.info.autoReset = autoReset; renderer.shadowMap.autoUpdate = shadows; renderer.autoClear = autoClear; }
    u.slrrReflection.value = target.texture;
    u.slrrReflectionAvailable.value = 1;
  }

  private worldBox(mesh: THREE.Mesh): THREE.Box3 {
    let box = this.boxes.get(mesh);
    if (!box) {
      if ((mesh as THREE.InstancedMesh).isInstancedMesh) { (mesh as THREE.InstancedMesh).computeBoundingBox(); box = (mesh as THREE.InstancedMesh).boundingBox!.clone(); }
      else { mesh.geometry.computeBoundingBox(); box = mesh.geometry.boundingBox!.clone(); }
      box.applyMatrix4(mesh.matrixWorld);
      this.boxes.set(mesh, box);
    }
    return box;
  }

  /** @internal Per-frame update, from the viewer. */
  frame(frame: FrameInfo, width: number, height: number): void {
    this.uniforms.slrrTime.value = frame.time;
    this.uniforms.slrrResolution.value.set(width, height);
    for (const listener of this.frameListeners) {
      try { listener(frame); } catch (error) { console.error('Render mod frame listener:', error); }
    }
  }

  private async load(source: TextureSource): Promise<THREE.Texture> {
    if (typeof source === 'function') return this.load(await source());
    if (source instanceof THREE.Texture) return source;
    let bytes: Uint8Array, path = 'texture.png';
    if (typeof source === 'string') {
      path = source;
      if (/^(https?|data|blob):/i.test(source)) bytes = new Uint8Array(await (await fetch(source)).arrayBuffer());
      else if (this.readFile) bytes = await this.readFile(source);
      else throw new Error(`Render mod texture ${source}: the game folder is not mounted`);
      const dataType = /^data:image\/(\w+)/i.exec(source);
      if (dataType) path = `texture.${dataType[1]}`;
    } else if (source instanceof Blob) bytes = new Uint8Array(await source.arrayBuffer());
    else bytes = source instanceof Uint8Array ? source : new Uint8Array(source);
    const texture = await this.decode(bytes, path.split('?')[0]);
    texture.userData.slrrModTexture = true;
    return texture;
  }
}

async function decodeTexture(bytes: Uint8Array, path: string): Promise<THREE.Texture> {
  if (/\.ptx$/i.test(path)) { const texture = await ptxTexture(bytes); texture.name = path; return texture; }
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer]));
  try {
    const texture = /\.dds$/i.test(path) ? await new DDSLoader().loadAsync(url)
      : /\.tga$/i.test(path) ? await new TGALoader().loadAsync(url) : await new THREE.TextureLoader().loadAsync(url);
    // Game textures are authored for DirectX UVs.
    texture.flipY = false; texture.name = path; return texture;
  } finally { URL.revokeObjectURL(url); }
}

/** One registry per page: mods load before or after the viewer exists. */
export const renderMods = new RenderMods();
