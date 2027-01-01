# Script mods: hooking Java methods from JavaScript

A script mod is a JavaScript module that runs inside the game before its Java code starts. Through **method hooks** it can replace a Java method, change the method's arguments or result, or only observe calls. It can also add new host methods. The game's own scripts stay as they are: nothing has to be recompiled, and several mods can hook the same method.

This is meant for modding SLRR_rev itself: balance tweaks, debugging tools, and above all the multiplayer layer. The multiplayer layer has to see and veto game actions such as buying, repairing or installing parts without patching each original class.

Mods can also replace textures and materials and add shaders: see [render-mods.md](render-mods.md).

The API lives in the [`slrr-jvm`](../packages/slrr-jvm/README.md#method-hooks) package. The game side is in [script-mods.ts](../src/runtime/script-mods.ts).

## A mod folder

Every mod is a folder in the engine's `mods` folder with a `mod.json` and an entry script:

```
mods/
  no-police-fines/
    mod.json
    index.js
  sprite-grass/
    mod.json
    index.js
    grass.png        (the mod's own files: textures, data)
```

`mod.json` describes the mod:

```json
{
  "name": "No police fines",
  "description": "Police stops cost nothing.",
  "author": "you",
  "version": "1.0.0",
  "gameVersion": "2.2.1",
  "main": "index.js",
  "enabled": true,
  "settings": []
}
```

| Field | Meaning |
|---|---|
| `name` | shown in the Mods list. The only required field |
| `description`, `author`, `version` | shown in the Mods list |
| `gameVersion` | game version the mod was made for: `"2.2.1"`, `"2.2"` (any 2.2.x) or `"*"`. This engine plays stock 2.2.1. A mod made for another version still loads, with a warning in the log and the Mods list |
| `main` | entry script inside the folder; `index.js` when left out |
| `enabled` | `false` ships the mod switched off: the player turns it on in the Mods list |
| `settings` | the mod's settings, see [Settings](#settings) |

The folder name is the mod's id: settings are saved under it. The entry script is an ES module whose default export is the mod function. Relative `import` between mod files is not supported, so bundle a multi-file mod into one module. A script directly in `mods/` (`mods/x.js`) or a folder without `mod.json` is reported in the log and does not run.

```js
// mods/no-police-fines/index.js
export default ({ hooks, log }) => {
  hooks.replace('java.game.Vehicle.calcPoliceFine', call => call.value(0));
  log('police fines disabled');
};
```

## Where mods come from

Mods are loaded once per game boot, after the host natives are registered and before the first Java class runs. They load in this order:

1. **Page mods.** Functions in `globalThis.slrrMods`, in array order. A page, a userscript, an embedding app or the standalone client puts them there before the game boots. They have no `mod.json`.
2. **Folder mods.** Every `mods/<id>/mod.json`, in folder name order, unless the player switched the mod off.

Mods belong to this engine, not to the game. The bundled ones live in `mods/` at the root of this repository. Where the running game takes them from depends on how it runs:

| Run as | Mods come from |
|---|---|
| dev server (`npm run dev`) | `mods/` in the root of this repository |
| standalone client (Windows, Linux, macOS) | `mods/` next to the executable; a debug build falls back to the repository's `mods/` |
| Android client | `mods/` inside the game folder: copy the mods into the game folder before importing it on the phone |
| online page (a game folder opened in the browser) | downloaded from the site: the web build publishes `mods/` next to the page with a `mods/index.json` list |
| any local host | the folder in the `SLRR_MODS_DIR` environment variable, if set |

In every case the game sees the mods as `mods/...` in its asset catalog, so `path()`, `render.hasFile()` and `render.loadTexture()` work the same everywhere. Except on Android, a `mods` folder inside the game folder is ignored. A mod file is read only once the game asks for it, so the online page downloads `mod.json` and the entry script of each mod at boot and its textures when the mod loads them.

A mod that throws is reported in the Java event log, marked failed in the Mods list and skipped. The other mods still load.

The mod function receives:

| Field | What it is |
|---|---|
| `hooks` | `JavaMethodHooks`: `replace`, `before`, `after`, `around`, `on`, `next`, `clear` |
| `natives` | the native registry: add host methods with `register` / `registerAsync` |
| `jvm` | the `SlrrJvm` instance (`invokeAsync`, `constructAsync`, `get`, `set`, …) |
| `jv(type, value)`, `nil()` | build Java values |
| `settings` | this mod's settings: `get`, `set`, `values`, `onChange`, `define` ([Settings](#settings)) |
| `osd` | text, panels, images and buttons over the game, and an element for UI of your own ([Drawing over the game](#drawing-over-the-game)) |
| `world` | place the game's objects and cars in the map, move them, edit mode with a gizmo ([The world](#the-world)) |
| `storage` | data the mod keeps between sessions ([Saved data](#saved-data)) |
| `render` | textures, materials, shaders and per-frame code of the renderer ([render-mods.md](render-mods.md)) |
| `three` | the game's three.js, for building materials and textures |
| `path(file)` | a path inside this mod's folder: `path('water.png')` in `mods/water/` is `mods/water/water.png` |
| `mod` | this mod's id (folder name, or the function name of a page mod) |
| `manifest` | this mod's `mod.json`, checked, with defaults filled in |
| `log(text)` | writes to the game's Java event log |

The mod function may be `async`. The game waits for it before starting Java.

## Settings

A mod lists its settings in `mod.json`. The engine shows them, with the mod's name, author, version and target game version, in the **Mods** section of the settings window (the gear button on touch screens) and of the debug panel ("Graphics / map debug"). The player's values are saved per mod and survive restarts. Every mod also gets an **Enabled** switch there; it applies from the next game start.

```json
"settings": [
  { "key": "enabled", "type": "boolean", "label": "Show grass", "default": true },
  { "key": "radius", "type": "number", "label": "Radius, m", "min": 15, "max": 120, "step": 1, "default": 55 },
  { "key": "shape", "type": "select", "label": "Tuft shape", "options": ["cross", { "value": "star", "label": "Star" }], "default": "cross" },
  { "key": "color", "type": "color", "label": "Colour", "default": "#a0a86c" },
  { "key": "server", "type": "text", "label": "Server", "default": "" },
  { "key": "wind", "type": "number", "label": "Wind", "min": 0, "max": 3, "default": 1, "show": "debug" }
]
```

| Field | Meaning |
|---|---|
| `key` | name the mod reads the value by |
| `type` | `boolean` (checkbox), `number` (slider; needs `min` and `max`, `step` is optional), `select` (list; needs `options`), `color` (`#rrggbb`), `text` |
| `label`, `description` | text of the control and its tooltip |
| `default` | value until the player changes it |
| `show` | `both` (default), `config` (settings window only) or `debug` (debug panel only) |

A malformed setting is reported in the log and left out; the mod still loads. Values out of range are clamped and snapped to `step`.

The mod reads and watches its values. Apply a change live where you can, so the player sees the effect while moving the slider:

```js
export default ({ settings }) => {
  let radius = settings.get('radius');
  settings.onChange((key, value) => {
    if (key === 'radius') radius = value;
  });
  // Settings known only at run time (a list of servers, say) are declared the same way as in mod.json:
  settings.define([{ key: 'region', type: 'select', options: ['eu', 'us'], default: 'eu' }]);
};
```

`settings.set(key, value)` changes a value from the mod itself (from an OSD button, say); it is saved and the controls follow.

## Drawing over the game

`osd` draws over the game in the game's own OSD space: `x` and `y` run from -1 to 1 across a 16:9 screen, `y` points down and `0, 0` is the centre. Text is placed by its top-left corner (`align: 'center'` or `'right'` move the anchor); rectangles and buttons by their centre, with width and height in the same units. Items scale with the window. They are not part of the Java OSD: the game neither sees nor removes them, and they go away when the game restarts. "Hide game UI" hides them too.

```js
export default ({ osd, settings, path }) => {
  const panel = osd.rect(0.75, -0.85, 0.4, 0.15, { color: '#0b1014b3' });
  const label = osd.text('Ready', 0.58, -0.9, { color: '#9cf5c8', size: 0.03 });
  const logo = osd.rect(-0.9, -0.85, 0.1, 0.1, { image: path('logo.png') });
  osd.button('Reset', 0.85, -0.85, 0.12, 0.08, () => settings.set('radius', 55));
  label.setText('Running');
  panel.setPosition(0.7, -0.8, 0.5, 0.2);
};
```

| Call | Draws |
|---|---|
| `osd.text(text, x, y, style?)` | text; `\n` starts a new line |
| `osd.rect(x, y, width, height, style?)` | a filled panel, or an image with `style.image` |
| `osd.button(label, x, y, width, height, onClick, style?)` | a clickable button; its click does not reach the game |
| `osd.element()` | an element over the whole game view for UI of your own: panels, dialogs, forms. The mouse passes through it except over your elements, and keys typed into it do not reach the game |
| `osd.clear()`, `osd.hide()`, `osd.show()` | all items of this mod |

Every call returns an item with `setText`, `setPosition(x, y, width?, height?)`, `setStyle(style)`, `show`, `hide`, `visible` and `remove`. `style` holds `color` (text colour, or the fill of a panel or button), `textColor` (text of a button), `size` (text height as a share of the screen height, 0.03 by default), `align`, `opacity`, `depth` (0 to 100, higher on top) and `image` (a file of the mod).

The bundled `fps-meter` mod is a complete example. It ships switched off.

## The world

`world` puts the game's own map objects and cars into the loaded map. Placed things live in the engine: Java does not see them. They are drawn like map objects and block cars like them. When another map loads they go away, so a mod that keeps a layout places it again in `onMap`.

```js
export default async ({ world }) => {
  world.onMap(async map => {
    const bin = await world.spawn('objects.rpk:0x175', { position: [0, 0, -1460], onGround: true });
    // A whole car, asleep until something hits it.
    const taxi = await world.spawn('cars/traffic/taxi.rpk:0x6', { position: [4, 0, -1460], rotation: [0, 90, 0], onGround: true });
  });
};
```

| Call | Does |
|---|---|
| `world.map()` | the loaded map (`{ pack }`), or `undefined` |
| `world.onMap(listener)` | called after every map load, and at once if a map is loaded |
| `await world.catalog()` | everything that can be placed: `{ key, kind, pack, id, name, category }`. Objects come from `objects.rpk` by its folders (constructs, lamp, obstacles, tree, wall…), cars from every pack in `cars/traffic`, `cars/racers`, `cars/fake_racers` and `cars/misc`, people (`kind: 'npc'`) from the models in `humans.rpk` |
| `await world.animations(item or key)` | for a person: the `humans.rpk` animations whose skeleton fits it, `{ id, name, own }`, its own family first |
| `await world.spawn(item or key, options?)` | places one thing. Options: `position` (metres), `rotation` (degrees: pitch, yaw, roll), `physics`, `collision` (objects; default true), `onGround`; for people `animation` (see below) and `ragdoll` (falls when a car hits it; default true) |
| `world.objects()` | what this mod placed and is still in the world |
| `world.groundHeight(x, z)` | ground height, or `undefined` off the map |
| `world.raycast(clientX, clientY)` | what is under a screen point: `{ point, normal, distance, object? }`, where `object` is a placed thing |
| `world.viewTarget()` | the ground point the camera looks at |
| `world.setEditing(on)` | edit mode: a free orbit camera (left drag turns, right drag pans, wheel zooms) and the gizmo. The game keeps running and the map streams around the free camera. Returns the element that takes the mouse |
| `world.onClick(listener)` | a click (not a drag) in edit mode, with the `raycast` result |
| `world.focus(point, distance?)` | points the edit camera at a spot |
| `world.cameraPose()`, `world.setCameraPose(pose)`, `world.lockCamera(on)` | the edit camera: `{ position, target, fov }` (metres, degrees). Locked, the mouse no longer turns it, for a camera a mod drives (a recorded path) |
| `world.timeOfDay()`, `world.previewTimeOfDay(seconds)` | the time of day the picture shows (seconds since midnight), and another one to look at: night variants of buildings, street lamps, car lights and pedestrians follow it. The game clock does not change; `undefined` goes back to it |
| `world.gizmo` | move and turn handles: `attach(object)`, `detach()`, `setMode('translate' or 'rotate')`, `setSpace('world' or 'local')`, `setSnap(metres, degrees)`, `onChange((object, done) => …)` |

A placed object has `pose()`, `setPose({ position, rotation }, live?)`, `setPhysics(on)`, `setCollision(on)`, `setVisible(on)`, `settle()` (drop onto the ground), `bounds()`, `localBounds()`, `remove()`, and the flags `physics`, `asleep`, `collision`, `visible`, `removed`. `setPose(…, true)` moves only the picture, for dragging; collision follows on the next call without it.

Objects: physics means what map props such as cones and bins do. The object sleeps without cost until a car touches it, then becomes a rigid body that is pushed, falls and settles. Objects take it from their CFG (a body with mass); without it they are solid CFG collision boxes.

Cars are whole cars with traffic physics: a body on four sprung wheels that dents where it is hit. A placed car stands asleep and costs nothing. When the player (or another placed car) hits it, it wakes, takes the impulse, rolls or tips, and falls asleep again once it stands still. `physics: true` keeps a car simulated from the start instead. A parked car holds its handbrake, so a push slides it rather than rolling it away.

A placed car has `object.car`: `drive({ throttle, steer, brake })` takes the wheel (throttle -1 … 1, negative reverses; steer -1 left … 1 right; brake 0 … 1) and `drive(null)` lets go, after which it parks where it stops. `state()` is one sample of a recording: `{ frame, wheels }`, the body's 4×4 matrix and each wheel's spin, steer and spring. `replay(state)` shows such a sample without physics, and `replay(null)` hands the car back to physics, asleep where it is.

People are skinned characters from `humans.rpk`. The `animation` option and `object.npc.setAnimation(state)` take `{ id, speed, time, playing, loop }`: `id` is a `humans.rpk` animation (`null` stands in the rest pose), `speed` is 1 for the original speed, and `time` (seconds) with `playing: false` holds that frame, a fixed pose. Fields left out keep their value. `object.npc` also has `animation()` (the state plus `name`, `duration` and the current `time`), `animations()`, `ragdoll` and `setRagdoll(on)`, `fallen`, and `standUp()`. A car that hits a person knocks it over as a ragdoll, like the walking pedestrians; moving it in the editor stands it up again.

```js
const man = await world.spawn('humans.rpk:0x…', { position: [2, 0, -1455], onGround: true,
  animation: { id: (await world.animations('humans.rpk:0x…'))[0]?.id ?? null, time: 0.8, playing: false } });
await man.npc.setAnimation({ playing: true, speed: 0.5 });
```

The bundled `world-editor` mod is the full example: a catalogue with search, a tree of groups, numbers and handles, sleeping or physical cars, people with an animation, speed and held pose, a time-of-day preview, a Cinematic timeline (people walking between keys, cars driven and recorded, a camera path, a preview without the editor), one layout per map, and import and export of layouts as JSON files.

## Saved data

`storage.get(key)`, `storage.set(key, value)`, `storage.remove(key)` and `storage.keys()` keep any JSON value between sessions, per player like settings (in the browser's storage, under `slrr-mod-data:<mod>:<key>`). Large data belongs in a file the player exports.

## Hook targets

A target names the class that **declares** the method, plus the method name. Optionally it also lists parameter types to pick one overload:

```js
'java.game.Vehicle.getTotalPrice'          // every overload
'java.game.Vehicle.setDamageMultiplier(float)'
'java.game.Player.someMethod(int,String)'  // simple or full type names both match
{ className: 'java.game.Vehicle', method: 'repair', parameters: [] }
```

Class and method names are those of the game's Java sources. SLRR_rev runs the original `.java` files, or the decompiled `.class` files when no source is shipped. Hooks work on source methods, static methods and host natives. Constructors cannot be hooked yet.

A hook is chosen by the class that *declares* the selected implementation:

- A hook on `Vehicle.update` runs for every object that reaches `Vehicle`'s own `update`, including subclasses that inherit it.
- A subclass that overrides `update` is not affected; hook the subclass too if needed.

## The four kinds of hook

Every hook gets a `call` object:

| Field | Meaning |
|---|---|
| `call.receiver` | `this`; `jv('class', name)` for static methods |
| `call.args` | the arguments as an array; a hook may replace entries |
| `call.className`, `call.receiverClass` | declaring class, runtime class of `this` |
| `call.method`, `call.parameters`, `call.result` | name, declared parameter types, declared result type (`undefined` for natives) |
| `call.proceed(args?)` | runs the next hook, and finally the original method |
| `call.value(x)` | wraps a plain JS value as the declared result type |
| `call.async` | true on the async path, the game's normal path |

A hook returns the method's result as a Java value, or nothing for `void`. For a primitive result type (`int`, `float`, `double`), the returned value is converted the way a Java `return` would convert it.

```js
export default ({ hooks, jv }) => {
  // replace: the original does not run unless the hook calls call.proceed().
  hooks.replace('java.game.Vehicle.calcPoliceFine', call => call.value(0));

  // after: see the result, optionally return a different one. 20% off every car.
  hooks.after('java.game.Vehicle.getTotalPrice', (call, price) => call.value(price.value * 0.8));

  // before: edit arguments, or return a value to skip the method.
  hooks.before('java.game.Vehicle.setDamageMultiplier(float)', call => {
    call.args[0] = jv('float', call.args[0].value * 0.5); // half damage
  });

  // around: full control, e.g. call the original twice or not at all.
  hooks.around('java.game.Vehicle.repair', call => {
    const result = call.proceed();
    console.log('repaired', call.receiverClass);
    return result;
  });
};
```

Every registration returns an *unhook* function:

```js
const off = hooks.after('java.game.Vehicle.getTotalPrice', (call, price) => call.value(price.value * 2));
// ... later
off();
```

When several hooks match one call, the one registered last runs outermost and the one registered first sits next to the original method. Mods loaded later therefore wrap mods loaded earlier.

## Async hooks

The game runs Java through the async path (`invokeAsync`): scripts, timers, input and OSD events, and the boot sequence. On that path a hook may be an `async` function. It can await anything before it answers: network, timers, file reads, a dialog. `call.proceed()` then returns a Promise. Java waits for the hook before it evaluates the next expression. The page stays responsive meanwhile, but the calling script is paused, so keep slow work off per-frame methods such as `update`.

There are two ways to be async:

| | Delays Java? | Can change the result? | Works in sync calls? |
|---|---|---|---|
| `async` hook in `replace` / `before` / `after` / `around` | yes, until it resolves | yes | no (error) |
| `hooks.on(target, listener)` | never | no | yes |
| `await hooks.next(target, filter?)` | never | no | yes |

### Wait before answering

```js
hooks.replace('java.game.Vehicle.getTotalPrice', async call => {
  const original = await call.proceed();
  const rate = await fetch('/api/economy/rate').then(r => r.json());
  return call.value(original.value * rate);
});
```

### Ask a server, with a timeout and a local fallback

A hook that waits on the network should never hang the script forever:

```js
const timeout = (ms, value) => new Promise(resolve => setTimeout(() => resolve(value), ms));

hooks.before('java.game.Vehicle.repair', async call => {
  const verdict = await Promise.race([
    globalThis.slrrNet.request('repair', { car: globalThis.slrrNet.idOf(call.receiver) }),
    timeout(2000, 'offline'),
  ]);
  if (verdict === 'denied') return call.value(0); // skip the original
  // 'ok' or 'offline': run the original repair
});
```

### Delay or retry the original

```js
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

hooks.around('java.game.Vehicle.save', async call => {
  for (let attempt = 1; ; attempt++) {
    try { return await call.proceed(); }
    catch (error) { if (attempt === 3) throw error; await sleep(250 * attempt); }
  }
});
```

### Run one call at a time

Two scripts can reach the same hook while the first one is still waiting. Chain them through a queue when order matters:

```js
let queue = Promise.resolve();
hooks.around('java.game.Vehicle.repair', call => {
  const run = queue.then(() => globalThis.slrrNet.lock('garage')).then(() => call.proceed());
  queue = run.catch(() => {}); // a failure must not block later calls
  return run;
});
```

### Non-blocking listeners: `on`

`hooks.on` runs after the method has returned and is never awaited by Java. An async listener cannot slow the game, and it also works in calls that the host makes synchronously. Errors go to `hooks.onError` (by default `console.error`), never to the Java caller. This is the right tool for mirroring events to a server, telemetry and logs:

```js
hooks.on('java.game.Vehicle.setDamageMultiplier', async call => {
  await globalThis.slrrNet.send('damage-multiplier', { value: call.args[0].value });
});

hooks.onError = (error, call) => log(`${call.className}.${call.method}: ${error}`);
```

### Wait for a game event: `next`

`hooks.next` returns a Promise for the next call of a method, optionally filtered, and then unhooks itself. A mod can then be written as a plain script that waits for things to happen:

```js
export default ({ hooks, log }) => {
  (async () => {
    const { call } = await hooks.next('java.game.Vehicle.repair');
    log(`first repair: ${call.receiverClass}`);
    const { result } = await hooks.next('java.game.Vehicle.getTotalPrice', (c, price) => price.value > 50000);
    log(`saw a car over 50000: ${result.value}`);
  })();
};
```

Do not `await` such a loop directly inside the mod function: the game waits for the mod function before Java starts, so the event would never come.

### Where async hooks cannot wait

A few host calls into Java are still synchronous, because the host needs the answer in the same step. There an `async` hook fails with `returned a Promise in a synchronous call`. Use `on` or `next` there instead:

- `Vehicle.rempart` when collision physics knocks a part off a car (the physics step updates the inventory at once);
- `Vector.size`, `Vector.elementAt` and `Vector.lastElement`, which the host calls to read OSD gadget lists and the input queue;
- the legacy `InputNative.poll()` path. The game uses `pollCooperative()`, which is async.

## Multiplayer examples

A server-authoritative session needs to see game actions before they happen and to say no. Hooks give it that without forking the original scripts.

**Report and veto an action.** The client asks the server before a repair happens, and does nothing if the server refuses:

```js
export default ({ hooks, log }) => {
  const net = globalThis.slrrNet; // your transport, set up by the multiplayer client
  if (!net) return;
  hooks.before('java.game.Vehicle.repair', async call => {
    const ok = await net.request('repair', { car: net.idOf(call.receiver) });
    if (!ok) { log('repair refused by server'); return call.value(0); } // a value skips the original
    // returning nothing runs the original repair
  });
};
```

**Server-owned values.** Prices come from the server instead of the local script:

```js
hooks.replace('java.game.Vehicle.getTotalPrice', call =>
  call.value(globalThis.slrrNet.priceOf(call.receiver) ?? call.proceed().value));
```

**Mirror events without changing them.** `on` keeps the original behaviour, never delays the game, and only forwards what happened:

```js
hooks.on('java.game.Vehicle.setDamageMultiplier', call =>
  globalThis.slrrNet.send('damage-multiplier', { value: call.args[0].value }));
```

Network messages should stay typed actions with entity ids, as [multiplayer.md](multiplayer.md) says. A hook is the place where such an action is produced or checked; it must not become a way to run arbitrary methods sent by a peer.

## Adding host methods

A hook wraps a method that exists. To give a Java class a method that is not in its source, register a native on that class. Calls to it are dispatched like any other native:

```js
export default ({ natives, jv }) => {
  natives.register('java.game.Vehicle', 'netId', [], ({ receiver }) =>
    jv('int', globalThis.slrrNet.idOf(receiver)));
};
```

Natives have to be registered before the Java class that calls them is loaded. Mods run early enough for that.

## Writing mods in TypeScript

The browser runs JavaScript, so compile a TypeScript mod to a single ES module (for example with `esbuild mod.ts --bundle --format=esm --outfile=mods/my-mod/index.js`). Types come from the repository:

```ts
import type { ScriptMod } from '../src/runtime/script-mods';

const mod: ScriptMod = ({ hooks }) => {
  hooks.after('java.game.Vehicle.getTotalPrice', (call, price) => call.value(Number(price.value) * 0.8));
};
export default mod;
```

## Limits

- Constructors (`<init>`) and field reads/writes cannot be hooked.
- The small helper interpreters for the debug main menu, part assembly and tyre scripts (`main-menu-runtime.ts`, `part-assembly.ts`, `tyre-java.ts`) do not go through the game JVM. Hooks only see the game's Java.
- Mods load once per boot. Changing a mod file, or switching a mod on or off, needs a game restart. Settings apply live when the mod handles `onChange`.
- A folder mod is code from your own `mods` folder and has the same rights as the game page. Install mods you trust, as with any game mod.
