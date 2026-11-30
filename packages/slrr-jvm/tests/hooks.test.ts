import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SlrrJvm, jv } from 'slrr-jvm';

const source = `package game; import game.Bank;
  class Player {
    int money = 100;
    int addMoney(int amount) { money += amount; return money; }
    int addMoney(int amount, String reason) { return addMoney(amount); }
    String greet(String name) { return "hi " + name; }
    static int limit() { return 5; }
    int deposit(int amount) { return Bank.store(amount); }
  }
  class Pro extends Player { int addMoney(int amount) { money += amount * 2; return money; } }
  class Rookie extends Player {}`;

async function runtime() {
  const jvm = new SlrrJvm({ resolveImport: ({ className }) => className.startsWith('game.') && className !== 'game.Bank' ? { path: 'Player.java', source } : null });
  jvm.natives.register('game.Bank', 'store', ['int'], ({ args }) => jv('int', Number(args[0].value) * 10));
  await jvm.loadClass('game.Player'); await jvm.loadClass('game.Pro'); await jvm.loadClass('game.Rookie');
  return jvm;
}

test('replace swaps a source method; unhooking restores it', async () => {
  const jvm = await runtime(), player = jvm.construct('game.Player', []);
  const off = jvm.hooks.replace('game.Player.greet', call => call.value(`hello, ${call.args[0].value}`));
  assert.equal(jvm.invoke(player, 'greet', [jv('String', 'Ann')]).value, 'hello, Ann');
  off();
  assert.equal(jvm.invoke(player, 'greet', [jv('String', 'Ann')]).value, 'hi Ann');
});

test('before edits arguments, after edits the result, around can call the original twice', async () => {
  const jvm = await runtime(), player = jvm.construct('game.Player', []);
  jvm.hooks.before('game.Player.addMoney(int)', call => { call.args[0] = jv('int', Number(call.args[0].value) + 1); });
  jvm.hooks.after('game.Player.addMoney(int)', (_call, result) => jv('int', Number(result.value) * 1000));
  assert.equal(jvm.invoke(player, 'addMoney', [jv('int', 9)]).value, 110_000);
  jvm.hooks.clear();
  jvm.hooks.around('game.Player.addMoney(int)', call => { call.proceed(); return call.proceed(); });
  assert.equal(jvm.invoke(player, 'addMoney', [jv('int', 5)]).value, 120, 'state 110 + 5 + 5');
});

test('a before hook that returns a value skips the method', async () => {
  const jvm = await runtime(), player = jvm.construct('game.Player', []);
  jvm.hooks.before('game.Player.addMoney', call => call.value(-1));
  assert.equal(jvm.invoke(player, 'addMoney', [jv('int', 5)]).value, -1);
  assert.equal(jvm.get(player, 'money').value, 100);
});

test('a parameter list picks one overload; calls made from Java source are hooked too', async () => {
  const jvm = await runtime(), player = jvm.construct('game.Player', []);
  const seen: string[] = [];
  jvm.hooks.before('game.Player.addMoney(int,String)', call => { seen.push(`2:${call.args[1].value}`); });
  jvm.hooks.before('game.Player.addMoney(int)', call => { seen.push(`1:${call.args[0].value}`); });
  jvm.invoke(player, 'addMoney', [jv('int', 3), jv('String', 'race')]);
  assert.deepEqual(seen, ['2:race', '1:3']);
});

test('a hook follows the declaring class: inherited calls are hooked, overrides are not', async () => {
  const jvm = await runtime(), receivers: string[] = [];
  jvm.hooks.after('game.Player.addMoney(int)', call => { receivers.push(call.receiverClass); });
  jvm.invoke(jvm.construct('game.Rookie', []), 'addMoney', [jv('int', 1)]);
  assert.equal(jvm.invoke(jvm.construct('game.Pro', []), 'addMoney', [jv('int', 1)]).value, 102, 'Pro keeps its override');
  assert.deepEqual(receivers, ['game.Rookie']);
});

test('static methods and natives can be hooked; a hook result takes the declared primitive type', async () => {
  const jvm = await runtime(), player = jvm.construct('game.Player', []);
  jvm.hooks.replace('game.Player.limit', () => jv('float', 7.9));
  assert.deepEqual(jvm.invoke(jv('class', 'game.Player'), 'limit'), jv('int', 7));
  jvm.hooks.around('game.Bank.store(int)', call => {
    assert.deepEqual(call.parameters, ['int']); assert.equal(call.result, undefined);
    return jv('int', Number((call.proceed() as ReturnType<typeof jv>).value) + 1);
  });
  assert.equal(jvm.invoke(player, 'deposit', [jv('int', 4)]).value, 41);
});

test('later hooks run outside earlier ones', async () => {
  const jvm = await runtime(), player = jvm.construct('game.Player', []), order: string[] = [];
  jvm.hooks.around('game.Player.greet', call => { order.push('inner'); return call.proceed(); });
  jvm.hooks.around('game.Player.greet', call => { order.push('outer'); return call.proceed(); });
  jvm.invoke(player, 'greet', [jv('String', 'x')]);
  assert.deepEqual(order, ['outer', 'inner']);
});

test('async hooks run on the async path and are refused on the sync path', async () => {
  const jvm = await runtime(), player = await jvm.constructAsync('game.Player', []);
  jvm.hooks.replace('game.Player.greet', async call => {
    await new Promise(resolve => setTimeout(resolve, 1));
    const original = await call.proceed();
    return call.value(String(original.value).toUpperCase());
  });
  assert.equal((await jvm.invokeAsync(player, 'greet', [jv('String', 'bo')])).value, 'HI BO');
  assert.throws(() => jvm.invoke(player, 'greet', [jv('String', 'bo')]), /returned a Promise in a synchronous call/);
});

test('invalid targets are rejected', () => {
  const jvm = new SlrrJvm({ resolveImport: () => null });
  assert.throws(() => jvm.hooks.replace('noDot', () => undefined), /Invalid Java hook target/);
});

test('on listeners never delay Java, even async ones in a synchronous call; their errors go to onError', async () => {
  const jvm = await runtime(), player = jvm.construct('game.Player', []);
  const seen: number[] = [], errors: string[] = [];
  jvm.hooks.onError = error => errors.push(String((error as Error).message));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  jvm.hooks.on('game.Player.addMoney(int)', async (_call, result) => { await gate; seen.push(Number(result.value)); });
  jvm.hooks.on('game.Player.addMoney(int)', () => { throw new Error('listener broke'); });
  assert.equal(jvm.invoke(player, 'addMoney', [jv('int', 5)]).value, 105, 'sync call returns before the listener finishes');
  assert.equal((await jvm.invokeAsync(player, 'addMoney', [jv('int', 5)])).value, 110);
  assert.deepEqual(seen, []);
  release(); await gate; await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(seen, [105, 110]);
  assert.deepEqual(errors, ['listener broke', 'listener broke']);
});

test('next resolves on the next matching call and unhooks itself', async () => {
  const jvm = await runtime(), player = jvm.construct('game.Player', []);
  const big = jvm.hooks.next('game.Player.addMoney(int)', call => Number(call.args[0].value) > 10);
  jvm.invoke(player, 'addMoney', [jv('int', 1)]);
  jvm.invoke(player, 'addMoney', [jv('int', 50)]);
  const { call, result } = await big;
  assert.equal(call.args[0].value, 50); assert.equal(result.value, 151);
  assert.equal(jvm.hooks.has('game.Player', 'addMoney'), false);
});
