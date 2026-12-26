import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import * as fc from "fast-check";
import type { EnQrypt } from "../src/client.ts";
import { type EnQryptErrorCode, EnQryptError } from "../src/errors.ts";
import { Joiner } from "../src/joiner.ts";
import { APP, clientAt, FakeEngine, lp, placeOf } from "./fake-engine.ts";

const moment = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const never = { signal: new AbortController().signal, restart: (): void => undefined };

/** A joiner whose requests are answered by hand. */
function byHand(): {
  joiner: Joiner<string, string>;
  sent: { items: string[]; signal: AbortSignal; ok: () => void; fail: (error: Error) => void }[];
} {
  const sent: ReturnType<typeof byHand>["sent"] = [];
  const joiner = new Joiner<string, string>(
    (items, { signal }) =>
      new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => {
          reject(signal.reason as Error);
        });
        const ok = (): void => {
          resolve(items.map((item) => `answer to ${item}`));
        };
        sent.push({ items, signal, ok, fail: reject });
      }),
  );
  return { joiner, sent };
}

const add = (
  joiner: Joiner<string, string>,
  items: string[],
  { key = "", bytes = 1, signal = never.signal } = {},
): Promise<string[]> =>
  joiner.add(key, items, { values: items.length, bytes }, { signal, restart: never.restart });

test("calls of the same moment go together, and those made meanwhile go next", async () => {
  const { joiner, sent } = byHand();
  const first = Promise.all([add(joiner, ["a"]), add(joiner, ["b", "c"]), add(joiner, [])]);
  await moment();
  const second = Promise.all([add(joiner, ["d"]), add(joiner, ["e"])]);
  await moment();
  assert.deepEqual(
    sent.map((s) => s.items),
    [["a", "b", "c"]],
    "one at a time",
  );
  sent[0]?.ok();
  assert.deepEqual(await first, [["answer to a"], ["answer to b", "answer to c"], []]);
  await moment();
  sent[1]?.ok();
  assert.deepEqual(await second, [["answer to d"], ["answer to e"]]);
  const third = add(joiner, ["f"]);
  await moment();
  sent[2]?.ok();
  assert.deepEqual(await third, ["answer to f"]);
});

test("only calls with the same key are joined, and other keys don't wait", async () => {
  const { joiner, sent } = byHand();
  const calls = ["x", "y", "x"].map((key, i) => add(joiner, [String(i)], { key }));
  await moment();
  assert.deepEqual(
    sent.map((s) => s.items),
    [["0", "2"], ["1"]],
  );
  sent.forEach((s) => {
    s.ok();
  });
  assert.deepEqual(await Promise.all(calls), [["answer to 0"], ["answer to 1"], ["answer to 2"]]);
});

test("a request holds 1000 values and 1 MB at most, and a larger call goes alone", async () => {
  const { joiner, sent } = byHand();
  const many = (count: number): string[] => Array.from({ length: count }, () => "v");
  void add(joiner, many(600));
  void add(joiner, many(400));
  void add(joiner, many(1));
  void add(joiner, ["large"], { bytes: 1024 * 1024 });
  void add(joiner, ["small"]);
  void add(joiner, many(1001));
  void add(joiner, ["very large"], { bytes: 1024 * 1024 + 1 });
  const counts: number[] = [];
  for (let i = 0; i < 6; i++) {
    await moment();
    counts.push(sent[i]?.items.length ?? 0);
    sent[i]?.ok();
  }
  assert.deepEqual(counts, [1001, 1, 1000, 1, 1, 1]);
});

test("a call that is stopped leaves, and the others get their own answers", async () => {
  const { joiner, sent } = byHand();
  const [one, two, three] = [new AbortController(), new AbortController(), new AbortController()];
  const running = add(joiner, ["running"], { signal: one.signal });
  const stays = add(joiner, ["stays"]);
  await moment();
  const waiting = add(joiner, ["waiting"], { signal: two.signal });
  const next = add(joiner, ["next"], { signal: three.signal });
  one.abort(new Error("one"));
  two.abort(new Error("two"));
  await assert.rejects(running, /one/);
  await assert.rejects(waiting, /two/);
  assert.equal(sent[0]?.signal.aborted, false, "somebody still wants the answer");
  sent[0].ok();
  assert.deepEqual(await stays, ["answer to stays"]);
  await moment();
  const [, request] = sent;
  assert.deepEqual(request?.items, ["next"]);
  assert.ok(request);
  three.abort(new Error("three"));
  await assert.rejects(next, /three/);
  assert.equal(request.signal.aborted, true, "nobody wants the answer any more");
  await assert.rejects(add(joiner, ["late"], { signal: AbortSignal.abort("why") }), (reason) => {
    return reason === "why";
  });
  const after = add(joiner, ["after"]);
  await moment();
  sent[2]?.ok();
  assert.deepEqual(await after, ["answer to after"]);
});

test("one call that is refused doesn't fail the others", async () => {
  const requests: string[][] = [];
  const stop = new AbortController();
  const joiner = new Joiner<string, string>(async (items) => {
    requests.push(items);
    await moment();
    if (items.includes("bad")) {
      stop.abort(new Error("stopped"));
      throw new EnQryptError("REFUSED", "no");
    }
    return items;
  });
  const calls = [
    add(joiner, ["a"]),
    add(joiner, ["bad"]),
    add(joiner, ["gone"], { signal: stop.signal }),
    add(joiner, ["b"]),
  ];
  const results = await Promise.allSettled(calls);
  assert.deepEqual(
    results.map((r) => (r.status === "fulfilled" ? r.value : (r.reason as Error).message)),
    [["a"], "no", "stopped", ["b"]],
  );
  assert.deepEqual(requests, [["a", "bad", "gone", "b"], ["a"], ["bad"], ["b"]]);
});

test("every other error goes to all, each with a copy of its own", async () => {
  const codes: EnQryptErrorCode[] = ["NOT_READY", "UNAVAILABLE", "CANNOT_CONNECT"];
  for (const code of codes) {
    const { joiner, sent } = byHand();
    const calls = Promise.allSettled([add(joiner, ["a"]), add(joiner, ["b"])]);
    await moment();
    const cause = new Error("cause");
    sent[0]?.fail(new EnQryptError(code, "text", { reason: "RATE_LIMITED", cause }));
    const errors = (await calls).map((r) => (r.status === "rejected" ? (r.reason as unknown) : 0));
    for (const error of errors) {
      assert.ok(error instanceof EnQryptError);
      assert.deepEqual([error.code, error.reason, error.cause], [code, "RATE_LIMITED", cause]);
    }
    assert.notEqual(errors[0], errors[1]);
    assert.equal(sent.length, 1);
  }
  const { joiner, sent } = byHand();
  const call = add(joiner, ["a"]);
  await moment();
  sent[0]?.fail(new TypeError("strange"));
  await assert.rejects(call, TypeError);
});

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

test("100 calls at once are one request of each kind", async () => {
  const values = Array.from({ length: 100 }, (_, i) => `value ${String(i)}`);
  const stored = await Promise.all(values.map((value) => enq.encrypt(value)));
  assert.deepEqual(await Promise.all(stored.map((text) => enq.decrypt(text))), values);
  assert.deepEqual(engine.operations(), [1, 2]);
});

test("one bad value among joined calls is only its own call's error", async () => {
  const good = await enq.encrypt("good");
  const calls = [good, `EQ:1:${APP}:!`, good].map((text) => enq.decrypt(text));
  calls.push(enq.decryptMany([good, `EQ:1:${APP}:?`]).then(String));
  const results = await Promise.allSettled(calls);
  assert.deepEqual(
    results.map((r) => (r.status === "fulfilled" ? r.value : (r.reason as Error).message)),
    [
      "good",
      "the value can't be decrypted: it was changed, or it isn't this app's",
      "good",
      "the value at position 1: the value can't be decrypted: it was changed, or it isn't this app's",
    ],
  );
  assert.deepEqual(engine.operations(), [1, 2]);
});

test("a late answer to joined calls never reaches the calls after them", async () => {
  const quick = clientAt(placeOf(engine), { timeout: 100 });
  await quick.encrypt("warm up");
  let late: (() => void) | undefined;
  engine.answer = (request, socket) => {
    late = () => socket.write(lp(engine.work(request)));
    return undefined;
  };
  const first = await Promise.allSettled(["a", "b", "c"].map((value) => quick.encrypt(value)));
  assert.ok(first.every((r) => r.status === "rejected"));
  engine.answer = (request) => {
    late?.();
    return engine.work(request);
  };
  const values = ["d", "e", "f"];
  const stored = await Promise.all(values.map((value) => quick.encrypt(value)));
  assert.deepEqual(await Promise.all(stored.map((text) => quick.decrypt(text))), values);
  assert.equal(engine.connections, 2);
  await quick.close();
});

test("whatever is called at the same time, each call gets its own answer", async () => {
  const call = fc.oneof(
    fc.record({ kind: fc.constant("one" as const), value: fc.string() }),
    fc.record({ kind: fc.constant("many" as const), value: fc.array(fc.string()) }),
    fc.record({
      kind: fc.constant("document" as const),
      value: fc.oneof(
        fc.array(fc.string()),
        fc.dictionary(fc.string(), fc.string(), { noNullPrototype: true }),
      ),
      exclude: fc.constantFrom([], ["a"], ["[0]"]),
    }),
  );
  const wait = fc.nat({ max: 3 });
  await fc.assert(
    fc.property(fc.array(fc.tuple(call, wait, fc.boolean()), { maxLength: 30 }), async (all) => {
      await Promise.all(
        all.map(async ([it, turns, stopped]) => {
          for (let i = 0; i < turns; i++) {
            await moment();
          }
          const stop = new AbortController();
          const options = { abortSignal: stop.signal };
          if (stopped) {
            setImmediate(() => {
              stop.abort("stopped");
            });
          }
          try {
            if (it.kind === "one") {
              assert.equal(await enq.decrypt(await enq.encrypt(it.value, options)), it.value);
            } else if (it.kind === "many") {
              const stored = await enq.encryptMany(it.value, options);
              assert.deepEqual(await enq.decryptMany(stored), it.value);
            } else {
              const rules = { exclude_fields: it.exclude };
              const { encrypted } = await enq.deepEncrypt<object>(it.value, {
                ...rules,
                ...options,
              });
              const { data } = await enq.deepDecrypt<object>(encrypted, rules);
              assert.deepEqual(data, it.value);
            }
          } catch (reason) {
            assert.ok(stopped && reason === "stopped", String(reason));
          }
        }),
      );
    }),
    { numRuns: 150 },
  );
});
