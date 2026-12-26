import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { inspect } from "node:util";
import { decimal, EnQrypt, EnQryptError } from "../src/index.ts";
import { APP, clientAt, FakeEngine, OTHER_APP, placeOf } from "./fake-engine.ts";

let engine: FakeEngine;
let enq: EnQrypt;

beforeEach(async () => {
  engine = await new FakeEngine().start();
  enq = clientAt(placeOf(engine));
});

afterEach(async () => {
  await enq.close();
  await engine.stop();
});

const hasCode =
  (code: string, text = /./) =>
  (error: unknown): boolean =>
    error instanceof EnQryptError && error.code === code && text.test(error.message);

test("one value, there and back", async () => {
  const stored = await enq.encrypt("asha@example.com");
  assert.ok(stored.startsWith(`EQ:1:${APP}:`));
  assert.equal(await enq.decrypt(stored), "asha@example.com");
  assert.equal(engine.connections, 1, "the connection is kept");
});

test("lists keep their order, their types and their nulls", async () => {
  const values = ["a", null, 1, 0.5, true, new Date(0), Uint8Array.of(1), ""];
  const stored = await enq.encryptMany(values);
  assert.equal(stored[1], null);
  assert.deepStrictEqual(await enq.decryptMany(stored), values);
  const long = Array.from({ length: 2500 }, (_, i) => i);
  assert.deepStrictEqual(await enq.decryptMany(await enq.encryptMany(long)), long);
  assert.deepEqual(engine.operations(), [1, 2, 1, 1, 1, 2, 2, 2]);
});

test("null and empty lists don't need the engine", async () => {
  await engine.stop();
  assert.equal(await enq.encrypt(null), null);
  assert.equal(await enq.decrypt(null), null);
  assert.deepEqual(await enq.encryptMany([]), []);
  assert.deepEqual(await enq.decryptMany([null]), [null]);
});

test("exact decimals keep every digit", async () => {
  const stored = await enq.encrypt(decimal("12.50"));
  assert.equal(await enq.decrypt(stored), 12.5);
  const exact = clientAt(placeOf(engine), { exactNumbers: true });
  assert.equal(await exact.decrypt(stored), "12.50");
  const long = await enq.encrypt(decimal("0.12345678901234567890"));
  await assert.rejects(enq.decrypt(long), hasCode("INVALID_VALUE", /exactNumbers/));
  assert.equal(await exact.decrypt(long), "0.12345678901234567890");
  await exact.close();
  for (const bad of ["", "abc", "1,5", "01", ".5", "5.", "NaN", "0x1", " 1", 12.5]) {
    assert.throws(() => decimal(bad as string), hasCode("INVALID_VALUE"));
  }
  assert.equal(JSON.stringify([decimal("12.50")]), '["12.50"]');
  assert.doesNotMatch(inspect(decimal("12.50")), /12/);
});

test("a wrong value in a list names its position, and nothing is sent", async () => {
  await assert.rejects(enq.encryptMany(["a", NaN]), hasCode("INVALID_VALUE", /position 1: NaN/));
  await assert.rejects(enq.encrypt(undefined as never), hasCode("INVALID_VALUE", /^a value of/));
  const holes = new Array<string>(2);
  await assert.rejects(enq.encryptMany(holes), hasCode("INVALID_VALUE", /position 0/));
  await assert.rejects(enq.encryptMany("text" as never), hasCode("INVALID_VALUE", /array/));
  await assert.rejects(enq.decryptMany("text" as never), hasCode("INVALID_VALUE", /array/));
  assert.equal(engine.requests.length, 0);
});

test("what can't be decrypted: the first error, or each in its place", async () => {
  const good = await enq.encrypt("good");
  const changed = `EQ:1:${APP}:!`;
  const others = `EQ:1:${OTHER_APP}:abc`;
  const list = [good, null, changed, others, "plain", good];
  await assert.rejects(enq.decrypt(changed), hasCode("REFUSED", /^the value can't/));
  await assert.rejects(enq.decrypt(others), hasCode("REFUSED", /another app/));
  await assert.rejects(enq.decrypt("plain"), hasCode("INVALID_VALUE", /EQ:/));
  await assert.rejects(enq.decrypt(5 as never), hasCode("INVALID_VALUE", /EQ:/));
  await assert.rejects(enq.decryptMany(list), hasCode("REFUSED", /position 2/));
  const results = await enq.decryptMany(list, { returnErrors: true });
  assert.deepEqual(
    results.map((r) => (r instanceof EnQryptError ? r.code : r)),
    ["good", null, "REFUSED", "REFUSED", "INVALID_VALUE", "good"],
  );
  assert.ok(!engine.requests.some((r) => r.includes(OTHER_APP)), "never sent to the wrong app");
});

test("an error of the value itself is passed on", async () => {
  const strange = Object.assign(new Date(), {
    getTime: () => {
      throw new TypeError("strange");
    },
  });
  await assert.rejects(enq.encrypt(strange), TypeError);
});

test("a value that is too large names its position", async () => {
  const large = new Uint8Array(12_600_000);
  await assert.rejects(
    enq.encryptMany(["a", large]),
    hasCode("INVALID_VALUE", /position 1.*large/),
  );
});

test("a list with one value that the engine refuses to encrypt", async () => {
  engine.answer = () => Uint8Array.of(0, 1);
  await assert.rejects(enq.encrypt("a"), hasCode("REFUSED"));
});

test("status never rejects because of the engine", async () => {
  assert.deepEqual(await enq.status(), { ready: true });
  engine.answer = () => Uint8Array.of(2, 5);
  const frozen = await enq.status();
  assert.ok(!frozen.ready && frozen.error.reason === "INSTANCE_FROZEN");
  await assert.rejects(enq.encrypt("a"), hasCode("NOT_READY", /Unfreeze/));
  await engine.stop();
  const gone = await enq.status();
  assert.ok(!gone.ready && gone.error.code === "CANNOT_CONNECT");
  await enq.close();
  await assert.rejects(enq.status(), hasCode("CLOSED"));
});

test("close lets running calls finish, and refuses new ones", async () => {
  engine.send = (socket, message) => setTimeout(() => socket.write(message), 20);
  const running = Promise.all(Array.from({ length: 10 }, (_, i) => enq.encrypt(i)));
  const closed = Promise.all([enq.close(), enq.close()]);
  await assert.rejects(enq.encrypt("late"), hasCode("CLOSED"));
  await assert.rejects(enq.encrypt(null), hasCode("CLOSED"));
  assert.equal((await running).length, 10);
  await closed;
});

test("the settings can be read, and only the time limit changed", () => {
  assert.deepEqual(enq.getConfig(), {
    appId: APP,
    instanceId: undefined,
    timeout: 5000,
    exactNumbers: false,
  });
  enq.updateConfig({ timeout: 100 });
  enq.updateConfig({});
  assert.equal(enq.getConfig().timeout, 100);
  assert.throws(() => {
    enq.updateConfig({ appId: OTHER_APP } as never);
  }, hasCode("INVALID_SETTINGS"));
});

test("a misspelt option is an error", async () => {
  for (const call of [
    () => enq.encrypt("a", { abort: 1 } as never),
    () => enq.encryptMany([], { returnErrors: true } as never),
    () => enq.decrypt("a", { returnErrors: true } as never),
    () => enq.decryptMany([], { returnError: true } as never),
    () => enq.status({ x: 1 } as never),
  ]) {
    await assert.rejects(call, hasCode("INVALID_SETTINGS", /there is no option/));
  }
});

test("no error, printed client or JSON shows a value", async () => {
  const marker = "MARKER-7c1e";
  const seen: unknown[] = [];
  const collect = async (call: () => Promise<unknown>): Promise<void> => {
    try {
      await call();
      assert.fail("it should have failed");
    } catch (error) {
      seen.push(error);
    }
  };
  const stored = `EQ:1:${APP}:${marker}`;
  const answers = [[1], [2, 5], [3], [3, 14], [9], [0, 9], []];
  for (const answer of answers) {
    engine.answer = () => Uint8Array.from(answer);
    await collect(() => enq.encrypt(marker));
    await collect(() => enq.decrypt(stored));
  }
  engine.answer = (_, socket) => {
    socket.destroy();
    return undefined;
  };
  await collect(() => enq.encrypt(marker));
  await collect(() => enq.encrypt(`${marker}\uD800`));
  await collect(() => enq.encrypt({ marker } as never));
  await collect(() => enq.decrypt(marker));
  await collect(() => enq.decryptMany([`EQ:1:${OTHER_APP}:${marker}`]));
  await engine.stop();
  await collect(() => enq.encrypt(marker));
  assert.equal(seen.length, answers.length * 2 + 6);
  for (const thing of [...seen, enq]) {
    assert.ok(!inspect(thing, { depth: 9, showHidden: true }).includes(marker));
    assert.ok(!JSON.stringify(thing).includes(marker));
  }
});
