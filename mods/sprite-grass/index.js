// Sprite grass: billboard grass blades scattered over grass-textured ground around the camera,
// the way open-world games draw grass. Lives in mods/ of the engine; settings are in mod.json.
// Optional: put grass.png (blades on a transparent background, bottom of the blades at the bottom
// of the image) next to this file; otherwise the mod paints its own blade texture.

// Ground textures that get grass. area.dds is the test track's grass; add the names other maps use.
const GROUND = /(^|\/)(area|grass\w*)\.dds$/;
// Surfaces that cover the ground and must stay free of grass: water. Tufts under them are skipped.
const COVER = /(^|\/)(sz1viz|sz1viza|viz_loop)\.dds$/;
// Radius, density, height, colour and wind are settings (mod.json), changed live from the settings
// window or the debug panel. The blade colour multiplies the blade texture: match it to the ground
// texture so the grass melts into the ground at the edge of the radius.
const CELL = 12;          // scatter cell size, metres
// Level of detail: full density up to FULL_SHARE of the radius, then thinner with distance (to
// MIN_KEEP of the tufts at the edge); far tufts grow to cover the gaps. Grass is most of the frame's
// triangles and every tuft is alpha-tested, so this matters a lot on integrated GPUs.
const FULL_SHARE = 0.33;
const MIN_KEEP = 0.2;
const WIDTH = 0.7;        // tuft width, metres
// How the colour setting meets the blade texture; the order matches the shader's grassBlend.
const BLEND_MODES = ['multiply', 'overlay', 'soft-light', 'color', 'screen'];

export default ({ render, three, path, log, settings }) => {
  const THREE = three;
  let RADIUS = settings.get('radius'), DENSITY = settings.get('density'), FULL_RADIUS = RADIUS * FULL_SHARE;

  // --- Blade texture ------------------------------------------------------------------------
  const bladeTexture = render.hasFile(path('grass.png'))
    ? render.loadTexture(path('grass.png')).then(texture => { texture.colorSpace = THREE.SRGBColorSpace; texture.flipY = true; texture.wrapS = THREE.ClampToEdgeWrapping; texture.needsUpdate = true; return texture; })
    : Promise.resolve(paintBlades(THREE));

  // --- One tuft: two crossed quads, uv.y = 0 at the ground --------------------------------------
  const tuft = new THREE.BufferGeometry();
  const quad = angle => {
    const x = Math.cos(angle) * WIDTH / 2, z = Math.sin(angle) * WIDTH / 2;
    return [[-x, 0, -z, 0, 0], [x, 0, z, 1, 0], [x, 1, z, 1, 1], [-x, 1, -z, 0, 1]]; // height 1, scaled in the shader
  };
  const corners = [...quad(0), ...quad(Math.PI / 2)];
  tuft.setAttribute('position', new THREE.Float32BufferAttribute(corners.flatMap(c => c.slice(0, 3)), 3));
  tuft.setAttribute('uv', new THREE.Float32BufferAttribute(corners.flatMap(c => c.slice(3)), 2));
  tuft.setAttribute('normal', new THREE.Float32BufferAttribute(corners.flatMap(() => [0, 1, 0]), 3));
  tuft.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);

  const geometry = new THREE.InstancedBufferGeometry().copy(tuft);
  let instances;
  // Room for every tuft within the radius; grows when the radius or density setting goes up.
  const allocate = () => {
    const capacity = Math.ceil(Math.PI * (RADIUS + CELL * 1.5) ** 2 * DENSITY);
    if (instances && instances.count >= capacity) return;
    instances = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4); // x, y, z, seed
    instances.setUsage(THREE.DynamicDrawUsage);
    geometry.dispose(); geometry.setAttribute('grass', instances);
  };
  allocate();
  geometry.instanceCount = 0;

  // Shader values that follow the settings.
  const uniforms = { radius: { value: RADIUS }, full: { value: FULL_RADIUS }, height: { value: settings.get('height') }, wind: { value: settings.get('wind') },
    tint: { value: new THREE.Color(settings.get('color')) }, blend: { value: BLEND_MODES.indexOf(settings.get('blend')) }, strength: { value: settings.get('strength') } };

  // --- Material: the engine's lighting and fog, plus wind, fade and colour variation --------------
  // The colour is applied in the shader with the chosen blend mode, so the material itself stays white.
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.45 });
  bladeTexture.then(texture => { material.map = texture; material.needsUpdate = true; });
  material.onBeforeCompile = shader => {
    shader.uniforms.slrrTime = render.uniforms.slrrTime;
    shader.uniforms.grassRadius = uniforms.radius;
    shader.uniforms.grassFull = uniforms.full;
    shader.uniforms.grassHeight = uniforms.height;
    shader.uniforms.grassWind = uniforms.wind;
    shader.uniforms.grassTintColor = uniforms.tint;
    shader.uniforms.grassBlend = uniforms.blend;
    shader.uniforms.grassStrength = uniforms.strength;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 grass; uniform float slrrTime; uniform float grassRadius; uniform float grassFull; uniform float grassHeight; uniform float grassWind; varying vec3 vGrassTint;`)
      .replace('#include <begin_vertex>', `
        float seed = grass.w, angle = seed * 6.2831853;
        float c = cos(angle), s = sin(angle);
        vec3 transformed = vec3(position.x * c - position.z * s, position.y * grassHeight, position.x * s + position.z * c);
        float scale = 0.7 + 0.6 * fract(seed * 13.7);
        // Shrink to nothing towards the edge of the radius instead of popping.
        float away = distance(grass.xz, cameraPosition.xz);
        scale *= smoothstep(grassRadius, grassRadius * 0.7, away);
        // Thinned far grass: fewer, larger tufts.
        scale *= mix(1.0, 1.6, smoothstep(grassFull, grassRadius * 0.8, away));
        transformed *= scale;
        float sway = sin(slrrTime * 1.6 + grass.x * 0.31 + grass.z * 0.23) + 0.5 * sin(slrrTime * 2.9 + grass.z * 0.7);
        transformed.xz += vec2(0.07, 0.04) * grassWind * sway * uv.y * scale;
        transformed += grass.xyz;
        vGrassTint = mix(vec3(0.72, 0.74, 0.66), vec3(1.0), uv.y) * (0.88 + 0.24 * fract(seed * 7.3));`)
      .replace('#include <project_vertex>', `vec4 mvPosition = viewMatrix * vec4(transformed, 1.0); gl_Position = projectionMatrix * mvPosition;`)
      .replace('#include <worldpos_vertex>', `vec4 worldPosition = vec4(transformed, 1.0);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vGrassTint; uniform vec3 grassTintColor; uniform int grassBlend; uniform float grassStrength;
        float grassLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
        // The blade texture (base) combined with the chosen colour (tint), per blend mode.
        vec3 grassBlendColor(vec3 base, vec3 tint) {
          if (grassBlend == 1) return mix(2.0 * base * tint, 1.0 - 2.0 * (1.0 - base) * (1.0 - tint), step(0.5, base)); // overlay
          if (grassBlend == 2) return (1.0 - 2.0 * tint) * base * base + 2.0 * tint * base;                               // soft light
          if (grassBlend == 3) return tint * (grassLuma(base) / max(grassLuma(tint), 1e-3));                              // colour
          if (grassBlend == 4) return 1.0 - (1.0 - base) * (1.0 - tint);                                                  // screen
          return base * tint;                                                                                              // multiply
        }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        diffuseColor.rgb = mix(diffuseColor.rgb, clamp(grassBlendColor(diffuseColor.rgb, grassTintColor), 0.0, 4.0), grassStrength);`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vGrassTint;')
      // Both sides of a blade face up, lit like the ground under it (no dark back faces).
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
  };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'sprite grass';
  mesh.frustumCulled = false; // instances surround the camera
  mesh.receiveShadow = true;
  mesh.userData.slrrNoReflection = true; // not worth drawing again in water reflections
  mesh.visible = settings.get('enabled');

  settings.onChange((key, value) => {
    if (key === 'enabled') mesh.visible = value;
    else if (key === 'color') uniforms.tint.value.set(value);
    else if (key === 'blend') uniforms.blend.value = BLEND_MODES.indexOf(value);
    else if (key === 'strength') uniforms.strength.value = value;
    else if (key === 'height') uniforms.height.value = value;
    else if (key === 'wind') uniforms.wind.value = value;
    else if (key === 'radius' || key === 'density') {
      RADIUS = settings.get('radius'); DENSITY = settings.get('density'); FULL_RADIUS = RADIUS * FULL_SHARE;
      uniforms.radius.value = RADIUS; uniforms.full.value = FULL_RADIUS;
      if (key === 'density') cells.clear(); // cells hold the scatter of the old density
      allocate(); lastCell = ''; // gather again on the next frame
    }
  });

  // --- Ground index: which grass triangles touch each cell ---------------------------------------
  let triangles = new Float32Array(0), grid = new Map(), cover = new Float32Array(0), coverGrid = new Map(), signature = '';
  const cellKey = (x, z) => `${x},${z}`;
  const index = tris => {
    const result = new Map();
    for (let t = 0; t < tris.length; t += 9) {
      const xs = [tris[t], tris[t + 3], tris[t + 6]], zs = [tris[t + 2], tris[t + 5], tris[t + 8]];
      for (let x = Math.floor(Math.min(...xs) / CELL); x <= Math.floor(Math.max(...xs) / CELL); x++)
        for (let z = Math.floor(Math.min(...zs) / CELL); z <= Math.floor(Math.max(...zs) / CELL); z++) {
          const key = cellKey(x, z); let list = result.get(key); if (!list) result.set(key, list = []); list.push(t);
        }
    }
    return result;
  };
  const rebuildIndex = scene => {
    triangles = render.surfaceTriangles(scene, GROUND, { minUp: 0.6 }); grid = index(triangles);
    cover = render.surfaceTriangles(scene, COVER); coverGrid = index(cover);
    cells.clear(); lastCell = '';
    log(`grass ground: ${triangles.length / 9} triangles in ${grid.size} cells, ${cover.length / 9} cover triangles`);
  };
  // True when a cover surface (water) lies above the ground point.
  const covered = (cx, cz, x, y, z) => {
    for (const t of coverGrid.get(cellKey(cx, cz)) ?? []) { const top = heightOn(cover, t, x, z); if (top !== undefined && top > y - 0.05) return true; }
    return false;
  };

  // --- Scatter one cell (deterministic, so a cell looks the same every time it comes back) --------
  const cells = new Map();
  const scatter = (cx, cz) => {
    const list = grid.get(cellKey(cx, cz)), points = [];
    if (list) {
      let state = (Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) >>> 0 || 1;
      const random = () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 4294967296; };
      for (let i = 0; i < CELL * CELL * DENSITY; i++) {
        const x = (cx + random()) * CELL, z = (cz + random()) * CELL, seed = random();
        for (const t of list) {
          const y = heightOn(triangles, t, x, z);
          if (y !== undefined) { if (!covered(cx, cz, x, y, z)) points.push(x, y, z, seed); break; }
        }
      }
    }
    return Float32Array.from(points);
  };

  let lastCell = '', lastCheck = -Infinity;
  render.onFrame(({ scene, camera, time }) => {
    if (mesh.parent !== scene) scene.add(mesh);
    if (!mesh.visible) return;
    // The map streams and changes: look for grass ground again every two seconds.
    if (time - lastCheck > 2) {
      lastCheck = time;
      let found = '';
      scene.traverse(o => { const p = o.material?.userData?.slrrTexturePath; if (o.isMesh && p && (GROUND.test(p) || COVER.test(p))) found += o.uuid; });
      if (found !== signature) { signature = found; rebuildIndex(scene); }
    }
    const cx = Math.floor(camera.position.x / CELL), cz = Math.floor(camera.position.z / CELL), key = cellKey(cx, cz);
    if (key === lastCell) return;
    lastCell = key;
    // Gather the cells within the radius; scatter new ones, forget far ones.
    const reach = Math.ceil(RADIUS / CELL) + 1, wanted = new Set(), data = instances.array;
    let count = 0;
    for (let x = cx - reach; x <= cx + reach; x++) for (let z = cz - reach; z <= cz + reach; z++) {
      const dx = Math.max(0, Math.abs((x + 0.5) * CELL - camera.position.x) - CELL / 2), dz = Math.max(0, Math.abs((z + 0.5) * CELL - camera.position.z) - CELL / 2);
      if (dx * dx + dz * dz > RADIUS * RADIUS) continue;
      const id = cellKey(x, z); wanted.add(id);
      let points = cells.get(id);
      if (!points) cells.set(id, points = scatter(x, z));
      // Scatter order is random, so the first part of a cell is an even, thinner cover.
      const centre = Math.hypot((x + 0.5) * CELL - camera.position.x, (z + 0.5) * CELL - camera.position.z);
      const keep = centre <= FULL_RADIUS ? 1 : Math.max(MIN_KEEP, (FULL_RADIUS / centre) ** 2);
      const fit = Math.min(Math.floor(points.length / 4 * keep) * 4, data.length - count * 4);
      data.set(fit === points.length ? points : points.subarray(0, fit), count * 4);
      count += fit / 4;
    }
    for (const id of cells.keys()) if (!wanted.has(id)) cells.delete(id);
    geometry.instanceCount = count;
    instances.clearUpdateRanges(); instances.addUpdateRange(0, count * 4); instances.needsUpdate = true;
  });
  log('sprite grass ready');
};

/** Height of triangle `t` at (x, z), or undefined when the point is outside it seen from above. */
function heightOn(tri, t, x, z) {
  const ax = tri[t], ay = tri[t + 1], az = tri[t + 2], bx = tri[t + 3], by = tri[t + 4], bz = tri[t + 5], cx = tri[t + 6], cy = tri[t + 7], cz = tri[t + 8];
  const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
  if (Math.abs(d) < 1e-9) return undefined;
  const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, w = 1 - u - v;
  if (u < 0 || v < 0 || w < 0) return undefined;
  return u * ay + v * by + w * cy;
}

/** A 256×256 tuft of blades on transparent background, bottom of the blades at the bottom. */
function paintBlades(THREE) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
  const context = canvas.getContext('2d');
  let state = 12345;
  const random = () => { state = (state * 1103515245 + 12345) & 0x7fffffff; return state / 0x7fffffff; };
  for (let i = 0; i < 70; i++) {
    const x = 20 + random() * 216, height = 120 + random() * 130, lean = (random() - 0.5) * 90, width = 3 + random() * 5;
    const shade = 120 + random() * 70;
    context.fillStyle = `rgb(${shade * 0.78 | 0}, ${shade | 0}, ${shade * 0.48 | 0})`;
    context.beginPath();
    context.moveTo(x - width, 256);
    context.quadraticCurveTo(x + lean * 0.3, 256 - height * 0.6, x + lean, 256 - height);
    context.quadraticCurveTo(x + lean * 0.3 + width * 0.5, 256 - height * 0.6, x + width, 256);
    context.closePath(); context.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
