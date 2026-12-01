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
  readonly uniforms: RenderModUniforms = { slrrTime: { value: 0 }, slrrSceneColor: { value: null }, slrrSceneColorLinear: { value: 0 }, slrrResolution: { value: new THREE.Vector2(1, 1) } };
  /** GLSL declarations of the shared uniforms plus `vec3 slrrSceneLinear(vec2 screenUv)`, which reads
   * the scene colour as linear RGB. Paste into a fragment shader; finish with
   * `#include <colorspace_fragment>` so the output matches the frame. */
  readonly shaderChunk = `
uniform float slrrTime;
uniform sampler2D slrrSceneColor;
uniform float slrrSceneColorLinear;
uniform vec2 slrrResolution;
vec3 slrrSceneLinear(vec2 screenUv) {
  vec3 c = texture2D(slrrSceneColor, screenUv).rgb;
  if (slrrSceneColorLinear > 0.5) return c;
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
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
    let sceneColor = false;
    for (const rule of this.materialRules) {
      if (!rule.test(texture ?? '', mesh.name)) continue;
      const material = mesh.material as THREE.Material;
      const replaced = rule.patch({ mesh, material, texture, name: mesh.name, kind, three: THREE, uniforms: this.uniforms,
        useSceneColor: () => { sceneColor = true; } });
      if (replaced && replaced !== material) mesh.material = replaced;
    }
    // Marked on the final material: the map later copies meshes into instanced and merged meshes
    // that share the material but not the mesh's layers.
    if (sceneColor) { const material = mesh.material as THREE.Material; this.sceneColorMaterials.add(material); material.addEventListener('dispose', () => this.sceneColorMaterials.delete(material)); }
  }

  /** @internal True when some material asked for the scene colour (the viewer then draws in two passes). */
  get sceneColorWanted(): boolean { return this.sceneColorMaterials.size > 0; }

  /** @internal Moves every visible object drawn with a scene-colour material onto SCENE_COLOR_LAYER. */
  assignSceneColorLayer(scene: THREE.Object3D): void {
    const materials = this.sceneColorMaterials;
    scene.traverseVisible(object => {
      const material = (object as THREE.Mesh).material;
      if (material && !Array.isArray(material) && materials.has(material) && object.layers.mask !== 1 << SCENE_COLOR_LAYER) object.layers.set(SCENE_COLOR_LAYER);
    });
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
