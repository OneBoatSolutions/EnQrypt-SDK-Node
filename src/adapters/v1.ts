/** Version 1 of the protocol between SDK and engine. */
import { EnQryptError, type EnQryptReason } from "../errors.ts";
import { brokenAnswer, type Exchange, MAX_MESSAGE, message, Reader, u32 } from "../wire.ts";
import { type Adapter, REFUSED, type Refused, TOO_LARGE, type TooLarge } from "./adapter.ts";

const ENCRYPT = 1;
const DECRYPT = 2;
const STATUS = 4;
const ENCRYPT_JSON = 5;
const DECRYPT_JSON = 6;

// The first byte of an answer, and of each value in a batch.
const OK = 0;
const NO = 1;
const NOT_READY = 2;
const UNAVAILABLE = 3;

/** The most values in one request. */
const MAX_VALUES = 1000;

/** Each reason's number is its place in this list, from 1, and what a person should do. */
const REASONS: readonly (readonly [EnQryptReason, string])[] = [
  [
    "MALFORMED_REQUEST",
    "Cipherion could not read what EnQrypt sent. Update EnQrypt on this server",
  ],
  [
    "INVALID_CREDENTIALS",
    "Cipherion doesn't know this instance's API key. It may have been replaced: check the instance's settings on this server",
  ],
  ["INSTANCE_REVOKED", "this instance was revoked, for good. Add a new instance on the dashboard"],
  [
    "INSTANCE_ARCHIVED",
    "this instance, its app or its project is archived. Restore it on the dashboard",
  ],
  ["INSTANCE_FROZEN", "this instance is frozen. Unfreeze it on the dashboard"],
  [
    "INSTANCE_NOT_APPROVED",
    "this instance is not approved yet. Compare its fingerprint and approve it on the dashboard",
  ],
  ["SETUP_ALREADY_FINISHED", "this instance is already set up"],
  ["SETUP_KEY_EXPIRED", "the setup key has expired. Add a new instance on the dashboard"],
  ["NOT_SET_UP", "this instance is not set up. Run `enqrypt add` on this server"],
  ["CHALLENGE_INVALID", "it took too long to answer Cipherion. Try again"],
  [
    "SIGNATURE_INVALID",
    "the keys on this server aren't the ones Cipherion has. Add a new instance on the dashboard",
  ],
  ["OWNER_NOT_FOUND", "the account that owns this project no longer exists. Contact support"],
  ["SETUP_CONFLICT", "this instance was set up somewhere else a moment ago"],
  ["RATE_LIMITED", "too many requests from this instance. Wait a minute, then try again"],
  ["UNAVAILABLE", "Cipherion can't be reached. Try again later"],
];

export class AdapterV1 implements Adapter {
  readonly #exchange: Exchange;

  constructor(exchange: Exchange) {
    this.#exchange = exchange;
  }

  encryptMany(
    appId: string,
    values: readonly Uint8Array[],
  ): Promise<(string | Refused | TooLarge)[]> {
    const app = lp(Buffer.from(appId, "utf8"));
    // The answer is always longer than the request, so its size is what limits a batch.
    const size = (value: Uint8Array): number => 5 + longestStored(appId, value.length);
    return inBatches(values, size, (batch) => {
      // The two empty texts and the 0 are for search, which this SDK doesn't have.
      const items = batch.flatMap((value) => [app, u32(0), u32(0), 0, lp(value)]);
      const request = message(ENCRYPT, u32(batch.length), ...items);
      return this.#ask(request, (answer) => readAll(answer, batch.length, storedText));
    });
  }

  decryptMany(stored: readonly string[]): Promise<(Uint8Array | Refused | TooLarge)[]> {
    const texts = stored.map((text) => Buffer.from(text, "utf8"));
    const size = (text: Uint8Array): number => 4 + text.length;
    return inBatches(texts, size, async (batch) => {
      const request = message(DECRYPT, u32(batch.length), ...batch.map(lp));
      try {
        return await this.#ask(request, (answer) => readAll(answer, batch.length, same));
      } catch (error) {
        if (!(error instanceof EnQryptError) || error.code !== "REFUSED") {
          throw error;
        }
        // The request keeps the rules, so it means that not one value could be opened.
        return batch.map((): Refused => REFUSED);
      }
    });
  }

  encryptJson(request: string): Promise<string> {
    return this.#json(ENCRYPT_JSON, request);
  }

  decryptJson(request: string): Promise<string> {
    return this.#json(DECRYPT_JSON, request);
  }

  status(): Promise<EnQryptError | undefined> {
    return this.#exchange(message(STATUS), (answer) => {
      const reader = new Reader(answer);
      const problem = readProblem(reader);
      reader.finish();
      return problem;
    });
  }

  async #json(operation: number, request: string): Promise<string> {
    const bytes = message(operation, Buffer.from(request, "utf8"));
    if (bytes.length > MAX_MESSAGE) {
      throw new EnQryptError("INVALID_VALUE", "the document is too large: at most 16 MB");
    }
    return this.#ask(bytes, (reader) => asText(reader.rest()));
  }

  /** One request. `read` gets what follows the "OK"; any other answer is thrown as an error. */
  async #ask<T>(request: Uint8Array, read: (reader: Reader) => T): Promise<T> {
    const outcome = await this.#exchange(request, (answer) => {
      const reader = new Reader(answer);
      const problem = readProblem(reader);
      const result = problem === undefined ? { value: read(reader) } : { problem };
      reader.finish();
      return result;
    });
    if ("problem" in outcome) {
      throw outcome.problem;
    }
    return outcome.value;
  }
}

/** An answer's first byte, and why, if it isn't "OK". */
function readProblem(reader: Reader): EnQryptError | undefined {
  const kind = reader.u8();
  switch (kind) {
    case OK:
      return undefined;
    case NO:
      return new EnQryptError(
        "REFUSED",
        "the engine refused: a value was changed, another app encrypted it, or the request is wrong",
      );
    case NOT_READY:
    case UNAVAILABLE: {
      // A number that this SDK doesn't know means the same as none.
      const [reason, advice] = REASONS[(reader.rest()[0] ?? 0) - 1] ?? [];
      return kind === NOT_READY
        ? new EnQryptError(
            "NOT_READY",
            `not ready: ${advice ?? "check that the instance is approved and running (`enqrypt status`)"}`,
            { reason },
          )
        : new EnQryptError("UNAVAILABLE", `unavailable: ${advice ?? "try again later"}`, {
            reason,
          });
    }
    default:
      throw brokenAnswer();
  }
}

function readAll<T>(
  reader: Reader,
  count: number,
  read: (bytes: Uint8Array) => T,
): (T | Refused)[] {
  return Array.from({ length: count }, () => {
    switch (reader.u8()) {
      case OK:
        return read(reader.lp());
      case NO:
        return REFUSED;
      default:
        throw brokenAnswer();
    }
  });
}

/** Sends the items in batches that keep both limits, one after another. The order is kept. */
async function inBatches<T, R>(
  items: readonly T[],
  sizeOf: (item: T) => number,
  send: (batch: T[]) => Promise<(R | Refused)[]>,
): Promise<(R | Refused | TooLarge)[]> {
  const room = MAX_MESSAGE - 5; // the first byte and the count
  const out: (R | Refused | TooLarge)[] = [];
  let batch: T[] = [];
  let size = 0;
  for (const item of items) {
    const more = sizeOf(item);
    if (more > room) {
      continue;
    }
    if (batch.length === MAX_VALUES || size + more > room) {
      out.push(...(await send(batch)));
      batch = [];
      size = 0;
    }
    batch.push(item);
    size += more;
  }
  if (batch.length > 0) {
    out.push(...(await send(batch)));
  }
  items.forEach((item, position) => {
    if (sizeOf(item) > room) {
      out.splice(position, 0, TOO_LARGE);
    }
  });
  return out;
}

/** The stored text's length, for a key version of the most digits that there can be (10). */
function longestStored(appId: string, valueLength: number): number {
  return 99 + Buffer.byteLength(appId) + Math.ceil((valueLength * 4) / 3);
}

function lp(bytes: Uint8Array): Uint8Array {
  return message(u32(bytes.length), bytes);
}

function storedText(bytes: Uint8Array): string {
  const text = asText(bytes);
  if (!text.startsWith("EQ:")) {
    throw brokenAnswer();
  }
  return text;
}

function same(bytes: Uint8Array): Uint8Array {
  return bytes;
}

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function asText(bytes: Uint8Array): string {
  try {
    return utf8.decode(bytes);
  } catch {
    throw brokenAnswer();
  }
}
