import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { Channel } from "../src/connection/channel.ts";
import { loadNative, openPipe, serviceAccount } from "../src/connection/pipe.ts";
import { systemPlace } from "../src/connection/place.ts";
import { EnQryptError } from "../src/errors.ts";
import { FakeEngine } from "./fake-engine.ts";

// Not just any `whoami`: Git for Windows brings another one.
const WHOAMI = `${process.env["SystemRoot"] ?? ""}\\System32\\whoami.exe`;
const onlyWindows = { skip: process.platform !== "win32" && "only on Windows" };
const { signal } = new AbortController();
const isUntrusted = (error: unknown): boolean =>
  error instanceof EnQryptError && /can't be trusted.*Nothing was sent/.test(error.message);

test("a service's account is known from its name", () => {
  // Every Windows has this one: https://learn.microsoft.com/windows-server/identity/ad-ds/manage/understand-security-identifiers
  const known = "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464";
  assert.equal(serviceAccount("TrustedInstaller"), known);
  assert.equal(serviceAccount("trustedinstaller"), known);
});

test("what Windows says about a pipe that didn't open", async () => {
  const answers = (...results: (number | undefined)[]) => {
    return () => results.shift();
  };
  const open = (...results: (number | undefined)[]): Promise<unknown> =>
    openPipe("pipe", "owner", signal, answers(...results));
  await assert.rejects(open(-2), { code: "ENOENT" });
  await assert.rejects(open(-5), { code: "EACCES" });
  await assert.rejects(open(-1), { code: "EIO" });
  await assert.rejects(open(undefined), { code: "EIO" });
  await assert.rejects(open(-0x10000), isUntrusted);
  await assert.rejects(open(-231, -231, -2), { code: "ENOENT" }, "it waits while all are busy");

  const stop = new AbortController();
  const waiting = openPipe("pipe", "owner", stop.signal, () => -231);
  stop.abort("enough");
  await assert.rejects(waiting, (reason) => reason === "enough");
});

test("without the native part nothing is opened", () => {
  assert.throws(
    () => loadNative("pipe-other-cpu.node"),
    (error) =>
      error instanceof EnQryptError && error.code === "INCOMPATIBLE" && !error.isRetryable(),
  );
});

test(
  "a pipe that the right account made works, and any other is sent nothing",
  onlyWindows,
  async () => {
    const engine = await new FakeEngine().start();
    try {
      // An administrator's pipes belong to the group of administrators.
      const me = /S-1-5-[\d-]+/.exec(execFileSync(WHOAMI, ["/user"], { encoding: "utf8" }))?.[0];
      const sockets = await Promise.allSettled(
        [me ?? "", "S-1-5-32-544"].map((owner) => openPipe(engine.address, owner, signal)),
      );
      const good = sockets.flatMap((one) => (one.status === "fulfilled" ? [one.value] : []));
      const bad = sockets.flatMap((one) =>
        one.status === "rejected" ? [one.reason as unknown] : [],
      );
      assert.deepEqual([good.length, bad.length], [1, 1]);
      assert.ok(isUntrusted(bad[0]));
      const channel = Channel.on(good[0] ?? assert.fail());
      const large = Buffer.alloc(3_000_000, "x");
      engine.answer = (request) => request;
      for (const body of [Buffer.from([1]), large, Buffer.from([2])]) {
        assert.ok(Buffer.from(await channel.request(body, signal)).equals(body));
      }
      channel.close();
      assert.equal(engine.requests.length, 3);
      await assert.rejects(openPipe(engine.address, serviceAccount("any"), signal), isUntrusted);
      assert.equal(engine.requests.length, 3);
    } finally {
      await engine.stop();
    }
  },
);

test("a program that takes a stopped engine's name is sent nothing", onlyWindows, async () => {
  const name = `t${String(process.pid)}`;
  const address = `\\\\.\\pipe\\enqrypt-engine-${name}`;
  const impostor = await Object.assign(new FakeEngine(), { address }).start();
  let bytes = 0;
  impostor.send = () => assert.fail("it was asked something");
  try {
    assert.ok((await systemPlace.list()).includes(name));
    await assert.rejects(systemPlace.connect(name, signal), isUntrusted);
    for (const socket of impostor.sockets) {
      bytes += socket.bytesRead;
    }
    assert.deepEqual([bytes, impostor.requests.length], [0, 0]);
  } finally {
    await impostor.stop();
  }
});
