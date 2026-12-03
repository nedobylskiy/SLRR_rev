// Asphalt detail: a normal (relief) map and a roughness map for the stock asphalt.
// Lives in mods/ of the engine (docs/script-mods.md, "Where mods come from"). It works as is: without images it
// generates a seamless asphalt relief (stone chips in a binder). To use your own maps instead, put
// them next to this file:
//   asphalt.png            colour (optional: without it the stock texture stays)
//   asphalt_normal.png     tangent-space normal map, OpenGL convention (green = up)
//   asphalt_roughness.png  roughness, white = rough (optional)
// Free PBR asphalt sets (ambientCG, Poly Haven) ship exactly these maps.

// Plain stock asphalt: asphalt*.dds and asp_alap.dds ("alap" = base). asphalt.png replaces only these.
const PLAIN_ASPHALT = /(^|\/)(asphalt\w*|asp_alap|asp_al2)\.dds$/;
// Every asphalt that gets the relief: the plain ones plus the city's roads with their markings
// (rcenter, rbegin, centers, cross, beginend), parking lots and car lots. Add the names your map uses.
const ASPHALT = /(^|\/)(asphalt\w*|asp_alap|asp_al2|rcenter\d*|rbegin\d*|centers|cross|beginend|parkolo\d*|carlotasphalt\d*|parscaperaszfalt\d*)\.dds$/;
// The relief repeats this many times per repeat of the colour texture: SLRR stretches one asphalt
// image over a large area, so a finer relief keeps grain visible up close.
// Both are settings in mod.json ("detail" and "relief"); materials follow them live.
// Generated relief: size of the image, how many stone chips it holds, and how high they stand.
const GENERATED_SIZE = 512;
const CHIPS = 2600;
const RELIEF = 6.0;

export default async ({ render, three, path, log, settings }) => {
  const patched = []; // [material, colour map] of every asphalt material, for live setting changes
  const repeat = (texture, map) => {
    if (!texture) return;
    if (map) {
      texture.repeat.copy(map.repeat).multiplyScalar(settings.get('detail')); texture.offset.copy(map.offset);
      // Road strips such as centers.dds (2048×256) stretch one image along the road: repeat the
      // relief by the image's proportions so its stones stay round instead of long streaks.
      const image = map.image, aspect = image?.width && image?.height ? image.width / image.height : 1;
      if (aspect > 1) texture.repeat.x *= aspect; else if (aspect < 1) texture.repeat.y /= aspect;
    } else texture.repeat.setScalar(settings.get('detail'));
  };
  settings.onChange(key => {
    for (const [material, map] of patched) {
      if (key === 'relief') material.normalScale.setScalar(settings.get('relief'));
      if (key === 'detail') { repeat(material.normalMap, map); repeat(material.roughnessMap, map); }
    }
  });
  if (render.hasFile(path('asphalt.png'))) render.replaceTexture(PLAIN_ASPHALT, path('asphalt.png'));
  // Loaded before the game starts building maps (the game waits for this async mod).
  let normal, roughness = null;
  if (render.hasFile(path('asphalt_normal.png'))) {
    normal = await render.loadTexture(path('asphalt_normal.png'));
    if (render.hasFile(path('asphalt_roughness.png'))) roughness = await render.loadTexture(path('asphalt_roughness.png'));
    log('using asphalt_normal.png');
  } else {
    const started = performance.now();
    ({ normal, roughness } = generateAsphalt(three));
    log(`generated asphalt relief in ${Math.round(performance.now() - started)} ms`);
  }

  render.patchMaterial(ASPHALT, ({ material }) => {
    if (!material.isMeshStandardMaterial) return;
    // Clones share the GPU image; each gets the tiling of this mesh's colour texture.
    const tile = texture => {
      const copy = texture.clone();
      repeat(copy, material.map);
      copy.needsUpdate = true;
      return copy;
    };
    material.normalMap = tile(normal);
    material.normalScale.setScalar(settings.get('relief'));
    patched.push([material, material.map]);
    if (roughness) { material.roughnessMap = tile(roughness); material.roughness = 1; }
    else material.roughness = 0.85;
    material.metalness = 0;
    material.needsUpdate = true;
    // Everything else stays: baked lightmaps, static shadows, fog and distance cutoff keep working
    // because this edits the game's own material instead of replacing it.
  });
  log('asphalt detail ready');
};

/**
 * A seamless asphalt relief: rounded stone chips of varied size pressed into a slightly bumpy binder,
 * as a normal map and a matching roughness map (worn chip tops are smoother than the binder).
 */
function generateAsphalt(THREE) {
  const n = GENERATED_SIZE, height = new Float32Array(n * n), rough = new Float32Array(n * n).fill(1);
  let state = 0x2545f491;
  const random = () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 4294967296; };

  // Binder: two octaves of tileable value noise.
  const octave = (cells, amplitude) => {
    const grid = Float32Array.from({ length: cells * cells }, random), step = n / cells;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const gx = x / step, gy = y / step, x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
      const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      const at = (i, j) => grid[((j % cells) * cells) + (i % cells)];
      const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx, bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
      height[y * n + x] += (top + (bottom - top) * sy) * amplitude;
    }
  };
  octave(16, 0.35); octave(64, 0.2);

  // Chips: rounded caps, wrapped across the edges so the image tiles.
  for (let c = 0; c < CHIPS; c++) {
    const cx = random() * n, cy = random() * n, radius = 1.5 + random() ** 2 * 6, top = 0.5 + random() * 0.8;
    const stretch = 0.6 + random() * 0.8, angle = random() * Math.PI, ca = Math.cos(angle), sa = Math.sin(angle);
    const reach = Math.ceil(radius / Math.min(stretch, 1)) + 1;
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
      const u = (dx * ca + dy * sa) / radius, v = (-dx * sa + dy * ca) / (radius * stretch), d = u * u + v * v;
      if (d >= 1) continue;
      const i = (((Math.floor(cy) + dy) % n + n) % n) * n + (((Math.floor(cx) + dx) % n + n) % n);
      const h = top * Math.sqrt(1 - d);
      if (h > height[i]) { height[i] = h; rough[i] = 0.55 + 0.25 * (1 - h / top); }
    }
  }

  // Normals from the height by central differences (wrapping), OpenGL convention.
  const normalBytes = new Uint8Array(n * n * 4), roughBytes = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const h = (i, j) => height[((j + n) % n) * n + ((i + n) % n)];
    const dx = (h(x + 1, y) - h(x - 1, y)) * RELIEF, dy = (h(x, y + 1) - h(x, y - 1)) * RELIEF;
    const length = Math.hypot(dx, dy, 1), o = (y * n + x) * 4;
    normalBytes[o] = (-dx / length * 0.5 + 0.5) * 255;
    normalBytes[o + 1] = (-dy / length * 0.5 + 0.5) * 255;
    normalBytes[o + 2] = (1 / length * 0.5 + 0.5) * 255;
    normalBytes[o + 3] = 255;
    roughBytes[o] = roughBytes[o + 1] = roughBytes[o + 2] = rough[y * n + x] * 255; roughBytes[o + 3] = 255;
  }
  const texture = bytes => {
    const t = new THREE.DataTexture(bytes, n, n, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
    t.anisotropy = 8; // roads are seen at grazing angles
    t.colorSpace = THREE.NoColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { normal: texture(normalBytes), roughness: texture(roughBytes) };
}
