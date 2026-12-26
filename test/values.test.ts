import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import * as fc from "fast-check";
import { EnQryptError } from "../src/errors.ts";
import { type DecryptedValue, decodeValue, encodeValue, exactNumber } from "../src/values.ts";

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");
const bytes = (type: number, body: string | Uint8Array): Uint8Array =>
  Buffer.concat([Uint8Array.of(type), typeof body === "string" ? Buffer.from(body) : body]);
const failsWith =
  (code: string) =>
  (error: unknown): boolean =>
    error instanceof EnQryptError && error.code === code;

// From the protocol's documentation, recorded from the engine.
const EXAMPLES: [DecryptedValue, string][] = [
  ["asha@example.com", "0161736861406578616d706c652e636f6d"],
  [42, "02000000000000002a"],
  [0.1, "03302e31"],
  [true, "0401"],
  [new Date("2026-12-26T10:00:00.000Z"), "05323032362d31322d32365431303a30303a30302e3030305a"],
  [Uint8Array.of(0, 1, 255), "070001ff"],
];

test("the protocol's examples, both ways", () => {
  for (const [value, typed] of EXAMPLES) {
    assert.equal(hex(encodeValue(value)), typed);
    assert.deepStrictEqual(decodeValue(Buffer.from(typed, "hex"), false), value);
  }
});

test("empty and unusual values keep their type", () => {
  const values = [
    "",
    " ",
    "42",
    "true",
    "\uFEFFa byte order mark",
    "\0",
    0,
    -0,
    -1,
    false,
    1e21,
    5e-324,
    Number.MAX_VALUE,
    Number.MAX_SAFE_INTEGER,
    Number.MIN_SAFE_INTEGER,
    2 ** 53,
    new Uint8Array(),
    new Date(0),
    new Date("0000-01-01T00:00:00.000Z"),
    new Date("9999-12-31T23:59:59.999Z"),
  ];
  for (const value of values) {
    assert.deepStrictEqual(decodeValue(encodeValue(value), false), value);
  }
});

test("any value comes back the same, with its type", async () => {
  const value = fc.oneof(
    fc.string({ unit: "grapheme" }),
    fc.double({ noNaN: true, noDefaultInfinity: true }),
    fc.integer(),
    fc.maxSafeInteger(),
    fc.boolean(),
    fc.uint8Array(),
    fc.date({
      noInvalidDate: true,
      min: new Date("0000-01-01T00:00:00Z"),
      max: new Date("9999-12-31T23:59:59.999Z"),
    }),
  );
  await fc.assert(
    fc.property(value, (v) => {
      assert.deepStrictEqual(decodeValue(encodeValue(v), false), v);
    }),
    { numRuns: 2000 },
  );
});

test("exactNumbers gives every integer as a bigint and every decimal as text", async () => {
  await fc.assert(
    fc.property(fc.bigInt({ min: -(2n ** 63n), max: 2n ** 63n - 1n }), (v) => {
      assert.equal(decodeValue(encodeValue(v), true), v);
    }),
  );
  assert.equal(decodeValue(encodeValue(7), true), 7n);
  assert.equal(decodeValue(bytes(3, "12.500"), true), "12.500");
  assert.equal(decodeValue(encodeValue(0.1), true), "0.1");
  assert.equal(decodeValue(encodeValue("text"), true), "text");
});

test("a small bigint comes back as a number, a large one is an error", () => {
  assert.equal(decodeValue(encodeValue(7n), false), 7);
  for (const large of [2n ** 53n, -(2n ** 53n), 2n ** 53n + 1n, 2n ** 63n - 1n]) {
    assert.throws(() => decodeValue(encodeValue(large), false), failsWith("INVALID_VALUE"));
  }
});

test("a decimal is a number only if no digit is lost", () => {
  const exact: [string, number][] = [
    ["12.500", 12.5],
    ["5.0", 5],
    ["-0", -0],
    ["0.000", 0],
    ["1e+21", 1e21],
    ["1E3", 1000],
    ["100", 100],
    ["0.1e-5", 1e-6],
  ];
  for (const [text, number] of exact) {
    assert.ok(Object.is(exactNumber(text), number), text);
  }
  const inexact = [
    "0.12345678901234567890",
    "9007199254740993",
    "1e999",
    "1e-999",
    "1.2.3",
    "",
    "x",
  ];
  for (const text of [...inexact, "0x10", " 1", "NaN", "Infinity"]) {
    assert.equal(exactNumber(text), undefined, text);
    assert.throws(() => decodeValue(bytes(3, text), false), failsWith("INVALID_VALUE"), text);
  }
});

test("many zeros in a decimal take no time to read", { timeout: 5000 }, () => {
  assert.equal(exactNumber(`0.${"0".repeat(1_000_000)}1`), undefined);
  assert.equal(exactNumber(`1${"0".repeat(1_000_000)}1`), undefined);
});

test("what can't be kept exactly is refused, and the error never says the value", () => {
  const marker = "MARKER-51f0";
  const values = [
    NaN,
    Infinity,
    -Infinity,
    undefined,
    null,
    new Date(NaN),
    new Date("+010000-01-01T00:00:00Z"),
    new Date("-000001-01-01T00:00:00Z"),
    2n ** 63n,
    -(2n ** 63n) - 1n,
    `${marker}\uD800`,
    `\uDC00${marker}`,
    { marker },
    [marker],
    new Map([[marker, marker]]),
    new Uint16Array(2),
    Symbol(marker),
    () => marker,
  ];
  for (const value of values) {
    assert.throws(
      () => encodeValue(value),
      (error: unknown) =>
        failsWith("INVALID_VALUE")(error) && !JSON.stringify(error).includes(marker),
    );
  }
});

test("dates and bytes from another realm, as in Jest, are recognised", () => {
  const date = runInNewContext("new Date(0)") as Date;
  const array = runInNewContext("Uint8Array.of(1, 2)") as Uint8Array;
  assert.equal(encodeValue(date)[0], 5);
  assert.equal(hex(encodeValue(array)), "070102");
});

test("dates that other programs wrote", () => {
  const good: [string, string][] = [
    ["2026-12-26T10:00:00Z", "2026-12-26T10:00:00.000Z"],
    ["2026-12-26T10:00:00+05:30", "2026-12-26T04:30:00.000Z"],
    ["2026-12-26T10:00:00.123000Z", "2026-12-26T10:00:00.123Z"],
    ["2024-02-29", "2024-02-29T00:00:00.000Z"],
  ];
  for (const [text, iso] of good) {
    assert.equal((decodeValue(bytes(5, text), false) as Date).toISOString(), iso);
  }
  const bad = [
    "2026-12-26T10:00:00.123456Z", // microseconds would be lost
    "2026-02-30T00:00:00Z",
    "2026-13-01",
    "2026-12-26T25:00:00Z",
    "2026-12-26T10:00:00", // no zone: it would be read as this computer's time
    "5",
    "yesterday",
    "",
  ];
  for (const text of bad) {
    assert.throws(() => decodeValue(bytes(5, text), false), failsWith("INVALID_VALUE"), text);
  }
});

test("a JSON value, which this SDK never writes, comes back as its text", () => {
  assert.equal(decodeValue(bytes(6, '{"a":1}'), false), '{"a":1}');
});

test("decrypted bytes are a copy, not a view of the answer", () => {
  const answer = Uint8Array.of(9, 9, 7, 1, 2, 9);
  const value = decodeValue(answer.subarray(2, 5), false) as Uint8Array;
  assert.equal(value.buffer.byteLength, 2);
  answer.fill(0);
  assert.deepEqual([...value], [1, 2]);
});

test("broken typed bytes are an error, never a crash or a wrong value", async () => {
  for (const broken of ["", "00", "08", "ff41", "0200", "02000000000000002a00", "04", "0402"]) {
    assert.throws(
      () => decodeValue(Buffer.from(broken, "hex"), false),
      failsWith("INCOMPATIBLE"),
      broken,
    );
  }
  assert.throws(() => decodeValue(Uint8Array.of(1, 0xff), false), failsWith("INCOMPATIBLE"));
  await fc.assert(
    fc.property(fc.uint8Array(), fc.boolean(), (random, exact) => {
      try {
        decodeValue(random, exact);
      } catch (error) {
        assert.ok(error instanceof EnQryptError);
      }
    }),
    { numRuns: 2000 },
  );
});
