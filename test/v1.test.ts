import assert from "node:assert/strict";
import { test } from "node:test";
import * as fc from "fast-check";
import { REFUSED, TOO_LARGE } from "../src/adapters/adapter.ts";
import { AdapterV1 } from "../src/adapters/v1.ts";
import { EnQryptError } from "../src/errors.ts";
import { encodeValue } from "../src/values.ts";
import { MAX_MESSAGE } from "../src/wire.ts";

const APP = "3f0c9a7e-5b1d-4c8e-9a2f-1d7e6b21d000";
const STORED =
  "EQ:1:3f0c9a7e-5b1d-4c8e-9a2f-1d7e6b21d000:wZw899W4tR51Nr4SWeZ_C5h75ANMfJCGpw7O40I33uk:Bxe0J9zUP7xmHVEf:KCHaH7LPCQYyVTz6a_A89m4:nu5fvlr9hhyn7fGLOBHQVg";

const unhex = (text: string): Buffer => Buffer.from(text.replace(/\s/g, ""), "hex");
const lp = (body: string | Uint8Array): Buffer => {
  const bytes = Buffer.from(body as string);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes]);
};

/** An adapter whose engine gives these answers, and the requests that it was sent. */
function engine(...answers: (Uint8Array | ((request: Uint8Array) => Uint8Array))[]): {
  adapter: AdapterV1;
  sent: Uint8Array[];
} {
  const sent: Uint8Array[] = [];
  const adapter = new AdapterV1((request, read) => {
    const answer = answers[Math.min(sent.length, answers.length - 1)];
    sent.push(request);
    assert.ok(answer);
    return new Promise((resolve) => {
      resolve(read(typeof answer === "function" ? answer(request) : answer));
    });
  });
  return { adapter, sent };
}

const hasCode =
  (code: string, reason?: string) =>
  (error: unknown): boolean =>
    error instanceof EnQryptError && error.code === code && error.reason === reason;

test("encrypt: the protocol's example, byte for byte", async () => {
  assert.equal(STORED.length, 0x95);
  const { adapter, sent } = engine(Buffer.concat([unhex("00 00"), lp(STORED)]));
  const stored = await adapter.encryptMany(APP, [encodeValue("asha@example.com")]);
  assert.deepEqual(stored, [STORED]);
  const expected = unhex(`01 00000001
    00000024 33663063396137652d356231642d346338652d396132662d316437653662323164303030
    00000000 00000000 00
    00000011 01 61736861406578616d706c652e636f6d`);
  assert.deepEqual(
    sent.map((s) => Buffer.from(s)),
    [expected],
  );
});

test("decrypt: the protocol's example, with one broken text", async () => {
  const typed = [
    "0161736861406578616d706c652e636f6d",
    "02000000000000002a",
    "03302e31",
    "0401",
    "05323032362d31322d32365431303a30303a30302e3030305a",
    "070001ff",
  ];
  const { adapter, sent } = engine(
    unhex(`00
      00 00000011 0161736861406578616d706c652e636f6d
      00 00000009 02000000000000002a
      00 00000004 03302e31
      00 00000002 0401
      00 00000019 05323032362d31322d32365431303a30303a30302e3030305a
      00 00000004 070001ff
      01`),
  );
  const texts = ["EQ:a", "EQ:b", "EQ:c", "EQ:d", "EQ:e", "EQ:f", "EQ:1:cut short"];
  const values = await adapter.decryptMany(texts);
  assert.deepEqual(
    values.map((v) => (typeof v === "symbol" ? v : Buffer.from(v).toString("hex"))),
    [...typed, REFUSED],
  );
  const request = Buffer.concat([unhex("02 00000007"), ...texts.map(lp)]);
  assert.deepEqual(Buffer.from(sent[0] ?? []), request);
});

test("documents: the operation, then the JSON as it is", async () => {
  const { adapter, sent } = engine(Buffer.from('\0{"encrypted":"é"}'), Buffer.from("\0{}"));
  assert.equal(await adapter.encryptJson('{"data":"é"}'), '{"encrypted":"é"}');
  assert.equal(await adapter.decryptJson('{"encrypted":{}}'), "{}");
  assert.deepEqual(Buffer.from(sent[0] ?? []), Buffer.from('\u0005{"data":"é"}'));
  assert.deepEqual(Buffer.from(sent[1] ?? []), Buffer.from('\u0006{"encrypted":{}}'));
});

test("status: ready, or why not", async () => {
  const { adapter, sent } = engine(unhex("00"), unhex("02 05"), unhex("03"));
  assert.equal(await adapter.status(), undefined);
  assert.ok(hasCode("NOT_READY", "INSTANCE_FROZEN")(await adapter.status()));
  assert.ok(hasCode("UNAVAILABLE")(await adapter.status()));
  assert.deepEqual(
    sent.map((s) => [...s]),
    [[4], [4], [4]],
  );
});

test("every reason, and numbers that this SDK doesn't know", async () => {
  const reasons = [
    "MALFORMED_REQUEST",
    "INVALID_CREDENTIALS",
    "INSTANCE_REVOKED",
    "INSTANCE_ARCHIVED",
    "INSTANCE_FROZEN",
    "INSTANCE_NOT_APPROVED",
    "SETUP_ALREADY_FINISHED",
    "SETUP_KEY_EXPIRED",
    "NOT_SET_UP",
    "CHALLENGE_INVALID",
    "SIGNATURE_INVALID",
    "OWNER_NOT_FOUND",
    "SETUP_CONFLICT",
    "RATE_LIMITED",
    "UNAVAILABLE",
  ];
  for (const [i, reason] of reasons.entries()) {
    const { adapter } = engine(Uint8Array.of(2, i + 1));
    await assert.rejects(adapter.encryptJson("{}"), hasCode("NOT_READY", reason));
  }
  for (const unknown of [0, 16, 255]) {
    await assert.rejects(
      engine(Uint8Array.of(2, unknown)).adapter.encryptJson("{}"),
      hasCode("NOT_READY"),
    );
    await assert.rejects(
      engine(Uint8Array.of(3, unknown)).adapter.encryptJson("{}"),
      hasCode("UNAVAILABLE"),
    );
  }
  const busy = await engine(Uint8Array.of(3, 14)).adapter.status();
  assert.equal(busy?.statusCode, 429);
});

test("refused: the whole request, or single values", async () => {
  await assert.rejects(
    engine(unhex("01")).adapter.encryptMany(APP, [encodeValue("a")]),
    hasCode("REFUSED"),
  );
  await assert.rejects(engine(unhex("01")).adapter.decryptJson("{}"), hasCode("REFUSED"));
  // Not one could be opened: each value gets its own answer, as in a batch where some could.
  assert.deepEqual(await engine(unhex("01")).adapter.decryptMany(["EQ:a", "EQ:b"]), [
    REFUSED,
    REFUSED,
  ]);
  await assert.rejects(
    engine(unhex("02 05")).adapter.decryptMany(["EQ:a"]),
    hasCode("NOT_READY", "INSTANCE_FROZEN"),
  );
});

/** Encrypts nothing: gives each value back as "EQ:" and its first letters. */
function echo(request: Uint8Array): Uint8Array {
  let rest = Buffer.from(request).subarray(5);
  const out: Uint8Array[] = [Uint8Array.of(0)];
  const next = (): Buffer => {
    const length = rest.readUInt32BE(0);
    const body = rest.subarray(4, 4 + length);
    rest = rest.subarray(4 + length);
    return body;
  };
  while (rest.length > 0) {
    next();
    next();
    next();
    rest = rest.subarray(1);
    out.push(Uint8Array.of(0), lp(`EQ:${next().subarray(1, 20).toString()}`));
  }
  return Buffer.concat(out);
}

test("a long list is sent in parts of 1000, and the order is kept", async () => {
  const { adapter, sent } = engine(echo);
  const values = Array.from({ length: 2001 }, (_, i) => `value ${String(i)}`);
  const stored = await adapter.encryptMany(APP, values.map(encodeValue));
  assert.deepEqual(
    stored,
    values.map((v) => `EQ:${v}`),
  );
  assert.deepEqual(
    sent.map((s) => Buffer.from(s).readUInt32BE(1)),
    [1000, 1000, 1],
  );
  assert.deepEqual(await adapter.encryptMany(APP, []), []);
  assert.equal(sent.length, 3, "nothing to encrypt, nothing to send");
});

test("large values are split by the size of the answer", async () => {
  const { adapter, sent } = engine(echo);
  const value = encodeValue("x".repeat(5_000_000)); // two fit in a request, but not in its answer
  await adapter.encryptMany(APP, [value, value, value]);
  const answerSize = 1 + 2 * (5 + 125 + 10 + Math.ceil((value.length * 4) / 3));
  assert.ok(answerSize <= MAX_MESSAGE);
  assert.deepEqual(
    sent.map((s) => Buffer.from(s).readUInt32BE(1)),
    [2, 1],
  );
  const many = encodeValue("x".repeat(15_000));
  sent.length = 0;
  await adapter.encryptMany(
    APP,
    Array.from({ length: 1000 }, () => many),
  );
  for (const request of sent) {
    const count = Buffer.from(request).readUInt32BE(1);
    assert.ok(1 + count * (5 + 135 + 4 * Math.ceil(many.length / 3)) <= MAX_MESSAGE);
  }
  assert.equal(sent.length, 2);
});

test("what no request can hold is not sent, and doesn't spoil the others", async () => {
  const { adapter, sent } = engine(echo);
  const large = encodeValue(new Uint8Array(12_600_000));
  assert.deepEqual(await adapter.encryptMany(APP, [large]), [TOO_LARGE]);
  assert.deepEqual(await adapter.decryptMany(["E".repeat(MAX_MESSAGE)]), [TOO_LARGE]);
  await assert.rejects(adapter.encryptJson("x".repeat(MAX_MESSAGE)), hasCode("INVALID_VALUE"));
  assert.equal(sent.length, 0);
  const [a, b] = [encodeValue("a"), encodeValue("b")];
  assert.deepEqual(await adapter.encryptMany(APP, [a, large, b]), ["EQ:a", TOO_LARGE, "EQ:b"]);
});

test("answers that break the protocol are an error", async () => {
  const broken = [
    "", // nothing at all
    "04", // no such answer
    "01 00", // nothing may follow "refused"
    "00", // a value is missing
    "00 02", // no such answer for a value
    "00 00 000000", // cut short in a length
    "00 00 00000005 45513a", // cut short in a value
    "00 00 ffffffff 45513a", // a length that can't be
    "00 00 00000003 45513a 00", // too much
    "00 00 00000002 4551", // not a stored text
    "00 00 00000004 45513aff", // not text
  ];
  for (const answer of broken) {
    await assert.rejects(
      engine(unhex(answer)).adapter.encryptMany(APP, [encodeValue("a")]),
      hasCode("INCOMPATIBLE"),
      answer,
    );
  }
  await assert.rejects(engine(unhex("00 ff")).adapter.encryptJson("{}"), hasCode("INCOMPATIBLE"));
  await assert.rejects(engine(unhex("00 00")).adapter.status(), hasCode("INCOMPATIBLE"));
});

test("random bytes as an answer never crash", async () => {
  await fc.assert(
    fc.property(fc.uint8Array(), fc.nat({ max: 3 }), async (answer, kind) => {
      const { adapter } = engine(answer);
      const calls = [
        () => adapter.encryptMany(APP, [encodeValue("a")]),
        () => adapter.decryptMany(["EQ:a", "EQ:b"]),
        () => adapter.encryptJson("{}"),
        () => adapter.status(),
      ];
      try {
        await calls[kind]?.();
      } catch (error) {
        assert.ok(error instanceof EnQryptError);
      }
    }),
    { numRuns: 2000 },
  );
});

test("an error that isn't the engine's is passed on", async () => {
  const adapter = new AdapterV1(() => Promise.reject(new EnQryptError("CANNOT_CONNECT", "gone")));
  await assert.rejects(adapter.decryptMany(["EQ:a"]), hasCode("CANNOT_CONNECT"));
  const strange = new AdapterV1(() => Promise.reject(new TypeError("strange")));
  await assert.rejects(strange.decryptMany(["EQ:a"]), TypeError);
});
