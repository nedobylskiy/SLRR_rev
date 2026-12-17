import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SlrrJvm, jv } from 'slrr-jvm';
import { ControllerNative } from '../src/runtime/controller-native';
import { EVENT_HOTKEY, EVENT_TIME, GameTypeNative } from '../src/runtime/game-type-native';
import { InputNative } from '../src/runtime/input-native';

const source = `package demo;
class Hotkey { int command; int state; Hotkey(int value) { command = value; } }
class Handler {
  int calls; int last; int state;
  Handler() {}
  void handleEvent(Hotkey hotkey) { calls++; last = hotkey.command; state = hotkey.state; }
  void handleEvent(Object ref, int type, String text) { calls++; last = type; }
  void handleEvent(Object ref, int type, int value) { calls++; last = value; }
}`;

for (const asynchronous of [false, true]) test(`Java notification accepts a map subtype and null message (${asynchronous ? 'async' : 'sync'})`, async () => {
  const sources = new Map([
    ['java.util.resource.GameRef', 'package java.util.resource; class GameRef {}'],
    ['java.lang.GameType', `package java.lang; import java.util.resource.*; class GameType extends GameRef {
      native void addNotification(GameRef ref, int type, int alias, String text);
      native void addNotification(GameRef ref, int type, int alias, String text, String method);
    }`],
    ['demo.Listener', `package demo; import java.util.resource.*;
      class GroundRef extends GameRef {}
      class Listener extends GameType {
        int calls;
        void watch(GroundRef map) { addNotification(map,32,0,null); }
        void watchNamed(GroundRef map) { addNotification(map,32,0,null,"onTrigger"); }
        void handleEvent(Object ref, int type, String text) { calls++; }
        void onTrigger(Object ref, int type, String text) { calls++; }
      }`],
  ]);
  const jvm = new SlrrJvm({ resolveImport: ({className}) => {
    const text = sources.get(className);
    return text ? {path:className+'.java',source:text} : null;
  }});
  const events = new GameTypeNative(jvm,()=>{});
  await jvm.loadClass('demo.Listener');
  const listener = jvm.construct('demo.Listener',[]), map = jvm.construct('demo.GroundRef',[]);
  for (const object of [listener,map]) jvm.natives.invoke('java.lang.GameType','createNativeInstance',object,[]);
  jvm.natives.invoke('java.lang.GameType','setEventMask',listener,[jv('int',32)]);
  for (const method of ['watch','watchNamed']) {
    if (asynchronous) await jvm.invokeAsync(listener,method,[map]);
    else jvm.invoke(listener,method,[map]);
    events.queueStringEvent(map,map,32,jv('String','entered'));
    assert.equal(events.dispatchQueuedEvents(),1);
  }
  assert.equal(jvm.get(listener,'calls').value,2);
  events.dispose();
});

test('cursor subscriptions receive the picked Java part as source, not the cursor object', async () => {
  const jvm = new SlrrJvm({ resolveImport: () => ({ path: 'Listener.java', source: `package demo;
    class Listener { Object picked; String payload; void handleEvent(Object ref, int event, String text) { picked=ref; payload=text; } }` }) });
  await jvm.loadClass('demo.Listener');
  const events = new GameTypeNative(jvm, () => {}), listener = jvm.construct('demo.Listener', []);
  const ref = (name: string) => jv('GameRef', { className: name, fields: new Map() });
  const cursor = ref('MouseCursor'), part = ref('Part');
  for (const object of [listener, cursor, part]) jvm.natives.invoke('java.lang.GameType', 'createNativeInstance', object, []);
  jvm.natives.invoke('java.lang.GameType', 'setEventMask', listener, [jv('int', 65536)]);
  jvm.natives.invoke('java.lang.GameType', 'addNotification', listener,
    [cursor, jv('int', 65536), jv('int', 0), jv('Object', null)]);
  events.queueStringEvent(cursor, part, 65536, jv('String', '5 1 2 0 0 0 1 2 3'));
  events.dispatchQueuedEvents();
  assert.equal(jvm.get(listener, 'picked').value, part.value);
  assert.equal(jvm.get(listener, 'payload').value, '5 1 2 0 0 0 1 2 3');
  events.dispose();
});

test('GameType notifications route watched trigger events to a named Java handler', async () => {
  const notificationSource = `package demo; class Listener {
    int calls; int last; String text;
    Listener() {}
    void onTrigger(Object source, int event, String value) { calls++; last = event; text = value; }
  }`;
  const jvm = new SlrrJvm({ resolveImport: ({ className }) => className === 'demo.Listener'
    ? { path: 'listener.java', source: notificationSource } : null });
  const gameTypes = new GameTypeNative(jvm, () => {});
  await jvm.loadClass('demo.Listener');
  const listener = jvm.construct('demo.Listener', []);
  const trigger = jv('GameRef', { className: 'demo.Trigger', fields: new Map() });
  for (const object of [listener, trigger])
    jvm.natives.invoke('java.lang.GameType', 'createNativeInstance', object, []);
  jvm.natives.invoke('java.lang.GameType', 'setEventMask', listener, [jv('int', 32)]);
  const args = [trigger, jv('int', 32), jv('int', 0), jv('Object', null), jv('String', 'onTrigger')];
  jvm.natives.invoke('java.lang.GameType', 'addNotification', listener, args);
  gameTypes.queueStringEvent(trigger, jv('GameRef', null), 32, jv('String', 'entered'));
  assert.equal(gameTypes.dispatchQueuedEvents(), 1);
  assert.equal(jvm.get(listener, 'calls').value, 1);
  assert.equal(jvm.get(listener, 'last').value, 32);
  assert.equal(jvm.get(listener, 'text').value, 'entered');
  jvm.natives.invoke('java.lang.GameType', 'remNotification', listener, [trigger, jv('int', 32)]);
  gameTypes.queueStringEvent(trigger, jv('GameRef', null), 32, jv('String', 'left'));
  assert.equal(gameTypes.dispatchQueuedEvents(), 0);
  assert.equal(jvm.get(listener, 'calls').value, 1);
  gameTypes.dispose();
});

test('vehicle motion enters and leaves a Java-created spherical trigger once per crossing', async () => {
  const notificationSource = `package demo; class Listener {
    int calls; int last; String text;
    Listener() {}
    void onTrigger(Object source, int event, String value) { calls++; last = event; text = value; }
  }`;
  const jvm = new SlrrJvm({ resolveImport: ({ className }) => className === 'demo.Listener'
    ? { path: 'listener.java', source: notificationSource } : null });
  const gameTypes = new GameTypeNative(jvm, () => {});
  await jvm.loadClass('demo.Listener');
  const listener = jvm.construct('demo.Listener', []);
  const trigger = jv('GameRef', { className: 'demo.Trigger', fields: new Map() });
  const car = jv('GameRef', { className: 'demo.Vehicle', fields: new Map() });
  jvm.natives.invoke('java.lang.GameType', 'createNativeInstance', listener, []);
  jvm.natives.invoke('java.lang.GameType', 'createNativeInstance', trigger,
    [jv('GameRef', null), jv('int', 1), jv('String', '0,0,0,0,0,0,sphere,5'), jv('String', 'zone')]);
  jvm.natives.invoke('java.lang.GameType', 'createNativeInstance', car, []);
  jvm.natives.invoke('java.lang.GameType', 'setEventMask', listener, [jv('int', 96)]);
  for (const type of [32, 64]) jvm.natives.invoke('java.lang.GameType', 'addNotification', listener,
    [trigger, jv('int', type), jv('int', 0), jv('Object', null), jv('String', 'onTrigger')]);
  const node = gameTypes.get(car)!;
  node.position = { x: 10, y: 0, z: 0 };
  gameTypes.updateTriggerContacts(car);
  node.position.x = 3;
  gameTypes.updateTriggerContacts(car);
  gameTypes.updateTriggerContacts(car);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(jvm.get(listener, 'calls').value, 1);
  assert.equal(jvm.get(listener, 'last').value, 32);
  assert.equal(jvm.get(listener, 'text').value, String(node.resourceId));
  const rival=jv('GameRef',{className:'demo.Vehicle',fields:new Map()});
  jvm.natives.invoke('java.lang.GameType','createNativeInstance',rival,[]);
  gameTypes.get(rival)!.position={x:2,y:0,z:0};
  gameTypes.updateTriggerContacts(rival);
  gameTypes.updateTriggerContacts(car);
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(jvm.get(listener,'calls').value,2,'each car enters independently even while the other occupies the finish');
  assert.equal(jvm.get(listener,'text').value,String(gameTypes.get(rival)!.resourceId),'Java receives the winning rival car ID');
  node.position.x = 10;
  gameTypes.updateTriggerContacts(car);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(jvm.get(listener, 'calls').value, 3);
  assert.equal(jvm.get(listener, 'last').value, 64);
  gameTypes.dispose();
});

test('native event queue invokes the original Java hotkey handler after an input edge', async () => {
  const jvm = new SlrrJvm({ resolveImport: ({ className }) => className.startsWith('demo.')
    ? { path: 'demo.java', source } : null });
  const gameTypes = new GameTypeNative(jvm, () => {});
  let input!: InputNative;
  const controllers = new ControllerNative(jvm, (device, axis) => input.physicalAxis(device, axis));
  input = new InputNative(jvm, controllers, gameTypes);
  await jvm.loadClass('demo.Handler');
  const handler = jvm.construct('demo.Handler', []);
  const hotkey = jvm.construct('demo.Hotkey', [jv('int', 73)]);
  const controller = jv('Controller', { className: 'java.io.Controller', fields: new Map() });
  jvm.natives.invoke('java.lang.GameType', 'createNativeInstance', handler, []);
  jvm.natives.invoke('java.lang.GameType', 'setEventMask', handler, [jv('int', EVENT_HOTKEY)]);
  jvm.natives.invoke('java.io.Controller', 'user_Add', controller,
    [jv('int', 9), jv('int', 0), jv('int', 17), jv('float', 0), jv('float', 1), jv('float', 0), jv('float', 1)]);
  jvm.natives.invoke('java.io.Input', 'createHotkey', jv('class', 'java.io.Input'),
    [jv('int', 9), jv('int', 1), hotkey, jv('GameRef', handler.value), jv('Osd', null), jv('int', 1)]);
  input.checkHotkeys(controller, jv('Osd', null));
  input.setPhysicalAxis(0, 17, 1);
  input.checkHotkeys(controller, jv('Osd', null));
  assert.equal(jvm.get(handler, 'calls').value, 1);
  assert.equal(jvm.get(handler, 'last').value, 73);
  assert.equal(jvm.get(handler, 'state').value, 1);
  input.checkHotkeys(controller, jv('Osd', null));
  input.setPhysicalAxis(0, 17, 0);
  input.checkHotkeys(controller, jv('Osd', null));
  assert.equal(jvm.get(handler, 'calls').value, 1, 'press-only registration ignores release');
  await jvm.natives.invokeAsync('java.util.resource.GameRef', 'queueEvent', handler,
    [jv('ResourceRef', null), jv('int', 16), jv('String', 'command')]);
  assert.equal(gameTypes.dispatchQueuedEvents(), 0, 'event mask rejects unsubscribed events');
  jvm.natives.invoke('java.lang.GameType', 'setEventMask', handler, [jv('int', 16)]);
  await jvm.natives.invokeAsync('java.util.resource.GameRef', 'queueEvent', handler,
    [jv('ResourceRef', null), jv('int', 16), jv('String', 'command')]);
  assert.equal(gameTypes.dispatchQueuedEvents(), 1);
  assert.equal(jvm.get(handler, 'last').value, 16);
  jvm.natives.invoke('java.lang.GameType', 'setEventMask', handler, [jv('int', 128)]);
  gameTypes.queueIntEvent(handler, jv('GameRef', null), 128, 456);
  assert.equal(gameTypes.dispatchQueuedEvents(), 1);
  assert.equal(jvm.get(handler, 'last').value, 456);

  jvm.natives.invoke('java.io.Input', 'deleteHotkey', jv('class', 'java.io.Input'), [hotkey]);
  const osdHotkey = jvm.construct('demo.Hotkey', [jv('int', 91)]);
  jvm.natives.invoke('java.io.Input', 'createHotkey', jv('class', 'java.io.Input'),
    [jv('int', 30), jv('int', 2), osdHotkey, jv('GameRef', handler.value),
      jv('Osd', handler.value), jv('int', 3)]);
  input.checkHotkeys(controller, jv('Osd', null));
  input.checkHotkeys(controller, jv('Osd', handler.value));
  input.setPhysicalAxis(0, 30, 1);
  input.checkHotkeys(controller, jv('Osd', null));
  assert.equal(jvm.get(handler, 'last').value, 456, 'unfocused OSD cannot receive its hotkey');
  input.checkHotkeys(controller, jv('Osd', handler.value));
  assert.equal(jvm.get(handler, 'last').value, 91);
  assert.equal(jvm.get(handler, 'state').value, 1);
  input.setPhysicalAxis(0, 30, 0);
  input.checkHotkeys(controller, jv('Osd', handler.value));
  assert.equal(jvm.get(handler, 'state').value, 0, 'release event reaches Java');
});

test('free number keys invoke Java camera hotkeys while occupied slots keep their original action', async () => {
  const jvm = new SlrrJvm({ resolveImport: ({ className }) => className.startsWith('demo.')
    ? { path: 'demo.java', source } : null });
  const gameTypes = new GameTypeNative(jvm, () => {});
  let input!: InputNative;
  const controllers = new ControllerNative(jvm, (device, axis) => input.physicalAxis(device, axis));
  input = new InputNative(jvm, controllers, gameTypes);
  await jvm.loadClass('demo.Handler');
  const handler = jvm.construct('demo.Handler', []);
  const controller = jv('Controller', { className: 'java.io.Controller', fields: new Map() });
  const focus = jv('Osd', handler.value);
  jvm.natives.invoke('java.lang.GameType', 'createNativeInstance', handler, []);
  jvm.natives.invoke('java.lang.GameType', 'setEventMask', handler, [jv('int', EVENT_HOTKEY)]);
  const addHotkey = (axis: number, command: number) => {
    const hotkey = jvm.construct('demo.Hotkey', [jv('int', command)]);
    jvm.natives.invoke('java.io.Input', 'createHotkey', jv('class', 'java.io.Input'),
      [jv('int', axis), jv('int', 2), hotkey, jv('GameRef', handler.value), focus, jv('int', 1)]);
  };
  addHotkey(59, 7); // Track.java: F1, internal camera.
  addHotkey(60, 0); // Track.java: F2, TV camera.
  addHotkey(61, 8); // Track.java: F3, external camera.
  addHotkey(62, 31); // Track.java: F4, rear view.
  input.checkHotkeys(controller, focus);
  input.setKeyboardCode('Digit1', true);
  input.checkHotkeys(controller, focus);
  assert.equal(jvm.get(handler, 'last').value, 7);
  assert.equal(input.physicalAxis(0, 59), 1);
  input.setKeyboardCode('Digit1', false);
  input.checkHotkeys(controller, focus);
  assert.equal(input.physicalAxis(0, 59), 0);
  for (const [digit, axis, command] of [['Digit3', 61, 8], ['Digit4', 62, 31]] as const) {
    input.setKeyboardCode(digit, true);
    input.checkHotkeys(controller, focus);
    assert.equal(jvm.get(handler, 'last').value, command);
    assert.equal(input.physicalAxis(0, axis), 1);
    input.setKeyboardCode(digit, false);
    input.checkHotkeys(controller, focus);
  }

  addHotkey(3, 99); // An original Java hotkey reserves number 2.
  input.checkHotkeys(controller, focus);
  input.setKeyboardCode('Digit2', true);
  input.checkHotkeys(controller, focus);
  assert.equal(jvm.get(handler, 'last').value, 99);
  assert.equal(input.physicalAxis(0, 60), 0);
  input.setKeyboardCode('Digit2', false);
  input.checkHotkeys(controller, focus);

  jvm.natives.invoke('java.io.Controller', 'user_Add', controller,
    [jv('int', 9), jv('int', 0), jv('int', 2), jv('float', 0), jv('float', 1), jv('float', 0), jv('float', 1)]);
  input.setKeyboardCode('Digit1', true);
  assert.equal(input.physicalAxis(0, 59), 0, 'a ControlSet binding reserves the digit');
  input.setKeyboardCode('Digit1', false);
  input.setKeyboardCode('F1', true);
  input.checkHotkeys(controller, focus);
  assert.equal(jvm.get(handler, 'last').value, 7, 'original F1 still works');
  input.setKeyboardCode('F1', false);
  gameTypes.dispose();
});

test('GameType timers deliver EVENT_TIME and can be cancelled', async () => {
  const jvm = new SlrrJvm({ resolveImport: ({ className }) => className.startsWith('demo.')
    ? { path: 'demo.java', source } : null });
  const gameTypes = new GameTypeNative(jvm, () => {});
  await jvm.loadClass('demo.Handler');
  const handler = jvm.construct('demo.Handler', []);
  jvm.natives.invoke('java.lang.GameType', 'createNativeInstance', handler, []);
  jvm.natives.invoke('java.lang.GameType', 'setEventMask', handler, [jv('int', EVENT_TIME)]);
  jvm.natives.invoke('java.lang.GameType', 'addTimer', handler, [jv('float', 0), jv('int', 42)]);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(jvm.get(handler, 'last').value, 42);
  assert.equal(jvm.get(handler, 'calls').value, 1);
  jvm.natives.invoke('java.lang.GameType', 'addTimer', handler, [jv('float', 0.02), jv('int', 99)]);
  jvm.natives.invoke('java.lang.GameType', 'removeAllTimers', handler, []);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(jvm.get(handler, 'calls').value, 1);
  gameTypes.dispose();
});

test('scene loading preserves timer delay, including zero-delay callbacks, and cancellation',async context=>{
  const jvm=new SlrrJvm({resolveImport:()=>({path:'demo.java',source})});
  const native=new GameTypeNative(jvm,()=>{});
  await jvm.loadClass('demo.Handler');const handler=jvm.construct('demo.Handler',[]);
  jvm.natives.invoke('java.lang.GameType','createNativeInstance',handler,[]);
  jvm.natives.invoke('java.lang.GameType','setEventMask',handler,[jv('int',EVENT_TIME)]);
  let blocked=true,now=0;
  context.mock.timers.enable({apis:['setTimeout']});context.mock.method(performance,'now',()=>now);
  native.setExecutionBlocked(()=>blocked);
  const advance=(ms:number)=>{for(let i=0;i<ms;i++){now++;context.mock.timers.tick(1);}};
  const add=(seconds:number,id:number)=>jvm.natives.invoke('java.lang.GameType','addTimer',handler,[jv('float',seconds),jv('int',id)]);
  add(0,42);advance(5000);assert.equal(jvm.get(handler,'calls').value,0);
  blocked=false;advance(50);await new Promise(resolve=>setImmediate(resolve));assert.equal(jvm.get(handler,'last').value,42);
  add(.3,99);advance(100);blocked=true;advance(5000);
  assert.equal(jvm.get(handler,'calls').value,1,'loading must not execute a race tick');
  blocked=false;advance(50);advance(149);assert.equal(jvm.get(handler,'calls').value,1,'remaining countdown must survive loading');
  advance(101);await new Promise(resolve=>setImmediate(resolve));assert.equal(jvm.get(handler,'last').value,99);
  blocked=true;add(0,101);jvm.natives.invoke('java.lang.GameType','removeAllTimers',handler,[]);
  blocked=false;advance(500);assert.equal(jvm.get(handler,'calls').value,2);
  native.dispose();
});

test('a timer can open an asynchronous dialog while later timer events keep flowing', async () => {
  const timerSource = `package demo;
    class Dialog { static native void display(); }
    class Handler {
      int started; int finished;
      void handleEvent(Object source, int type, int value) {
        started++;
        if(value == 1) Dialog.display();
        finished++;
      }
    }`;
  const jvm = new SlrrJvm({resolveImport:()=>({path:'Timer.java',source:timerSource})});
  let close!:()=>void, opened!:()=>void;
  const shown=new Promise<void>(resolve=>{opened=resolve;});
  // Like the original Dialog.display(), which blocks in Object.wait(): waiting yields the handler's turn.
  jvm.natives.registerAsync('demo.Dialog','display',[],({continuation})=>new Promise(resolve=>{
    continuation?.yield();
    close=()=>resolve(jv('void',undefined));opened();
  }));
  const errors:string[]=[];
  const gameTypes=new GameTypeNative(jvm,event=>{if(event.level==='error')errors.push(event.message);});
  try {
    await jvm.loadClass('demo.Handler');
    const handler=await jvm.constructAsync('demo.Handler',[]);
    jvm.natives.invoke('java.lang.GameType','createNativeInstance',handler,[]);
    jvm.natives.invoke('java.lang.GameType','setEventMask',handler,[jv('int',EVENT_TIME)]);
    jvm.natives.invoke('java.lang.GameType','addTimer',handler,[jv('float',0),jv('int',1)]);
    await Promise.race([shown,new Promise((_,reject)=>setTimeout(()=>reject(Error('Timer did not open dialog')),1000))]);
    assert.equal(jvm.get(handler,'finished').value,0);
    jvm.natives.invoke('java.lang.GameType','addTimer',handler,[jv('float',0),jv('int',2)]);
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(jvm.get(handler,'started').value,2);
    assert.equal(jvm.get(handler,'finished').value,1);
    close();await new Promise(resolve=>setTimeout(resolve,0));
    assert.equal(jvm.get(handler,'finished').value,2);
    assert.deepEqual(errors,[]);
  } finally { close?.();gameTypes.dispose(); }
});

test('cooperative input dispatch keeps delivering events while a Java dialog waits', async () => {
  const dialogSource = `package demo;
    class Pause { static native void waitForClick(); }
    class Handler {
      int started; int finished;
      void handleEvent(Object source, int type, int value) {
        started++;
        Pause.waitForClick();
        finished++;
      }
    }`;
  const jvm = new SlrrJvm({ resolveImport: ({ className }) => className.startsWith('demo.')
    ? { path: 'Dialog.java', source: dialogSource } : null });
  const pending: Array<() => void> = [];
  jvm.natives.registerAsync('demo.Pause', 'waitForClick', [], ({ continuation }) => new Promise(resolve => {
    continuation?.yield();
    pending.push(() => resolve(jv('void', undefined)));
  }));
  const errors: string[] = [];
  const gameTypes = new GameTypeNative(jvm, event => { if (event.level === 'error') errors.push(event.message); });
  await jvm.loadClass('demo.Handler');
  const handler = await jvm.constructAsync('demo.Handler', []);
  jvm.natives.invoke('java.lang.GameType', 'createNativeInstance', handler, []);
  jvm.natives.invoke('java.lang.GameType', 'setEventMask', handler, [jv('int', EVENT_TIME)]);
  gameTypes.queueIntEvent(handler, jv('GameRef', null), EVENT_TIME, 1);
  assert.equal(gameTypes.dispatchQueuedEventsCooperative(), 1);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(jvm.get(handler, 'started').value, 1);
  gameTypes.queueIntEvent(handler, jv('GameRef', null), EVENT_TIME, 2);
  assert.equal(gameTypes.dispatchQueuedEventsCooperative(), 1);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(errors, []);
  assert.equal(pending.length, 2);
  assert.equal(jvm.get(handler, 'finished').value, 0);
  for (const resume of pending) {
    resume();
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.equal(jvm.get(handler, 'finished').value, 2);
  assert.deepEqual(errors, []);
});

test('async event dispatch waits for async script-mod hooks, in queue order', async () => {
  const notificationSource = `package demo; class Listener {
    int calls; int last; String text;
    Listener() {}
    void onTrigger(Object source, int event, String value) { calls++; last = event; text = text + value; }
  }`;
  const jvm = new SlrrJvm({ resolveImport: ({ className }) => className === 'demo.Listener'
    ? { path: 'listener.java', source: notificationSource } : null });
  const gameTypes = new GameTypeNative(jvm, () => {});
  await jvm.loadClass('demo.Listener');
  const listener = jvm.construct('demo.Listener', []);
  const trigger = jv('GameRef', { className: 'demo.Trigger', fields: new Map() });
  for (const object of [listener, trigger])
    jvm.natives.invoke('java.lang.GameType', 'createNativeInstance', object, []);
  jvm.natives.invoke('java.lang.GameType', 'setEventMask', listener, [jv('int', 32)]);
  jvm.natives.invoke('java.lang.GameType', 'addNotification', listener, [trigger, jv('int', 32), jv('int', 0), jv('Object', null), jv('String', 'onTrigger')]);
  // The first event's hook waits longer than the second's; order must still hold.
  jvm.hooks.before('demo.Listener.onTrigger', async call => {
    await new Promise(resolve => setTimeout(resolve, call.args[2].value === 'a' ? 20 : 1));
    call.args[2] = jv('String', String(call.args[2].value).toUpperCase());
  });
  gameTypes.queueStringEvent(trigger, jv('GameRef', null), 32, jv('String', 'a'));
  gameTypes.queueStringEvent(trigger, jv('GameRef', null), 32, jv('String', 'b'));
  assert.equal(await gameTypes.dispatchQueuedEventsAsync(), 2);
  assert.equal(jvm.get(listener, 'text').value, 'AB');
  gameTypes.dispose();
});

test('cooperative handlers take turns, so a later event cannot change a vector mid-loop', async () => {
  const source = `package demo;
    class Host { static native void step(); }
    class Handler {
      int[] items = new int[3]; int count = 3; int seen; int missing; int removed;
      void handleEvent(Object source, int type, int value) {
        if(value == 1) {
          int i = count - 1;
          while(i >= 0) { Host.step(); if(i >= count) missing++; else seen++; i--; }
        } else { count--; removed++; }
      }
    }`;
  const jvm = new SlrrJvm({resolveImport:()=>({path:'Handler.java',source})});
  // A plain async native: it pauses the handler at an await but does not block it.
  jvm.natives.registerAsync('demo.Host','step',[],()=>new Promise(resolve=>setTimeout(()=>resolve(jv('void',undefined)),1)));
  const errors:string[]=[];
  const gameTypes=new GameTypeNative(jvm,event=>{if(event.level==='error')errors.push(event.message);});
  try {
    await jvm.loadClass('demo.Handler');
    const handler=await jvm.constructAsync('demo.Handler',[]);
    jvm.natives.invoke('java.lang.GameType','createNativeInstance',handler,[]);
    jvm.natives.invoke('java.lang.GameType','setEventMask',handler,[jv('int',EVENT_TIME)]);
    gameTypes.queueIntEvent(handler,jv('GameRef',null),EVENT_TIME,1);
    gameTypes.dispatchQueuedEventsCooperative();
    gameTypes.queueIntEvent(handler,jv('GameRef',null),EVENT_TIME,2);
    gameTypes.dispatchQueuedEventsCooperative();
    await new Promise(resolve=>setTimeout(resolve,50));
    assert.equal(jvm.get(handler,'seen').value,3);
    assert.equal(jvm.get(handler,'missing').value,0,'the removal waits for the loop to finish');
    assert.equal(jvm.get(handler,'removed').value,1);
    assert.deepEqual(errors,[]);
  } finally { gameTypes.dispose(); }
});
