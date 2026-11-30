import { coerce, jv, type JavaContinuation, type JavaValue } from './java-source.js';

/** What a hook sees about one Java method call. */
export interface HookedCall {
  /** Class that declares the implementation being called (source or native), e.g. `java.game.Player`. */
  readonly className: string;
  /** Runtime class of the receiver; differs from `className` when a subclass inherits the method. */
  readonly receiverClass: string;
  readonly method: string;
  /** Declared parameter types of the selected overload. */
  readonly parameters: readonly string[];
  /** Declared result type for source methods; undefined for natives. */
  readonly result?: string;
  /** `this` for instance methods, `jv('class', name)` for static calls. */
  readonly receiver: JavaValue;
  /** Arguments as passed. A hook may replace entries before calling `proceed()`. */
  args: JavaValue[];
  /** True on the async execution path (`invokeAsync`, the game's normal path): `proceed()` then
   * returns a Promise and the hook may be async. On the sync path a hook must return synchronously. */
  readonly async: boolean;
  readonly continuation?: JavaContinuation;
  /** Runs the next hook, or finally the original implementation, with `args` or this call's args. */
  proceed(args?: JavaValue[]): JavaValue | Promise<JavaValue>;
  /** Wraps a plain JavaScript value as the method's declared result type (source methods). */
  value(value: unknown): JavaValue;
}

/** Returns the call's result; `undefined` means `void`. */
export type MethodHook = (call: HookedCall) => JavaValue | void | Promise<JavaValue | void>;

/** `'java.game.Player.addMoney'` (every overload) or `'java.game.Player.addMoney(int)'`. */
export type HookTarget = string | { className: string; method: string; parameters?: readonly string[] };

interface Entry { className: string; method: string; parameters?: readonly string[]; hook: MethodHook; id: number }
interface Implementation {
  className: string; receiverClass: string; method: string; parameters: readonly string[]; result?: string;
  receiver: JavaValue; args: JavaValue[]; continuation?: JavaContinuation;
}

const PRIMITIVES = new Set(['int', 'float', 'double']);
const isPromise = (value: unknown): value is Promise<unknown> => !!value && typeof (value as Promise<unknown>).then === 'function';

/**
 * Method hooks: host JavaScript wrapped around Java methods, chosen by the class that declares the
 * selected implementation. A hook on `Vehicle.update` runs for every receiver that reaches
 * `Vehicle`'s own `update` (including subclasses that inherit it), not for subclasses that
 * override it. Later registrations run outside earlier ones.
 */
export class JavaMethodHooks {
  private readonly entries = new Map<string, Entry[]>();
  private nextId = 0;

  /** Wraps the method; the hook decides whether and how to call `proceed()`. Returns an unhook function. */
  around(target: HookTarget, hook: MethodHook): () => void {
    const parsed = parseTarget(target), key = `${parsed.className}#${parsed.method}`;
    const entry: Entry = { ...parsed, hook, id: this.nextId++ };
    const list = this.entries.get(key) ?? [];
    list.push(entry); this.entries.set(key, list);
    return () => {
      const current = this.entries.get(key);
      const index = current?.indexOf(entry) ?? -1;
      if (index >= 0) current!.splice(index, 1);
      if (current && !current.length) this.entries.delete(key);
    };
  }

  /** Replaces the implementation. `call.proceed()` still reaches the original if wanted. */
  replace(target: HookTarget, hook: MethodHook): () => void { return this.around(target, hook); }

  /** Runs before the method. It may edit `call.args`; returning a value skips the method. */
  before(target: HookTarget, hook: (call: HookedCall) => JavaValue | void | Promise<JavaValue | void>): () => void {
    return this.around(target, call => {
      const early = hook(call);
      if (isPromise(early)) return early.then(value => value ?? call.proceed());
      return early ?? call.proceed();
    });
  }

  /** Runs after the method with its result; returning a value replaces the result. */
  after(target: HookTarget, hook: (call: HookedCall, result: JavaValue) => JavaValue | void | Promise<JavaValue | void>): () => void {
    return this.around(target, call => {
      const finish = (result: JavaValue) => {
        const replaced = hook(call, result);
        return isPromise(replaced) ? replaced.then(value => value ?? result) : replaced ?? result;
      };
      const result = call.proceed();
      return isPromise(result) ? result.then(finish) : finish(result);
    });
  }

  /** Where errors of `on` listeners go; they never reach the Java caller. */
  onError: (error: unknown, call: HookedCall) => void = (error, call) =>
    console.error(`Java hook listener on ${call.className}.${call.method}:`, error);

  /**
   * A listener that runs after the method returns and never delays Java: an async listener is not
   * awaited, so it works in synchronous calls too. For telemetry, network mirroring and logs.
   */
  on(target: HookTarget, listener: (call: HookedCall, result: JavaValue) => void | Promise<void>): () => void {
    return this.around(target, call => {
      const notify = (result: JavaValue) => {
        try {
          const pending = listener(call, result);
          if (isPromise(pending)) pending.catch(error => this.onError(error, call));
        } catch (error) { this.onError(error, call); }
        return result;
      };
      const result = call.proceed();
      return isPromise(result) ? result.then(notify) : notify(result);
    });
  }

  /** Resolves the next time the method returns (and `filter` accepts the call), then unhooks itself. */
  next(target: HookTarget, filter?: (call: HookedCall, result: JavaValue) => boolean): Promise<{ call: HookedCall; result: JavaValue }> {
    return new Promise(resolve => {
      const off = this.on(target, (call, result) => {
        if (filter && !filter(call, result)) return;
        off(); resolve({ call, result });
      });
    });
  }

  /** True when any hook is registered for this class and method name. */
  has(className: string, method: string): boolean { return this.entries.has(`${className}#${method}`); }

  /** Removes every hook. */
  clear(): void { this.entries.clear(); }

  /** @internal Runs the matching hook chain around `original`, or `undefined` when none matches. */
  run(call: Implementation, asynchronous: boolean, original: (args: JavaValue[]) => JavaValue | Promise<JavaValue>):
    JavaValue | Promise<JavaValue> | undefined {
    const list = this.entries.get(`${call.className}#${call.method}`)
      ?.filter(entry => !entry.parameters || sameParameters(entry.parameters, call.parameters));
    if (!list?.length) return undefined;
    const chain = list.slice();
    // A hook's result takes the declared primitive type, as a Java `return` would.
    const finish = (value: JavaValue | void): JavaValue => !value ? jv('void', undefined)
      : call.result && PRIMITIVES.has(call.result) ? coerce(call.result, value) : value;
    const step = (index: number, args: JavaValue[]): JavaValue | Promise<JavaValue> => {
      if (index < 0) return original(args);
      const entry = chain[index];
      const hooked: HookedCall = {
        className: call.className, receiverClass: call.receiverClass, method: call.method, parameters: call.parameters,
        result: call.result, receiver: call.receiver, args: args.slice(), async: asynchronous, continuation: call.continuation,
        proceed: next => step(index - 1, (next ?? hooked.args).map((arg, i) => PRIMITIVES.has(call.parameters[i]) ? coerce(call.parameters[i], arg) : arg)),
        value: value => {
          if (value && typeof value === 'object' && 'type' in value && 'value' in value) return value as JavaValue;
          if (!call.result) throw new Error(`Hooked native ${call.className}.${call.method} has no declared result type; return jv(type, value)`);
          return call.result === 'void' ? jv('void', undefined) : coerce(call.result, jv(call.result, value));
        },
      };
      const returned = entry.hook(hooked);
      if (isPromise(returned)) {
        if (!asynchronous) throw new Error(`Java hook on ${call.className}.${call.method} returned a Promise in a synchronous call; use invokeAsync`);
        return returned.then(finish);
      }
      return finish(returned);
    };
    return step(chain.length - 1, call.args);
  }
}

function parseTarget(target: HookTarget): { className: string; method: string; parameters?: readonly string[] } {
  if (typeof target !== 'string') {
    if (!target.className || !target.method) throw new Error('Invalid Java hook target');
    return { className: target.className, method: target.method, parameters: target.parameters?.map(normalizeType) };
  }
  const match = /^\s*([\w$.]+)\.([\w$<>]+)\s*(?:\(([^)]*)\))?\s*$/.exec(target);
  if (!match) throw new Error(`Invalid Java hook target: ${target} (expected "package.Class.method" or "package.Class.method(int,String)")`);
  const parameters = match[3] === undefined ? undefined : match[3].trim() ? match[3].split(',').map(normalizeType) : [];
  return { className: match[1], method: match[2], parameters };
}

const normalizeType = (type: string) => type.trim().replace(/\s+/g, '');
const simple = (type: string) => type.split('.').at(-1)!;

/** Parameter types match by full or simple name, so `String` matches `java.lang.String`. */
function sameParameters(wanted: readonly string[], actual: readonly string[]): boolean {
  return wanted.length === actual.length && wanted.every((type, i) => type === actual[i] || simple(type) === simple(actual[i]));
}
