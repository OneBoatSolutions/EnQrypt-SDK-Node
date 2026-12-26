import assert from "node:assert/strict";
import { afterEach, beforeEach, type TestContext, test } from "node:test";
import { EnQryptError, type EnQrypt, type MigrationProgress } from "../src/index.ts";
import { migrate } from "../src/migrate.ts";
import { clientAt, FakeEngine, placeOf } from "./fake-engine.ts";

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

const moment = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const busy = (): EnQryptError => new EnQryptError("UNAVAILABLE", "busy");
const quick = { delayBetweenBatches: 0 };

/** Lets time pass, a second at a time, until it is done. Gives the seconds that it took. */
async function seconds(t: TestContext, running: Promise<unknown>): Promise<number> {
  const state = { done: false };
  const end = running.finally(() => (state.done = true)).catch(() => undefined);
  let count = 0;
  for (; count < 100; count++) {
    for (let i = 0; i < 5; i++) {
      await moment();
    }
    if (state.done) {
      break;
    }
    t.mock.timers.tick(1000);
  }
  await end;
  return count;
}

test("documents there and back, in their order, with the results of the old SDK", async () => {
  const people = Array.from({ length: 25 }, (_, id) => ({
    id,
    name: `n${String(id)}`,
    at: new Date(id),
  }));
  const seen: MigrationProgress[] = [];
  const options = {
    ...quick,
    exclusionOptions: { exclude_fields: ["id"] },
    onProgress: (progress: MigrationProgress) => seen.push(progress),
  };
  const there = await enq.migrateEncrypt(people, options);
  assert.deepEqual(there.summary, {
    total: 25,
    processed: 25,
    successful: 25,
    failed: 0,
    percentage: 100,
  });
  assert.equal(seen.length, 25);
  assert.deepEqual(seen[9], {
    total: 25,
    processed: 10,
    successful: 10,
    failed: 0,
    percentage: 40,
  });
  assert.equal(there.successful[3]?.meta.encryptionMetadata.operation, "deep_encrypt");
  assert.deepEqual(engine.operations(), [5, 5, 5], "each batch is one request");
  const stored = there.successful.map(({ encrypted }) => encrypted as object);
  const back = await enq.migrateDecrypt(stored, options);
  assert.deepEqual(
    back.successful.map(({ data }) => data as unknown),
    people,
  );
});

test("one that fails doesn't stop the others, and isn't tried again in vain", async () => {
  const errors: unknown[] = [];
  const items = [{ a: 1 }, { a: NaN }, { a: 3 }, { a: new Map() }];
  const result = await enq.migrateEncrypt(items, {
    ...quick,
    batchSize: 2,
    onError: (error, item) => {
      errors.push(error.code, item);
      throw new Error("a mistake in the callback");
    },
    onProgress: () => {
      throw new Error("another one");
    },
  });
  assert.equal(result.successful.length, 2);
  assert.deepEqual(
    result.failed.map(({ item, error }) => [item, error.code]),
    [
      [items[1], "INVALID_VALUE"],
      [items[3], "INVALID_VALUE"],
    ],
  );
  assert.deepEqual(errors, ["INVALID_VALUE", items[1], "INVALID_VALUE", items[3]]);
  assert.deepEqual([result.summary.failed, result.summary.percentage], [2, 100]);
});

test("a mistake in the program itself is thrown, not listed", async () => {
  const strange = {
    toJSON: () => {
      throw new TypeError("strange");
    },
  };
  await assert.rejects(enq.migrateEncrypt([strange], quick), TypeError);
});

test("nothing to do, and wrong options", async () => {
  const empty = await enq.migrateEncrypt([]);
  assert.deepEqual(empty, {
    successful: [],
    failed: [],
    summary: { total: 0, processed: 0, successful: 0, failed: 0, percentage: 100 },
  });
  const wrong = (options: object): Promise<unknown> => enq.migrateEncrypt([], options);
  const isWrong = (error: unknown): boolean =>
    error instanceof EnQryptError && error.code === "INVALID_SETTINGS";
  await assert.rejects(wrong({ batchsize: 1 }), isWrong);
  await assert.rejects(wrong({ batchSize: "1" }), isWrong);
  await assert.rejects(wrong({ maxRetries: NaN }), isWrong);
  await assert.rejects(enq.migrateDecrypt("text" as never), /as an array/);
});

test("only problems that may pass are tried again, and it waits longer each time", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(Math, "random", () => 0);
  let calls = 0;
  const twice = migrate([1], {}, () =>
    ++calls < 3 ? Promise.reject(busy()) : Promise.resolve("ok"),
  );
  assert.equal(await seconds(t, twice), 1 + 2);
  assert.deepEqual((await twice).successful, ["ok"]);

  calls = 0;
  const always = migrate([1], { maxRetries: 2 }, () => (calls++, Promise.reject(busy())));
  assert.equal(await seconds(t, always), 1);
  assert.equal((await always).failed[0]?.error.code, "UNAVAILABLE");
  assert.equal(calls, 2);
});

test("batches are limited, with a rest between them", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let running = 0;
  let most = 0;
  const work = async (): Promise<void> => {
    most = Math.max(most, ++running);
    await moment();
    running--;
  };
  const items = Array.from({ length: 250 }, (_, i) => i);
  assert.equal(await seconds(t, migrate(items, {}, work)), 24);
  assert.equal(most, 10);
  assert.equal(await seconds(t, migrate(items, { batchSize: 1000 }, work)), 2);
  assert.equal(most, 100, "never more, as in the old SDK");
});

test("the caller can stop it, and a closed client does", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stop = new AbortController();
  const resting = migrate([1, 2], { batchSize: 1, abortSignal: stop.signal }, () =>
    Promise.resolve(1),
  );
  await moment();
  stop.abort("enough");
  await assert.rejects(resting, (reason) => reason === "enough");
  await assert.rejects(
    enq.migrateEncrypt([{ a: 1 }], { abortSignal: stop.signal }),
    (reason) => reason === "enough",
  );
  await enq.close();
  await assert.rejects(enq.migrateEncrypt([{ a: 1 }]), /this client was closed/);
});
