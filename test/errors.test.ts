import assert from "node:assert/strict";
import { test } from "node:test";
import { EnQryptError, type EnQryptErrorCode } from "../src/index.ts";

test("each kind has its status, and only temporary ones are worth another try", () => {
  const kinds: [EnQryptErrorCode, number, boolean][] = [
    ["INVALID_SETTINGS", 400, false],
    ["INVALID_VALUE", 400, false],
    ["REFUSED", 400, false],
    ["NOT_READY", 403, false],
    ["UNAVAILABLE", 503, true],
    ["CANNOT_CONNECT", 0, true],
    ["INCOMPATIBLE", 501, false],
  ];
  for (const [code, statusCode, retryable] of kinds) {
    const error = new EnQryptError(code, "a message");
    assert.equal(error.statusCode, statusCode, code);
    assert.equal(error.isRetryable(), retryable, code);
    assert.notEqual(error.getUserMessage(), "");
  }
  const busy = new EnQryptError("UNAVAILABLE", "a message", { reason: "RATE_LIMITED" });
  assert.equal(busy.statusCode, 429);
  assert.match(busy.getUserMessage(), /Too many requests/);
});

test("it is an Error, and its JSON has no stack", () => {
  const error = new EnQryptError("NOT_READY", "frozen", { reason: "INSTANCE_FROZEN" });
  assert.ok(error instanceof Error);
  assert.equal(String(error), "EnQryptError: frozen");
  const { timestamp, ...rest } = JSON.parse(JSON.stringify(error)) as Record<string, unknown>;
  assert.equal(typeof timestamp, "string");
  assert.deepEqual(rest, {
    name: "EnQryptError",
    code: "NOT_READY",
    reason: "INSTANCE_FROZEN",
    statusCode: 403,
    message: "frozen",
  });
});
