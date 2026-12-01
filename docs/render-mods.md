# Render mods: textures, materials and shaders

Script mods ([script-mods.md](script-mods.md)) can also change how the game looks. A render mod can:

- add normal, roughness and other maps to the game's materials;
- replace any texture of a model with an image file, a URL, or a canvas or video that animates;
- patch or replace the material of any mesh, for example with a three.js `ShaderMaterial`;
- read the frame drawn behind a mesh (`slrrSceneColor`), for refraction, heat haze or glass;
- run code every frame to animate uniforms and textures.

Game files and engine code stay unchanged. The registry is [render-mods.ts](../src/render/render-mods.ts). A complete example, animated refraction water for the stock water textures, is in [examples/mods/refraction-water](../examples/mods/refraction-water/index.js).

## Getting started

A render mod is an ordinary script mod. It uses `render` (the registry), `three` (the game's own three.js) and `path` (files next to the mod):

```js
// <game folder>/mods/my-look/index.js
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
| a file of the game folder | `path('water.png')`, `'mods/shared/rock.dds'` |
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
| `useSceneColor()` | draw this mesh after the rest of the frame, with the frame in `slrrSceneColor` |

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

The full mod is [examples/mods/asphalt-detail/index.js](../examples/mods/asphalt-detail/index.js). Copy its folder to `<game folder>/mods/asphalt-detail/` and put these images next to `index.js`:

| File | Content | Needed |
|---|---|---|
| `asphalt_normal.png` | tangent-space normal map, OpenGL convention (green up) | yes |
| `asphalt_roughness.png` | roughness, white = rough | no |
| `asphalt.png` | a new colour texture for the asphalt | no; without it the stock colour stays |

Free PBR texture sets (ambientCG, Poly Haven) ship exactly these maps. A DirectX-convention normal map (green down) works after flipping its green channel, or with `normalScale.set(1, -1)`.

The mod matches the stock asphalt textures (`asphalt*.dds`, `asp_alap.dds`) and does this:

```js
export default async ({ render, three, path }) => {
  if (render.hasFile(path('asphalt.png'))) render.replaceTexture(ASPHALT, path('asphalt.png'));
  const normal = await render.loadTexture(path('asphalt_normal.png'));
  render.patchMaterial(ASPHALT, ({ material }) => {
    const relief = normal.clone();
    relief.repeat.copy(material.map.repeat).multiplyScalar(DETAIL_REPEAT); // finer than the colour texture
    relief.needsUpdate = true;
    material.normalMap = relief;
    material.normalScale.set(1, 1);
    material.roughness = 0.85;
    material.needsUpdate = true;
  });
};
```

- **Async mod function.** The mod is `async` and awaits its textures. The game waits for mods before it builds any map, so the maps exist by the time the patcher runs.
- **`DETAIL_REPEAT`.** SLRR stretches one asphalt image over a large area. Repeating the relief several times per colour repeat keeps the grain visible up close.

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

## Shared uniforms and per-frame code

`uniforms` holds objects the game updates every frame. Put them into your `ShaderMaterial` as they are (`{ ...uniforms, ... }`). Do not use copies, for example from `UniformsUtils.merge`, or they stop updating.

| Uniform | GLSL | Meaning |
|---|---|---|
| `slrrTime` | `float` | seconds since the page started |
| `slrrResolution` | `vec2` | drawing-buffer size in pixels; `gl_FragCoord.xy / slrrResolution` is the screen UV |
| `slrrSceneColor` | `sampler2D` | the frame behind scene-colour meshes (see below) |
| `slrrSceneColorLinear` | `float` | 1 when post-processing is on (linear colour), 0 otherwise (sRGB canvas) |

`render.shaderChunk` is GLSL that declares these uniforms and defines `vec3 slrrSceneLinear(vec2 screenUv)`, which returns the scene colour as linear RGB in both cases. Paste it into the fragment shader and end the shader with `#include <colorspace_fragment>`; the output then matches the rest of the frame with post-processing on or off.

`render.onFrame(frame => ...)` runs once per frame, before drawing. `frame` has `time`, `dt`, `camera`, `renderer` and `scene`. Use it to animate your own uniforms, textures or objects. It returns a function that removes the listener; an exception in one listener is logged and does not stop the others.

## Refraction: drawing on top of the scene

A mesh whose patcher called `useSceneColor()` is drawn in a second pass. First the whole frame is drawn without it. That frame is then available as `slrrSceneColor`, and the scene-colour meshes are drawn on top, against the same depth buffer. A shader can therefore read what is behind the surface at a distorted screen position: water refraction, heat haze, frosted or rippled glass.

Costs and side effects:

- **Performance.** While any scene-colour material exists, the scene is drawn in two passes. The second pass draws only the scene-colour meshes. Without post-processing, one full-screen copy is added; with it, the multisampled scene target is reused and nothing is copied.
- **Shadows and reflections.** Scene-colour meshes do not cast shadows and do not show in car reflections.
- **Transparency.** A scene-colour mesh sees opaque and transparent geometry drawn in the first pass, but not other scene-colour meshes.

### Example: refraction water

The full mod is [examples/mods/refraction-water/index.js](../examples/mods/refraction-water/index.js). Copy its folder to `<game folder>/mods/refraction-water/`. It matches the stock water textures (`Viz_Loop.dds`, `sz1Viz.dds`, `sz1VizA.dds`; *víz* is Hungarian for water), which the test track uses. If you put a `water.png` into the mod folder, it also replaces the stock texture.

What it does:

1. `render.patchMaterial(WATER, ...)` replaces the water material with a `ShaderMaterial` and calls `useSceneColor()`.
2. The vertex shader applies `instanceMatrix` and adds a small swell from `slrrTime`.
3. The fragment shader scrolls two copies of the water texture against each other to get a moving ripple. It offsets the screen UV by the ripple, scaled down with distance. It reads `slrrSceneLinear(...)` there, so the ground behind the water wobbles. Then it mixes the result with the surface colour by a Fresnel term: steep views look through the water, grazing views see the surface.

The core of the fragment shader:

```glsl
vec2 ripple = texture2D(map, vUv * 1.7 + slrrTime * vec2(0.031, 0.017)).rg
            + texture2D(map, vUv * 2.3 - slrrTime * vec2(0.023, -0.029)).rg - 1.0;
vec2 screen = gl_FragCoord.xy / slrrResolution;
vec3 behind = slrrSceneLinear(screen + ripple * strength / (1.0 + distance * 0.05));
gl_FragColor = vec4(mix(behind * deepColor, surface, 0.25 + 0.55 * fresnel), 1.0);
#include <colorspace_fragment>
```

## Trying a mod without restarting

While writing a mod, it is quicker to try it from the browser console than to restart the game. The registry is a module of the running page. In the Vite dev server, import it from the URL the page loaded and call your mod with a hand-made API:

```js
const url = performance.getEntriesByType('resource').map(e => e.name).find(n => n.includes('/render-mods.ts'));
const { renderMods } = await import(url);
const three = await import(performance.getEntriesByType('resource').map(e => e.name).find(n => n.includes('deps/three.js')));
const mod = (await import('/examples/mods/refraction-water/index.js?' + Date.now())).default;
mod({ render: renderMods, three, path: p => 'mods/refraction-water/' + p, log: console.log });
// then load a map (rules apply to models built from now on)
```

## Limits

- Rules affect models built after they are registered. Changing a rule does not rebuild models already on screen.
- Textures of SCX models (maps, objects, cars, garage) can be replaced. OSD/UI images, the sky dome and particle textures do not go through this path yet.
- Car paint, decals and the vehicle reflection layers keep their own materials. A patcher sees car meshes (`kind: 'object'`), but replacing those materials drops the paint system.
- Scene colour is the frame without scene-colour meshes. There is no depth texture yet, so effects that need the distance to the bottom (depth-based water colour, soft edges) are not possible.
