// Refraction water: animated water with a real mirror reflection and refraction of what lies under
// it, for the stock water textures (Viz = water).
// Lives in mods/ of the engine (docs/script-mods.md); its settings are in mod.json.
// Optional: put your own water.png next to this file to replace the stock texture as well.

const WATER = /(^|\/)(sz1viz|sz1viza|viz_loop)\.dds$/;

const vertexShader = /* glsl */ `
  #include <common>
  #include <fog_pars_vertex>
  uniform float slrrTime;
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    vec4 local = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      local = instanceMatrix * local; // map geometry is drawn as instanced meshes
    #endif
    vec4 world = modelMatrix * local;
    vWorld = world.xyz;
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const fragmentShader = /* glsl */ `
  #include <common>
  #include <fog_pars_fragment>
  SLRR_CHUNK
  uniform sampler2D map;
  uniform float refraction;
  uniform float reflectionDistortion;
  uniform vec3 waterColor;
  uniform float clarity;
  uniform vec3 skyColor;
  varying vec2 vUv;
  varying vec3 vWorld;

  uniform float waves;
  uniform vec2 wind;

  // One train of ripples: slope of a travelling sine wave (wavelength 2π/k, deep-water speed).
  vec2 ripple(vec2 p, vec2 direction, float k, float amplitude) {
    float phase = dot(direction, p) * k - slrrTime * sqrt(9.81 * k);
    return direction * (k * amplitude * cos(phase));
  }

  // Wave normal in world space: a slow swell from the water texture plus ripple trains of several
  // sizes running mostly downwind. Small ripples fade with distance, where they would only shimmer.
  vec3 waveNormal(float distance) {
    vec2 p = vWorld.xz;
    vec2 a = texture2D(map, p * 0.031 + wind * slrrTime * 0.012).rg;
    vec2 b = texture2D(map, p * 0.047 - vec2(-wind.y, wind.x) * slrrTime * 0.009).rg;
    vec2 slope = (a + b - 1.0) * 0.12;
    float near = 1.0 / (1.0 + distance * 0.06);
    vec2 w = normalize(wind), side = vec2(-w.y, w.x);
    slope += ripple(p, w, 0.9, 0.030);
    slope += ripple(p, normalize(w + side * 0.6), 1.6, 0.016);
    slope += ripple(p, normalize(w - side * 0.8), 2.7, 0.009) * near;
    slope += ripple(p, normalize(w + side * 1.7), 4.3, 0.005) * near;
    slope += ripple(p, normalize(w - side * 0.3), 7.1, 0.0028) * near * near;
    slope += ripple(p, normalize(-w + side * 2.0), 11.3, 0.0016) * near * near;
    return normalize(vec3(slope.x * waves, 1.0, slope.y * waves));
  }

  void main() {
    vec3 view = normalize(cameraPosition - vWorld);
    float distance = length(cameraPosition - vWorld);
    vec3 normal = waveNormal(distance);
    vec2 screen = gl_FragCoord.xy / slrrResolution;
    float surface = slrrFragmentDistance();
    // Less distortion far away, where a pixel covers a lot of water.
    float fade = 1.0 / (1.0 + distance * 0.02);

    // Refraction: the frame behind, shifted by the waves, but never from something in front of the
    // water (a car standing in it): there the unshifted pixel is used.
    vec2 shifted = clamp(screen + normal.xz * refraction * fade, 0.001, 0.999);
    if (slrrSceneDistance(shifted) < surface) shifted = screen;
    vec3 below = slrrSceneLinear(shifted);
    // Water depth along the view ray: shallow water is clear, deep water takes the water colour.
    float depth = max(slrrSceneDistance(shifted) - surface, 0.0);
    float absorb = slrrSceneDepthAvailable > 0.5 ? 1.0 - exp(-depth * clarity) : 0.6;
    below = mix(below, waterColor, absorb);

    // Reflection: the mirrored scene, rippled.
    vec3 reflected = slrrReflectionAvailable > 0.5
      ? slrrReflectionLinear(vWorld, normal.xz * reflectionDistortion * fade)
      : skyColor;

    // Fresnel (Schlick, water F0 = 0.02): looking down you see into the water, at a grazing angle
    // the water is a mirror.
    float fresnel = 0.02 + 0.98 * pow(1.0 - clamp(dot(normal, view), 0.0, 1.0), 5.0);
    // Real water is never a perfect mirror: a little of the water colour always shows through.
    vec3 color = mix(below, reflected * 0.92, min(fresnel, 0.9));
    // Soft shore: where the water is only a few centimetres deep it fades into the ground.
    if (slrrSceneDepthAvailable > 0.5) color = mix(slrrSceneLinear(screen), color, smoothstep(0.0, 0.15, depth));
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

export default ({ render, three, path, log, settings }) => {
  // One set of uniforms for every water material, so a setting changes all water at once.
  const shared = {
    refraction: { value: settings.get('refraction') },           // how far the waves shift the bottom (screen fraction per unit slope)
    reflectionDistortion: { value: settings.get('distortion') }, // how much the waves break up the mirror image
    waves: { value: settings.get('waves') },                     // wave height: 0 = mirror, 2 = choppy
    waterColor: { value: new three.Color(settings.get('color')) }, // deep water colour (stored linear)
    clarity: { value: settings.get('murk') },                    // higher = murkier (per metre of water)
  };
  settings.onChange((key, value) => {
    if (key === 'color') shared.waterColor.value.set(value);
    else if (key === 'distortion') shared.reflectionDistortion.value = value;
    else if (key === 'murk') shared.clarity.value = value;
    else if (shared[key]) shared[key].value = value;
  });

  // Replace the stock texture too when the mod ships its own.
  const ownTexture = path('water.png');
  if (render.hasFile(ownTexture)) { render.replaceTexture(WATER, ownTexture); log(`using ${ownTexture}`); }
  else log('using the stock water texture');

  render.patchMaterial(WATER, ({ material, uniforms, useReflection }) => {
    const map = material.map;
    if (!map) return;
    // Draw after the rest of the frame (the frame and its depth are readable), and get a mirror image.
    useReflection();
    map.wrapS = map.wrapT = three.RepeatWrapping; map.needsUpdate = true;
    return new three.ShaderMaterial({
      uniforms: {
        ...three.UniformsUtils.clone(three.UniformsLib.fog),
        map: { value: map },
        ...shared,
        wind: { value: new three.Vector2(0.8, 0.6) }, // direction the ripples run in (x, z)
        skyColor: { value: new three.Color(0.45, 0.55, 0.65) },   // used when the camera is under water
        // The shared uniform objects themselves, not copies: the game updates them every frame.
        ...uniforms,
      },
      vertexShader,
      fragmentShader: fragmentShader.replace('SLRR_CHUNK', render.shaderChunk),
      fog: true,
      side: material.side,
    });
  });

  log('refraction water ready');
};
