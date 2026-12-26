/**
 * The SDK with a real engine on this computer. Run by hand: `npm run test:real`. Never in CI.
 *
 * It sends made-up values only, but they count in the app's usage. Settings:
 * - `ENQRYPT_APP_ID`, and if you like `ENQRYPT_INSTANCE_ID`
 * - `SECOND_INSTANCE_ID`: another instance of the same app on this computer
 * - `OTHER_APP_ID`: another app with an engine on this computer
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { decimal, EnQrypt, EnQryptError, type ExcludeOptions } from "../../src/index.ts";

const { SECOND_INSTANCE_ID: secondId, OTHER_APP_ID: otherId } = process.env;
const enq = new EnQrypt();
const exact = new EnQrypt({ exactNumbers: true });
after(() => Promise.all([enq.close(), exact.close()]));

const isRefused = (error: unknown): boolean =>
  error instanceof EnQryptError && error.code === "REFUSED";

const values = [
  "asha@example.com",
  "नमस्ते 🙂",
  "",
  "42",
  42,
  -(2 ** 53) + 1,
  -0,
  0.1,
  5e-324,
  1.7976931348623157e308,
  true,
  false,
  new Date("2026-01-31T12:34:56.789Z"),
  Uint8Array.of(0, 1, 255),
  new Uint8Array(),
  null,
];

test("the engine is ready", async () => {
  assert.deepEqual(await enq.status(), { ready: true });
});

test("every type, one by one, together and in a list", async () => {
  const [first] = values;
  assert.equal(await enq.decrypt(await enq.encrypt(first ?? "")), first);
  const stored = await Promise.all(values.map((value) => enq.encrypt(value)));
  assert.deepStrictEqual(await Promise.all(stored.map((text) => enq.decrypt(text))), values);
  assert.deepStrictEqual(await enq.decryptMany(await enq.encryptMany(values)), values);
  assert.equal(await exact.decrypt(await enq.encrypt(decimal("12.50"))), "12.50");
});

test("one changed character is refused, and the calls beside it aren't", async () => {
  const stored = await enq.encrypt("made up");
  const changed = stored.slice(0, -1) + (stored.endsWith("A") ? "Q" : "A");
  const results = await Promise.allSettled([stored, changed, stored].map((s) => enq.decrypt(s)));
  assert.deepEqual(
    results.map((r) => r.status),
    ["fulfilled", "rejected", "fulfilled"],
  );
});

test("every type in a document, also many documents at once", async () => {
  const document = {
    list: values,
    inner: { when: new Date(0), empty: {} },
    price: decimal("12.50"),
  };
  const { encrypted } = await enq.deepEncrypt<object>(document);
  assert.deepStrictEqual((await enq.deepDecrypt(encrypted)).data, { ...document, price: 12.5 });
  const { data } = await exact.deepDecrypt<{ price: unknown }>(encrypted);
  assert.equal(data.price, "12.50");
  const many = Array.from({ length: 100 }, (_, id) => ({
    id,
    at: new Date(id),
    n: `n${String(id)}`,
  }));
  const stored = await Promise.all(many.map((one) => enq.deepEncrypt<object>(one)));
  const back = await Promise.all(stored.map((one) => enq.deepDecrypt<object>(one.encrypted)));
  assert.deepStrictEqual(
    back.map((one) => one.data),
    many,
  );
});

/** Which fields stayed readable. */
function readable(node: unknown, path = ""): string[] {
  if (typeof node === "object" && node !== null) {
    return Object.entries(node).flatMap(([name, child]) => readable(child, `${path}/${name}`));
  }
  return typeof node === "string" && node.startsWith("EQ:") ? [] : [path];
}

test("the rules for excluding mean the same for joined documents as for single ones", async () => {
  const documents = [
    { id: 1, meta: { id: 2, created: 3 }, items: [{ id: 4, at: 5 }, { id: 6 }], a_at: { x: 7 } },
    [{ id: 1, items: [{ id: 2 }] }, [3, { created: 4, id: 5 }], 6],
    { "a.b": 1, a: { b: 2, "c[0]": 3, c: [4] }, "x*y": 5, ".z": 6, "0": 7 },
    { "": { id: 1 }, id: 2 },
    { "[0]": 1, "[0].id": 2, "[*]": { id: 3 }, id: 4 },
    { id: 1 },
  ];
  const paths = [
    ...["id", "meta", "meta.id", "items", "items[0]", "items[0].id", "items[*].id", "items[*]"],
    ...["*", "*.id", "**", "**.id", "**.created", "meta.*", "meta.**", "a.b", "a.*", "a.c[0]"],
    ...["[0]", "[0].id", "[*]", "[*].id", "[1][0]", "[*][*]", "[1].**", "[0].items[*].id", "0"],
    ...["x*y", "x**", ".z", "", "i*", "*[0]", "**[0]", "nothing"],
  ];
  const patterns = ["*_at", "id", "*", "i*", "[0]", "[*].id", "meta.*", "items[*].id", "a.b", "0"];
  const rules: ExcludeOptions[] = [
    ...paths.map((path) => ({ exclude_fields: [path] })),
    ...patterns.map((pattern) => ({ exclude_patterns: [pattern] })),
    { exclude_fields: ["id", "items[*].id", "a.b"], exclude_patterns: ["created", "*_at"] },
  ];
  await Promise.all(
    rules.map(async (rule) => {
      // One after another, each is a request of its own.
      const alone: string[][] = [];
      for (const document of documents) {
        alone.push(readable((await enq.deepEncrypt<object>(document, rule)).encrypted));
      }
      const joined = await Promise.all(documents.map((d) => enq.deepEncrypt<object>(d, rule)));
      assert.deepEqual(
        joined.map(({ encrypted }) => readable(encrypted)),
        alone,
        JSON.stringify(rule),
      );
      const back = await Promise.all(joined.map((one) => enq.deepDecrypt(one.encrypted, rule)));
      assert.deepEqual(
        back.map(({ data }) => data as unknown),
        documents,
        JSON.stringify(rule),
      );
    }),
  );
});

test("paths that can't be read are refused, and limits are explained", async () => {
  for (const path of ["items[*", "*..id", ".*", "[*]id"]) {
    const both = [{ id: 1 }, [1]].map((d) => enq.deepEncrypt(d, { exclude_fields: [path] }));
    for (const result of await Promise.allSettled(both)) {
      assert.ok(result.status === "rejected" && isRefused(result.reason), path);
    }
  }
  const list = Array.from({ length: 1001 }, (_, i) => i);
  await assert.rejects(enq.deepEncrypt(list), /1001 values/);
  assert.ok(await enq.deepEncrypt(list, { exclude_fields: ["[0]"] }));
  let deep: object = { id: 1 };
  for (let i = 1; i < 120; i++) {
    deep = i % 2 === 0 ? { deep } : [deep];
  }
  const both = await Promise.all([deep, deep].map((d) => enq.deepEncrypt<object>(d)));
  const back = await Promise.all(both.map((one) => enq.deepDecrypt(one.encrypted)));
  assert.deepEqual(back[1]?.data, deep);
});

test("migrating there and back", async () => {
  const items = Array.from({ length: 30 }, (_, id) => ({ id, name: `made up ${String(id)}` }));
  const options = { delayBetweenBatches: 0, exclusionOptions: { exclude_fields: ["id"] } };
  const there = await enq.migrateEncrypt(items, options);
  const stored = there.successful.map(({ encrypted }) => encrypted as object);
  const back = await enq.migrateDecrypt(stored, options);
  assert.deepEqual(
    back.successful.map(({ data }) => data as unknown),
    items,
  );
});

test("another instance of the app reads the same values", { skip: !secondId }, async () => {
  const second = new EnQrypt({ instanceId: secondId });
  assert.deepStrictEqual(await second.decryptMany(await enq.encryptMany(values)), values);
  const { encrypted } = await enq.deepEncrypt<object>({ values });
  assert.deepStrictEqual((await second.deepDecrypt(encrypted)).data, { values });
  await second.close();
});

test("another app can't read them", { skip: !otherId }, async () => {
  const other = new EnQrypt({ appId: otherId });
  await assert.rejects(other.decrypt(await enq.encrypt("made up")), isRefused);
  const { encrypted } = await enq.deepEncrypt<object>({ a: "made up" });
  await assert.rejects(other.deepDecrypt(encrypted), isRefused);
  await other.close();
});
