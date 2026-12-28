import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { inspect } from "node:util";
import * as fc from "fast-check";
import { decimal, EnQrypt, EnQryptError } from "../src/index.ts";
import { finish, readAnswer, readRules, writeDocument, writeRequest } from "../src/json.ts";
import { clientAt, FakeEngine, OTHER_APP, placeOf } from "./fake-engine.ts";

let engine: FakeEngine;
let enq: EnQrypt;
let exact: EnQrypt;
beforeEach(async () => {
  engine = await new FakeEngine().start();
  enq = clientAt(placeOf(engine));
  exact = clientAt(placeOf(engine), { exactNumbers: true });
});
afterEach(async () => {
  await enq.close();
  await exact.close();
  await engine.stop();
});

const hasCode =
  (code: string, text = /./) =>
  (error: unknown): boolean =>
    error instanceof EnQryptError && error.code === code && text.test(error.message);

/** What the engine was sent the last time. */
const lastRequest = (): string => String(engine.requests.at(-1)?.subarray(1));

test("a document comes back with its types, and only the excluded fields stay readable", async () => {
  const user = {
    id: 7,
    name: "Asha",
    age: 42,
    score: -0.5,
    active: true,
    born: new Date("1990-01-31T00:00:00.000Z"),
    photo: Uint8Array.of(0, 1, 255),
    note: null,
    empty: { list: [], object: {}, text: "" },
    orders: [{ id: 1, item: "book" }, "loose", [new Date(0)]],
    created_at: "2026-01-01",
  };
  const rules = { exclude_fields: ["id", "orders[*].id"], exclude_patterns: ["*_at"] };
  const { encrypted, meta } = await enq.deepEncrypt<typeof user>(user, rules);
  assert.deepEqual(meta, {
    encryptionMetadata: {
      excluded_fields: ["id", "orders[*].id"],
      excluded_patterns: ["*_at"],
      operation: "deep_encrypt",
    },
  });
  assert.deepEqual([encrypted.id, encrypted.created_at, encrypted.note], [7, "2026-01-01", null]);
  assert.deepEqual(encrypted.empty.list, []);
  assert.equal((encrypted.orders[0] as { id: number }).id, 1);
  assert.match(encrypted.name, /^EQ:1:/);
  assert.match(String(encrypted.active), /^EQ:1:/);
  const result = await enq.deepDecrypt(encrypted, rules);
  assert.deepStrictEqual(result.data, user);
  assert.deepEqual(result.meta, {
    decryptionMetadata: {
      excluded_fields: ["id", "orders[*].id"],
      excluded_patterns: ["*_at"],
      failed_fields: [],
      fail_gracefully: false,
      operation: "deep_decrypt",
    },
  });
  assert.deepEqual(Object.keys(user).length, 11, "the document that was given isn't changed");
});

test("an excluded date or bytes become text, as in any JSON", async () => {
  const data = { at: new Date(0), raw: Buffer.from("hi") };
  const { encrypted } = await enq.deepEncrypt<object>(data, { exclude_fields: ["at", "raw"] });
  assert.deepEqual(encrypted, { at: "1970-01-01T00:00:00.000Z", raw: "aGk" });
});

test("numbers are exact, or an error that names the field", async () => {
  const data = {
    price: decimal("12.50"),
    big: 2n ** 60n,
    long: decimal("0.12345678901234567890"),
    zero: -0,
    tiny: 5e-324,
    huge: 1e21,
    list: [1, 9007199254740993n],
  };
  const { encrypted } = await enq.deepEncrypt<object>(data);
  assert.deepStrictEqual((await exact.deepDecrypt(encrypted)).data, {
    price: "12.50",
    big: 2n ** 60n,
    long: "0.12345678901234567890",
    zero: "-0",
    tiny: "5e-324",
    huge: "1e+21",
    list: [1n, 9007199254740993n],
  });
  await assert.rejects(enq.deepDecrypt(encrypted), hasCode("INVALID_VALUE", /^big: .*exactNum/));
  const small = { zero: -0, price: decimal("12.50"), tiny: 5e-324, huge: 1e21, long: 0.1 + 0.2 };
  const back = await enq.deepDecrypt((await enq.deepEncrypt<object>(small)).encrypted);
  assert.deepStrictEqual(back.data, { ...small, price: 12.5 });
});

test("excluded numbers keep their digits, with no need for an option", async () => {
  const data = { id: 2n ** 60n, small: 5n, price: decimal("0.12345678901234567890"), n: 1.5 };
  const { encrypted } = await enq.deepEncrypt<object>(data, { exclude_patterns: ["*"] });
  assert.deepStrictEqual(encrypted, {
    id: 2n ** 60n,
    small: 5,
    price: "0.12345678901234567890",
    n: 1.5,
  });
  const large = await enq.deepEncrypt<object>([decimal("9223372036854775808")], {
    exclude_fields: ["[0]"],
  });
  assert.deepStrictEqual(large.encrypted, ["9223372036854775808"], "more than 64 bits");
});

test("what JSON would change without a word is an error, with the field's path", async () => {
  const circle: Record<string, unknown> = {};
  circle["self"] = circle;
  const cases: [unknown, RegExp][] = [
    [{ a: { b: [1, NaN] } }, /^a\.b\[1\]: NaN/],
    [{ a: Infinity }, /^a: NaN and infinite/],
    [{ a: () => 1 }, /^a: a value of type function/],
    [{ a: Symbol("s") }, /^a: a value of type symbol/],
    [[undefined], /^\[0\]: a value of type undefined/],
    [new Array(1), /^\[0\]: a value of type undefined/],
    [{ a: new Map([[1, 2]]) }, /^a: this kind of object/],
    [{ a: new Set() }, /^a: this kind/],
    [{ a: /x/ }, /^a: this kind/],
    [{ a: new Error("x") }, /^a: this kind/],
    [{ a: new Uint16Array(2) }, /^a: this kind/],
    [{ a: new Date(NaN) }, /^a: the date is invalid/],
    [{ a: 2n ** 64n }, /^a: a bigint/],
    [{ a: "\uD800" }, /^a: the text has half/],
    [{ "\uD800": 1 }, /half of a surrogate/],
    [circle, /more than 120 levels, or contains itself/],
    [new Map(), /^this kind/],
    ["text", /object or an array.*use encrypt/],
    [null, /object or an array/],
    [undefined, /object or an array/],
    [new Date(), /object or an array/],
    [new Uint8Array(1), /object or an array/],
  ];
  for (const [data, text] of cases) {
    await assert.rejects(enq.deepEncrypt(data as object), hasCode("INVALID_VALUE", text));
    await assert.rejects(enq.deepDecrypt(data as object), hasCode("INVALID_VALUE", text));
  }
  assert.equal(engine.requests.length, 0);
});

test("undefined fields are left out, and toJSON is respected", async () => {
  class Id {
    toJSON(key: string): string {
      return `id of ${key}`;
    }
  }
  class Person {
    name = "Asha";
    nothing = undefined;
    id = new Id();
    list = [new Id()];
    gone = { toJSON: () => undefined };
    when = { toJSON: () => new Date(0) };
  }
  const { encrypted } = await enq.deepEncrypt<object>(new Person());
  const expected = { name: "Asha", id: "id of id", list: ["id of 0"], when: new Date(0) };
  assert.deepEqual((await enq.deepDecrypt(encrypted)).data, expected);
  const whole = await enq.deepEncrypt<object>({ toJSON: () => ({ a: 1 }) });
  assert.deepEqual((await enq.deepDecrypt(whole.encrypted)).data, { a: 1 });
  const strange = {
    toJSON: () => {
      throw new TypeError("strange");
    },
  };
  await assert.rejects(enq.deepEncrypt(strange), TypeError);
});

test("of a class instance, only its own public fields are used", async () => {
  class Account {
    owner = "Asha";
    readonly #pin = "1234";
    get masked(): string {
      return this.#pin.replace(/./g, "*");
    }
  }
  const { encrypted } = await enq.deepEncrypt<object>({ account: new Account() });
  assert.deepEqual((await enq.deepDecrypt(encrypted)).data, { account: { owner: "Asha" } });
});

test("a field called __proto__ is a field like any other", async () => {
  const data = JSON.parse('{"__proto__":{"admin":true},"constructor":"c"}') as object;
  Object.defineProperty(data, "when", { value: { ["__proto__"]: new Date(0) }, enumerable: true });
  const { encrypted } = await enq.deepEncrypt<object>(data);
  const back = (await enq.deepDecrypt<Record<string, unknown>>(encrypted)).data;
  assert.deepEqual(Object.keys(back), ["__proto__", "constructor", "when"]);
  assert.equal(Object.getPrototypeOf(back), Object.prototype);
  assert.deepEqual(Object.values(back["when"] as object), [new Date(0)]);
  assert.equal(({} as { admin?: boolean }).admin, undefined);
});

test("what can't be decrypted: an error with the paths, or left as it is", async () => {
  const { encrypted } = await enq.deepEncrypt<Record<string, unknown>>({ a: "a", b: { c: 1 } });
  const mixed = {
    ...encrypted,
    plain: 5,
    others: `EQ:1:${OTHER_APP}:abc`,
    list: [true, null],
  };
  await assert.rejects(
    enq.deepDecrypt(mixed),
    hasCode("REFUSED", /can't be decrypted: plain, others, list\[0\]\. They/),
  );
  const { data, meta } = await enq.deepDecrypt<object>(mixed, { fail_gracefully: true });
  assert.deepEqual(data, { ...mixed, a: "a", b: { c: 1 } });
  assert.deepEqual(meta.decryptionMetadata.failed_fields, ["plain", "others", "list[0]"]);
  assert.equal(meta.decryptionMetadata.fail_gracefully, true);
  const many = Array.from({ length: 12 }, () => 1);
  await assert.rejects(enq.deepDecrypt(many), hasCode("REFUSED", /\[9\] and 2 more\./));
});

test("a refused document says what may be wrong", async () => {
  const twice = { "a.b": new Date(0), a: { b: new Date(0) } };
  await assert.rejects(enq.deepEncrypt(twice), hasCode("REFUSED", /same path/));
  const large = Array.from({ length: 1001 }, (_, i) => i);
  await assert.rejects(enq.deepEncrypt(large), hasCode("REFUSED", /has 1001 values/));
  const rules = { exclude_fields: ["[0]"] };
  assert.equal((await enq.deepEncrypt<unknown[]>(large, rules)).encrypted.length, 1001);
  await engine.stop();
  await assert.rejects(enq.deepEncrypt({}), hasCode("CANNOT_CONNECT"));
});

test("wrong options are an error", async () => {
  for (const options of [
    { exclude_feilds: ["id"] },
    { exclude_fields: "id" },
    { exclude_patterns: [1] },
    { exclude_fields: ["id", "Hi 😀".slice(0, 4)] },
    { exclude_patterns: ["\uDE00*"] },
    { fail_gracefully: "yes" },
  ]) {
    await assert.rejects(enq.deepEncrypt({}, options as never), hasCode("INVALID_SETTINGS"));
    await assert.rejects(enq.deepDecrypt({}, options as never), hasCode("INVALID_SETTINGS"));
  }
  assert.equal(engine.requests.length, 0);
});

test("documents at once are one request, unless their paths would change their meaning", async () => {
  const items = Array.from({ length: 50 }, (_, i) => ({
    id: i,
    at: new Date(i),
    name: `n${String(i)}`,
  }));
  const rules = { exclude_fields: ["id"], exclude_patterns: ["x*"] };
  const stored = await Promise.all(items.map((item) => enq.deepEncrypt<object>(item, rules)));
  const back = await Promise.all(stored.map(({ encrypted }) => enq.deepDecrypt(encrypted, rules)));
  assert.deepEqual(
    back.map(({ data }) => data as unknown),
    items,
  );
  assert.deepEqual(engine.operations(), [5, 6]);
  engine.requests.length = 0;
  await Promise.all(items.slice(0, 3).map((item) => enq.deepEncrypt(item)));
  await Promise.all(
    items.slice(0, 3).map((item) => enq.deepEncrypt(item, { exclude_patterns: ["a.*"] })),
  );
  const strange = [{ "": 1 }, { "[0]": 1 }, { a: 1 }];
  await Promise.all(strange.map((item) => enq.deepEncrypt(item)));
  assert.equal(engine.operations().length, 1 + 3 + 3);
});

test("joined documents fail one by one", async () => {
  const good = await enq.deepEncrypt<{ a: string }>({ a: "good" });
  const deep = [good.encrypted, { a: "bad" }, { a: good.encrypted.a, b: 1 }, good.encrypted];
  engine.requests.length = 0;
  const results = await Promise.allSettled(deep.map((item) => enq.deepDecrypt(item)));
  assert.deepEqual(
    results.map((r) => r.status),
    ["fulfilled", "rejected", "rejected", "fulfilled"],
  );
  assert.ok(hasCode("REFUSED", /decrypted: b\./)((results[2] as PromiseRejectedResult).reason));
  assert.deepEqual(engine.operations(), [6]);

  const twice = { "a.b": new Date(0), a: { b: new Date(0) } };
  const some = [{ a: 1 }, twice, { a: 2 }].map((item) => enq.deepEncrypt(item));
  assert.deepEqual(
    (await Promise.allSettled(some)).map((r) => r.status),
    ["fulfilled", "rejected", "fulfilled"],
  );
  const numbers = [{ n: 2n ** 60n }, { n: 1 }];
  const stored = await Promise.all(numbers.map((item) => enq.deepEncrypt<object>(item)));
  const read = await Promise.allSettled(stored.map((item) => enq.deepDecrypt(item.encrypted)));
  assert.deepEqual(
    read.map((r) => r.status),
    ["rejected", "fulfilled"],
  );
});

test("the request, as the protocol says", async () => {
  const data = { id: 7, name: "Asha", born: new Date("1990-01-31T00:00:00.000Z"), note: null };
  await enq.deepEncrypt(data, { exclude_fields: ["id"] });
  assert.deepEqual(JSON.parse(lastRequest()), {
    data: { id: 7, name: "Asha", born: "1990-01-31T00:00:00.000Z", note: null },
    exclude_fields: ["id"],
    exclude_patterns: [],
    date_fields: ["born"],
    bytes_fields: [],
  });
  const rules = readRules({ exclude_fields: ["id", "[1].id"] });
  const joined = writeRequest("encrypted", [writeDocument({ id: 1 }), writeDocument([2])], rules);
  assert.deepEqual(JSON.parse(joined), {
    encrypted: [{ id: 1 }, [2]],
    exclude_fields: ["[0].id", "[0][1].id", "[1].id", "[1][1].id"],
    exclude_patterns: [],
    fail_gracefully: true,
  });
});

test("the answer: broken ones are an error, and unknown fields are ignored", () => {
  const broken = [
    "",
    "{",
    "[]",
    "null",
    "{}",
    '{"data":1}',
    '{"data":{},"meta":{"failed_fields":1}}',
    '{"data":{},"meta":{"date_fields":[1]}}',
  ];
  for (const answer of broken) {
    assert.throws(() => readAnswer("data", answer, 1), hasCode("INCOMPATIBLE"), answer);
  }
  for (const answer of [
    '{"data":{},"meta":{}}',
    '{"data":[{}],"meta":{}}',
    '{"data":[{},{}],"meta":{"failed_fields":["[2].a"]}}',
    '{"data":[{},{}],"meta":{"failed_fields":["a"]}}',
  ]) {
    assert.throws(() => readAnswer("data", answer, 2), hasCode("INCOMPATIBLE"), answer);
  }
  assert.deepEqual(readAnswer("data", '{"data":{},"new":1}', 1), [
    { document: {}, failed: [], dates: [], bytes: [] },
  ]);
});

test("two fields with one path never get each other's type", () => {
  const text = '"1970-01-01T00:00:00Z"';
  const document = `{"a.b":${text},"a":{"b":${text}}}`;
  for (const meta of [
    '{"date_fields":["a.b"]}',
    '{"date_fields":["a.b"],"bytes_fields":["a.b"]}',
  ]) {
    const [answered] = readAnswer("data", `{"data":${document},"meta":${meta}}`, 1);
    assert.ok(answered);
    assert.throws(() => finish(answered, "strict"), hasCode("INVALID_VALUE", /same path/));
  }
  const [both] = readAnswer("data", `{"data":${document},"meta":{"date_fields":["a.b","a.b"]}}`, 1);
  assert.ok(both);
  assert.deepEqual(finish(both, "strict"), { "a.b": new Date(0), a: { b: new Date(0) } });
});

test("any document comes back the same", async () => {
  const leaf = fc.oneof(
    fc.string({ unit: "grapheme" }),
    fc.double({ noNaN: true, noDefaultInfinity: true }),
    fc.integer(),
    fc.boolean(),
    fc.constant(null),
    fc.date({ min: new Date(0), max: new Date("9999-12-31"), noInvalidDate: true }),
    fc.uint8Array(),
  );
  // Names without the signs of a path, so that no two fields have the same path.
  const name = fc.string().map((text) => text.replace(/[.[]/g, "_"));
  const { document } = fc.letrec<{ node: unknown; document: object }>((tie) => ({
    node: fc.oneof({ maxDepth: 4 }, leaf, tie("document")),
    document: fc.oneof(
      fc.array(tie("node"), { maxLength: 5 }),
      fc.dictionary(name, tie("node"), { maxKeys: 5, noNullPrototype: true }),
    ),
  }));
  await fc.assert(
    fc.property(fc.array(document, { minLength: 1, maxLength: 4 }), async (documents) => {
      const back = await Promise.all(
        documents.map(async (one) => {
          const { encrypted } = await enq.deepEncrypt<object>(one);
          return (await enq.deepDecrypt<unknown>(encrypted)).data;
        }),
      );
      assert.deepStrictEqual(back, documents);
    }),
    { numRuns: 300 },
  );
});

test("no error about a document shows a value", async () => {
  const marker = "MARKER-7c1e";
  const calls = [
    () => enq.deepEncrypt({ a: marker, b: NaN }),
    () => enq.deepEncrypt({ a: `${marker}\uD800` }),
    () => enq.deepDecrypt({ a: marker }),
    () => enq.deepDecrypt([marker]),
    () => enq.deepEncrypt({ "a.b": new Date(0), a: { b: new Date(0) }, marker: marker }),
  ];
  engine.answer = (request) => {
    // A strange answer that holds the value.
    return request.includes("strange") ? Buffer.from(`\0{"${marker}`) : engine.work(request);
  };
  calls.push(() => enq.deepEncrypt({ strange: marker }));
  for (const call of calls) {
    await assert.rejects(call, (error) => {
      assert.ok(error instanceof EnQryptError);
      return !(inspect(error, { depth: 9, showHidden: true }) + JSON.stringify(error)).includes(
        marker,
      );
    });
  }
});
