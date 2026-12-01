// Refraction water: animated, distorted water for the stock water textures (Viz = water).
// Copy this folder to <game folder>/mods/refraction-water/ and restart the game.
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
    // Small swell so the surface is not perfectly flat.
    world.y += 0.03 * sin(world.x * 0.35 + slrrTime * 1.3) * cos(world.z * 0.31 + slrrTime * 1.1);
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
  uniform float strength;
  uniform vec3 deepColor;
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    // Two copies of the water texture scrolling against each other give a moving normal.
    vec2 a = texture2D(map, vUv * 1.7 + vec2(slrrTime * 0.031, slrrTime * 0.017)).rg;
    vec2 b = texture2D(map, vUv * 2.3 - vec2(slrrTime * 0.023, -slrrTime * 0.029)).rg;
    vec2 ripple = (a + b - 1.0);
    vec2 screen = gl_FragCoord.xy / slrrResolution;
    // Less distortion far away, where a pixel covers a lot of water.
    float distance = length(cameraPosition - vWorld);
    vec3 behind = slrrSceneLinear(clamp(screen + ripple * strength / (1.0 + distance * 0.05), 0.001, 0.999));
    vec3 surface = texture2D(map, vUv + ripple * 0.02).rgb;
    // Fresnel: steep views see through, grazing views see the surface colour.
    vec3 view = normalize(cameraPosition - vWorld);
    float fresnel = pow(1.0 - clamp(view.y, 0.0, 1.0), 3.0);
    vec3 color = mix(behind * deepColor, surface, 0.25 + 0.55 * fresnel);
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

export default ({ render, three, path, log }) => {
  // Replace the stock texture too when the mod ships its own.
  const ownTexture = path('water.png');
  if (render.hasFile(ownTexture)) { render.replaceTexture(WATER, ownTexture); log(`using ${ownTexture}`); }
  else log('using the stock water texture');

  render.patchMaterial(WATER, ({ material, uniforms, useSceneColor }) => {
    const map = material.map;
    if (!map) return;
    useSceneColor(); // draw after the rest of the frame, with the frame as slrrSceneColor
    return new three.ShaderMaterial({
      uniforms: {
        ...three.UniformsUtils.clone(three.UniformsLib.fog),
        map: { value: map }, strength: { value: 0.035 }, deepColor: { value: new three.Color(0.55, 0.75, 0.8) },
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
