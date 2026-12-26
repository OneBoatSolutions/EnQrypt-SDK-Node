import assert from "node:assert/strict";
import { test } from "node:test";
import { adapterFor } from "../src/adapters/versions.ts";
import { Channel, HungUp } from "../src/connection/channel.ts";
import { EnQryptError } from "../src/errors.ts";
import { FakeEngine } from "./fake-engine.ts";

test("a call can be stopped while it connects", async () => {
  const engine = await new FakeEngine().start();
  const stop = new AbortController();
  const opening = Channel.open(engine.address, stop.signal);
  stop.abort();
  await assert.rejects(opening, { name: "AbortError" });
  await engine.stop();
});

test("a closed connection can't be used", async () => {
  const engine = await new FakeEngine().start();
  const { signal } = new AbortController();
  const channel = await Channel.open(engine.address, signal);
  channel.close();
  assert.ok(channel.closed);
  await assert.rejects(channel.request(Uint8Array.of(4), signal), HungUp);
  await engine.stop();
});

test("a protocol version that this SDK doesn't speak has no adapter", () => {
  assert.throws(() => adapterFor(2, () => Promise.reject(new Error())), EnQryptError);
});
