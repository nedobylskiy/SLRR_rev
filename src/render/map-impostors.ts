import {
  Box3, BufferAttribute, BufferGeometry, Color, DoubleSide, LinearFilter, LinearMipmapLinearFilter, Matrix3, Mesh,
  MeshStandardMaterial, OrthographicCamera, RGBAFormat, Scene, ShaderMaterial, Sphere, Texture, UnsignedByteType, Vector2, Vector3,
  Vector4, WebGLRenderTarget, type Material, type WebGLRenderer,
} from 'three';
import type { MapObjectCategory } from './map-object-category';

/**
 * Far map objects as impostors: each model (a tree, a streetlight, a bin) is drawn once from IMPOSTOR_FRAMES
 * directions around its vertical axis into an atlas (colour, object-space normal and, when it glows, emission).
 * A far placement is then one camera-facing quad that blends the two nearest views, lit like the real model.
 *
 * Switching between the model and its impostor is a GPU cross-dissolve: both draw in a band of distances, and
 * each fragment shader keeps a complementary share of screen pixels from the distance to its own placement
 * (MapImpostorFade). The CPU only puts the placements of that band into both batches.
 */
export const IMPOSTOR_FRAMES = 16;
/** Categories that get impostors. */
export const IMPOSTOR_CATEGORIES: readonly MapObjectCategory[] = ['trees', 'streetlights', 'bins'];
const GRID = 4, CELL = 256;

export interface MapImpostorAtlas {
  readonly albedo: Texture;
  readonly normal: Texture;
  /** Emission (lit windows, lamp heads), when the model has any. */
  readonly emissive?: Texture;
  /** One quad (corners in `impCorner`), with bounds that cover the whole model. */
  readonly geometry: BufferGeometry;
  /** Vertical axis x/z, foot y. */
  readonly center: Vector3;
  /** Horizontal radius and height. */
  readonly radius: number;
  readonly height: number;
  dispose(): void;
}

const bakeVertex = /* glsl */`
uniform mat3 uvTransform;
uniform mat3 emissiveTransform;
#ifdef HAS_COLORS
attribute vec3 slrrColor;
#endif
#ifdef HAS_UV1
attribute vec2 uv1;
#endif
varying vec2 vUv;
varying vec2 vEmissiveUv;
varying vec3 vColor;
varying vec3 vObjectNormal;
void main() {
  vUv = (uvTransform * vec3(uv, 1.0)).xy;
#ifdef EMISSIVE_UV1
  vEmissiveUv = (emissiveTransform * vec3(uv1, 1.0)).xy;
#else
  vEmissiveUv = (emissiveTransform * vec3(uv, 1.0)).xy;
#endif
#ifdef HAS_COLORS
  vColor = slrrColor;
#else
  vColor = vec3(1.0);
#endif
  vObjectNormal = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const bakeFragment = /* glsl */`
uniform sampler2D map;
uniform sampler2D emissiveMap;
uniform float useMap;
uniform float useEmissiveMap;
uniform vec3 color;
uniform vec3 emissive;
uniform float cutoff;
uniform float useAlpha;
uniform float vertexColors;
uniform float mode;
varying vec2 vUv;
varying vec2 vEmissiveUv;
varying vec3 vColor;
varying vec3 vObjectNormal;
void main() {
  vec4 c = vec4(color, 1.0);
  if (useMap > 0.5) c *= texture2D(map, vUv);
  c.rgb *= mix(vec3(1.0), vColor, vertexColors);
  if (useAlpha > 0.5 && c.a < cutoff) discard;
  if (mode < 0.5) gl_FragColor = vec4(pow(max(c.rgb, vec3(0.0)), vec3(1.0 / 2.2)), 1.0);
  else if (mode < 1.5) {
    vec3 n = normalize(vObjectNormal) * (gl_FrontFacing ? 1.0 : -1.0);
    gl_FragColor = vec4(n * 0.5 + 0.5, 1.0);
  } else {
    vec3 e = emissive;
    if (useEmissiveMap > 0.5) e *= texture2D(emissiveMap, vEmissiveUv).rgb;
    gl_FragColor = vec4(pow(clamp(e, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
  }
}`;

const glows = (material: Material) => {
  const standard = material as Partial<MeshStandardMaterial>;
  return !!standard.emissive && (standard.emissiveIntensity ?? 1) > 0 && standard.emissive.getHex() !== 0;
};

function bakeMaterial(source: Material, geometry: BufferGeometry, mode: { value: number }, vertexColors: number) {
  const standard = source as Partial<MeshStandardMaterial>;
  const map = standard.map ?? null, emissiveMap = standard.emissiveMap ?? null;
  map?.updateMatrix(); emissiveMap?.updateMatrix();
  const alphaTest = source.alphaTest > 0 ? source.alphaTest : source.transparent ? 0.5 : 0;
  const defines: Record<string, string> = {};
  if (geometry.getAttribute('slrrColor')) defines.HAS_COLORS = '';
  if (geometry.getAttribute('uv1')) { defines.HAS_UV1 = ''; if (emissiveMap?.channel === 1) defines.EMISSIVE_UV1 = ''; }
  return new ShaderMaterial({
    vertexShader: bakeVertex, fragmentShader: bakeFragment, side: DoubleSide, defines,
    uniforms: {
      map: { value: map }, useMap: { value: map ? 1 : 0 },
      uvTransform: { value: map ? map.matrix.clone() : new Matrix3() },
      emissiveMap: { value: emissiveMap }, useEmissiveMap: { value: emissiveMap ? 1 : 0 },
      emissiveTransform: { value: emissiveMap ? emissiveMap.matrix.clone() : new Matrix3() },
      color: { value: (standard.color ?? new Color(1, 1, 1)).clone() },
      emissive: { value: glows(source) ? standard.emissive!.clone().multiplyScalar(standard.emissiveIntensity ?? 1) : new Color(0, 0, 0) },
      cutoff: { value: alphaTest }, useAlpha: { value: alphaTest > 0 ? 1 : 0 },
      vertexColors: { value: vertexColors }, mode,
    },
  });
}

function atlasTarget(name: string) {
  const size = GRID * CELL;
  const target = new WebGLRenderTarget(size, size, {
    type: UnsignedByteType, format: RGBAFormat, depthBuffer: true,
    generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter,
  });
  target.texture.name = name;
  return target;
}

/** Draw a model (the parts of one map object, in its own space) from every impostor direction. */
export function bakeMapImpostor(renderer: WebGLRenderer, parts: readonly Mesh[], vertexColors = 1): MapImpostorAtlas | undefined {
  const box = new Box3(), point = new Vector3();
  for (const part of parts) {
    const position = part.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) box.expandByPoint(point.fromBufferAttribute(position, i));
  }
  if (box.isEmpty()) return;
  const center = new Vector3((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2);
  let radius = 0;
  for (const part of parts) {
    const position = part.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) radius = Math.max(radius, Math.hypot(position.getX(i) - center.x, position.getZ(i) - center.z));
  }
  const height = box.max.y - box.min.y;
  if (!(radius > 0.01 && height > 0.01)) return;
  radius *= 1.02;

  const mode = { value: 0 };
  const scene = new Scene(), materials: ShaderMaterial[] = [];
  let emissive = false;
  for (const part of parts) for (const [group, source] of (Array.isArray(part.material) ? part.material : [part.material]).entries()) {
    emissive ||= glows(source);
    const material = bakeMaterial(source, part.geometry, mode, vertexColors);
    materials.push(material);
    const geometry = Array.isArray(part.material) ? part.geometry.clone() : part.geometry;
    if (Array.isArray(part.material)) {
      // A multi-material part: keep only this material's groups.
      geometry.clearGroups();
      for (const g of part.geometry.groups) if ((g.materialIndex ?? 0) === group) geometry.addGroup(g.start, g.count, 0);
    }
    const mesh = new Mesh(geometry, Array.isArray(part.material) ? [material] : material);
    mesh.frustumCulled = false;
    scene.add(mesh);
  }

  const camera = new OrthographicCamera(-radius, radius, box.max.y, box.min.y, 0.01, radius * 2 + 40);
  const targets = [atlasTarget('Impostor colour'), atlasTarget('Impostor normal'), ...emissive ? [atlasTarget('Impostor emission')] : []];
  const previousTarget = renderer.getRenderTarget(), previousClear = renderer.getClearColor(new Color()), previousAlpha = renderer.getClearAlpha();
  const previousAutoClear = renderer.autoClear, previousShadows = renderer.shadowMap.autoUpdate;
  try {
    renderer.autoClear = false; renderer.shadowMap.autoUpdate = false;
    renderer.setClearColor(0x000000, 0);
    for (const [pass, target] of targets.entries()) {
      mode.value = pass;
      target.viewport.set(0, 0, target.width, target.height); target.scissorTest = false;
      renderer.setRenderTarget(target); renderer.clear(true, true, false);
      for (let frame = 0; frame < IMPOSTOR_FRAMES; frame++) {
        const angle = frame / IMPOSTOR_FRAMES * Math.PI * 2;
        camera.position.set(center.x + Math.sin(angle) * (radius + 20), 0, center.z + Math.cos(angle) * (radius + 20));
        camera.lookAt(center.x, 0, center.z);
        camera.updateMatrixWorld();
        const x = frame % GRID, y = Math.floor(frame / GRID);
        target.viewport.set(x * CELL, y * CELL, CELL, CELL);
        target.scissor.set(x * CELL, y * CELL, CELL, CELL); target.scissorTest = true;
        renderer.setRenderTarget(target);
        renderer.clear(false, true, false);
        renderer.render(scene, camera);
      }
      target.scissorTest = false; target.viewport.set(0, 0, target.width, target.height);
    }
  } finally {
    renderer.setRenderTarget(previousTarget);
    renderer.setClearColor(previousClear, previousAlpha);
    renderer.autoClear = previousAutoClear; renderer.shadowMap.autoUpdate = previousShadows;
    for (const material of materials) material.dispose();
    for (const child of scene.children) if (child instanceof Mesh && !parts.some(part => part.geometry === child.geometry)) child.geometry.dispose();
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
  geometry.setAttribute('impCorner', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.boundingBox = new Box3(new Vector3(center.x - radius, box.min.y, center.z - radius), new Vector3(center.x + radius, box.max.y, center.z + radius));
  geometry.boundingSphere = new Sphere(new Vector3(center.x, box.min.y + height / 2, center.z), Math.hypot(radius, height / 2));
  return {
    albedo: targets[0].texture, normal: targets[1].texture, emissive: targets[2]?.texture, geometry, center, radius, height,
    dispose() { for (const target of targets) target.dispose(); geometry.dispose(); },
  };
}

/** Horizontal distance from the camera to the placement's origin, the same in model and impostor shaders. */
const FADE_VERTEX = /* glsl */`
#ifdef USE_INSTANCING
vec3 slrrFadeOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
#else
vec3 slrrFadeOrigin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
#endif
vSlrrFadeDistance = distance(slrrFadeOrigin.xz, cameraPosition.xz);`;
/** Interleaved gradient noise: a screen-door pattern; the model keeps n < share, the impostor n >= share. */
const FADE_NOISE = /* glsl */`
float slrrFadeNoise() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); }`;

/**
 * Per-category distances of the model / impostor cross-dissolve, shared by every material of that category:
 * x = where models start fading out, y = band width, z = where impostors start fading in, w = where impostors
 * have faded out again (bins). The map stream writes them (MapObjectStream.updateImpostorFade).
 */
export class MapImpostorFade {
  private readonly uniforms = new Map<MapObjectCategory, { value: Vector4 }>();
  private readonly configured = new WeakSet<Material>();
  uniform(category: MapObjectCategory) {
    let uniform = this.uniforms.get(category);
    if (!uniform) { uniform = { value: new Vector4(1e9, 10, 1e9, 1e9) }; this.uniforms.set(category, uniform); }
    return uniform;
  }
  /** A real model of the category: thins out over the band where its impostor thickens. */
  configureModel(material: Material, category: MapObjectCategory) {
    if (!(material instanceof MeshStandardMaterial) || this.configured.has(material)) return;
    this.configured.add(material);
    material.userData.slrrImpostorFade = category;
    const uniform = this.uniform(category), previous = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      shader.uniforms.slrrFade = uniform;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vSlrrFadeDistance;')
        .replace('#include <project_vertex>', `#include <project_vertex>\n${FADE_VERTEX}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform vec4 slrrFade;\nvarying float vSlrrFadeDistance;\n${FADE_NOISE}`)
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
if (slrrFadeNoise() >= 1.0 - smoothstep(slrrFade.x, slrrFade.x + slrrFade.y, vSlrrFadeDistance)) discard;`);
    };
    material.customProgramCacheKey = () => `${key}|slrr-impostor-fade-v1`;
  }
  /** The lit material for the impostor quads of one atlas. */
  createImpostorMaterial(atlas: MapImpostorAtlas, category: MapObjectCategory): MeshStandardMaterial {
    const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.12, side: DoubleSide, alphaTest: 0.4 });
    material.name = `${category} impostor`;
    const uniforms = {
      impAlbedo: { value: atlas.albedo }, impNormal: { value: atlas.normal }, impEmissive: { value: atlas.emissive ?? null },
      impCenter: { value: atlas.center.clone() }, impSize: { value: new Vector2(atlas.radius, atlas.height) },
      impGrid: { value: GRID }, impFrames: { value: IMPOSTOR_FRAMES }, slrrFade: this.uniform(category),
    };
    const glow = !!atlas.emissive;
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
attribute vec2 impCorner;
uniform vec3 impCenter;
uniform vec2 impSize;
uniform float impGrid;
uniform float impFrames;
varying vec2 vImpUv0;
varying vec2 vImpUv1;
varying float vImpBlend;
varying vec3 vImpN0;
varying vec3 vImpN1;
varying vec3 vImpN2;
varying float vSlrrFadeDistance;`)
        .replace('#include <beginnormal_vertex>', `
mat4 impLocal = modelMatrix;
#ifdef USE_INSTANCING
impLocal = impLocal * instanceMatrix;
#endif
vec3 impCamera = (inverse(impLocal) * vec4(cameraPosition, 1.0)).xyz;
vec2 impDir = impCamera.xz - impCenter.xz;
impDir = dot(impDir, impDir) > 1e-8 ? normalize(impDir) : vec2(0.0, 1.0);
// The two baked views either side of the camera direction, and how far between them it is.
float impAt = atan(impDir.x, impDir.y) / (6.28318530718 / impFrames);
float impFrame0 = mod(floor(impAt), impFrames);
float impFrame1 = mod(impFrame0 + 1.0, impFrames);
vImpBlend = fract(impAt);
vImpUv0 = (vec2(mod(impFrame0, impGrid), floor(impFrame0 / impGrid)) + impCorner) / impGrid;
vImpUv1 = (vec2(mod(impFrame1, impGrid), floor(impFrame1 / impGrid)) + impCorner) / impGrid;
mat3 impToView = normalMatrix;
#ifdef USE_INSTANCING
impToView = impToView * mat3(instanceMatrix);
#endif
vImpN0 = impToView * vec3(1.0, 0.0, 0.0);
vImpN1 = impToView * vec3(0.0, 1.0, 0.0);
vImpN2 = impToView * vec3(0.0, 0.0, 1.0);
vec3 objectNormal = vec3(impDir.x, 0.0, impDir.y);
#ifdef USE_TANGENT
vec3 objectTangent = vec3(impDir.y, 0.0, -impDir.x);
#endif`)
        .replace('#include <begin_vertex>', `
vec3 impRight = vec3(impDir.y, 0.0, -impDir.x);
vec3 transformed = impCenter + impRight * (impCorner.x * 2.0 - 1.0) * impSize.x + vec3(0.0, impCorner.y * impSize.y, 0.0);`)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${FADE_VERTEX}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
uniform sampler2D impAlbedo;
uniform sampler2D impNormal;
uniform sampler2D impEmissive;
uniform vec4 slrrFade;
varying vec2 vImpUv0;
varying vec2 vImpUv1;
varying float vImpBlend;
varying vec3 vImpN0;
varying vec3 vImpN1;
varying vec3 vImpN2;
varying float vSlrrFadeDistance;
${FADE_NOISE}
vec4 impSample(sampler2D atlas) { return mix(texture2D(atlas, vImpUv0), texture2D(atlas, vImpUv1), vImpBlend); }`)
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
float impShare = smoothstep(slrrFade.z, slrrFade.z + slrrFade.y, vSlrrFadeDistance) * (1.0 - smoothstep(slrrFade.w - slrrFade.y, slrrFade.w, vSlrrFadeDistance));
if (slrrFadeNoise() < 1.0 - impShare) discard;`)
        .replace('#include <map_fragment>', `
vec4 impColor = impSample(impAlbedo);
diffuseColor.rgb *= impColor.a > 0.0 ? pow(impColor.rgb / impColor.a, vec3(2.2)) : vec3(0.0);
diffuseColor.a = impColor.a;`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
vec4 impPacked = impSample(impNormal);
vec3 impObjectNormal = impPacked.a > 0.0 ? impPacked.rgb / impPacked.a * 2.0 - 1.0 : vec3(0.0, 1.0, 0.0);
normal = normalize(impObjectNormal.x * vImpN0 + impObjectNormal.y * vImpN1 + impObjectNormal.z * vImpN2);`)
        .replace('#include <emissivemap_fragment>', glow ? `
vec4 impGlow = impSample(impEmissive);
totalEmissiveRadiance += impGlow.a > 0.0 ? pow(impGlow.rgb / impGlow.a, vec3(2.2)) : vec3(0.0);` : '');
    };
    material.customProgramCacheKey = () => `slrr-map-impostor-v2|glow:${glow}`;
    return material;
  }
}
