/** Every example runs, with the fake engine, and prints what its comments say. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { EnQrypt } from "../src/index.ts";
import { APP, clientAt, FakeEngine, placeOf } from "./fake-engine.ts";

const engine = new FakeEngine();
before(() => engine.start());
after(() => engine.stop());

const prints: Record<string, string> = {
  "first-value.ts": "true\nasha@example.com\n",
  "documents.ts": "7 2026-01-01\ntrue\nAsha Pune 1990\n",
  "many-documents.ts": "100 of 250\n200 of 250\n250 250\n",
};

/** The SDK, but its engine is the fake one. */
const sdk = `
  import { clientAt } from ${JSON.stringify(new URL("./fake-engine.ts", import.meta.url).href)};
  const place = {
    list: () => Promise.resolve(["a"]),
    address: () => ${JSON.stringify(engine.address)},
    check: () => Promise.resolve(),
  };
  const EnQrypt = function () { return clientAt(place); };
`;

const folder = new URL("../examples/", import.meta.url);
for (const name of readdirSync(folder)) {
  test(`examples/${name}`, async () => {
    const source = readFileSync(new URL(name, folder), "utf8");
    const line = 'import { EnQrypt } from "@cipherion/enqrypt";';
    assert.ok(source.includes(line));
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["--no-warnings", "--input-type=module-typescript", "--eval", source.replace(line, sdk)],
      { timeout: 20_000 },
    );
    assert.equal(stdout, prints[name]);
  });
}

test("the README's code is the examples' code", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const all = readdirSync(folder).map((name) => readFileSync(new URL(name, folder), "utf8"));
  const code = [...readme.matchAll(/```ts\n(.*?)```/gs)].map(([, text = ""]) => text);
  assert.ok(code.length > 0);
  for (const text of code) {
    for (const line of text.split("\n").filter((l) => /^(const|import|await)/.test(l))) {
      assert.ok(
        all.some((source) => source.includes(line)),
        `not in any example: ${line}`,
      );
    }
  }
});

// The results aren't typed, as in the old SDK: code that moves must compile as it is.
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument */
test("what the old SDK's README shows works with this client", async () => {
  const client = clientAt(placeOf(engine), { appId: APP });
  assert.ok(client instanceof EnQrypt);
  assert.equal(await client.decrypt(await client.encrypt("Hello, World!")), "Hello, World!");
  const user = {
    id: 101,
    username: "bond_james",
    meta: { login_ip: "192.168.1.1", session_id: "sess_99" },
    created_at: "2025-01-01",
  };
  const options = {
    exclude_fields: ["id", "profile.id"],
    exclude_patterns: ["*_at", "*_ip", "_id", "__v"],
  };
  const { encrypted } = await client.deepEncrypt(user, options);
  const { data } = await client.deepDecrypt(encrypted, options);
  assert.deepEqual(data, user);
  const result = await client.deepDecrypt(encrypted, { fail_gracefully: true });
  assert.deepEqual(result.meta.decryptionMetadata.failed_fields, [
    "id",
    "meta.login_ip",
    "created_at",
  ]);
  const migrated = await client.migrateEncrypt([user, user], {
    batchSize: 50,
    delayBetweenBatches: 500,
    maxRetries: 3,
    onProgress: (progress) => {
      assert.ok(progress.percentage <= 100);
    },
  });
  assert.deepEqual([migrated.summary.successful, migrated.summary.failed], [2, 0]);
  await client.close();
});
