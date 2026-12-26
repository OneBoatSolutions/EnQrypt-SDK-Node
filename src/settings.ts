import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { EnQryptError } from "./errors.ts";

export interface EnQryptOptions {
  /** The app whose key to use. Default: the setting `ENQRYPT_APP_ID`. */
  appId?: string | undefined;
  /**
   * Use exactly this instance. Default: the setting `ENQRYPT_INSTANCE_ID`, if `appId` isn't
   * another app than `ENQRYPT_APP_ID`; without it, any instance of the app on this server.
   */
  instanceId?: string | undefined;
  /** How long the engine may take for one request, waiting included. Default: 60,000 ms. */
  timeout?: number | undefined;
  /** Give every integer as a `bigint` and every decimal as text. Default: `false`. */
  exactNumbers?: boolean | undefined;
}

export interface Settings {
  readonly appId: string;
  readonly instanceId: string | undefined;
  timeout: number;
  readonly exactNumbers: boolean;
}

/** Options of `@cipherion/client` that must not stay in an app's settings by accident. */
const OLD = [
  "baseUrl",
  "projectId",
  "apiKey",
  "passphrase",
  "retries",
  "logLevel",
  "enableLogging",
];

const LONGEST_TIMEOUT = 2 ** 31 - 1; // a longer timer would go off at once

export function readSettings(options: EnQryptOptions): Settings {
  checkOptions(options, ["appId", "instanceId", "timeout", "exactNumbers"]);
  const found = fromEnvironment();
  const appId = options.appId ?? found.appId;
  if (appId === undefined) {
    throw wrong("the app ID is missing: set ENQRYPT_APP_ID, in the environment or in .env");
  }
  const app = readId(appId, "app ID", "For several apps, make one client for each");
  // The instance in the environment belongs to the app in the environment, not to any other.
  const sameApp = options.appId === undefined || app === found.appId?.toLowerCase();
  const instanceId = options.instanceId ?? (sameApp ? found.instanceId : undefined);
  const { exactNumbers = false } = options;
  if (typeof exactNumbers !== "boolean") {
    throw wrong("exactNumbers must be true or false");
  }
  return {
    appId: app,
    instanceId:
      instanceId === undefined
        ? undefined
        : readId(instanceId, "instance ID", "The dashboard shows it"),
    timeout: readTimeout(options.timeout ?? 60_000),
    exactNumbers,
  };
}

export function readTimeout(timeout: unknown): number {
  if (typeof timeout !== "number" || !(timeout >= 1 && timeout <= LONGEST_TIMEOUT)) {
    throw wrong("the timeout must be a number of milliseconds, at least 1");
  }
  return timeout;
}

/** An option that nobody knows is an error: a misspelt one would otherwise do nothing. */
export function checkOptions(options: unknown, known: readonly string[]): void {
  if (typeof options !== "object" || options === null) {
    throw wrong("the options must be an object");
  }
  for (const name of Object.keys(options)) {
    if (OLD.includes(name)) {
      throw wrong(`remove the option ${name}: EnQrypt doesn't need it`);
    }
    if (!known.includes(name)) {
      throw wrong(`there is no option ${name}: use ${known.join(", ")}`);
    }
  }
}

function readId(id: unknown, what: string, hint: string): string {
  const text = typeof id === "string" ? id.toLowerCase() : "";
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(text)) {
    throw wrong(
      `the ${what} must be one ID, such as 00000000-0000-0000-0000-000000000000. ${hint}`,
    );
  }
  return text;
}

/** The program's environment, then `.env` in its folder. An empty setting is a missing one. */
function fromEnvironment(): { appId: string | undefined; instanceId: string | undefined } {
  let file: NodeJS.Dict<string> = {};
  try {
    file = parseEnv(readFileSync(join(process.cwd(), ".env"), "utf8"));
  } catch {
    // there is none, or this program may not read it
  }
  const read = (name: string): string | undefined =>
    [process.env[name], file[name]].map((value) => value?.trim()).find(Boolean);
  return { appId: read("ENQRYPT_APP_ID"), instanceId: read("ENQRYPT_INSTANCE_ID") };
}

function wrong(message: string): EnQryptError {
  return new EnQryptError("INVALID_SETTINGS", message);
}
