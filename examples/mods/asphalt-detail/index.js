// Asphalt detail: a new asphalt texture with a normal (relief) map and a roughness map.
// Copy this folder to <game folder>/mods/asphalt-detail/ and add your images next to this file:
//   asphalt.png            colour (optional: without it the stock texture stays)
//   asphalt_normal.png     tangent-space normal map, OpenGL convention (green = up)
//   asphalt_roughness.png  roughness, white = rough (optional)
// Free PBR asphalt sets (ambientCG, Poly Haven) ship exactly these maps.

// Stock asphalt textures: asphalt*.dds and asp_alap.dds ("alap" = base). Add the names your map uses.
const ASPHALT = /(^|\/)(asphalt\w*|asp_alap)\.dds$/;
// The relief repeats this many times per repeat of the colour texture: SLRR stretches one asphalt
// image over a large area, so a finer relief keeps grain visible up close.
const DETAIL_REPEAT = 4;
const NORMAL_STRENGTH = 1.0;

export default async ({ render, three, path, log }) => {
  if (render.hasFile(path('asphalt.png'))) render.replaceTexture(ASPHALT, path('asphalt.png'));
  if (!render.hasFile(path('asphalt_normal.png'))) { log('asphalt_normal.png is missing'); return; }
  // Loaded before the game starts building maps (the game waits for this async mod).
  const normal = await render.loadTexture(path('asphalt_normal.png'));
  const roughness = render.hasFile(path('asphalt_roughness.png')) ? await render.loadTexture(path('asphalt_roughness.png')) : null;

  render.patchMaterial(ASPHALT, ({ material }) => {
    if (!material.isMeshStandardMaterial) return;
    // Clones share the GPU image; each gets the tiling of this mesh's colour texture.
    const tile = texture => {
      const copy = texture.clone();
      if (material.map) { copy.repeat.copy(material.map.repeat).multiplyScalar(DETAIL_REPEAT); copy.offset.copy(material.map.offset); }
      else copy.repeat.setScalar(DETAIL_REPEAT);
      copy.needsUpdate = true;
      return copy;
    };
    material.normalMap = tile(normal);
    material.normalScale.set(NORMAL_STRENGTH, NORMAL_STRENGTH);
    if (roughness) { material.roughnessMap = tile(roughness); material.roughness = 1; }
    else material.roughness = 0.85;
    material.metalness = 0;
    material.needsUpdate = true;
    // Everything else stays: baked lightmaps, static shadows, fog and distance cutoff keep working
    // because this edits the game's own material instead of replacing it.
  });
  log('asphalt detail ready');
};
