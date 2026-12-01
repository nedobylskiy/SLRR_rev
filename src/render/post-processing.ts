import {
  AdditiveBlending, DepthTexture, FramebufferTexture, type Scene, HalfFloatType, LinearFilter, Mesh, NearestFilter, NoBlending, OrthographicCamera, PlaneGeometry,
  RGBAFormat, ShaderMaterial, UnsignedByteType, Vector2, WebGLRenderTarget,
  type Camera, type Object3D, type Texture, type TextureDataType, type WebGLRenderer,
} from 'three';
import { renderMods, SCENE_COLOR_LAYER } from './render-mods';
import { balanceExposureRange, DEFAULT_POST_FX, postFxActive, type PostFxSettings } from './post-fx-settings';

/** Mid-grey the light balance steers the (centre-weighted, log) average towards. */
const BALANCE_KEY = .18;
/** Seconds-based adaptation rates: the eye opens up slowly and closes faster. */
const ADAPT_TO_DARK = 1.2, ADAPT_TO_BRIGHT = 2.5;
const MAX_BLOOM_LEVELS = 6, LUMINANCE_SIZE = 32;

const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** Scene colour → first bloom level: 4-tap box with a soft-knee threshold. Each tap is
 * weighted by 1/(1+luma) so single very bright pixels do not flicker into big blobs. */
const PREFILTER = `
uniform sampler2D tInput; uniform vec2 texel; uniform float threshold; uniform float knee;
varying vec2 vUv;
vec3 tapWeighted(vec2 offset, inout float weight) {
  vec3 c = min(texture2D(tInput, vUv + offset * texel).rgb, vec3(64.0));
  float w = 1.0 / (1.0 + max(c.r, max(c.g, c.b))); weight += w; return c * w;
}
void main() {
  float weight = 0.0;
  vec3 c = tapWeighted(vec2(-1.0, -1.0), weight) + tapWeighted(vec2(1.0, -1.0), weight)
         + tapWeighted(vec2(-1.0, 1.0), weight) + tapWeighted(vec2(1.0, 1.0), weight);
  c /= max(weight, 1e-4);
  float bright = max(c.r, max(c.g, c.b));
  float soft = clamp(bright - threshold + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-4);
  gl_FragColor = vec4(c * max(soft, bright - threshold) / max(bright, 1e-4), 1.0);
}`;

/** Dual-filter downsample: centre plus four diagonal bilinear taps. */
const DOWNSAMPLE = `
uniform sampler2D tInput; uniform vec2 texel; varying vec2 vUv;
void main() {
  vec3 c = texture2D(tInput, vUv).rgb * 4.0;
  c += texture2D(tInput, vUv - texel).rgb + texture2D(tInput, vUv + texel).rgb;
  c += texture2D(tInput, vUv + vec2(texel.x, -texel.y)).rgb + texture2D(tInput, vUv - vec2(texel.x, -texel.y)).rgb;
  gl_FragColor = vec4(c * 0.125, 1.0);
}`;

/** Dual-filter upsample (8-tap tent), added onto the next finer level. */
const UPSAMPLE = `
uniform sampler2D tInput; uniform vec2 texel; uniform float weight; varying vec2 vUv;
void main() {
  vec2 h = texel;
  vec3 c = texture2D(tInput, vUv + vec2(-2.0 * h.x, 0.0)).rgb + texture2D(tInput, vUv + vec2(2.0 * h.x, 0.0)).rgb
         + texture2D(tInput, vUv + vec2(0.0, 2.0 * h.y)).rgb + texture2D(tInput, vUv + vec2(0.0, -2.0 * h.y)).rgb;
  c += 2.0 * (texture2D(tInput, vUv + vec2(-h.x, h.y)).rgb + texture2D(tInput, vUv + vec2(h.x, h.y)).rgb
            + texture2D(tInput, vUv + vec2(h.x, -h.y)).rgb + texture2D(tInput, vUv + vec2(-h.x, -h.y)).rgb);
  gl_FragColor = vec4(c / 12.0 * weight, 1.0);
}`;

/** Scene colour → small log-luminance image (4 taps per output pixel). */
const LUMINANCE = `
uniform sampler2D tInput; uniform vec2 texel; varying vec2 vUv;
float lum(vec2 offset) { return dot(texture2D(tInput, vUv + offset * texel).rgb, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  float l = lum(vec2(-0.25, -0.25)) + lum(vec2(0.25, -0.25)) + lum(vec2(-0.25, 0.25)) + lum(vec2(0.25, 0.25));
  gl_FragColor = vec4(log2(max(l * 0.25, 1e-4)), 0.0, 0.0, 1.0);
}`;

/** Centre-weighted average of the log-luminance image, eased from the previous value. */
const ADAPT = `
uniform sampler2D tLuminance; uniform sampler2D tPrevious; uniform float rateUp; uniform float rateDown; uniform float reset;
varying vec2 vUv;
void main() {
  float sum = 0.0, total = 0.0;
  for (int y = 0; y < ${LUMINANCE_SIZE / 2}; y++) for (int x = 0; x < ${LUMINANCE_SIZE / 2}; x++) {
    vec2 uv = (vec2(float(x), float(y)) + 0.5) / ${(LUMINANCE_SIZE / 2).toFixed(1)};
    vec2 d = uv - 0.5; float w = 1.0 - 1.2 * dot(d, d);
    sum += texture2D(tLuminance, uv).r * w; total += w;
  }
  float current = sum / total, previous = texture2D(tPrevious, vec2(0.5)).r;
  float rate = current > previous ? rateDown : rateUp;
  gl_FragColor = vec4(reset > 0.5 ? current : mix(previous, current, rate), 0.0, 0.0, 1.0);
}`;

/** Final pass to the canvas: bloom, exposure, highlight roll-off, sRGB and dithering. */
const COMPOSITE = `
uniform sampler2D tScene; uniform sampler2D tBloom; uniform sampler2D tAdapted;
uniform float bloomStrength; uniform float exposure; uniform float balance; uniform float balanceStrength;
uniform float balanceKey; uniform vec2 balanceRange;
varying vec2 vUv;
vec3 toSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
void main() {
  vec3 c = texture2D(tScene, vUv).rgb;
  if (bloomStrength > 0.0) c += texture2D(tBloom, vUv).rgb * bloomStrength;
  float e = exposure;
  if (balance > 0.5) {
    float average = exp2(texture2D(tAdapted, vec2(0.5)).r);
    e *= clamp(pow(balanceKey / max(average, 1e-4), balanceStrength), balanceRange.x, balanceRange.y);
  }
  c *= e;
  if (balance > 0.5) {
    // Unchanged up to the knee, then an exponential shoulder towards white; scaling by the
    // brightest channel keeps hues instead of washing bright colours out to yellow/white.
    float m = max(c.r, max(c.g, c.b)), knee = 0.7;
    if (m > knee) c *= (knee + (1.0 - knee) * (1.0 - exp(-(m - knee) / (1.0 - knee)))) / m;
  }
  c = toSrgb(clamp(c, 0.0, 1.0));
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  gl_FragColor = vec4(c + (noise - 0.5) / 255.0, 1.0);
}`;

const pass = (fragmentShader: string, uniforms: Record<string, { value: unknown }>, additive = false) => new ShaderMaterial({
  vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false,
  blending: additive ? AdditiveBlending : NoBlending, transparent: additive,
});

/** Bloom levels for a drawing buffer: halves until the short side would drop below 8 px. */
export function bloomLevelSizes(width: number, height: number): [number, number][] {
  const sizes: [number, number][] = [];
  let w = Math.max(1, Math.floor(width / 2)), h = Math.max(1, Math.floor(height / 2));
  while (sizes.length < MAX_BLOOM_LEVELS && Math.min(w, h) >= 8) {
    sizes.push([w, h]); w = Math.max(1, Math.floor(w / 2)); h = Math.max(1, Math.floor(h / 2));
  }
  if (!sizes.length) sizes.push([w, h]);
  return sizes;
}

/** Sum of the level weights after upsampling, so the radius changes spread, not brightness. */
export function bloomNormalization(levels: number, radius: number): number {
  let total = 0;
  for (let i = 0; i < levels; i++) total += radius ** i;
  return 1 / Math.max(total, 1e-6);
}

/** Optional screen-space post-processing for the main 3D view. When no effect is on, the
 * scene is drawn straight to the canvas as before and nothing here allocates GPU memory. */
export class PostProcessing {
  private settings: PostFxSettings = { ...DEFAULT_POST_FX };
  private scene?: WebGLRenderTarget;
  private sceneCopy?: FramebufferTexture;
  private levels: WebGLRenderTarget[] = [];
  private luminance?: WebGLRenderTarget;
  private adapted: WebGLRenderTarget[] = [];
  private adaptedIndex = 0;
  private resetAdaptation = true;
  private lastTime = 0;
  private readonly size = new Vector2();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad = new Mesh(new PlaneGeometry(2, 2));
  private readonly texel = { value: new Vector2() };
  private readonly prefilter = pass(PREFILTER, { tInput: { value: null }, texel: this.texel, threshold: { value: 1 }, knee: { value: .5 } });
  private readonly down = pass(DOWNSAMPLE, { tInput: { value: null }, texel: this.texel });
  private readonly up = pass(UPSAMPLE, { tInput: { value: null }, texel: this.texel, weight: { value: 1 } }, true);
  private readonly lum = pass(LUMINANCE, { tInput: { value: null }, texel: this.texel });
  private readonly adapt = pass(ADAPT, { tLuminance: { value: null }, tPrevious: { value: null }, rateUp: { value: 0 }, rateDown: { value: 0 }, reset: { value: 1 } });
  private readonly composite = pass(COMPOSITE, {
    tScene: { value: null }, tBloom: { value: null }, tAdapted: { value: null }, bloomStrength: { value: 0 }, exposure: { value: 1 },
    balance: { value: 0 }, balanceStrength: { value: 0 }, balanceKey: { value: BALANCE_KEY }, balanceRange: { value: new Vector2(1, 1) },
  });

  constructor(private readonly renderer: WebGLRenderer) {
    this.quad.frustumCulled = false;
  }

  get active(): boolean { return postFxActive(this.settings); }

  setSettings(settings: PostFxSettings): void {
    if (settings.balance && !this.settings.balance) this.resetAdaptation = true;
    this.settings = { ...settings };
    if (!this.active) this.release();
  }

  /** Draw the scene to the canvas, through the effects when any is on. */
  render(scene: Object3D, camera: Camera): void {
    const renderer = this.renderer;
    // Render mods that read the frame also want its depth, which only an offscreen target has: with
    // effects off the frame still goes through it, and the composite only encodes it.
    const effects = this.active;
    if (!effects && !renderMods.sceneColorWanted) { this.renderScene(scene, camera, null); return; }
    this.allocate();
    const previousTarget = renderer.getRenderTarget(), autoReset = renderer.info.autoReset;
    renderer.setRenderTarget(this.scene!);
    this.renderScene(scene, camera, this.scene!);
    // Keep the frame's draw statistics: the post passes add to them instead of resetting them.
    renderer.info.autoReset = false;
    const shadows = renderer.shadowMap.enabled, autoClear = renderer.autoClear;
    renderer.shadowMap.enabled = false; renderer.autoClear = false;
    try {
      const now = performance.now(), dt = this.lastTime ? Math.min(.25, (now - this.lastTime) / 1000) : 0;
      this.lastTime = now;
      // Log luminance needs a float target; without one only the highlight roll-off remains.
      const source = this.scene!.texture, bloom = effects && this.settings.bloom, balance = effects && this.settings.balance;
      const adapt = balance && this.scene!.texture.type === HalfFloatType;
      if (bloom) this.renderBloom(source);
      if (adapt) this.renderAdaptation(source, dt);
      const u = this.composite.uniforms;
      u.tScene.value = source;
      u.tBloom.value = bloom ? this.levels[0].texture : null;
      u.bloomStrength.value = bloom ? this.settings.bloomStrength * bloomNormalization(this.levels.length, this.settings.bloomRadius) : 0;
      u.exposure.value = effects ? this.settings.exposure : 1;
      u.balance.value = balance ? 1 : 0;
      u.balanceStrength.value = adapt ? this.settings.balanceStrength : 0;
      u.tAdapted.value = adapt ? this.adapted[this.adaptedIndex].texture : null;
      (u.balanceRange.value as Vector2).set(...balanceExposureRange(this.settings.balanceStrength));
      this.draw(this.composite, previousTarget);
    } finally {
      renderer.shadowMap.enabled = shadows; renderer.autoClear = autoClear; renderer.info.autoReset = autoReset;
      renderer.setRenderTarget(previousTarget);
    }
  }

  /** The scene into the bound target. When render mods ask for the scene colour, in two passes:
   * everything but the scene-colour layer, then (with that frame as `slrrSceneColor`) only that layer
   * on top, against the same depth buffer. */
  private renderScene(scene: Object3D, camera: Camera, target: WebGLRenderTarget | null): void {
    const renderer = this.renderer;
    const size = renderer.getDrawingBufferSize(new Vector2());
    // A hidden canvas has a zero-sized drawing buffer: nothing to copy, nothing to see.
    if (!renderMods.sceneColorWanted || size.x < 1 || size.y < 1) { renderer.render(scene, camera); return; }
    renderMods.assignSceneColorLayer(scene, camera);
    renderMods.renderReflection(renderer, scene, camera, size.x, size.y, this.colorType());
    const view = camera as Camera & { near?: number; far?: number };
    if (view.near !== undefined && view.far !== undefined) renderMods.uniforms.slrrCameraNearFar.value.set(view.near, view.far);
    const mask = camera.layers.mask;
    camera.layers.disable(SCENE_COLOR_LAYER);
    try { renderer.render(scene, camera); } finally { camera.layers.mask = mask; }
    let color: Texture;
    if (target && target.samples > 0) color = target.texture; // resolved at the end of the pass; the next pass draws into the MSAA buffer
    else {
      const type = target ? target.texture.type : UnsignedByteType;
      if (!this.sceneCopy || this.sceneCopy.image.width !== size.x || this.sceneCopy.image.height !== size.y || this.sceneCopy.type !== type) {
        this.sceneCopy?.dispose();
        this.sceneCopy = new FramebufferTexture(size.x, size.y); this.sceneCopy.type = type;
        this.sceneCopy.minFilter = this.sceneCopy.magFilter = LinearFilter;
      }
      renderer.copyFramebufferToTexture(this.sceneCopy);
      color = this.sceneCopy;
    }
    renderMods.uniforms.slrrSceneColor.value = color;
    // The MSAA target resolves its depth into this texture too; the canvas depth cannot be read.
    renderMods.uniforms.slrrSceneDepth.value = target?.depthTexture ?? null;
    renderMods.uniforms.slrrSceneDepthAvailable.value = target?.depthTexture ? 1 : 0;
    renderMods.uniforms.slrrSceneColorLinear.value = target ? 1 : 0;
    const background = (scene as Scene).background ?? null, autoClear = renderer.autoClear, autoReset = renderer.info.autoReset, shadows = renderer.shadowMap.autoUpdate;
    if ((scene as Scene).isScene) (scene as Scene).background = null;
    renderer.autoClear = false; renderer.info.autoReset = false; renderer.shadowMap.autoUpdate = false;
    camera.layers.set(SCENE_COLOR_LAYER);
    try { renderer.render(scene, camera); }
    finally {
      camera.layers.mask = mask; renderer.autoClear = autoClear; renderer.info.autoReset = autoReset; renderer.shadowMap.autoUpdate = shadows;
      if ((scene as Scene).isScene) (scene as Scene).background = background;
    }
  }

  dispose(): void {
    this.sceneCopy?.dispose();
    this.release();
    for (const material of [this.prefilter, this.down, this.up, this.lum, this.adapt, this.composite]) material.dispose();
    this.quad.geometry.dispose();
  }

  private renderBloom(source: Texture): void {
    const levels = this.levels, { bloomThreshold, bloomRadius } = this.settings;
    this.prefilter.uniforms.threshold.value = bloomThreshold;
    this.prefilter.uniforms.knee.value = Math.max(.05, bloomThreshold * .5);
    this.texel.value.set(1 / this.size.x, 1 / this.size.y);
    this.prefilter.uniforms.tInput.value = source;
    this.draw(this.prefilter, levels[0]);
    for (let i = 1; i < levels.length; i++) {
      this.texel.value.set(1 / levels[i - 1].width, 1 / levels[i - 1].height);
      this.down.uniforms.tInput.value = levels[i - 1].texture;
      this.draw(this.down, levels[i]);
    }
    this.up.uniforms.weight.value = bloomRadius;
    for (let i = levels.length - 1; i > 0; i--) {
      this.texel.value.set(1 / levels[i].width, 1 / levels[i].height);
      this.up.uniforms.tInput.value = levels[i].texture;
      this.draw(this.up, levels[i - 1], false);
    }
  }

  private renderAdaptation(source: Texture, dt: number): void {
    this.texel.value.set(1 / LUMINANCE_SIZE, 1 / LUMINANCE_SIZE);
    this.lum.uniforms.tInput.value = source;
    this.draw(this.lum, this.luminance!);
    const previous = this.adapted[this.adaptedIndex], next = this.adapted[1 - this.adaptedIndex];
    const u = this.adapt.uniforms;
    u.tLuminance.value = this.luminance!.texture; u.tPrevious.value = previous.texture;
    u.rateUp.value = 1 - Math.exp(-dt * ADAPT_TO_DARK); u.rateDown.value = 1 - Math.exp(-dt * ADAPT_TO_BRIGHT);
    u.reset.value = this.resetAdaptation ? 1 : 0; this.resetAdaptation = false;
    this.draw(this.adapt, next);
    this.adaptedIndex = 1 - this.adaptedIndex;
  }

  private draw(material: ShaderMaterial, target: WebGLRenderTarget | null, clear = true): void {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    if (clear && target) this.renderer.clear(true, false, false);
    this.renderer.render(this.quad, this.camera);
  }

  private colorType(): TextureDataType {
    const extensions = this.renderer.extensions;
    return extensions.has('EXT_color_buffer_half_float') || extensions.has('EXT_color_buffer_float') ? HalfFloatType : UnsignedByteType;
  }

  private allocate(): void {
    const size = this.renderer.getDrawingBufferSize(new Vector2());
    const type = this.colorType();
    if (!this.scene) {
      const samples = Math.min(4, this.renderer.capabilities.maxSamples);
      this.scene = new WebGLRenderTarget(size.x, size.y, { type, format: RGBAFormat, samples, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: true,
        // Readable depth for render mods (water edges, soft particles).
        depthTexture: new DepthTexture(size.x, size.y) });
      this.size.set(0, 0);
    }
    if (!size.equals(this.size)) {
      this.size.copy(size);
      this.scene.setSize(size.x, size.y);
      for (const level of this.levels) level.dispose();
      this.levels = bloomLevelSizes(size.x, size.y).map(([w, h]) =>
        new WebGLRenderTarget(w, h, { type, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false }));
    }
    if (!this.luminance) {
      this.luminance = new WebGLRenderTarget(LUMINANCE_SIZE, LUMINANCE_SIZE, { type, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });
      this.adapted = [0, 1].map(() => new WebGLRenderTarget(1, 1, { type, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false }));
      this.resetAdaptation = true;
    }
  }

  private release(): void {
    this.scene?.dispose(); this.scene = undefined;
    for (const level of this.levels) level.dispose(); this.levels = [];
    this.luminance?.dispose(); this.luminance = undefined;
    for (const target of this.adapted) target.dispose(); this.adapted = [];
    this.size.set(0, 0); this.lastTime = 0; this.resetAdaptation = true;
  }
}
