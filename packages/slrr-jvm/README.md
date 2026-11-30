# SLRR-JVM

**SLRR-JVM interprets original Street Legal Racing: Redline `.java` source files. It does not execute `.class` bytecode.** In particular, the game's TUFA `.class` format is outside this package. No conversion from `.class` to JavaScript or standard JVM bytecode takes place.

This is an early TypeScript runtime for the Java dialect found in SLRR scripts. It uses the source parser from [SLRR-JVM-compiler](https://github.com/nedobylskiy/SLRR-JVM-compiler), then executes the parsed source AST with explicit host capabilities. Execution has no step limit by default; hosts may set an optional budget for diagnostics. The project is being developed separately from the game-specific renderer, physics, menu, and asset loaders in [SLRR_rev](https://github.com/nedobylskiy/SLRR_rev).

## Try it

```sh
git clone https://github.com/nedobylskiy/SLRR-JVM.git
cd SLRR-JVM
npm ci
npm test
npm run example
```

The example prints `13`. It loads the included synthetic [`Main.java`](examples/java/Main.java), resolves its [`Helper.java`](examples/java/Helper.java) import, and runs a host-registered native function. The example files are small fixtures; **original SLRR game files are not distributed here**. Supply `.java` files from your own installation through the same callbacks.

To execute a class from a real game source, pass your installed `MainMenu.java` to the ColorBank example:

```sh
npm run example:game -- "C:/path/to/Street Legal Racing Redline/sl/Scripts/game/src/MainMenu.java"
```

This loads the `ColorBank` class from that multi-class source, runs its constructor and `getColor()` method, and prints four colors. It reads the `.java` file directly; no `.class` is involved.

## Embedding API

```ts
import { readFile } from 'node:fs/promises';
import { SlrrJvm, jv } from 'slrr-jvm';

const files = new Map([
  ['demo.Main', 'examples/java/Main.java'],
  ['demo.Helper', 'examples/java/Helper.java']
]);
const jvm = new SlrrJvm({
  // Decide where each imported Java class lives. This can consult a mod index,
  // load order, game version, or the path of the importing file.
  resolveImport: ({ className, importedBy }) => {
    if (className === 'demo.HostMath') return null; // Host-native class.
    const path = files.get(className);
    return path ? { path } : null;
  },
  readSource: path => readFile(path, 'utf8'),
  // Optional: omit to expose every method in the source file.
  selectMethods: className => className === 'demo.Main' ? ['run'] : ['twice'],
  floatMode: 'B' // Build 940 float-literal conversion
});

jvm.natives.register('demo.HostMath', 'offset', [], () => jv('int', 3));

await jvm.loadClass('demo.Main');
const main = jvm.construct('demo.Main', []);
const result = jvm.invoke(main, 'run', [jv('int', 5)]);
console.log(result.value); // 13
```

[`examples/basic.ts`](examples/basic.ts) contains a runnable Node.js version of this example. `resolveImport` receives the fully qualified Java class name and optional `importedBy` path. It returns `{ path }`, optionally with `{ source }`, or `null` when that candidate has no source. `readSource` is only needed when the resolver does not supply source text. Explicit imports and classes referenced through wildcard imports are loaded before method execution, so execution itself is synchronous. A separate `SlrrJvm` instance can use a different resolver to run sources from another game version or mod.

Native methods are **opt-in** host callbacks registered by class, method, and exact argument types. The game session owns these bindings and registers them before loading source classes that import native classes. The interpreter exposes no ambient filesystem, DOM, network, or SLRR engine APIs. Missing imports and native calls raise errors rather than silently succeeding.

For host capabilities that return a Promise (for example, a file or network adapter), use the async execution path:

```ts
jvm.natives.registerAsync('demo.Files', 'readNumber', ['String'], async ({ args }) => {
  const response = await fetch(`/api/value?name=${encodeURIComponent(String(args[0].value))}`);
  return jv('int', Number(await response.text()));
});

await jvm.loadClass('demo.Main');
const main = await jvm.constructAsync('demo.Main', []);
const result = await jvm.invokeAsync(main, 'run');
```

Java execution waits for each Promise before evaluating the next expression. Synchronous registrations also work through `constructAsync` and `invokeAsync`. Existing `construct` and `invoke` remain synchronous and fail explicitly if they encounter a native registered with `registerAsync`. Execute one Java call at a time on a JVM instance while using the async path; concurrent execution contexts are not isolated yet.

Host-native objects can be created from Java `new` expressions by registering a method named `<init>` for that class. The constructor callback returns a `JavaValue`; subsequent calls on that value dispatch to other registered methods of the same class.

An SLRR resource literal assigned to an `int` retains its numeric ID in `value` and its pack identity in the optional `JavaValue.resource` field. By default the numeric value is the local ID. A host can supply `resolveResourceId(resource, sourcePath)` to encode the owning RPK's dependency slot; for example, a `cars:0x2Ar` literal in a source owned by `frontend.rpk` becomes `0x0003002A` when `cars.rpk` is dependency slot 3. This conversion also applies when storing the literal in an `int[]`. Arithmetic creates a new numeric value without the pack identity.

SLRR source calls can pass a floating numeric literal to an `int` parameter. The interpreter accepts that narrowing conversion during overload selection and truncates toward zero. By default a `float` variable or computed expression does not gain this implicit conversion. Set `allowNumericNarrowing: true` for game sources that pass a float variable to an int-only method, as `LoadingScreen.userWait()` does when calling `track(int)`. An exact `float` overload still wins when available.

`allowNumericStringArguments: true` enables a source-call compatibility rule: an `int`, `float`, or `double` can match an interpreted `String` parameter and is converted to text. Numeric overloads still rank ahead of this conversion. The engine enables this for Garage's numeric `Slider.printValue(...)` calls, while the installed Slider source exposes `printValue(String)`. This is an explicit compatibility policy, not a confirmed general rule of the original compiler; it is disabled by default and does not loosen native method signatures.

`allowResourceHandleArguments: true` permits an interpreted `java.util.resource.ResourceRef` argument to match a `java.util.resource.GameRef` parameter. Original 2.2.1 `City.enter` passes a `ResourceRef[]` model entry to the five-argument `ParkingCar(GameRef, GameRef, Vector3, Ypr, int)` constructor this way. The wrapper and native resource identity are preserved; exact overloads still win. This host compatibility policy is disabled by default, is limited to source calls and these two types, and does not enable arbitrary Java downcasts or loosen native signatures.

`isSourceReferenceCompatible(parameter, argument)` lets the host validate additional source reference views after normal Java assignability fails. The host receives a resolved parameter class name and an argument containing a Java object; primitive and null arguments do not use the hook. A successful match preserves that object's identity and ranks below normal exact/upcast matches. The game host uses this only to let an existing live native `car` resource match `Part`/`Chassis`, as original night-race scripts call `Vehicle(Part)` with an unscripted fake-racer `GameRef`. Resource templates, cameras and unrelated objects are rejected. Without the hook, normal Java downcast restrictions remain.


## Method hooks

`jvm.hooks` wraps host JavaScript around Java methods (source methods, static methods and natives) without changing the Java source:

```ts
const off = jvm.hooks.replace('game.Player.greet', call => call.value(`hello, ${call.args[0].value}`));
jvm.hooks.before('game.Player.addMoney(int)', call => { call.args[0] = jv('int', Number(call.args[0].value) * 2); });
jvm.hooks.after('game.Bank.store', (call, result) => jv('int', Number(result.value) + 1));
jvm.hooks.around('game.Player.save', async call => { await backup(); return call.proceed(); });
off(); // unhook
```

- **Target.** `'package.Class.method'` matches every overload; `'package.Class.method(int,String)'` matches one.
- **Choosing the hook.** A hook belongs to the class that declares the selected implementation. Subclasses that inherit the method go through it; subclasses that override it do not.
- **`call` object.** It carries:
  - `receiver`, `args` (editable) and `parameters`;
  - `result`: the declared result type, or undefined for natives;
  - `proceed(args?)`: runs the next hook, and in the end the original method;
  - `value(x)`: wraps a JS value as the declared result type.
- **Return value.** A hook returns the call's result; `undefined` means `void`. A primitive result is converted the way a Java `return` converts it.
- **Order.** Later hooks run outside earlier ones.
- **Async.** On the `invokeAsync` path a hook may be async, and `proceed()` returns a Promise. On the synchronous path, a hook that returns a Promise fails with an explicit error.
- **Non-blocking helpers.** `hooks.on(target, listener)` runs after the call and is never awaited, so it works on both paths; listener errors go to `hooks.onError`. `await hooks.next(target, filter?)` resolves on the next matching call and then unhooks itself.

Constructors and field access cannot be hooked. The game uses these hooks for script mods; see SLRR_rev's `docs/script-mods.md`.

## Current limits

- The shared parser accepts the 3,453 `.java` files currently visible in one Build 940 installation (the original `MainMenu.java` is temporarily renamed for a separate compiler runtime test). It yields 3,499 classes and 5,952 method bodies. Parsing does not imply every method can execute with the current host bindings.
- A local execution check ran the original `ColorBank` class inside `MainMenu.java` and reproduced its color values at indices 0, 1, 23, and 37. This is a narrow runtime check, separate from the compiler's original-VM test.
- Explicit and wildcard imports use the callback. Wildcard candidates are inferred from source references; a resolver must return `null` for candidates it cannot supply. Static imports are not supported.
- The interpreter supports source constructors, `super(...)`, `this(...)`, native constructors, static field initialization, common overloads, short-circuit expressions, `switch`, `do/while`, `for`, and resource literals. Full Java overload resolution, some class initialization edge cases, a standard library, and threads remain incomplete. The game session supplies its own SLRR native API bindings; unbound native calls fail explicitly.
- The runtime is **source-only**. TUFA `.class` parsing and bytecode execution are not part of this package.

`npm run build` produces ESM JavaScript and TypeScript declarations in `dist/`. `npm pack --dry-run` shows the files included in a package archive. The package has not been published to the npm registry.

### Cooperative thread startup

Async native callbacks receive an optional `continuation`. Its `ready` promise resolves when the calling Java method returns or explicitly yields. A thread host can schedule its first `run()` after this promise instead of guessing a startup delay. Ordinary asynchronous asset I/O does not release it.

Blocking thread primitives such as `sleep` and `wait` should call `continuation?.yield()` before awaiting their host timer or notification. This releases deferred work in the current caller chain, allowing child threads to run while their parent sleeps. Continuations are per invocation, so unrelated suspended Java calls do not share a global startup barrier.


### SLRR string concatenation

For the SLRR script dialect, a null reference contributes an empty string to string concatenation (`+`). The original Mechanic source builds optional flags from an uninitialized `String flags;` and later appends that optional string to a part name. This differs from standard Java's literal `"null"` conversion. Null references themselves remain null, equality checks are unchanged, and an actual string containing `"null"` is preserved. Synchronous and asynchronous execution share this operator implementation.
