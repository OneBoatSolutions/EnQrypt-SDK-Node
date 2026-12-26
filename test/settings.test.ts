import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { EnQryptError } from "../src/errors.ts";
import { EnQrypt } from "../src/index.ts";
import { type EnQryptOptions, readSettings } from "../src/settings.ts";

const A = "3f0c9a7e-5b1d-4c8e-9a2f-1d7e6b21d000";
const B = "aaaaaaaa-0000-4000-8000-000000000001";
const ONE = "bbbbbbbb-0000-4000-8000-000000000001";
const TWO = "bbbbbbbb-0000-4000-8000-000000000002";

const before = process.cwd();
let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "enqrypt-settings-"));
  process.chdir(folder);
  delete process.env["ENQRYPT_APP_ID"];
  delete process.env["ENQRYPT_INSTANCE_ID"];
});

afterEach(() => {
  process.chdir(before);
  rmSync(folder, { recursive: true });
  delete process.env["ENQRYPT_APP_ID"];
  delete process.env["ENQRYPT_INSTANCE_ID"];
});

const wrong =
  (text: RegExp) =>
  (error: unknown): boolean =>
    error instanceof EnQryptError && error.code === "INVALID_SETTINGS" && text.test(error.message);

test("options, then the environment, then .env", () => {
  writeFileSync(".env", `ENQRYPT_APP_ID=${B}\nENQRYPT_INSTANCE_ID="${ONE}"\nSECRET=x\n`);
  assert.deepEqual(readSettings({}), {
    appId: B,
    instanceId: ONE,
    timeout: 60_000,
    exactNumbers: false,
  });
  assert.equal(process.env["SECRET"], undefined, "the program's environment is left alone");
  process.env["ENQRYPT_APP_ID"] = ` ${A.toUpperCase()} `;
  process.env["ENQRYPT_INSTANCE_ID"] = ""; // empty is missing
  assert.equal(readSettings({}).appId, A);
  assert.equal(readSettings({}).instanceId, ONE);
  assert.equal(readSettings({ appId: B }).appId, B);
  assert.equal(readSettings({ instanceId: TWO, timeout: 5, exactNumbers: true }).instanceId, TWO);
});

test("the instance in the environment is not used for another app", () => {
  process.env["ENQRYPT_APP_ID"] = A;
  process.env["ENQRYPT_INSTANCE_ID"] = ONE;
  assert.equal(readSettings({ appId: A }).instanceId, ONE);
  assert.equal(readSettings({ appId: B }).instanceId, undefined);
  assert.equal(readSettings({ appId: B, instanceId: TWO }).instanceId, TWO);
});

test("missing or wrong settings fail in the constructor", () => {
  assert.throws(() => new EnQrypt(), wrong(/ENQRYPT_APP_ID/));
  assert.throws(() => new EnQrypt({ appId: `${A},${B}` }), wrong(/one client for each/));
  assert.throws(() => new EnQrypt({ appId: 5 as never }), wrong(/app ID/));
  assert.throws(() => new EnQrypt({ appId: A, instanceId: "billing" }), wrong(/instance ID/));
  assert.throws(() => new EnQrypt(null as never), wrong(/object/));
  assert.throws(() => new EnQrypt({ appId: A, exactNumbers: 1 as never }), wrong(/exactNumbers/));
  for (const timeout of [0, -1, NaN, Infinity, 2 ** 31, "5"]) {
    assert.throws(() => new EnQrypt({ appId: A, timeout: timeout as number }), wrong(/timeout/));
  }
});

test("old and misspelt options are errors that name them, without their value", () => {
  const old = { appId: A, passphrase: "MARKER" } as EnQryptOptions;
  assert.throws(() => new EnQrypt(old), wrong(/^remove the option passphrase/));
  assert.throws(
    () => new EnQrypt(old),
    (e: Error) => !e.message.includes("MARKER"),
  );
  assert.throws(() => new EnQrypt({ apID: A } as EnQryptOptions), wrong(/no option apID/));
});
