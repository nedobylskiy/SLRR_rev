import { Color, DepthTexture, Group, LessEqualCompare, LinearFilter, Matrix4, Material, Mesh, MeshDepthMaterial, MeshStandardMaterial,
  OrthographicCamera, Scene, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget } from 'three';
/** Minimum time between re-bakes caused only by streamed objects (moving 40 m or a sun turn re-bakes at once). */
export const STREAM_REBAKE_MS=4000;
/** Cached static-scene projection for ground without authored lightmap textures. */
export class StaticMapShadows {
  readonly enabled = {value:0};
  readonly hard = {value:0};
  readonly texel = {value:1/2048};
  private nightResolution=false;
  private detailed=false;
  /** By day the map spans 320 m. At 2048 a texel is 16 cm, as wide as a lamp post, whose shadow then breaks into
   * dashes; 4096 (64 MiB) resolves it. Night spans half as much and is fine enough already. */
  private get resolution(){return this.nightResolution?3072:this.detailed?4096:2048;}
  setDetailed(detailed:boolean){
    if(detailed===this.detailed)return;
    this.detailed=detailed;this.texel.value=1/this.resolution;this.revision=-1;
  }

  setNightQuality(night:boolean){
    if(night===this.nightResolution)return;
    this.nightResolution=night;this.hard.value=night?1:0;
    const radius=night?80:160;
    Object.assign(this.camera,{left:-radius,right:radius,top:radius,bottom:-radius});
    this.camera.updateProjectionMatrix();
    this.texel.value=1/this.resolution;
    // Keep the previous projection until a new capture succeeds.
    this.revision=-1;
  }
  readonly available = {value:0};
  readonly matrix = {value:new Matrix4()};
  readonly texture = {value:null as DepthTexture | null};
  // WebGL validates the sampler even before the first bake and while shadows
  // are disabled. Bind an allocated comparison texture in both cases.
  private readonly fallback = new DepthTexture(1,1);
  constructor(){
    this.fallback.compareFunction=LessEqualCompare;
    this.fallback.needsUpdate=true;
  }
  private target?: WebGLRenderTarget;
  private camera = new OrthographicCamera(-160,160,160,-160,1,701);
  private scene = new Scene();
  private focus?: Vector3;
  private direction = new Vector3();
  private revision = -1;
  private updated = -Infinity;
  private depths = new Map<Material,{material:MeshDepthMaterial;release:()=>void}>();

  /** Materials already sampling the cache: shared vehicle materials must not chain the patch twice. */
  private configured = new WeakSet<Material>();
  /**
   * Make a surface darken where the cached static scene blocks the sun. Ground uses it for building, tree and
   * bridge shadows; vehicles use it too, because map objects are not dynamic shadow casters (that pass costs a
   * draw per object), so without it a car drives through those shadows fully lit. A car is never in the cache,
   * so it cannot shadow itself here.
   */
  configure(material: MeshStandardMaterial) {
    if (this.configured.has(material)) return;
    this.configured.add(material);
    const previous = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader,renderer) => {
      previous.call(material,shader,renderer);
      shader.uniforms.slrrStaticEnabled = this.enabled;
      shader.uniforms.slrrStaticAvailable = this.available;
      shader.uniforms.slrrStaticHard = this.hard;
      shader.uniforms.slrrStaticTexel = this.texel;
      const cache=this;
      shader.uniforms.slrrStaticMap = {get value(){return cache.texture.value??cache.fallback;}};
      shader.uniforms.slrrStaticMatrix = this.matrix;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>','#include <common>\nuniform mat4 slrrStaticMatrix;\nvarying vec4 vSlrrStaticCoord;')
        .replace('#include <worldpos_vertex>',`#include <worldpos_vertex>
vec4 slrrStaticWorld = vec4(transformed,1.0);
#ifdef USE_INSTANCING
slrrStaticWorld = instanceMatrix * slrrStaticWorld;
#endif
vSlrrStaticCoord = slrrStaticMatrix * modelMatrix * slrrStaticWorld;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>',`#include <common>
uniform float slrrStaticEnabled;
uniform float slrrStaticAvailable;
uniform float slrrStaticHard;
uniform float slrrStaticTexel;
uniform highp sampler2DShadow slrrStaticMap;
varying vec4 vSlrrStaticCoord;`)
        .replace('#include <opaque_fragment>',`
if (slrrStaticEnabled > 0.5 && slrrStaticAvailable > 0.5) {
  vec3 p = vSlrrStaticCoord.xyz / vSlrrStaticCoord.w;
  if (all(greaterThan(p,vec3(0.001))) && all(lessThan(p,vec3(0.999)))) {
    vec2 center = (floor(p.xy / slrrStaticTexel) + 0.5) * slrrStaticTexel;
    float referenceDepth = p.z - 0.0006;
    float lit;
    if (slrrStaticHard > 0.5) {
      lit = texture(slrrStaticMap, vec3(center, referenceDepth));
    } else {
      // Two linear comparisons per axis give weights (1/3, 1/3, 1/3).
      // Keep the original 3x3 box footprint with four hardware PCF samples.
      vec2 d = vec2(1.0, -1.0) * (2.0 / 3.0) * slrrStaticTexel;
      lit = 0.25 * (
        texture(slrrStaticMap, vec3(center + d.xx, referenceDepth)) +
        texture(slrrStaticMap, vec3(center + d.xy, referenceDepth)) +
        texture(slrrStaticMap, vec3(center + d.yx, referenceDepth)) +
        texture(slrrStaticMap, vec3(center + d.yy, referenceDepth)));
    }
    outgoingLight = (outgoingLight-totalEmissiveRadiance) * mix(0.55,1.0,lit) + totalEmissiveRadiance;
  }
}
#include <opaque_fragment>`);
    };
    material.customProgramCacheKey = () => `${key}|slrr-static-shadow-v3`;
  }

  private depth(source: Material) {
    let entry = this.depths.get(source);
    if (!entry) {
      const surface = source as MeshStandardMaterial;
      const material = new MeshDepthMaterial({colorWrite:false,side:source.shadowSide??source.side,
        map:surface.map,alphaMap:surface.alphaMap,alphaTest:source.alphaTest});
      const release = () => { material.dispose();source.removeEventListener('dispose',release);this.depths.delete(source); };
      source.addEventListener('dispose',release);
      entry = {material,release};this.depths.set(source,entry);
    }
    return entry.material;
  }

  update(renderer: WebGLRenderer, root: Group | undefined, focus: Vector3, direction: Vector3, revision: number, now: number) {
    if (!this.enabled.value || !root || !root.children.length) return;
    const moved = !this.focus || this.focus.distanceToSquared(focus)>40*40;
    const resolution = this.resolution, resized = !!this.target && this.target.width !== resolution;
    const turned = this.direction.distanceToSquared(direction)>1e-5;
    if (!moved && !turned && !resized && this.revision===revision) return;
    // Streaming changes the revision almost every second while driving; each re-bake draws the whole static map
    // into the 2048² target (+3–6 ms GPU on that frame). Newly streamed casters can wait a few seconds.
    if (this.available.value && now-this.updated<STREAM_REBAKE_MS && !moved && !turned && !resized) return;
    if (!this.target || resized) {
      this.target?.dispose();
      this.available.value = 0;
      this.texture.value = null;
      const depthTexture = new DepthTexture(resolution, resolution);
      depthTexture.compareFunction = LessEqualCompare;
      depthTexture.minFilter = depthTexture.magFilter = LinearFilter;
      this.target = new WebGLRenderTarget(resolution, resolution, {depthTexture});
    }
    this.camera.position.copy(focus).addScaledVector(direction,350);
    this.camera.lookAt(focus);this.camera.updateMatrixWorld(true);
    // Step by whole texels, so thin casters rasterize the same way in every bake instead of crawling.
    const step=(this.camera.right-this.camera.left)/resolution;
    for(const column of [0,1]){
      const axis=new Vector3().setFromMatrixColumn(this.camera.matrixWorld,column),along=this.camera.position.dot(axis);
      this.camera.position.addScaledVector(axis,Math.round(along/step)*step-along);
    }
    this.camera.updateMatrixWorld(true);
    const projection = new Matrix4().set(0.5,0,0,0.5, 0,0.5,0,0.5, 0,0,0.5,0.5, 0,0,0,1)
      .multiply(this.camera.projectionMatrix).multiply(this.camera.matrixWorldInverse);
    const parent = root.parent, target = renderer.getRenderTarget(), clear = renderer.getClearColor(new Color());
    const alpha = renderer.getClearAlpha(), viewport = renderer.getViewport(new Vector4());
    const autoClear = renderer.autoClear, shadowUpdate = renderer.shadowMap.autoUpdate;
    const originals: {mesh:Mesh;material:Material|Material[];visible:boolean}[] = [];
    root.traverse(object => {
      if (!(object instanceof Mesh)) return;
      originals.push({mesh:object,material:object.material,visible:object.visible});
      object.visible &&= object.userData.staticMapCaster??object.castShadow;
      object.material = Array.isArray(object.material) ? object.material.map(material=>this.depth(material)) : this.depth(object.material);
    });
    try {
      this.scene.add(root);renderer.shadowMap.autoUpdate=false;renderer.autoClear=true;
      renderer.setClearColor(0xffffff,1);renderer.setRenderTarget(this.target);renderer.clear();
      renderer.render(this.scene,this.camera);
      this.matrix.value.copy(projection);
      this.texture.value=this.target.depthTexture;this.available.value=1;
      this.focus=focus.clone();this.direction.copy(direction);this.revision=revision;this.updated=now;
    } finally {
      root.removeFromParent();parent?.add(root);
      for (const original of originals) {original.mesh.material=original.material;original.mesh.visible=original.visible;}
      renderer.autoClear=autoClear;renderer.shadowMap.autoUpdate=shadowUpdate;
      renderer.setRenderTarget(target);renderer.setViewport(viewport);renderer.setClearColor(clear,alpha);
    }
  }

  reset() {
    this.fallback.dispose();
    this.available.value=0;this.texture.value=null;this.focus=undefined;this.revision=-1;this.updated=-Infinity;
    this.target?.dispose();this.target=undefined;
    for (const entry of [...this.depths.values()]) entry.release();
  }
}
