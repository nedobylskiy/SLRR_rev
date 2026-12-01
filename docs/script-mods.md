# Script mods: hooking Java methods from JavaScript

A script mod is a JavaScript module that runs inside the game before its Java code starts. Through **method hooks** it can replace a Java method, change the method's arguments or result, or only observe calls. It can also add new host methods. The game's own scripts stay as they are: nothing has to be recompiled, and several mods can hook the same method.

This is meant for modding SLRR_rev itself: balance tweaks, debugging tools, and above all the multiplayer layer. The multiplayer layer has to see and veto game actions such as buying, repairing or installing parts without patching each original class.

Mods can also replace textures and materials and add shaders: see [render-mods.md](render-mods.md).

The API lives in the [`slrr-jvm`](../packages/slrr-jvm/README.md#method-hooks) package. The game side is in [script-mods.ts](../src/runtime/script-mods.ts).

## Where mods come from

Mods are loaded once per game boot, after the host natives are registered and before the first Java class runs. They load in this order:

1. **Page mods.** Functions in `globalThis.slrrMods`, in array order. A page, a userscript, an embedding app or the standalone client puts them there before the game boots.
2. **Folder mods.** In the engine's `mods` folder, every `<name>.js` file and every `<name>/index.js` (or `.mjs`), in name order. Each is an ES module whose default export is the mod function. A mod folder can hold its other files next to `index.js` (textures, data); only `index.js` runs. Relative `import` between mod files is not supported, so bundle a multi-file mod into one module.

Mods belong to this engine, not to the game. The bundled ones live in `mods/` at the root of this repository. Where the running game takes them from depends on how it runs:

| Run as | Mods come from |
|---|---|
| dev server (`npm run dev`) | `mods/` in the root of this repository |
| standalone client (Windows, Linux, macOS) | `mods/` next to the executable; a debug build falls back to the repository's `mods/` |
| Android client | `mods/` inside the game folder: copy the mods into the game folder before importing it on the phone |
| online page (a game folder opened in the browser) | downloaded from the site: the web build publishes `mods/` next to the page with a `mods/index.json` list |
| any local host | the folder in the `SLRR_MODS_DIR` environment variable, if set |

In every case the game sees the mods as `mods/...` in its asset catalog, so `path()`, `render.hasFile()` and `render.loadTexture()` work the same everywhere. Except on Android, a `mods` folder inside the game folder is ignored. A mod file is read only once the game asks for it, so the online page downloads `index.js` of each mod at boot and its textures when the mod loads them.

A mod that throws is reported in the Java event log and skipped. The other mods still load.

```js
// mods/no-police-fines.js
export default ({ hooks, log }) => {
  hooks.replace('java.game.Vehicle.calcPoliceFine', call => call.value(0));
  log('police fines disabled');
};
```

The mod function receives:

| Field | What it is |
|---|---|
| `hooks` | `JavaMethodHooks`: `replace`, `before`, `after`, `around`, `on`, `next`, `clear` |
| `natives` | the native registry: add host methods with `register` / `registerAsync` |
| `jvm` | the `SlrrJvm` instance (`invokeAsync`, `constructAsync`, `get`, `set`, …) |
| `jv(type, value)`, `nil()` | build Java values |
| `render` | textures, materials, shaders and per-frame code of the renderer ([render-mods.md](render-mods.md)) |
| `three` | the game's three.js, for building materials and textures |
| `path(file)` | a path next to this mod: `path('water.png')` in `mods/water/index.js` is `mods/water/water.png` |
| `mod` | this mod's name (file path or function name) |
| `log(text)` | writes to the game's Java event log |

The mod function may be `async`. The game waits for it before starting Java.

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

The browser runs JavaScript, so compile a TypeScript mod to a single ES module (for example with `esbuild mod.ts --bundle --format=esm --outfile=mods/mod.js`). Types come from the repository:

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
- Mods load once per boot. Changing a mod file needs a reload.
- A folder mod is code from your own `mods` folder and has the same rights as the game page. Install mods you trust, as with any game mod.
