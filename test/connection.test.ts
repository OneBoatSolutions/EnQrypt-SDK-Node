import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { afterEach, test } from "node:test";
import { promisify } from "node:util";
import type { EnQrypt } from "../src/client.ts";
import { EnQryptError } from "../src/errors.ts";
import type { EnQryptOptions } from "../src/settings.ts";
import { APP, clientAt, FakeEngine, INSTANCE, lp, OTHER_APP, placeOf, u32 } from "./fake-engine.ts";

const open: { close?: () => Promise<void>; stop?: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const it of open.splice(0)) {
    await it.close?.();
    await it.stop?.();
  }
});

async function start(change: Partial<FakeEngine> = {}): Promise<FakeEngine> {
  const engine = await Object.assign(new FakeEngine(), change).start();
  open.push(engine);
  return engine;
}

function client(options: EnQryptOptions, ...engines: FakeEngine[]): EnQrypt {
  const enq = clientAt(placeOf(...engines), options);
  open.unshift(enq);
  return enq;
}

const hasCode =
  (code: string, text = /./) =>
  (error: unknown): boolean =>
    error instanceof EnQryptError && error.code === code && text.test(error.message);

test("answers may come one byte at a time", async () => {
  const engine = await start({
    send: (socket, message) => {
      void (async () => {
        for (const byte of message) {
          socket.write(Uint8Array.of(byte));
          await new Promise(setImmediate);
        }
      })();
    },
  });
  const enq = client({}, engine);
  assert.equal(await enq.decrypt(await enq.encrypt("in pieces")), "in pieces");
});

test("a late answer is never given to another call", async () => {
  const engine = await start();
  const enq = client({ timeout: 100 }, engine);
  await enq.encrypt("warm up");
  let late: (() => void) | undefined;
  engine.answer = (request, socket) => {
    late = () => socket.write(lp(engine.work(request))); // the answer to "first", too late
    return undefined;
  };
  await assert.rejects(enq.encrypt("first"), hasCode("CANNOT_CONNECT", /within 100 ms/));
  engine.answer = (request) => {
    late?.();
    return engine.work(request);
  };
  for (const value of ["second", "third"]) {
    assert.equal(await enq.decrypt(await enq.encrypt(value)), value);
  }
  assert.equal(engine.connections, 2, "the connection that was too slow is not used again");
});

test("the time limit is for each request, not for a whole list", async () => {
  const engine = await start({
    send: (socket, message) => setTimeout(() => socket.write(message), 60),
  });
  const enq = client({ timeout: 600 }, engine);
  const values = Array.from({ length: 12_000 }, (_, i) => i); // 12 requests, 720 ms or more
  assert.equal((await enq.encryptMany(values)).length, 12_000);
});

test("the caller can stop a call", async () => {
  const engine = await start({ answer: () => undefined });
  const enq = client({}, engine);
  const stop = new AbortController();
  const calls = Array.from({ length: 6 }, () => enq.encrypt("a", { abortSignal: stop.signal }));
  setTimeout(() => {
    stop.abort();
  }, 50);
  for (const result of await Promise.allSettled(calls)) {
    assert.ok(result.status === "rejected" && (result.reason as Error).name === "AbortError");
  }
  await assert.rejects(
    enq.encrypt("a", { abortSignal: AbortSignal.abort("why") }),
    (reason) => reason === "why",
  );
  engine.answer = (request) => engine.work(request);
  assert.ok(await enq.encrypt("b"), "the places of the stopped calls are free again");
});

test("at most 4 connections, however many calls", async () => {
  const engine = await start({
    send: (socket, message) => setTimeout(() => socket.write(message), 1),
  });
  const enq = client({}, engine);
  const values = Array.from({ length: 1001 }, (_, i) => i); // too long to be joined
  const lists = await Promise.all(Array.from({ length: 12 }, () => enq.encryptMany(values)));
  for (const stored of lists) {
    assert.deepEqual(await enq.decryptMany(stored), values);
  }
  assert.equal(engine.connections, 4);
});

test("too many waiting calls are refused, and the others still work", async () => {
  const engine = await start();
  const enq = client({ timeout: 30_000 }, engine);
  const calls = Array.from({ length: 10_010 }, () => enq.encrypt(1));
  const results = await Promise.allSettled(calls);
  const failed = results.filter((r) => r.status === "rejected");
  assert.equal(failed.length, 10);
  assert.equal(engine.operations().length, 10, "the others are sent together");
  assert.ok(failed.every((r) => hasCode("UNAVAILABLE", /encryptMany/)(r.reason)));
});

test("also calls that can't be joined are refused if too many wait", async () => {
  const engine = await start({ answer: () => undefined });
  const enq = client({ timeout: 30_000 }, engine);
  const stop = new AbortController();
  const options = { exclude_patterns: ["a.*"], abortSignal: stop.signal };
  const calls = Array.from({ length: 10_010 }, () => enq.deepEncrypt({}, options));
  await assert.rejects(Promise.race(calls), hasCode("UNAVAILABLE", /waiting/));
  stop.abort();
  const results = await Promise.allSettled(calls);
  const refused = results.filter(
    (r) => r.status === "rejected" && hasCode("UNAVAILABLE")(r.reason),
  );
  assert.equal(refused.length, 6, "4 are running and 10,000 are waiting");
});

test("after a restart the next call works, on a new connection", async () => {
  const engine = await start();
  const enq = client({}, engine);
  await enq.encrypt("before");
  await engine.stop();
  await assert.rejects(enq.encrypt("while stopped"), hasCode("CANNOT_CONNECT", /no running/));
  await engine.start();
  assert.ok(await enq.encrypt("after"));
});

test("a kept connection that turns out to be closed: once more, and only once", async () => {
  const engine = await start();
  const enq = client({}, engine);
  await enq.encrypt("warm up");
  let hangUps = 1;
  engine.answer = (request, socket) => {
    if (hangUps-- > 0) {
      socket.destroy();
      return undefined;
    }
    return engine.work(request);
  };
  assert.ok(await enq.encrypt("again"));
  assert.deepEqual(engine.operations(), [1, 1, 1]);
  hangUps = Infinity;
  await assert.rejects(enq.encrypt("never"), hasCode("CANNOT_CONNECT", /closed the connection/));
  assert.deepEqual(engine.operations(), [1, 1, 1, 1, 1]);
});

test("answers that break the format close the connection", async () => {
  const engine = await start();
  const enq = client({}, engine);
  const broken = [
    Buffer.concat([lp(Uint8Array.of(1)), Uint8Array.of(0)]), // more than one answer
    Buffer.concat([u32(16 * 1024 * 1024 + 1), Uint8Array.of(0)]), // longer than allowed
    lp(Uint8Array.of(77)),
  ];
  const usual = engine.answer;
  for (const [i, bytes] of broken.entries()) {
    engine.answer = (_, socket) => {
      socket.write(bytes);
      return undefined;
    };
    await assert.rejects(enq.encrypt("a"), hasCode("INCOMPATIBLE"));
    engine.answer = usual;
    assert.ok(await enq.encrypt("b"));
    assert.equal(engine.connections, i + 2);
  }
});

test("something said without being asked closes an idle connection", async () => {
  const engine = await start();
  const enq = client({}, engine);
  await enq.encrypt("a");
  for (const socket of engine.sockets) {
    socket.write(lp(Uint8Array.of(0)));
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(await enq.decrypt(await enq.encrypt("b")), "b");
  assert.equal(engine.connections, 2);
});

test("the engine is found by its IDs, and others are sent nothing but hello", async () => {
  const other = await start({ appId: OTHER_APP });
  const first = await start({ instanceId: "bbbbbbbb-0000-4000-8000-000000000002" });
  const second = await start();
  await client({}, other, first, second).encrypt("any instance");
  assert.deepEqual(
    [other, first, second].map((e) => e.operations().length),
    [0, 1, 0],
  );
  await client({ instanceId: INSTANCE }, other, first, second).encrypt("this one");
  assert.deepEqual(
    [other, first, second].map((e) => e.operations().length),
    [0, 1, 1],
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(other.sockets.size, 0, "the connections to other engines are closed");
});

test("if the engine moves to another name, it is found again", async () => {
  const [a, b] = [await start(), await start({ appId: OTHER_APP })];
  const enq = client({}, a, b);
  await enq.encrypt("on a");
  [a.appId, b.appId] = [OTHER_APP, APP];
  a.hangUp();
  await new Promise((resolve) => setTimeout(resolve, 50));
  await enq.encrypt("on b");
  assert.deepEqual([a.operations(), b.operations()], [[1], [1]]);
});

test("why no engine was found", async () => {
  const cases: [Partial<FakeEngine>, EnQryptOptions, string, RegExp][] = [
    [{ appId: OTHER_APP }, {}, "CANNOT_CONNECT", new RegExp(`no running engine.*app ${APP}$`)],
    [{ instanceId: "" }, { instanceId: INSTANCE }, "CANNOT_CONNECT", /instance bbbb/],
    [{ appId: OTHER_APP }, { instanceId: INSTANCE }, "CANNOT_CONNECT", /belongs to another app/],
    [{ hello: () => Uint8Array.of(1) }, {}, "INCOMPATIBLE", /update EnQrypt on this server/],
    [{ hello: () => Uint8Array.of(5) }, {}, "CANNOT_CONNECT", /didn't answer/],
  ];
  for (const [change, options, code, text] of cases) {
    const engine = await start(change);
    await assert.rejects(client(options, engine).encrypt("a"), hasCode(code, text));
    assert.deepEqual(engine.operations(), []);
  }
  await assert.rejects(client({}).encrypt("a"), hasCode("CANNOT_CONNECT", /no running engine/));
});

test("no protocol version in common", async () => {
  const ids = [lp("9.0.0"), lp(APP), lp(INSTANCE)];
  for (const version of [0, 9]) {
    const engine = await start({
      hello: () => Buffer.concat([Uint8Array.of(0, 0, version, 0), ...ids]),
    });
    await assert.rejects(
      client({}, engine).encrypt("a"),
      hasCode("INCOMPATIBLE", /speaks version 1 .*release 9\.0\.0/),
    );
    assert.deepEqual(engine.operations(), []);
  }
});

test("more at the end of hello than this SDK knows is ignored", async () => {
  const engine = await start();
  const usual = engine.hello;
  engine.hello = (request, socket) =>
    Buffer.concat([usual(request, socket) ?? Buffer.alloc(0), Buffer.from("more")]);
  assert.ok(await client({}, engine).encrypt("a"));
});

test("an engine that never says who it is doesn't hold up the others", async (t) => {
  const silent = await start({ hello: () => undefined });
  const right = await start();
  const enq = client({ timeout: 20_000 }, silent, right);
  const wait = setTimeout;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stored = enq.encrypt("a");
  while (silent.requests.length === 0 || right.requests.length === 0) {
    await new Promise(setImmediate);
  }
  await new Promise((resolve) => wait(resolve, 50)); // the right one's answer is read by now
  t.mock.timers.tick(5000);
  assert.ok(await stored);
});

test("the time limit also stops the search", async () => {
  const silent = await start({ hello: () => undefined });
  await assert.rejects(
    client({ timeout: 100 }, silent).encrypt("a"),
    hasCode("CANNOT_CONNECT", /within 100 ms/),
  );
});

test("an engine that can't be trusted is sent nothing, not even hello", async () => {
  const engine = await start();
  const place = {
    ...placeOf(engine),
    check: () => Promise.reject(new EnQryptError("CANNOT_CONNECT", "not trusted")),
  };
  const enq = clientAt(place);
  await assert.rejects(enq.encrypt("a"), hasCode("CANNOT_CONNECT", /^not trusted$/));
  assert.equal(engine.connections, 0);
});

test("an engine for another account says so", async () => {
  const engine = await start();
  const denied = Object.assign(new Error("denied"), { code: "EACCES" });
  const enq = clientAt({ ...placeOf(engine), check: () => Promise.reject(denied) });
  await assert.rejects(enq.encrypt("a"), hasCode("CANNOT_CONNECT", /account/));
});

test("a program with a client and no work left ends by itself", async () => {
  const engine = await start();
  const module = new URL("./fake-engine.ts", import.meta.url).href;
  const program = `
    import { clientAt } from ${JSON.stringify(module)};
    const place = {
      list: () => Promise.resolve(["a"]),
      address: () => ${JSON.stringify(engine.address)},
      check: () => Promise.resolve(),
    };
    const enq = clientAt(place, { timeout: 60000 });
    console.log(await enq.decrypt(await enq.encrypt("done")));
  `;
  const run = promisify(execFile)(
    process.execPath,
    ["--no-warnings", "--input-type=module", "--eval", program],
    { timeout: 10_000 },
  );
  assert.equal((await run).stdout.trim(), "done");
});
