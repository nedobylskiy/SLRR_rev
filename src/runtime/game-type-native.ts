import { jv, type JavaContinuation, type JavaObject, type JavaValue, type SlrrJvm } from 'slrr-jvm';
import { GameObject, type OrientationState, type Vector3State } from './game-object';
import { ResourceObject } from './resource-object';
import { RenderObject } from './render-object';
import type { ResourceCatalog } from './resource-catalog';
import type { BootEvent } from './game-boot';
import type { ResourceIdentity } from 'slrr-jvm';
import { normalizeResourcePackPath } from '../assets';
import { encodeTextureReference, decodeTextureReference, type SavedTextureIdentity } from './texture-reference';

const zeroVector = (): Vector3State => ({ x: 0, y: 0, z: 0 });
const zeroOrientation = (): OrientationState => ({ y: 0, p: 0, r: 0 });
const voidValue = () => jv('void', undefined);
export const EVENT_HOTKEY = 0x100000;
export const EVENT_TIME = 0x80;

interface PendingScriptEvent {
  receiver: JavaValue;
  type: number;
  arguments: JavaValue[];
  method?: string;
}
interface ScriptTimer {handle?:ReturnType<typeof setTimeout>;cancelled:boolean}

interface Notification {
  handler: JavaValue;
  watched: ResourceObject;
  type: number;
  alias: number;
  message: JavaValue;
  method?: string;
}

/** Connects interpreted GameRef/GameType methods to one persistent host game object. */
export class GameTypeNative {
  private textureLoader?: (source: string) => ResourceIdentity;
  private readonly textureSources = new Map<string, string>();
  private readonly textureBytes = new Map<number, Uint8Array>();
  setTextureLoader(load: (source: string) => ResourceIdentity) { this.textureLoader = load; }
  savedTextureIdentity(identity: ResourceIdentity): SavedTextureIdentity {
    const source = this.textureSources.get(`${normalizeResourcePackPath(identity.pack)}:${identity.id}`);
    return source ? { ...identity, source } : identity;
  }
  restoreTextureIdentity(identity: SavedTextureIdentity): JavaValue {
    if (!identity.source) {
      // A session-local number from an old save cannot identify a texture in
      // this session: that slot may already belong to an unrelated decal.
      const pack = normalizeResourcePackPath(identity.pack) === '__runtime/textures.rpk'
        ? '__runtime/legacy-textures.rpk' : identity.pack;
      return this.remountSavedResource(pack, identity.id);
    }
    if (!this.textureLoader) throw Error('Saved texture loader is not connected');
    const mounted = this.textureLoader(identity.source);
    const ref = this.remountSavedResource(mounted.pack, mounted.id);
    this.textureSources.set(`${normalizeResourcePackPath(mounted.pack)}:${mounted.id}`, identity.source);
    this.textureBytes.set(Number(ref.value), encodeTextureReference(identity.source));
    return ref;
  }
  restoreEmbeddedTexture(bytes: Uint8Array): JavaValue | undefined {
    const source = decodeTextureReference(bytes);
    return source ? this.restoreTextureIdentity({ pack: '__runtime/textures.rpk', id: 0, source }) : undefined;
  }
  private readonly nodes = new WeakMap<JavaObject, ResourceObject>();
  private readonly objects = new Map<number, ResourceObject>();
  private readonly liveByResourceId = new Map<number, GameObject>();
  private readonly handles = new WeakMap<ResourceObject, JavaValue>();
  private readonly catalogChildrenLoaded = new WeakSet<ResourceObject>();
  private nextId = 1;
  private nextGameResourceId = 0x20000000;
  private nextClonedResourceId = 0x40000000;
  private readonly clonedResources = new Map<number,ResourceObject>();
  private readonly trackPackSlots = new Map<string, number>();
  private readonly savedResources = new Map<number, ResourceIdentity>();
  private readonly savedResourceIds = new Map<string, number>();
  private readonly savedResourcePackSlots = new Map<string, number>();
  private readonly pendingEvents: PendingScriptEvent[] = [];
  private readonly notifications = new Map<JavaObject, Notification[]>();
  private readonly triggerContacts = new Map<ResourceObject, WeakMap<GameObject, boolean>>();
  private readonly timers = new Map<JavaObject, Set<ScriptTimer>>();
  private executionBlocked?:()=>boolean;
  private readonly callbacks = new Map<JavaObject, Set<number>>();
  private animatingCallbacks = false;
  private dispatchingEvents = false;
  /** Settles when the running cooperative handler returns or blocks in wait()/sleep(). */
  private handlerTurn?: Promise<void>;
  private commandHandler?: (receiver: JavaValue, command: string) => void | Promise<void>;
  private partCompatibilityReader?: (receiver: JavaValue, target: JavaValue, installable: boolean) => Promise<number>;
  private axisReader?: (receiver: JavaValue, axis: number) => number;
  private renderCountReader?: (receiver: JavaValue) => number;
  private objectCategoryReader?: (receiver: JavaValue) => number;
  private partCategoryReader?: (receiver: JavaValue) => number;
  private driveTypeReader?: (receiver: JavaValue) => number;
  private removalReader?: (receiver: JavaValue) => number;
  private trafficInfoReader?: (receiver:JavaValue,query:number)=>JavaValue|undefined;
  private readonly lastCommands = new WeakMap<ResourceObject, Map<string, string>>();
  private readonly resourceDestroyListeners = new Set<(receiver: JavaValue) => void>();
  private readonly commandHooks = new Map<string, Set<(receiver: JavaValue, command: string) => void>>();

  constructor(private readonly jvm: SlrrJvm, private readonly report: (event: BootEvent) => void,
    private readonly renderChanged?: (node: RenderObject) => void,
    private readonly catalog?: ResourceCatalog,
    private readonly instantiateResourceScript?: (script: string, typeId: number, pack: string | null) => Promise<JavaValue>,
    private readonly loadResourcePack?: (pack: string) => Promise<void>,
    private readonly resolvePackedResource?: (id: number) => ResourceIdentity | undefined,
    private readonly renderRemoved?: (node: RenderObject) => void,
    private readonly configureUnscriptedResource?: (receiver: JavaValue, cfgPath: string) => Promise<void>,
    private readonly resourceScriptIsA?: (script: string, pack: string | null, base: string) => Promise<boolean>,
    private readonly resourceSize?: (receiver: JavaValue) => Promise<number>) {
    const resourceRef = 'java.util.resource.ResourceRef';
    jvm.natives.registerAsync(resourceRef, 'load', [], async ({ receiver }) => {
      if (receiver.value == null) return voidValue();
      const node = this.requireResource(receiver);
      const identity = this.resolveResourceIdentity(node.typeId);
      const pack = node.resourcePack ?? identity?.pack;
      if (pack) {
        await this.loadResourcePack?.(pack);
        const definition = this.catalogResource(pack, node.typeId);
        if (!definition) throw new Error(`ResourceRef.load: resource 0x${(node.typeId >>> 0).toString(16)} missing in ${pack}`);
        node.resourcePack = definition.pack;
        node.resourceScript = definition.script ?? null;
        if (!(node instanceof GameObject)) node.resourceType = definition.type;
      }
      // Render buffers/textures remain demand-loaded by the renderer. This call
      // resolves the resource binding; it must not instantiate its Java script
      // again or replace the existing native object and its children.
      if (node instanceof RenderObject) this.notifyRenderChanged(node);
      return voidValue();
    });
    jvm.natives.register(resourceRef, 'newNative', [], ({ receiver }) => {
      this.allocate(receiver); return voidValue();
    });
    jvm.natives.register(resourceRef, 'set', ['int'], ({ receiver, args }) => {
      const object = this.object(receiver);
      const id = Number(args[0].value) | 0;
      const origin = args[0].resource ?? this.resolveResourceIdentity(id);
      const clone=this.clonedResources.get(id);
      if(clone&&!clone.destroyed){
        const prior=this.nodes.get(object);
        if(prior&&prior!==clone)this.objects.delete(prior.id);
        this.nodes.set(object,clone);return voidValue();
      }
      const live = this.liveByResourceId.get(id);
      // getInfo(GII_OWNER) yields a plain instance ID. It can numerically overlap
      // a loaded packed resource, so only an explicit resource literal outranks it.
      if (!args[0].resource && live instanceof GameObject) {
        const prior = this.nodes.get(object);
        if (prior && prior !== live) this.objects.delete(prior.id);
        this.nodes.set(object, live);
        return voidValue();
      }
      const node = this.allocate(receiver);
      const resource = origin && this.catalog?.resolve(origin.pack, origin.id);
      node.resourceId = id;
      node.typeId = node.resourceId;
      node.resourceType = resource?.type ?? 0;
      node.sceneLightManaged = false;
      node.resourcePack = resource?.pack ?? (origin?.pack ?? null);
      node.resourceScript = resource?.script ?? null;
      node.alias = resource?.alias ?? node.alias;
      node.copiedFromResourceId = null;
      const qualifiedTypeId = origin && this.trackTypeId(origin);
      if (qualifiedTypeId !== undefined) this.jvm.set(receiver, 'typeID', jv('int', qualifiedTypeId));
      // GroundRef(int) is the active map handle. Unlike a generic GameRef(int)
      // resource template, it must accept GameRef commands and queued events.
      if (object.className === 'java.util.resource.GroundRef') {
        const ground = new GameObject(node.id, object.className, node.typeId, node.params,
          node.alias || 'ground');
        ground.resourceId = node.resourceId;
        ground.resourceType = node.resourceType;
        ground.resourcePack = node.resourcePack;
        ground.resourceScript = node.resourceScript;
        ground.setParent(node.parent);
        for (const child of [...node.children]) child.setParent(ground);
        node.setParent(null);
        this.nodes.set(object, ground);
        this.objects.set(ground.id, ground);
        this.liveByResourceId.set(ground.resourceId, ground);
        this.handles.set(ground, receiver);
      }
      return voidValue();
    });
    jvm.natives.register(resourceRef, 'set', ['ResourceRef'], ({ receiver, args }) => {
      const literal = args[0].value as { id?: number; pack?: string } | null;
      const source = literal && 'id' in literal && !('fields' in literal) ? null
        : args[0].value == null ? null : this.getResource(args[0]);
      if (source instanceof GameObject) {
        const object = this.object(receiver);
        const prior = this.nodes.get(object);
        if (prior && prior !== source) this.objects.delete(prior.id);
        this.nodes.set(object, source);
        return voidValue();
      }
      const node = this.allocate(receiver);
      node.resourceId = source?.resourceId ?? literal?.id ?? 0;
      node.typeId = source?.typeId ?? node.resourceId;
      node.resourceType = source?.resourceType ?? 0;
      node.sceneLightManaged = source?.sceneLightManaged ?? false;
      node.resourcePack = source?.resourcePack ?? (typeof literal?.pack === 'string' ? literal.pack : null);
      node.resourceScript = source?.resourceScript ?? null;
      node.copiedFromResourceId = null;
      return voidValue();
    });
    jvm.natives.register(resourceRef, 'duplicate', ['ResourceRef'], ({ receiver, args }) => {
      if (args[0].value == null) return voidValue();
      const source = this.requireResource(args[0]);
      const target = this.allocate(receiver);
      if (source === target) return voidValue();
      target.typeId = source.typeId;
      target.resourceType = source.resourceType;
      target.sceneLightManaged = source.sceneLightManaged;
      target.resourcePack = source.resourcePack;
      target.resourceScript = source.resourceScript;
      target.embeddedBytes=source.embeddedBytes?.slice();
      target.params = source.params;
      target.alias = source.alias;
      target.setParent(source.parent);
      target.resourceReplacements.clear();
      for (const [before, after] of source.resourceReplacements) target.resourceReplacements.set(before, after);
      target.resourceReplacementPacks.clear();
      for (const [before, pack] of source.resourceReplacementPacks) target.resourceReplacementPacks.set(before, pack);
      target.resourceReplacementSourcePacks.clear();
      for (const [before, pack] of source.resourceReplacementSourcePacks) target.resourceReplacementSourcePacks.set(before, pack);
      target.meshScale = { ...source.meshScale };
      // Clonable resource kinds are 5/7/13/14. Until RPK type lookup exists,
      // an untyped resource is copied so later mutations cannot change its source.
      const cloned = [5, 7, 13, 14].includes(source.resourceType)
        || source.resourceType === 0;
      target.resourceId = cloned ? this.nextClonedResourceId++ : source.resourceId;
      target.copiedFromResourceId = cloned ? source.resourceId : null;
      if(cloned)this.clonedResources.set(target.resourceId,target);
      return voidValue();
    });
    jvm.natives.register(resourceRef, 'scaleMesh', ['float', 'float', 'float'], ({ receiver, args }) => {
      const node = this.requireResource(receiver);
      node.meshScale = { x: node.meshScale.x * Number(args[0].value),
        y: node.meshScale.y * Number(args[1].value), z: node.meshScale.z * Number(args[2].value) };
      if (node instanceof RenderObject) this.notifyRenderChanged(node);
      return voidValue();
    });
    jvm.natives.register('java.util.resource.RenderRef', 'changeResource', ['ResourceRef', 'ResourceRef'],
      ({ receiver, args }) => {
        const node = this.requireResource(receiver);
        const before = this.resourceId(args[0]);
        node.resourceReplacements.set(before, this.resourceId(args[1]));
        const pack = this.getResource(args[1])?.resourcePack;
        if (pack) node.resourceReplacementPacks.set(before, pack);
        else node.resourceReplacementPacks.delete(before);
        return voidValue();
      });
    jvm.natives.register(resourceRef, 'id', [], ({ receiver }) => {
      if (receiver.value == null) return jv('int', 0);
      const literal = receiver.value as { id?: number; pack?: string } | null;
      if (literal && 'id' in literal && !('fields' in literal)) {
        const value = jv('int', Number(literal.id) | 0);
        if (literal.pack) value.resource = { pack: literal.pack, id: Number(literal.id) | 0 };
        return value;
      }
      if(this.nodes.get(this.object(receiver))?.destroyed)return jv('int',0);
      const node = this.requireResource(receiver), value = jv('int', node.resourceId);
      // Java stores mapStack[j].id() in an int. Keep its pack so a later
      // new GameRef(id) can resolve the right track script.
      if (node.resourcePack && !(node instanceof GameObject)) value.resource = this.resolveRenderResource(node) ?? undefined;
      return value;
    });
    jvm.natives.register(resourceRef, 'type', [], ({ receiver }) =>
      jv('int', this.requireResource(receiver).resourceType));
    jvm.natives.register(resourceRef, 'getParentID', [], ({ receiver }) =>
      jv('int', this.requireResource(receiver).parentId ?? 0));
    jvm.natives.register(resourceRef, 'getParent', [], ({ receiver }) =>
      this.handle(this.requireResource(receiver).parent));
    jvm.natives.register(resourceRef, 'getFirstChild', [], ({ receiver }) => {
      const node = this.requireResource(receiver);
      this.materializeCatalogChildren(node);
      return this.handle(node.children.values().next().value ?? null);
    });
    jvm.natives.register(resourceRef, 'getNextChild', [], ({ receiver }) => {
      const node = this.requireResource(receiver);
      if (!node.parent) return jv('ResourceRef', null);
      const siblings = [...node.parent.children];
      return this.handle(siblings[siblings.indexOf(node) + 1] ?? null);
    });
    jvm.natives.register(resourceRef, 'getWTRoot', [], ({ receiver }) => {
      for (let node: ResourceObject | null = this.requireResource(receiver); node; node = node.parent)
        if (node instanceof GameObject && node.worldTreeRoot) return this.handle(node);
      return jv('ResourceRef', null);
    });
    jvm.natives.register(resourceRef, 'destroy', [], ({ receiver }) => {
      // A failed Track.enter may leave player.render null before Track.exit runs.
      if (receiver.value == null) return voidValue();
      for (const listener of this.resourceDestroyListeners) listener(receiver);
      const node = this.getResource(receiver);
      if (!node) return voidValue();
      this.clonedResources.delete(node.resourceId);
      this.notifications.delete(this.object(receiver));
      this.callbacks.delete(this.object(receiver));
      for (const [handler, subscriptions] of this.notifications) {
        const remaining = subscriptions.filter(subscription => subscription.watched !== node);
        if (remaining.length) this.notifications.set(handler, remaining);
        else this.notifications.delete(handler);
      }
      if (node instanceof RenderObject) {
        node.resourceType = 0;
        this.renderRemoved?.(node);
      }
      this.cancelTimers(this.object(receiver));
      node.setParent(null);
      for (const child of [...node.children]) child.setParent(null);
      this.objects.delete(node.id);
      if (node instanceof GameObject) this.liveByResourceId.delete(node.resourceId);
      node.destroyed=true;
      return voidValue();
    });
    jvm.natives.register(resourceRef, 'deleteNative', [], () => {
      // Browser handles are reclaimed by JavaScript. Keep tree removal explicit:
      // ResourceRef.finalize() can run while another Java handle still refers to
      // the same native node, and destroy() already performs the scene cleanup.
      return voidValue();
    });

    const gameType = 'java.lang.GameType';
    jvm.natives.register(gameType, '<init>', [], () => voidValue());
    jvm.natives.register(gameType, 'createNativeInstance', [], ({ receiver }) => this.create(receiver, null, 0, null, null));
    jvm.natives.register(gameType, 'createNativeInstance', ['GameRef'], ({ receiver, args }) => this.create(receiver, args[0], 0, null, null));
    jvm.natives.register(gameType, 'createNativeInstance', ['GameRef', 'int', 'String', 'String'], ({ receiver, args }) =>
      this.create(receiver, args[0], Number(args[1].value), args[2], args[3]));
    jvm.natives.register(gameType, 'setEventMask', ['int'], ({ receiver, args }) => {
      this.require(receiver).setEventMask(Number(args[0].value) | 0); return voidValue();
    });
    jvm.natives.register(gameType, 'clearEventMask', ['int'], ({ receiver, args }) => {
      this.require(receiver).clearEventMask(Number(args[0].value) | 0); return voidValue();
    });
    const addNotification = (receiver: JavaValue, args: readonly JavaValue[]) => {
      this.require(receiver);
      if (args[0].value == null) return voidValue();
      const watched = this.requireResource(args[0]);
      const type = Number(args[1].value) | 0;
      const alias = Number(args[2].value) | 0;
      const method = args[4]?.value == null ? undefined : String(args[4].value);
      const key = this.object(receiver);
      const subscriptions = this.notifications.get(key) ?? [];
      const prior = subscriptions.findIndex(subscription => subscription.watched === watched && subscription.type === type);
      if (prior >= 0) subscriptions.splice(prior, 1);
      subscriptions.unshift({ handler: receiver, watched, type, alias, message: args[3], method });
      this.notifications.set(key, subscriptions);
      return voidValue();
    };
    // Null already matches a reference parameter in the native resolver. An Object
    // alias ties with String when the watched map also requires a GameRef upcast.
    jvm.natives.register(gameType, 'addNotification', ['GameRef', 'int', 'int', 'String'],
      ({ receiver, args }) => addNotification(receiver, args));
    jvm.natives.register(gameType, 'addNotification', ['GameRef', 'int', 'int', 'String', 'String'],
      ({ receiver, args }) => addNotification(receiver, args));
    jvm.natives.register(gameType, 'remNotification', ['GameRef', 'int'], ({ receiver, args }) => {
      if (args[0].value == null) return voidValue();
      const watched = this.getResource(args[0]);
      const key = this.object(receiver), subscriptions = this.notifications.get(key);
      if (!watched || !subscriptions) return voidValue();
      const type = Number(args[1].value) | 0;
      const index = subscriptions.findIndex(subscription => subscription.watched === watched && subscription.type === type);
      if (index >= 0) subscriptions.splice(index, 1);
      if (!subscriptions.length) this.notifications.delete(key);
      return voidValue();
    });
    jvm.natives.register(gameType, 'registerCallback', ['int'], ({ receiver, args }) => {
      const object = this.object(receiver), callbacks = this.callbacks.get(object) ?? new Set<number>();
      callbacks.add(Number(args[0].value) | 0); this.callbacks.set(object, callbacks);
      return voidValue();
    });
    jvm.natives.register(gameType, 'unregisterCallback', ['int'], ({ receiver, args }) => {
      const object = this.object(receiver), callbacks = this.callbacks.get(object);
      callbacks?.delete(Number(args[0].value) | 0);
      if (!callbacks?.size) this.callbacks.delete(object);
      return voidValue();
    });
    jvm.natives.register(gameType, 'unregisterCallbacks', [], ({ receiver }) => {
      this.callbacks.delete(this.object(receiver));
      return voidValue();
    });
    jvm.natives.register(gameType, 'addTimer', ['float', 'int'], ({ receiver, args }) => {
      const delay = Number(args[0].value);
      if (!Number.isFinite(delay) || delay < 0) throw new Error(`Invalid Java timer delay: ${delay}`);
      const object = this.object(receiver), timers = this.timers.get(object) ?? new Set();
      this.timers.set(object, timers);
      const timer:ScriptTimer={cancelled:false};
      let remaining=delay*1000,last=performance.now(),paused=this.executionBlocked?.()??false;
      const tick=()=>{
        if(timer.cancelled)return;
        const now=performance.now(),blocked=this.executionBlocked?.()??false;
        if(!paused&&!blocked)remaining-=Math.max(0,now-last);
        last=now;paused=blocked;
        if(blocked||remaining>0){schedule();return;}
        timers.delete(timer);
        if (!this.get(receiver)) return;
        try {
          this.queueIntEvent(receiver, jv('GameRef', null), EVENT_TIME, Number(args[1].value));
          this.dispatchQueuedEventsCooperative(1000, 'Java timer');
        } catch (error) {
          this.report({ level: 'error', message: `Java timer: ${error instanceof Error ? error.message : String(error)}` });
        }
        if (!timers.size) this.timers.delete(object);
      };
      const schedule=()=>{timer.handle=setTimeout(tick,this.executionBlocked?Math.max(1,Math.min(50,paused?50:remaining)):Math.max(0,remaining));};
      timers.add(timer);schedule();
      return voidValue();
    });
    jvm.natives.register(gameType, 'removeAllTimers', [], ({ receiver }) => {
      this.cancelTimers(this.object(receiver));
      return voidValue();
    });

    const gameRef = 'java.util.resource.GameRef';
    jvm.natives.register(gameRef, 'getScriptInstance', [], ({ receiver }) => {
      const node = this.getResource(receiver);
      const script = node instanceof GameObject ? this.handles.get(node) : undefined;
      return jv('Object', script?.value ?? null);
    });
    const isScripted = async (receiver: JavaValue, args: readonly JavaValue[]) => {
      if (receiver.value == null) return jv('int', 0);
      const node = this.requireResource(receiver);
      if (!node.resourceScript && node.resourcePack && this.loadResourcePack) {
        await this.loadResourcePack(node.resourcePack);
        const definition = this.catalogResource(node.resourcePack, node.typeId);
        node.resourceScript = definition?.script ?? null;
      }
      if (!node.resourceScript) return jv('int', 0);
      if (args[0]?.value == null) return jv('int', 1);
      const base = String(args[0].value);
      if (!this.resourceScriptIsA) throw new Error('GameRef.isScripted requires a resource script class resolver');
      return jv('int', await this.resourceScriptIsA(node.resourceScript, node.resourcePack, base) ? 1 : 0);
    };
    // Resource tree traversal returns ResourceRef handles; the original scripts
    // also query their script type before creating a GameRef instance.
    for (const owner of [resourceRef, gameRef]) {
      jvm.natives.registerAsync(owner, 'isScripted', ['String'], ({ receiver, args }) => isScripted(receiver, args));
      jvm.natives.registerAsync(owner, 'isScripted', [], ({ receiver }) => isScripted(receiver, []));
    }
    const createFromResource = async (receiver: JavaValue, args: readonly JavaValue[]): Promise<JavaValue> => {
      const type = this.getResource(args[1]);
      if (type?.resourcePack && !type.resourceScript && this.loadResourcePack) {
        await this.loadResourcePack(type.resourcePack);
        const resource = this.catalogResource(type.resourcePack, type.typeId);
        if (resource) {
          type.resourceType = resource.type;
          type.resourcePack = resource.pack;
          type.resourceScript = resource.script ?? null;
          type.alias = resource.alias;
        }
      }
      if (type?.resourceScript) {
        if (!this.instantiateResourceScript) throw new Error(`Resource script instantiation missing: ${type.resourceScript}`);
        const scripted = await this.instantiateResourceScript(type.resourceScript, type.typeId, type.resourcePack);
        this.create(scripted, args[0], type.typeId, args[2], args[3]);
        const node = this.require(scripted);
        node.resourcePack = type.resourcePack;
        node.resourceScript = type.resourceScript;
        this.nodes.set(this.object(receiver), node);
        return scripted;
      }
      this.create(receiver, args[0], this.typeId(args[1]), args[2], args[3]);
      if (type?.resourcePack) {
        const node = this.requireResource(receiver);
        node.resourcePack = type.resourcePack;
        node.resourceScript = type.resourceScript;
        const definition = this.catalogResource(type.resourcePack, type.typeId);
        const cfgPath = definition?.cfgPath;
        if (definition?.nativeType === 'camera') {
          const pose = String(args[2].value ?? '').split(',').slice(0, 6).map(Number);
          if (pose.length === 6 && pose.every(Number.isFinite)) this.require(receiver).setMatrix(
            { x: pose[0], y: pose[1], z: pose[2] }, { y: pose[3], p: pose[4], r: pose[5] });
        }
        if (cfgPath) await this.configureUnscriptedResource?.(receiver, cfgPath);
      }
      return receiver;
    };
    jvm.natives.registerAsync(gameRef, 'create', ['GameRef', 'GameRef', 'String', 'String'],
      ({ receiver, args }) => createFromResource(receiver, args));
    // Build 940 also passes ResourceRef[] elements to the GameRef-typed native factory.
    jvm.natives.registerAsync(gameRef, 'create', ['GameRef', 'ResourceRef', 'String', 'String'],
      ({ receiver, args }) => createFromResource(receiver, args));
    jvm.natives.registerAsync(gameRef, 'create_native', ['GameRef', 'GameRef', 'String', 'String'], async ({ receiver, args }) => {
      const type = this.getResource(args[1]);
      this.create(receiver, args[0], this.typeId(args[1]), args[2], args[3]);
      const node = this.require(receiver);
      node.resourcePack = type?.resourcePack ?? this.resolveResourceIdentity(node.typeId)?.pack ?? null;
      if (node.resourcePack) {
        await this.loadResourcePack?.(node.resourcePack);
        const definition = this.catalogResource(node.resourcePack, node.typeId);
        node.resourceScript = definition?.script ?? null;
        if (definition?.cfgPath) await this.configureUnscriptedResource?.(receiver, definition.cfgPath);
      }
      return voidValue();
    });
    const getInfo = (receiver: JavaValue, query: number, index = 0): JavaValue => {
      const node = this.require(receiver);
      const traffic=this.trafficInfoReader?.(receiver,query);if(traffic)return traffic;
      switch (query) {
        case 0: return jv('int', 0); // GII_NULL
        // MOCK: The host has no separate animated bone node yet. Use the live
        // object's ID so Java camera commands can target its root transform.
        case 1: return jv('int', node.resourceId); // GII_BONE
        case 7: return jv('int', this.objectCategoryReader?.(receiver) ?? 0); // GII_CATEGORY, distinct from CFG part category.
        case 5: return jv('int', node.resourceId); // GII_ID
        case 6: { // GII_TYPE: catalog copies pass this int into new GameRef(id).
          if (node.resourcePack) {
            const identity = this.resolveResourceIdentity(node.typeId);
            return this.remountSavedResource(node.resourcePack, identity
              && normalizeResourcePackPath(identity.pack) === normalizeResourcePackPath(node.resourcePack)
              ? identity.id : node.typeId & 0xffff);
          }
          return jv('int', node.typeId);
        }
        case 11: return jv('int', 100); // GII_SIZE: native fallback when no visual reader is attached.
        case 15: return jv('int', 100); // GII_DAMAGE: live host body begins undamaged.
        case 24: return jv('int', node.parent?.resourceId ?? 0); // GII_OWNER
        case 25: return jv('int', Math.round(this.axisReader?.(receiver, index) ?? 0)); // GII_AXIS
        case 48: return jv('int', this.renderCountReader?.(receiver) ?? 0); // GII_RENDER: CFG camera count.
        case 52: return jv('int', this.driveTypeReader?.(receiver) ?? 0); // GII_CAR_DRIVETYPE
        case 55: return jv('int', this.partCategoryReader?.(receiver) ?? 0); // GII_PART_CATEGORY: original CFG category.
        case 56: return jv('int',0); // GII_CAR_TRAFFICPTR: no traffic registration.
        case 41: return jv('int', this.removalReader?.(receiver) ?? -1); // GII_GETOUT_OK
        default: throw new Error(`GameRef.getInfo query ${query} is not implemented`);
      }
    };
    for (const indexType of ['int', 'String']) {
      jvm.natives.registerAsync(gameRef, 'getInfo', ['int', indexType], async ({ receiver, args }) => {
        const query = Number(args[0].value) | 0;
        if ((query === 71 || query === 72) && this.partCompatibilityReader)
          return jv('int', await this.partCompatibilityReader(receiver, args[1], query === 71));
        if (query === 11 && this.resourceSize) return jv('int', await this.resourceSize(receiver));
        return getInfo(receiver, query, indexType === 'int' ? Number(args[1].value) | 0 : 0);
      });
    }
    jvm.natives.register(gameRef, 'getFlags', [], ({ receiver }) => jv('int', this.require(receiver).flags));
    jvm.natives.register(gameRef, 'setFlags', ['int'], ({ receiver, args }) => {
      this.require(receiver).setFlags(Number(args[0].value) | 0); return voidValue();
    });
    jvm.natives.register(gameRef, 'clearFlags', ['int'], ({ receiver, args }) => {
      this.require(receiver).clearFlags(Number(args[0].value) | 0); return voidValue();
    });
    jvm.natives.register(gameRef, 'setParent', ['ResourceRef'], ({ receiver, args }) => {
      this.require(receiver).setParent(args[0].value == null ? null : this.requireResource(args[0])); return voidValue();
    });
    jvm.natives.register(gameRef, 'getPos', [], ({ receiver }) => this.vectorValue(this.require(receiver).position));
    jvm.natives.register(gameRef, 'getOri', [], ({ receiver }) => this.orientationValue(this.require(receiver).orientation));
    jvm.natives.register(gameRef, 'getVel', [], ({ receiver }) => this.vectorValue(this.require(receiver).velocity));
    jvm.natives.register(gameRef, 'getPos', ['Vector3'], ({ receiver, args }) =>
      this.writeVector(args[0], this.require(receiver).position));
    jvm.natives.register(gameRef, 'getOri', ['Ypr'], ({ receiver, args }) =>
      this.writeOrientation(args[0], this.require(receiver).orientation));
    jvm.natives.register(gameRef, 'getVel', ['Vector3'], ({ receiver, args }) =>
      this.writeVector(args[0], this.require(receiver).velocity));
    jvm.natives.register(gameRef, 'setPos', ['Vector3'], ({ receiver, args }) => {
      this.require(receiver).setMatrix(this.readVector(args[0]), zeroOrientation()); return voidValue();
    });
    jvm.natives.register(gameRef, 'setMatrix', ['Vector3', 'Ypr'], ({ receiver, args }) => {
      this.require(receiver).setMatrix(this.readVector(args[0]), this.readOrientation(args[1])); return voidValue();
    });
    jvm.natives.register(gameRef, 'setState', ['Vector3', 'Ypr', 'Vector3', 'Vector3'], ({ receiver, args }) => {
      this.require(receiver).setState(this.readVector(args[0]), this.readOrientation(args[1]),
        this.readVector(args[2]), this.readVector(args[3])); return voidValue();
    });
    jvm.natives.registerAsync(gameRef, 'queueEvent', ['ResourceRef', 'int', 'String'], async ({ receiver, args }) => {
      // Track may hide an old renderer after its race target has been destroyed.
      // Deleted native handles have ID zero and cannot receive further events.
      if(this.nodes.get(this.object(receiver))?.destroyed)return voidValue();
      const type = Number(args[1].value) | 0;
      if (type === 16 && typeof args[2].value === 'string') {
        const node = this.getResource(receiver);
        if (node) {
          const commands = this.lastCommands.get(node) ?? new Map<string, string>();
          const commandName=args[2].value.trim().split(/\s+/, 1)[0];
          commands.delete(commandName);commands.set(commandName,args[2].value);
          this.lastCommands.set(node, commands);
          for (const hook of [...this.commandHooks.get(commandName) ?? []]) hook(receiver, args[2].value);
          if (node instanceof GameObject) {
            const verb = args[2].value.trim().split(/\s+/, 1)[0];
            if (verb === 'corpse' || verb === 'renderinstance') {
              const words = args[2].value.trim().split(/\s+/);
              const id = Number(words[verb === 'corpse' ? 2 : 1]);
              const driver = Number.isInteger(id) && id > 0 ? this.getByResourceId(id) : undefined;
              if (driver instanceof RenderObject && !driver.nativeVehicleDriver) {
                driver.nativeVehicleDriver = true;
                this.notifyRenderChanged(driver);
              }
            }
            if (verb === 'render') node.cameraRendering = true;
            if (verb === 'hide') node.cameraRendering = false;
            if (verb === 'sethorn') {
              const words = args[2].value.trim().split(/\s+/);
              const value = Number(words[1]);
              if (words.length !== 2 || !Number.isFinite(value)) throw new Error(`Invalid horn command: ${args[2].value}`);
              node.hornIndex = Math.trunc(value) & 3;
              node.hornInput = node.hornIndex !== 0; node.hornCommandRevision++;
            }
            if (verb === 'setsteer') {
              const words = args[2].value.trim().split(/\s+/);
              const value = Number(words[1]);
              if (words.length !== 2 || !Number.isFinite(value)) throw new Error(`Invalid steering command: ${args[2].value}`);
              node.steeringInput = Math.max(-1, Math.min(1, value));
            }
            if (verb === 'filter') {
              const match = /^filter\s+(\d+)\s+([012])\s*$/.exec(args[2].value.trim());
              if (!match) throw new Error(`Invalid render filter command: ${args[2].value}`);
              node.renderFilters.set(Number(match[1]), Number(match[2]));
            }
          }
        }
        await this.commandHandler?.(receiver, args[2].value);
      }
      this.queueStringEvent(receiver, args[0], type, args[2]);
      return voidValue();
    });
    jvm.natives.register(gameRef, 'setActiveCollision', [], ({ receiver }) => {
      this.require(receiver).requestActiveCollision(); return voidValue();
    });
  }

  get(receiver: JavaValue): GameObject | undefined {
    const node = this.getResource(receiver);
    return node instanceof GameObject ? node : undefined;
  }
  getResource(receiver: JavaValue): ResourceObject | undefined {
    // Optional Java fields (notably Player.car and Track.cameraTarget) remain
    // typed null references while a scene is being assembled or released.
    // Read-only lookup has no native object in that case; mutations still use
    // object()/requireResource() and reject invalid receivers.
    if(receiver.value==null)return undefined;
    const node=this.nodes.get(this.object(receiver));return node?.destroyed?undefined:node;
  }
  /** File-created texture handles retain a stable RID when Java passes only id(). */
  bindTexture(receiver: JavaValue, identity: ResourceIdentity): void {
    const node = this.allocate(receiver), id = 0x60000000 + identity.id;
    this.savedResources.set(id, identity);
    node.resourceId = node.typeId = id;
    node.resourcePack = identity.pack;
    node.resourceType = 7;
    // Decal(String) uses this native ID, whereas SDAT restoration uses a
    // remounted ID. Both aliases must carry the same persistent source path.
    const source = this.textureSources.get(`${normalizeResourcePackPath(identity.pack)}:${identity.id}`);
    node.embeddedBytes = source ? encodeTextureReference(source) : undefined;
    if (node.embeddedBytes) this.textureBytes.set(id, node.embeddedBytes);
  }
  resolveResourceIdentity(id: number): ResourceIdentity | undefined {
    return this.savedResources.get(id) ?? this.resolvePackedResource?.(id);
  }
  /** Host IDs (including SDAT remounts) are not local RPK entry indices. */
  catalogResource(pack: string, id: number) {
    const identity = this.resolveResourceIdentity(id);
    const local = identity && normalizeResourcePackPath(identity.pack) === normalizeResourcePackPath(pack)
      ? identity.id : id;
    return this.catalog?.resolve(pack, local);
  }
  /** Remount a saved RPK entry independently of the current source dependency slots. */
  createEmbeddedResource(kind:number,bytes:Uint8Array):JavaValue {
    if (kind === 7) { const texture = this.restoreEmbeddedTexture(bytes); if (texture) return texture; }
    const ref=jv('ResourceRef',{className:'java.util.resource.ResourceRef',fields:new Map()});
    const node=this.allocate(ref);node.resourceId=this.nextClonedResourceId++;node.resourceType=kind;node.embeddedBytes=bytes.slice();
    this.clonedResources.set(node.resourceId,node);return jv('int',node.resourceId);
  }
  embeddedResource(id:number){return this.clonedResources.get(id)?.embeddedBytes ?? this.textureBytes.get(id);}
  updateEmbeddedResource(id:number,bytes:Uint8Array){
    const node=this.clonedResources.get(id);if(!node||node.destroyed||!node.embeddedBytes)return false;
    node.embeddedBytes=bytes.slice();return true;
  }
  remountSavedResource(pack: string, localId: number): JavaValue {
    const identity = { pack: normalizeResourcePackPath(pack), id: localId & 0xffff };
    const key = `${identity.pack}:${identity.id}`;
    let id = this.savedResourceIds.get(key);
    if (id === undefined) {
      let slot = this.savedResourcePackSlots.get(identity.pack);
      if (slot === undefined) {
        slot = this.savedResourcePackSlots.size;
        if (slot >= 0x1000) throw new Error('Saved resource pack ID space exhausted');
        this.savedResourcePackSlots.set(identity.pack,slot);
      }
      // Java catalog filters compare id() >> 16 with GII_TYPE >> 16. Keep
      // one namespace per pack and preserve the local entry in the low word.
      id = 0x50000000 + slot * 0x10000 + identity.id;
      this.savedResourceIds.set(key, id);
      this.savedResources.set(id, identity);
    }
    const value = jv('int', id);
    value.resource = identity;
    return value;
  }
  getRender(receiver: JavaValue): RenderObject | undefined {
    const node = this.getResource(receiver);
    return node instanceof RenderObject ? node : undefined;
  }
  resolveRenderResource(type: ResourceObject): { pack: string; id: number } | null {
    // typeId is the RPK type. resourceId may be an engine-generated clone handle
    // such as 0x40000112 and must never be interpreted as an RPK entry ID.
    const sourceId = type.typeId;
    return this.resolveResourceIdentity(sourceId)
      ?? (type.resourcePack ? { pack: type.resourcePack, id: sourceId & 0xffff } : null);
  }
  notifyRenderChanged(node: RenderObject): void { this.renderChanged?.(node); }
  createRender(receiver: JavaValue, parent: JavaValue | null, type: JavaValue | null,
    alias: string | null): RenderObject | undefined {
    if (type?.value != null && parent?.value == null) return undefined;
    const object = this.object(receiver);
    const resource = this.allocate(receiver);
    if (resource instanceof RenderObject) throw new Error(`RenderRef instance already exists: ${object.className}`);
    const parentNode = parent?.value == null ? null : this.requireResource(parent);
    const typeNode = type?.value == null ? null : this.requireResource(type);
    const node = new RenderObject(resource.id, object.className, typeNode,
      alias || '_renderinst');
    // id() identifies this instance, not the shared RPK model. In particular,
    // corpse/renderinstance must distinguish several drivers using one model.
    node.resourceId = this.nextGameResourceId++;
    node.renderResource = typeNode ? this.resolveRenderResource(typeNode) : null;
    resource.setParent(null);
    node.setParent(parentNode);
    for (const child of [...resource.children]) child.setParent(node);
    this.nodes.set(object, node);
    this.objects.set(node.id, node);
    this.handles.set(node, receiver);
    this.notifyRenderChanged(node);
    return node;
  }
  getById(id: number): ResourceObject | undefined {
    return this.liveByResourceId.get(id) ?? this.objects.get(id);
  }
  getByResourceId(id: number): ResourceObject | undefined {
    // Camera/owner/cursor targets use live instance IDs. City career setup can
    // allocate thousands of part/resource nodes; do not scan them for each hit.
    const live = this.liveByResourceId.get(id);
    if (live?.resourceId === id && this.objects.get(live.id) === live) return live;
    for (const node of this.objects.values()) if (node.resourceId === id) return node;
    return undefined;
  }
  runtimeStats() {
    return {
      nativeNodes: this.objects.size,
      liveInstances: this.liveByResourceId.size,
      callbackOwners: this.callbacks.size,
      animateCallbacks: [...this.callbacks.values()].filter(callbacks => callbacks.has(28)).length,
      timers: [...this.timers.values()].reduce((count,timers) => count+timers.size,0),
      notificationOwners: this.notifications.size,
      subscriptions: [...this.notifications.values()].reduce((count,subscriptions) => count+subscriptions.length,0),
      pendingEvents: this.pendingEvents.length,
    };
  }
  reference(node: ResourceObject | null): JavaValue { return this.handle(node); }
  setCommandHandler(handler: (receiver: JavaValue, command: string) => void | Promise<void>): void {
    this.commandHandler = handler;
  }

  setPartCompatibilityReader(reader: (receiver: JavaValue, target: JavaValue, installable: boolean) => Promise<number>): void {
    this.partCompatibilityReader = reader;
  }
  setAxisReader(reader: (receiver: JavaValue, axis: number) => number): void { this.axisReader = reader; }
  setRenderCountReader(reader: (receiver: JavaValue) => number): void { this.renderCountReader = reader; }
  setObjectCategoryReader(reader: (receiver: JavaValue) => number): void { this.objectCategoryReader = reader; }
  setTrafficInfoReader(reader:(receiver:JavaValue,query:number)=>JavaValue|undefined):void {this.trafficInfoReader=reader;}
  setPartCategoryReader(reader: (receiver: JavaValue) => number): void { this.partCategoryReader = reader; }
  addResourceDestroyListener(listener: (receiver: JavaValue) => void): void { this.resourceDestroyListeners.add(listener); }
  /** Native AI brains act on some EVENT_COMMAND verbs (e.g. AI_GoToTraffic). */
  onCommand(verb: string, hook: (receiver: JavaValue, command: string) => void): () => void {
    const hooks = this.commandHooks.get(verb) ?? new Set();
    hooks.add(hook); this.commandHooks.set(verb, hooks);
    return () => { hooks.delete(hook); };
  }
  setDriveTypeReader(reader: (receiver: JavaValue) => number): void { this.driveTypeReader = reader; }
  setRemovalReader(reader: (receiver: JavaValue) => number): void { this.removalReader = reader; }
  hasCallback(receiver: JavaValue, callback: number): boolean {
    return receiver.value != null && (this.callbacks.get(this.object(receiver))?.has(callback) ?? false);
  }
  /** Native animate hooks include OSDs, not just GameLogic.actualState. */
  setExecutionBlocked(reader:(()=>boolean)|undefined):void {this.executionBlocked=reader;}
  private previousCallbackAt?:number;
  async animateCallbacks(onError: (error: Error) => void,now=performance.now()): Promise<void> {
    if (this.animatingCallbacks) return;
    const dt=this.previousCallbackAt===undefined?.05:Math.max(0,Math.min(.1,(now-this.previousCallbackAt)/1000));
    this.previousCallbackAt=now;
    if(this.executionBlocked?.())return;
    this.animatingCallbacks = true;
    try {
      for (const object of [...this.callbacks.keys()]) {
        if(this.executionBlocked?.())break;
        // GII_CONTROL drives Painter's spray and other Java control hooks.
        // It is independent of GII_ANIMATE and must stop as soon as unregistered.
        for(const [callback,method,args]of [[8,'control',[jv('float',dt)]],[28,'animate',[]]] as const){
          if(!this.callbacks.get(object)?.has(callback)||this.executionBlocked?.())continue;
          try { await this.jvm.invokeAsync(jv(object.className, object),method,[...args]); }
          catch (reason) {
            const callbacks = this.callbacks.get(object);
            callbacks?.delete(callback);
            if (!callbacks?.size) this.callbacks.delete(object);
            onError(new Error(`${object.className}.${method}: ${reason instanceof Error ? reason.message : String(reason)}`, { cause: reason }));
          }
        }
      }
    } finally { this.animatingCallbacks = false; }
  }
  lastCommand(receiver: JavaValue, name: string): string | undefined {
    const node = receiver.value == null ? null : this.getResource(receiver);
    return node ? this.lastCommands.get(node)?.get(name) : undefined;
  }
  latestCommand(receiver:JavaValue,names:readonly string[]):string|undefined {
    const node=receiver.value==null?undefined:this.getResource(receiver);let latest:string|undefined;
    if(node)for(const [name,text]of this.lastCommands.get(node)??[])if(names.includes(name))latest=text;
    return latest;
  }
  roots(): ResourceObject[] { return [...this.objects.values()].filter(node => node.parent === null); }

  /** Feed native vehicle motion to Java trigger subscriptions created by track scripts. */
  updateTriggerContacts(vehicle: JavaValue): void {
    const car = this.get(vehicle);
    if (!car) return;
    const watched = new Set<ResourceObject>();
    for (const subscriptions of this.notifications.values())
      for (const subscription of subscriptions)
        if (subscription.type & (32 | 64)) watched.add(subscription.watched);
    for (const trigger of watched) {
      const parts = trigger.params?.split(',').map(part => part.trim()) ?? [];
      const shape = parts[6];
      const coordinates = parts.slice(0, 3).map(Number);
      if (!coordinates.every(Number.isFinite) || (shape !== 'sphere' && shape !== 'box')) continue;
      const [x, y, z] = coordinates;
      const dx = car.position.x - x, dy = car.position.y - y, dz = car.position.z - z;
      let inside = false;
      if (shape === 'sphere') {
        const radius = Number(parts[7]);
        inside = Number.isFinite(radius) && dx * dx + dy * dy + dz * dz <= radius * radius;
      } else {
        const extents = parts.slice(7, 10).map(Number);
        inside = extents.length === 3 && extents.every(Number.isFinite)
          && Math.abs(dx) <= extents[0] && Math.abs(dy) <= extents[1] && Math.abs(dz) <= extents[2];
      }
      let contacts=this.triggerContacts.get(trigger);
      if(!contacts){contacts=new WeakMap();this.triggerContacts.set(trigger,contacts);}
      const previous = contacts.get(car) ?? false;
      if (inside === previous) continue;
      contacts.set(car, inside);
      const handle = this.handles.get(trigger);
      if (handle) this.queueStringEvent(handle, vehicle, inside ? 32 : 64, jv('String', String(car.resourceId)));
    }
    if (this.pendingEvents.length) this.dispatchQueuedEventsCooperative();
  }

  queueHotkey(receiver: JavaValue, hotkey: JavaValue): void {
    const node = this.require(receiver);
    node.queueEvent({ sourceId: null, type: EVENT_HOTKEY, payload: null });
    this.pendingEvents.push({ receiver, type: EVENT_HOTKEY, arguments: [hotkey] });
  }

  queueIntEvent(receiver: JavaValue, source: JavaValue, type: number, value: number): void {
    const node = this.require(receiver);
    const sourceNode = source.value == null ? null : this.getResource(source);
    node.queueEvent({ sourceId: sourceNode?.id ?? null, type, payload: value });
    this.pendingEvents.push({ receiver, type, arguments: [source, jv('int', type), jv('int', value)] });
    this.queueNotifications(receiver, type, jv('int', value));
  }

  queueStringEvent(receiver: JavaValue, source: JavaValue, type: number, value: JavaValue): void {
    const node = this.require(receiver);
    const sourceNode = source.value == null ? null : this.getResource(source);
    node.queueEvent({ sourceId: sourceNode?.id ?? null, type,
      payload: value.value == null ? null : String(value.value) });
    this.pendingEvents.push({ receiver, type, arguments: [source, jv('int', type), value] });
    this.queueNotifications(receiver, type, value, type === 65536 && source.value != null ? source : undefined);
  }

  private queueNotifications(emitter: JavaValue, type: number, payload: JavaValue, source?: JavaValue): void {
    const watched = this.getResource(emitter);
    if (!watched) return;
    for (const [key, subscriptions] of this.notifications) {
      for (const subscription of [...subscriptions]) {
        if (subscription.watched !== watched || !(subscription.type & type)) continue;
        const forwarded = (subscription.alias & 0x0fffffff) || type;
        const customMessage = (subscription.alias & 0x10000000) !== 0;
        const value = customMessage ? subscription.message : payload;
        const handler = this.get(subscription.handler);
        if (!handler) continue;
        handler.queueEvent({ sourceId: watched.id, type: forwarded,
          payload: value.value == null ? null : typeof value.value === 'number' ? value.value : String(value.value) });
        this.pendingEvents.push({ receiver: subscription.handler, type: forwarded,
          arguments: [source ?? this.handle(watched), jv('int', forwarded), value], method: subscription.method });
        if (subscription.type & 0x80000000) {
          const index = subscriptions.indexOf(subscription);
          if (index >= 0) subscriptions.splice(index, 1);
        }
      }
      if (!subscriptions.length) this.notifications.delete(key);
    }
  }

  /** Dispatches subscribed events in FIFO order; handlers may enqueue more work. */
  dispatchQueuedEvents(limit = 1000): number {
    if (this.dispatchingEvents) return 0;
    this.dispatchingEvents = true;
    let count = 0;
    try {
      while (this.pendingEvents.length) {
        if (count >= limit) throw new Error('Java event dispatch limit exceeded');
        const event = this.pendingEvents.shift()!;
        const node = this.get(event.receiver);
        if (!node?.acceptsEvent(event.type)) continue;
        this.jvm.invoke(event.receiver, event.method ?? 'handleEvent', event.arguments);
        count++;
      }
      return count;
    } finally { this.dispatchingEvents = false; }
  }

  /** Like dispatchQueuedEvents, but each handler may suspend (async natives, async script-mod hooks)
   * and the next event waits for it. */
  async dispatchQueuedEventsAsync(limit = 1000): Promise<number> {
    if (this.dispatchingEvents) return 0;
    this.dispatchingEvents = true;
    let count = 0;
    try {
      while (this.pendingEvents.length) {
        if (count >= limit) throw new Error('Java event dispatch limit exceeded');
        const event = this.pendingEvents.shift()!;
        const node = this.get(event.receiver);
        if (!node?.acceptsEvent(event.type)) continue;
        await this.jvm.invokeAsync(event.receiver, event.method ?? 'handleEvent', event.arguments);
        count++;
      }
      return count;
    } finally { this.dispatchingEvents = false; }
  }

  /** Browser input handlers may wait for a modal dialog while later input keeps flowing. */
  dispatchQueuedEventsCooperative(limit = 1000, errorContext = 'Java input'): number {
    if (this.dispatchingEvents) return 0;
    this.dispatchingEvents = true;
    let count = 0;
    try {
      while (this.pendingEvents.length) {
        if (count >= limit) throw new Error('Java event dispatch limit exceeded');
        const event = this.pendingEvents.shift()!;
        const node = this.get(event.receiver);
        if (!node?.acceptsEvent(event.type)) continue;
        this.takeHandlerTurn(continuation => this.jvm.callAsync(event.receiver, event.method ?? 'handleEvent', event.arguments, undefined, continuation),
          error => this.report({ level: 'error', message: `${errorContext}: ${error instanceof Error ? error.message : String(error)}` }));
        count++;
      }
      return count;
    } finally { this.dispatchingEvents = false; }
  }

  /** The original engine runs one event handler at a time. An async handler here
   * pauses at every await, so a second handler started meanwhile could change
   * shared state mid-loop (City removing an opponent from opponentCars while
   * its timer iterates the vector). Handlers therefore take turns: the next one
   * starts when the previous returns, or when it blocks in wait()/sleep() (a
   * modal dialog), where the original also kept processing events. */
  private takeHandlerTurn(run: (continuation: JavaContinuation) => Promise<unknown>, failed: (error: unknown) => void): void {
    const begin = () => {
      let release!: () => void;
      const ready = new Promise<void>(resolve => { release = resolve; });
      run({ ready, yield: () => release() }).catch(failed).finally(() => release());
      return ready;
    };
    const turn = this.handlerTurn ? this.handlerTurn.then(begin) : begin();
    this.handlerTurn = turn;
    void turn.then(() => { if (this.handlerTurn === turn) this.handlerTurn = undefined; });
  }

  dispose(): void {
    this.handlerTurn = undefined;
    this.clonedResources.clear();
    for (const object of this.timers.keys()) this.cancelTimers(object);
    this.pendingEvents.length = 0;
    this.notifications.clear();
    this.triggerContacts.clear();
    this.callbacks.clear();
    this.savedResources.clear();
    this.savedResourceIds.clear();
    this.savedResourcePackSlots.clear();
    this.resourceDestroyListeners.clear();
    this.commandHooks.clear();
  }

  private cancelTimers(object: JavaObject): void {
    const timers = this.timers.get(object);
    for (const timer of timers ?? []) {timer.cancelled=true;if(timer.handle!==undefined)clearTimeout(timer.handle);}
    this.timers.delete(object);
  }

  private require(receiver: JavaValue): GameObject {
    const node = this.get(receiver);
    if (!node) throw new Error(`GameRef has no game object: ${receiver.type}`);
    return node;
  }

  private requireResource(receiver: JavaValue): ResourceObject {
    const node = this.getResource(receiver);
    if (!node) throw new Error(`ResourceRef has no native handle: ${receiver.type}`);
    return node;
  }

  private allocate(receiver: JavaValue): ResourceObject {
    const object = this.object(receiver);
    const current = this.nodes.get(object);
    if (current&&!current.destroyed) return current;
    const node = new ResourceObject(this.nextId++, object.className);
    this.nodes.set(object, node);
    this.objects.set(node.id, node);
    this.handles.set(node, receiver);
    return node;
  }

  private handle(node: ResourceObject | null): JavaValue {
    return node ? this.handles.get(node) ?? jv('ResourceRef', null) : jv('ResourceRef', null);
  }

  private materializeCatalogChildren(parent: ResourceObject): void {
    if (!this.catalog || !parent.resourcePack || this.catalogChildrenLoaded.has(parent)) return;
    this.catalogChildrenLoaded.add(parent);
    for (const child of this.catalog.childrenOf(parent.resourcePack, parent.resourceId)) {
      const receiver = this.jvm.construct('java.util.resource.ResourceRef',
        [this.remountSavedResource(child.pack,child.id)]);
      const node = this.requireResource(receiver);
      node.resourceType = child.type;
      node.resourceScript = child.script ?? null;
      node.alias = child.alias;
      node.setParent(parent);
    }
  }

  private object(receiver: JavaValue): JavaObject {
    const object = receiver.value as JavaObject | null;
    if (!object || !(object.fields instanceof Map) || !object.className)
      throw new Error(`GameType native receiver is not a Java object: ${receiver.type}`);
    return object;
  }

  private typeId(value: JavaValue): number {
    if (value.value == null) return 0;
    const raw = value.value;
    if (typeof raw === 'object' && 'id' in raw && !('fields' in raw)) return Number(raw.id) | 0;
    return (this.getResource(value)?.typeId ?? Number(this.jvm.get(value, 'typeID').value)) | 0;
  }

  private resourceId(value: JavaValue): number {
    if (value.value == null) return 0;
    const raw = value.value;
    if (typeof raw === 'object' && 'id' in raw && !('fields' in raw)) return Number(raw.id) | 0;
    return this.requireResource(value).resourceId;
  }

  private trackTypeId(identity: ResourceIdentity): number | undefined {
    if (!/(?:^|[./\\])t_data(?:\.rpk)?$/i.test(identity.pack)) return undefined;
    const path = identity.pack.toLowerCase().endsWith('.rpk') ? identity.pack : `${identity.pack.replaceAll('.', '/')}.rpk`;
    const pack = path.replaceAll('\\', '/').toLowerCase();
    let slot = this.trackPackSlots.get(pack);
    if (slot === undefined) {
      slot = this.trackPackSlots.size;
      if (slot >= 0x1000) throw new Error('Track resource pack ID space exhausted');
      this.trackPackSlots.set(pack, slot);
    }
    // Every t_data RPK reuses local texture IDs (often 0x101). Java compares
    // ResourceRef.typeID, so distinct packs need distinct host-side values.
    return (0x60000000 + (slot << 16) + (identity.id & 0xffff)) | 0;
  }

  private readNumber(value: JavaValue, field: string): number {
    const number = Number(this.jvm.get(value, field).value);
    if (!Number.isFinite(number)) throw new Error(`Invalid ${value.type}.${field}`);
    return number;
  }

  private readVector(value: JavaValue): Vector3State {
    if (value.value == null) return zeroVector();
    return { x: this.readNumber(value, 'x'), y: this.readNumber(value, 'y'), z: this.readNumber(value, 'z') };
  }

  private readOrientation(value: JavaValue): OrientationState {
    if (value.value == null) return zeroOrientation();
    return { y: this.readNumber(value, 'y'), p: this.readNumber(value, 'p'), r: this.readNumber(value, 'r') };
  }

  private vectorValue(vector: Vector3State): JavaValue {
    return jv('Vector3', { className: 'java.lang.Vector3', fields: new Map(Object.entries(vector)
      .map(([name, value]) => [name, jv('float', value)])) });
  }

  private orientationValue(orientation: OrientationState): JavaValue {
    return jv('Ypr', { className: 'java.lang.Ypr', fields: new Map(Object.entries(orientation)
      .map(([name, value]) => [name, jv('float', value)])) });
  }

  private writeVector(target: JavaValue, vector: Vector3State): JavaValue {
    for (const key of ['x', 'y', 'z'] as const) this.jvm.set(target, key, jv('float', vector[key]));
    return target;
  }

  private writeOrientation(target: JavaValue, orientation: OrientationState): JavaValue {
    for (const key of ['y', 'p', 'r'] as const) this.jvm.set(target, key, jv('float', orientation[key]));
    return target;
  }

  private create(receiver: JavaValue, parent: JavaValue | null, typeId: number,
    params: JavaValue | null, alias: JavaValue | null): JavaValue {
    const object = this.object(receiver);
    const resource = this.allocate(receiver);
    if (resource instanceof GameObject) throw new Error(`GameType native instance already exists: ${object.className}`);
    // A Java-only parent such as Init has no native handle; the original factory uses the world root.
    const parentNode = parent?.value == null ? null : this.getResource(parent) ?? null;
    if (!Number.isInteger(typeId) || typeId < 0) throw new Error(`Invalid GameType type ID: ${typeId}`);
    const node = new GameObject(resource.id, object.className, typeId,
      params?.value == null ? null : String(params.value),
      alias?.value == null ? object.className.split('.').at(-1)! : String(alias.value));
    node.resourceId = this.nextGameResourceId++;
    node.resourceType = 1;
    resource.setParent(null);
    node.setParent(parentNode);
    for (const child of [...resource.children]) child.setParent(node);
    this.nodes.set(object, node);
    this.objects.set(node.id, node);
    this.liveByResourceId.set(node.resourceId, node);
    this.handles.set(node, receiver);
    this.report({ level: 'native', message: `GameType instance #${node.id}: ${node.className} (parent ${node.parentId ?? 'root'}, type ${node.typeId})` });
    return voidValue();
  }
}
