import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkSocket, type File, isTrusted } from "../src/connection/check.ts";
import { namesIn, systemPlace } from "../src/connection/place.ts";

const ME = 1000;
const ENGINE = 995;

function file(kind: "folder" | "socket" | "link", uid: number, mode: number): File {
  return {
    uid,
    mode,
    isDirectory: () => kind === "folder",
    isSocket: () => kind === "socket",
  };
}

/** As `enqrypt start` makes them. */
const good = {
  root: file("folder", 0, 0o755),
  list: file("folder", 0, 0o755),
  own: file("folder", ENGINE, 0o750),
  end: file("socket", ENGINE, 0o660),
};

test("what EnQrypt makes is trusted", () => {
  assert.ok(isTrusted(good, ME));
  assert.ok(isTrusted(good, undefined));
});

test("anything that another account could have made is not", () => {
  const bad: [string, Partial<typeof good>][] = [
    ["the top folder is another's", { root: file("folder", ME, 0o755) }],
    ["the top folder is open to all", { root: file("folder", 0, 0o777) }],
    ["the top folder is open to a group", { root: file("folder", 0, 0o775) }],
    ["the top folder is a link", { root: file("link", 0, 0o755) }],
    ["the list is another's", { list: file("folder", ENGINE, 0o755) }],
    ["the list is open to all", { list: file("folder", 0, 0o1777) }],
    ["the instance's folder is ours", { own: file("folder", ME, 0o750) }],
    ["the instance's folder is open to the group", { own: file("folder", ENGINE, 0o770) }],
    ["the instance's folder is open to all", { own: file("folder", ENGINE, 0o752) }],
    ["the instance's folder is a link", { own: file("link", ENGINE, 0o750) }],
    ["the socket is ours", { end: file("socket", ME, 0o660) }],
    ["the socket is a third account's", { end: file("socket", 1234, 0o660) }],
    ["the socket is open to all", { end: file("socket", ENGINE, 0o666) }],
    ["the socket is a link", { end: file("link", ENGINE, 0o660) }],
  ];
  for (const [why, change] of bad) {
    assert.ok(!isTrusted({ ...good, ...change }, ME), why);
  }
});

test("real files: an ordinary folder is refused, a missing one is an error", async () => {
  const folder = await mkdtemp(join(tmpdir(), "enqrypt-check-"));
  try {
    await mkdir(join(folder, "billing"));
    await writeFile(join(folder, "billing", "socket"), "");
    await assert.rejects(checkSocket(join(folder, "billing", "socket")), /can't be trusted/);
    await assert.rejects(checkSocket(join(folder, "none", "socket")), { code: "ENOENT" });
  } finally {
    await rm(folder, { recursive: true });
  }
});

test("only names that an instance can have are looked at", async () => {
  const folder = await mkdtemp(join(tmpdir(), "enqrypt-names-"));
  try {
    for (const name of ["x-orders", "x-billing", "x--bad", "x-Bad", "x-12345678901234567", "y"]) {
      await mkdir(join(folder, name));
    }
    assert.deepEqual(await namesIn(folder, "x-"), ["billing", "orders"]);
    assert.deepEqual(await namesIn(join(folder, "none"), ""), []);
  } finally {
    await rm(folder, { recursive: true });
  }
});

test("where this system's engines listen", async () => {
  const windows = process.platform === "win32";
  assert.equal(
    systemPlace.address("billing"),
    windows ? "\\\\.\\pipe\\enqrypt-engine-billing" : "/run/enqrypt/apps/billing/socket",
  );
  assert.ok(Array.isArray(await systemPlace.list()));
  if (windows) {
    await systemPlace.check("billing");
  } else {
    await assert.rejects(systemPlace.check("not-there"));
  }
});
