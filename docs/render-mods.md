# Render mods: textures, materials and shaders

Script mods ([script-mods.md](script-mods.md)) can also change how the game looks. A render mod can:

- add normal, roughness and other maps to the game's materials;
- replace any texture of a model with an image file, a URL, or a canvas or video that animates;
- patch or replace the material of any mesh, for example with a three.js `ShaderMaterial`;
- add geometry of its own, such as grass scattered over a ground texture;
- read the frame drawn behind a mesh (`slrrSceneColor`), for refraction, heat haze or glass;
- run code every frame to animate uniforms and textures.

Game files and engine code stay unchanged. The registry is [render-mods.ts](../src/render/render-mods.ts). A complete example, animated refraction water for the stock water textures, is in [mods/refraction-water](../mods/refraction-water/index.js).

## Getting started

A render mod is an ordinary script mod. It uses `render` (the registry), `three` (the game's own three.js) and `path` (files next to the mod):

```js
// mods/my-look/index.js (the engine's mods folder, see script-mods.md)
export default ({ render, three, path, log }) => {
  render.replaceTexture('maps/textures/Viz_Loop.dds', path('water.png'));
  log('new water texture');
};
```

Rules apply to models built after the mod registered them. Mods load at game boot, before any map or car is built, so in practice they apply to everything.

Always build materials and textures with `three` from the mod API. A second copy of three.js loaded by the mod would create objects the game's renderer does not recognise.

Texture paths are asset paths of the game folder (`maps/textures/Viz_Loop.dds`, `cars/racers/Einvagen_data/textures/...`).

## Replacing textures

```js
render.replaceTexture(match, source) // returns a function that removes the rule
```

`match` can be:
- an asset path, matched case-insensitively and ignoring the slash direction; a bare file name also matches;
- a RegExp tested against the lower-case path;
- a `path => boolean` function.

When several rules match, the one registered last wins.

`source` can be:

| Source | Example |
|---|---|
| a file of the game folder or of the engine's `mods` folder | `path('water.png')`, `'mods/shared/rock.dds'`, `'maps/textures/Viz_Loop.dds'` |
| a URL | `'https://example.com/water.png'`, a `data:` or `blob:` URL |
| bytes | `Blob`, `ArrayBuffer`, `Uint8Array` (decoded as PNG/JPG) |
| a three.js texture | `new three.CanvasTexture(canvas)`, `new three.VideoTexture(video)`: used as is, so it can animate |
| a function | `() => source`, possibly async, called once on first use |

Files are decoded by extension: `.dds`, `.tga`, `.ptx`, and anything the browser decodes (`.png`, `.jpg`, `.webp`). Each source is loaded once and shared by every texture it replaces.

The replacement keeps the original texture's place in the material: tiling and offset from the model, sRGB colour, and the alpha mode detected from the original file. If your image needs different transparency, patch the material too.

To ship optional files, check for them first with `render.hasFile(path)`.

### An animated texture

```js
export default ({ render, three }) => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
  const context = canvas.getContext('2d'), texture = new three.CanvasTexture(canvas);
  render.replaceTexture(/neon_sign\.dds$/, texture);
  render.onFrame(({ time }) => {
    context.fillStyle = `hsl(${(time * 60) % 360} 90% 55%)`;
    context.fillRect(0, 0, 256, 256);
    texture.needsUpdate = true;
  });
};
```

## Patching materials

```js
render.patchMaterial(match, context => newMaterial | undefined)
render.patchMaterial({ texture: match, mesh: match }, patcher)
```

The patcher runs once per mesh, after the game has finished the mesh's material. It applies to meshes whose diffuse texture matches `match` (the original path, also when the texture was replaced). With `{ mesh }`, it matches the SCX part name instead; with both keys, both must match.

The patcher receives:

| Field | |
|---|---|
| `material` | the material the game built: a `MeshStandardMaterial` with the texture in `map` |
| `mesh`, `name` | the mesh and its SCX part name |
| `texture` | the original diffuse texture path |
| `kind` | `'map'` for map geometry, `'object'` for cars, props and garage |
| `uniforms` | the shared uniforms (below) |
| `three` | the game's three.js |
| `useSceneColor()` | draw this mesh after the rest of the frame, with the frame in `slrrSceneColor` and its depth in `slrrSceneDepth` |
| `useReflection()` | treat this mesh as a horizontal mirror: the scene is drawn mirrored into `slrrReflection` (implies `useSceneColor`) |

It can edit `material` and return nothing, or return a new material that replaces it.

```js
// Shinier wet asphalt: tweak the existing material.
render.patchMaterial(/asphalt/, ({ material }) => { material.roughness = 0.25; material.metalness = 0.3; });

// A custom shader on one mesh, by its SCX part name.
render.patchMaterial({ mesh: 'ground_6295492_0' }, ({ three, uniforms }) => new three.ShaderMaterial({ ... }));
```

### Things to know about map geometry

- **Instancing.** Map geometry is drawn as instanced and merged meshes that reuse your material. A vertex shader must apply `instanceMatrix` when `USE_INSTANCING` is defined (see the example). `MeshStandardMaterial` and other built-in materials already do this.
- **Lost engine features.** A replacement material does not get the engine's own material features: baked lightmaps, static shadows, distance cutoff, vertex colours. Patch the standard material instead when you want to keep them. Include three's `fog` chunks and set `fog: true` if the material should fade with distance like the map.

## Better surfaces: normal, roughness and other maps

The stock maps carry one colour texture per surface. A mod can give a surface a full PBR set without replacing its material. Patch the game's `MeshStandardMaterial` and add maps to it. Baked lightmaps, static shadows, fog and the distance cutoff keep working, because the engine's material stays in place.

```js
render.loadTexture(source) // Promise<Texture>
```

`loadTexture` loads an extra texture from the same kinds of source as `replaceTexture`:
- it comes back linear (`NoColorSpace`), as normal, roughness, metalness and AO maps need;
- it has repeat wrapping;
- it is loaded once per source.

For a colour image, set `colorSpace = three.SRGBColorSpace`. Clone it to give meshes different tiling: clones share the GPU image.

### Example: asphalt with a relief map

The full mod is [mods/asphalt-detail/index.js](../mods/asphalt-detail/index.js). It lives in `mods/asphalt-detail/` of this repository; the standalone client needs a copy in its own `mods` folder. It works without any images: it then generates a seamless relief of stone chips pressed into a bumpy binder (512×512, about 0.1 s at boot), with a matching roughness map in which worn chip tops are smoother than the binder. `GENERATED_SIZE`, `CHIPS` and `RELIEF` at the top of the mod change it. To use your own maps, put these images next to `index.js`:

| File | Content | Needed |
|---|---|---|
| `asphalt_normal.png` | tangent-space normal map, OpenGL convention (green up) | no; without it the relief is generated |
| `asphalt_roughness.png` | roughness, white = rough | no |
| `asphalt.png` | a new colour texture for the asphalt | no; without it the stock colour stays |

Free PBR texture sets (ambientCG, Poly Haven) ship exactly these maps. A DirectX-convention normal map (green down) works after flipping its green channel, or with `normalScale.set(1, -1)`.

The mod matches the plain stock asphalt (`asphalt*.dds`, `asp_alap.dds`) and the city's road textures with their markings (`rcenter1`, `rbegin1`, `centers`, `cross`, `beginend`), parking and car lots (`parkolo01`, `carlotasphalt2`, `parscaperaszfalt1`). `asphalt.png` replaces only the plain ones, so road markings stay. On strips such as `centers.dds` (2048×256) the relief repeats by the image's proportions, so its stones stay round. The core of it:

```js
export default async ({ render, three, path, settings }) => {
  if (render.hasFile(path('asphalt.png'))) render.replaceTexture(ASPHALT, path('asphalt.png'));
  const normal = await render.loadTexture(path('asphalt_normal.png'));
  render.patchMaterial(ASPHALT, ({ material }) => {
    const relief = normal.clone();
    relief.repeat.copy(material.map.repeat).multiplyScalar(settings.get('detail')); // finer than the colour texture
    relief.needsUpdate = true;
    material.normalMap = relief;
    material.normalScale.setScalar(settings.get('relief'));
    material.roughness = 0.85;
    material.needsUpdate = true;
  });
};
```

- **Async mod function.** The mod is `async` and awaits its textures. The game waits for mods before it builds any map, so the maps exist by the time the patcher runs.
- **Detail repeat** (a setting, like the relief strength). SLRR stretches one asphalt image over a large area. Repeating the relief several times per colour repeat keeps the grain visible up close.

![Test-track asphalt without (left) and with (right) a normal map; the test used a coarse procedural relief so it shows at screenshot size](media/render-mods-asphalt.jpg)

The same recipe works for any surface: concrete, kerbs, walls, grass. Use a different texture match and different images for each.

### Which textures to target

Texture names come from the map's SCX files. Stock names are often Hungarian: *alap* = base, *beton* = concrete, *fal* = wall, *víz* = water, *korlát* = barrier, *ablak* = window. To list what the current scene uses, run this in the browser console with the Vite dev server:

```js
const url = performance.getEntriesByType('resource').map(e => e.name).find(n => n.includes('/render-mods.ts'));
const { renderMods } = await import(url);
const off = renderMods.onFrame(({ scene }) => {
  off(); // run once
  const counts = new Map();
  scene.traverse(o => { const p = o.material?.userData?.slrrTexturePath; if (p) counts.set(p, (counts.get(p) ?? 0) + 1); });
  console.table([...counts].sort((a, b) => b[1] - a[1]));
});
```

## Scattering: sprite grass

A mod can add geometry of its own. The [sprite-grass](../mods/sprite-grass/index.js) example draws grass the way open-world games do: tufts of crossed quads with a blade texture, placed on every grass-textured ground triangle within a radius of the camera, swaying in the wind and shrinking away towards the edge of the radius.

![Sprite grass on the test track](media/render-mods-grass.jpg)

It lives in `mods/sprite-grass/` of this repository; the standalone client needs a copy in its own `mods` folder. An optional `grass.png` next to `index.js` replaces the painted blade texture: blades on a transparent background, with their roots at the bottom of the image.

Settings in `mod.json`, changed live in the Mods section of the settings window and the debug panel ([script-mods.md](script-mods.md#settings)):

| Setting | Default | Meaning |
|---|---|---|
| Show grass | on | draw the grass at all |
| Radius | 55 m | grass is drawn this far from the camera |
| Density | 5 | tufts per square metre |
| Height | 0.45 m | tuft height (each tuft varies ±30 %) |
| Colour | olive | multiplied with the blade texture; match it to the ground so the edge of the radius blends in |
| Wind | 1 | how much the blades sway (debug panel only) |

Constants at the top of the file:

| Constant | Default | Meaning |
|---|---|---|
| `GROUND` | `area.dds`, `grass*.dds` | ground textures that get grass (`area.dds` is the test track's grass) |
| `COVER` | stock water textures | surfaces over the ground that stay free of grass: tufts under water are skipped |
| `FULL_SHARE` | 0.33 | full density up to this share of the radius; further out the grass thins with the square of the distance and the remaining tufts grow to cover the gaps |
| `MIN_KEEP` | 0.2 | fraction of the tufts kept at the edge of the radius |
| `WIDTH` | 0.7 m | tuft width |

How it works, as a pattern for other scatter effects (stones, flowers, litter):

- **Where.** `render.surfaceTriangles(scene, GROUND, { minUp: 0.6 })` returns the world-space triangles of every mesh with a matching texture. Instanced and merged map meshes are expanded, and slopes steeper than about 50° are skipped. The mod indexes those triangles on a 12 m grid and looks again every two seconds, because maps stream in and out.
- **Placement.** When the camera enters a new cell, each cell within the radius is scattered once. Random points in the cell are dropped onto the triangle under them; a point with no grass triangle under it is discarded. The random sequence is seeded by the cell coordinates, so a cell looks the same each time it comes back.
- **Drawing.** One `InstancedBufferGeometry` draws everything in one call. Each tuft carries a single `vec4` (position plus a random seed), and the cells' arrays are copied straight into it.
- **Shading.** The material is a `MeshStandardMaterial`, so the scene's sun, shadows and fog apply. `onBeforeCompile` adds:
  - per-tuft rotation, size and tint;
  - wind from `slrrTime`;
  - fade-out by shrinking near the radius;
  - an upward normal on both sides, so blades are lit like the ground under them.

Cost on the test track with the defaults, standing in a field: about 17 500 tufts (70 000 triangles) and one extra draw call; without the distance thinning it was 52 000. The grass is marked `userData.slrrNoReflection`, so water does not draw it a second time. Moving into a new cell costs about 1–5 ms on the main thread. Every tuft is alpha-tested, which integrated GPUs pay for per pixel: lower the density or the radius there.

## Shared uniforms and per-frame code

`uniforms` holds objects the game updates every frame. Put them into your `ShaderMaterial` as they are (`{ ...uniforms, ... }`). Do not use copies, for example from `UniformsUtils.merge`, or they stop updating.

| Uniform | GLSL | Meaning |
|---|---|---|
| `slrrTime` | `float` | seconds since the page started |
| `slrrResolution` | `vec2` | drawing-buffer size in pixels; `gl_FragCoord.xy / slrrResolution` is the screen UV |
| `slrrSceneColor` | `sampler2D` | the frame behind scene-colour meshes (see below) |
| `slrrSceneColorLinear` | `float` | 1 when the frame is linear colour (the usual case), 0 for the sRGB canvas |
| `slrrSceneDepth` | `sampler2D` | depth of the frame behind scene-colour meshes |
| `slrrSceneDepthAvailable` | `float` | 1 when `slrrSceneDepth` can be read |
| `slrrCameraNearFar` | `vec2` | near and far planes of the main camera |
| `slrrReflection` | `sampler2D` | the mirrored scene, linear colour (see [Reflections](#reflections-a-mirror-pass)) |
| `slrrReflectionMatrix` | `mat4` | world position to `slrrReflection` coordinates (projective) |
| `slrrReflectionAvailable` | `float` | 1 when `slrrReflection` holds this frame (0 when the camera is below the mirror) |

`render.shaderChunk` is GLSL that declares these uniforms and defines helpers. Paste it into the fragment shader and end the shader with `#include <colorspace_fragment>`; the output then matches the rest of the frame with post-processing on or off.

| Helper | Returns |
|---|---|
| `vec3 slrrSceneLinear(vec2 screenUv)` | the frame behind, linear RGB |
| `float slrrSceneDistance(vec2 screenUv)` | view distance (metres) of what is behind at that pixel; 1e6 when depth is not available |
| `float slrrFragmentDistance()` | view distance of the fragment being shaded |
| `vec3 slrrReflectionLinear(vec3 worldPosition, vec2 offset)` | the mirror image at that world point, shifted by `offset` (texture units) |

`slrrSceneDistance(uv) < slrrFragmentDistance()` means the pixel at `uv` shows something in front of this surface. `slrrSceneDistance(uv) - slrrFragmentDistance()` is how much water (glass, fog) lies between the surface and the bottom.

`render.onFrame(frame => ...)` runs once per frame, before drawing. `frame` has `time`, `dt`, `camera`, `renderer` and `scene`. Use it to animate your own uniforms, textures or objects. It returns a function that removes the listener; an exception in one listener is logged and does not stop the others.

## Refraction: drawing on top of the scene

A mesh whose patcher called `useSceneColor()` is drawn in a second pass. First the whole frame is drawn without it. That frame is then available as `slrrSceneColor` and its depth as `slrrSceneDepth`, and the scene-colour meshes are drawn on top, against the same depth buffer. A shader can therefore read what is behind the surface at a distorted screen position: water refraction, heat haze, frosted or rippled glass.

The frame is a copy of the screen, so a distorted read can land on an object that stands *in front of* the surface (a car standing in water) and smear it across the water. Check the depth and fall back to the undistorted pixel there:

```glsl
vec2 shifted = screen + offset;
if (slrrSceneDistance(shifted) < slrrFragmentDistance()) shifted = screen;
```

The screen copy is not a reflection: it shows the same side of an object that the camera sees. For reflections use `useReflection()`.

Costs and side effects:

- **Performance.** While any scene-colour material exists, the scene is drawn in two passes. The second pass draws only the scene-colour meshes. The frame goes through the multisampled offscreen target (with post-processing off too, then without effects), so its colour and depth are readable without copies.
- **Shadows and reflections.** Scene-colour meshes do not cast shadows and do not show in car reflections.
- **Transparency.** A scene-colour mesh sees opaque and transparent geometry drawn in the first pass, but not other scene-colour meshes.

## Reflections: a mirror pass

A mesh whose patcher called `useReflection()` is a horizontal mirror. Each frame, before the main passes, the engine picks the visible mirror mesh nearest to the camera and draws the scene once more from a camera mirrored about the top of that mesh. An oblique near plane at the surface keeps everything below it out. The image lands in `slrrReflection`; `slrrReflectionLinear(worldPosition, offset)` reads it at a world point, and `offset` lets waves break it up.

- **One plane per frame.** With mirrors at different heights, only the nearest one reflects correctly. Water on a map is usually at one level.
- **Cost.** One more scene pass at `render.reflection.scale` of the screen size (default 0.5), without shadow updates: on the test track about 1 ms of CPU and 40 draw calls. Set `render.reflection.scale = 0.25` for weak GPUs.
- **Camera below the mirror.** `slrrReflectionAvailable` is 0; use a fallback colour.
- Mirror meshes do not show in their own reflection or in other mirrors.
- Set `object.userData.slrrNoReflection = true` to keep an object out of the mirror pass: dense grass, particles, anything too small to matter in a rippled reflection.

### Example: refraction water

The full mod is [mods/refraction-water/index.js](../mods/refraction-water/index.js). It lives in `mods/refraction-water/` of this repository; the standalone client needs a copy in its own `mods` folder. It matches the stock water textures (`Viz_Loop.dds`, `sz1Viz.dds`, `sz1VizA.dds`; *víz* is Hungarian for water), which the test track uses. If you put a `water.png` into the mod folder, it also replaces the stock texture. Wave height, deep water colour and murkiness are settings (refraction and reflection distortion too, in the debug panel); every water material shares one set of uniforms, so a change applies to all water at once.

What it does:

1. `render.patchMaterial(WATER, ...)` replaces the water material with a `ShaderMaterial` and calls `useReflection()`.
2. The vertex shader applies `instanceMatrix` (map geometry is instanced).
3. The fragment shader builds a wave normal from two copies of the water texture scrolling against each other, in world space.
4. **Refraction.** It reads the frame at the screen position shifted by the waves, except where the shifted pixel lies in front of the water. The water depth along the view ray (`slrrSceneDistance - slrrFragmentDistance`) tints the bottom: shallow water is clear, deep water takes `waterColor`.
5. **Reflection.** It reads the mirror image, shifted by the waves.
6. A Fresnel term (Schlick, F0 = 0.02) mixes the two: looking down you see the bottom, at a grazing angle the water is a mirror. Where the water is only a few centimetres deep it fades into the ground, so the shore has no hard edge.

The core of the fragment shader:

```glsl
vec2 shifted = clamp(screen + normal.xz * refraction * fade, 0.001, 0.999);
if (slrrSceneDistance(shifted) < surface) shifted = screen;          // nothing from in front of the water
float depth = max(slrrSceneDistance(shifted) - surface, 0.0);
vec3 below = mix(slrrSceneLinear(shifted), waterColor, 1.0 - exp(-depth * clarity));
vec3 reflected = slrrReflectionLinear(vWorld, normal.xz * reflectionDistortion * fade);
float fresnel = 0.02 + 0.98 * pow(1.0 - clamp(dot(normal, view), 0.0, 1.0), 5.0);
gl_FragColor = vec4(mix(below, reflected * 0.92, min(fresnel, 0.9)), 1.0); // never a perfect mirror
#include <colorspace_fragment>
```

The wave normal is a slow swell from the water texture plus six trains of ripples of different sizes (7 m down to 0.5 m) running mostly downwind at deep-water speed; the small ones fade with distance so far water does not shimmer.

Settings at the bottom of the mod: `waves` (0 is a mirror, 2 is choppy), `wind` (ripple direction), `refraction`, `reflectionDistortion`, `waterColor` (linear RGB of deep water), `clarity` (higher is murkier) and `skyColor` (used when the camera is under water).

## Trying a mod without restarting

While writing a mod, it is quicker to try it from the browser console than to restart the game. The registry is a module of the running page. In the Vite dev server, import it from the URL the page loaded and call your mod with a hand-made API:

```js
const url = performance.getEntriesByType('resource').map(e => e.name).find(n => n.includes('/render-mods.ts'));
const { renderMods } = await import(url);
const three = await import(performance.getEntriesByType('resource').map(e => e.name).find(n => n.includes('deps/three.js')));
const mod = (await import('/mods/refraction-water/index.js?' + Date.now())).default;
mod({ render: renderMods, three, path: p => 'mods/refraction-water/' + p, log: console.log });
// then load a map (rules apply to models built from now on)
```

## Limits

- Rules affect models built after they are registered. Changing a rule does not rebuild models already on screen.
- Textures of SCX models (maps, objects, cars, garage) can be replaced. OSD/UI images, the sky dome and particle textures do not go through this path yet.
- Car paint, decals and the vehicle reflection layers keep their own materials. A patcher sees car meshes (`kind: 'object'`), but replacing those materials drops the paint system.
- Scene colour is the frame without scene-colour meshes: water does not see other water or glass behind it.
- The reflection is one horizontal plane per frame (the nearest mirror). Sloped mirrors are not supported.
