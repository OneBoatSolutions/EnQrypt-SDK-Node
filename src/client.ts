import {
  type Adapter,
  REFUSED,
  type Refused,
  TOO_LARGE,
  type TooLarge,
} from "./adapters/adapter.ts";
import { adapterFor, VERSIONS } from "./adapters/versions.ts";
import { Limit, type Turn } from "./connection/limit.ts";
import { type Place, PLACE, systemPlace } from "./connection/place.ts";
import { Pool } from "./connection/pool.ts";
import { EnQryptError } from "./errors.ts";
import { Joiner, MAX_VALUES, type Size } from "./joiner.ts";
import {
  type Answered,
  canJoin,
  type DecryptionMetadata,
  type Document,
  type EncryptionMetadata,
  type ExcludeOptions,
  finish,
  readAnswer,
  readRules,
  type Rules,
  writeDocument,
  writeRequest,
} from "./json.ts";
import { migrate, type MigrationOptions, type MigrationResult } from "./migrate.ts";
import {
  checkOptions,
  type EnQryptOptions,
  readSettings,
  readTimeout,
  type Settings,
} from "./settings.ts";
import { type DecryptedValue, decodeValue, type EncryptableValue, encodeValue } from "./values.ts";

export interface CallOptions {
  /** Stops the call. It then rejects with the signal's reason. */
  abortSignal?: AbortSignal | undefined;
}

export interface DecryptManyOptions extends CallOptions {
  /**
   * Give an `EnQryptError` in the place of each value that can't be decrypted, instead of
   * rejecting because of the first one. Default: `false`.
   */
  returnErrors?: boolean | undefined;
}

export interface DeepEncryptOptions extends ExcludeOptions, CallOptions {}
/** To decrypt, exclude the same fields as when encrypting. */
export interface DeepDecryptOptions extends ExcludeOptions, CallOptions {}

// `any` in the next two, as in `@cipherion/client`: code that moves to this SDK must compile.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface DeepEncryptResult<T = any> {
  encrypted: T;
  meta: { encryptionMetadata: EncryptionMetadata };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface DeepDecryptResult<T = any> {
  data: T;
  meta: { decryptionMetadata: DecryptionMetadata };
}

/** One document and its rules. The documents in one request all have the same rules. */
interface Job {
  kind: "data" | "encrypted";
  document: Document;
  rules: Rules;
}

export type EnQryptStatus = { ready: true } | { ready: false; error: EnQryptError };

/**
 * Encrypts and decrypts through the EnQrypt engine on this server, for one app.
 *
 * Make one client and keep it: it holds a few connections, which don't keep your program alive.
 * For a second app, make a second client.
 *
 * @example
 * ```ts
 * const enq = new EnQrypt(); // reads ENQRYPT_APP_ID
 * const stored = await enq.encrypt("asha@example.com"); // "EQ:1:…"
 * const email = await enq.decrypt(stored);
 * ```
 */
export class EnQrypt {
  readonly #settings: Settings;
  readonly #pool: Pool;
  readonly #encrypting = new Joiner<Uint8Array, string | Refused | TooLarge>((typed, turn) =>
    this.#use(turn, (adapter) => adapter.encryptMany(this.#settings.appId, typed)),
  );
  readonly #decrypting = new Joiner<string, Uint8Array | Refused | TooLarge>((texts, turn) =>
    this.#use(turn, (adapter) => adapter.decryptMany(texts)),
  );
  readonly #documents = new Joiner<Job, Answered>((jobs, turn) => this.#sendJobs(jobs, turn));
  #running = 0;
  #closed = false;
  #whenIdle: (() => void)[] = [];

  /**
   * Reads the settings. It doesn't connect: the first call does, or {@link EnQrypt.status}.
   *
   * @throws EnQryptError `INVALID_SETTINGS` if a setting is missing or wrong.
   */
  constructor(options: EnQryptOptions = {}) {
    this.#settings = readSettings(options);
    const { [PLACE]: place = systemPlace } = options as { [PLACE]?: Place };
    this.#pool = new Pool(place, this.#settings, VERSIONS);
  }

  /**
   * Encrypts one value, and gives the text to store. It is longer than the value: about a third,
   * and 126 characters. `null` stays `null`.
   *
   * @throws EnQryptError `INVALID_VALUE` if the value can't be stored exactly.
   */
  encrypt(value: EncryptableValue, options?: CallOptions): Promise<string>;
  encrypt(value: EncryptableValue | null, options?: CallOptions): Promise<string | null>;
  async encrypt(value: EncryptableValue | null, options?: CallOptions): Promise<string | null> {
    const [stored = null] = await this.#encryptAll([value], options, false);
    return stored;
  }

  /**
   * Encrypts a list of any length, in as few requests as possible: much faster than one call for
   * each value. The order is kept, and `null` stays `null`.
   *
   * @throws EnQryptError `INVALID_VALUE`, with the position of the first value that can't be
   * stored exactly. Nothing is sent then.
   */
  encryptMany(values: readonly EncryptableValue[], options?: CallOptions): Promise<string[]>;
  encryptMany(
    values: readonly (EncryptableValue | null)[],
    options?: CallOptions,
  ): Promise<(string | null)[]>;
  encryptMany(
    values: readonly (EncryptableValue | null)[],
    options?: CallOptions,
  ): Promise<(string | null)[]> {
    return this.#encryptAll(values, options, true);
  }

  /**
   * Decrypts one stored text. The value has the type that it had. `null` stays `null`.
   *
   * @throws EnQryptError `REFUSED` if it was changed or another app encrypted it, and
   * `INVALID_VALUE` if it isn't a stored text, or its number doesn't fit a `number` (see
   * `exactNumbers`).
   */
  decrypt(stored: string, options?: CallOptions): Promise<DecryptedValue>;
  decrypt(stored: string | null, options?: CallOptions): Promise<DecryptedValue | null>;
  async decrypt(stored: string | null, options?: CallOptions): Promise<DecryptedValue | null> {
    checkOptions(options ?? {}, ["abortSignal"]);
    const [value = null] = await this.#decryptAll([stored], options, false);
    if (value instanceof EnQryptError) {
      throw value;
    }
    return value;
  }

  /**
   * Decrypts a list of any length, in as few requests as possible. The order is kept, and `null`
   * stays `null`.
   *
   * @throws EnQryptError as {@link EnQrypt.decrypt}, with the position of the first value that
   * can't be decrypted. With `returnErrors`, the errors are in the list instead.
   */
  decryptMany(
    stored: readonly string[],
    options?: DecryptManyOptions & { returnErrors?: false | undefined },
  ): Promise<DecryptedValue[]>;
  decryptMany(
    stored: readonly (string | null)[],
    options?: DecryptManyOptions & { returnErrors?: false | undefined },
  ): Promise<(DecryptedValue | null)[]>;
  decryptMany(
    stored: readonly (string | null)[],
    options: DecryptManyOptions,
  ): Promise<(DecryptedValue | EnQryptError | null)[]>;
  async decryptMany(
    stored: readonly (string | null)[],
    options: DecryptManyOptions = {},
  ): Promise<(DecryptedValue | EnQryptError | null)[]> {
    checkOptions(options, ["abortSignal", "returnErrors"]);
    checkList(stored);
    const values = await this.#decryptAll(stored, options, true);
    const failed = values.find((value) => value instanceof EnQryptError);
    if (failed !== undefined && options.returnErrors !== true) {
      throw failed;
    }
    return values;
  }

  /**
   * Encrypts every value in an object or an array, and keeps its form. `null`, empty objects and
   * excluded fields stay as they are. A document can hold 1,000 values.
   *
   * Dates and bytes keep their type. In an excluded field they become text, as in any JSON.
   * The order of an object's fields may change.
   *
   * @example
   * ```ts
   * const { encrypted } = await enq.deepEncrypt(user, { exclude_patterns: ["_id", "*_at"] });
   * ```
   *
   * @throws EnQryptError `INVALID_VALUE`, with the field's path, if a value can't be stored
   * exactly.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async deepEncrypt<T = any>(
    data: object,
    options: DeepEncryptOptions = {},
  ): Promise<DeepEncryptResult<T>> {
    const rules = readRules(options, ["abortSignal"]);
    const answered = await this.#sendDocument("data", data, rules, options);
    return {
      encrypted: finish(answered, "lenient") as T,
      meta: {
        encryptionMetadata: {
          excluded_fields: rules.fields,
          excluded_patterns: rules.patterns,
          operation: "deep_encrypt",
        },
      },
    };
  }

  /**
   * Decrypts every value in a document of {@link EnQrypt.deepEncrypt}. Exclude the same fields as
   * when encrypting: any other value that isn't encrypted counts as a failure.
   *
   * @throws EnQryptError `REFUSED`, with the paths of the values that can't be decrypted. With
   * `fail_gracefully` they stay as they are, and `meta.decryptionMetadata.failed_fields` names
   * them. `INVALID_VALUE` if a number doesn't fit a `number` (see `exactNumbers`).
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async deepDecrypt<T = any>(
    encrypted: object,
    options: DeepDecryptOptions = {},
  ): Promise<DeepDecryptResult<T>> {
    const rules = readRules(options, ["abortSignal"]);
    const answered = await this.#sendDocument("encrypted", encrypted, rules, options);
    const { failed } = answered;
    if (failed.length > 0 && !rules.gracefully) {
      const more = failed.length > 10 ? ` and ${String(failed.length - 10)} more` : "";
      throw new EnQryptError(
        "REFUSED",
        `these fields can't be decrypted: ${failed.slice(0, 10).join(", ")}${more}. They were changed, aren't this app's, or aren't encrypted: exclude the same fields as when encrypting, or use fail_gracefully`,
      );
    }
    return {
      data: finish(answered, this.#settings.exactNumbers ? "exact" : "strict") as T,
      meta: {
        decryptionMetadata: {
          excluded_fields: rules.fields,
          excluded_patterns: rules.patterns,
          failed_fields: failed,
          fail_gracefully: rules.gracefully,
          operation: "deep_decrypt",
        },
      },
    };
  }

  /**
   * Encrypts many documents, as {@link EnQrypt.deepEncrypt} does, a batch at a time. One that
   * fails doesn't stop the others. Only problems that may pass are tried again.
   */
  migrateEncrypt<Item extends object>(
    items: readonly Item[],
    options: MigrationOptions<Item> = {},
  ): Promise<MigrationResult<DeepEncryptResult, Item>> {
    return this.#migrate(items, options, (item, all) => this.deepEncrypt(item, all));
  }

  /** The opposite of {@link EnQrypt.migrateEncrypt}. */
  migrateDecrypt<Item extends object>(
    items: readonly Item[],
    options: MigrationOptions<Item> = {},
  ): Promise<MigrationResult<DeepDecryptResult, Item>> {
    return this.#migrate(items, options, (item, all) => this.deepDecrypt(item, all));
  }

  /**
   * Whether the engine can encrypt and decrypt now, or why not. It asks Cipherion, so it also
   * tells when the instance is frozen or not approved.
   */
  async status(options?: CallOptions): Promise<EnQryptStatus> {
    checkOptions(options ?? {}, ["abortSignal"]);
    try {
      const error = await this.#track(options, (limit) =>
        this.#use(limit, (adapter) => adapter.status()),
      );
      return error === undefined ? { ready: true } : { ready: false, error };
    } catch (error) {
      if (error instanceof EnQryptError && error.code !== "CLOSED") {
        return { ready: false, error };
      }
      throw error;
    }
  }

  /** Lets the running calls finish, then closes the connections. New calls are refused. */
  async close(): Promise<void> {
    this.#closed = true;
    if (this.#running > 0) {
      await new Promise<void>((resolve) => this.#whenIdle.push(resolve));
    }
    this.#pool.close();
  }

  /** The settings in use. None of them is secret. */
  getConfig(): Readonly<Settings> {
    return { ...this.#settings };
  }

  /** Changes the time limit, for the calls after this one. */
  updateConfig(options: { timeout?: number }): void {
    checkOptions(options, ["timeout"]);
    if (options.timeout !== undefined) {
      this.#settings.timeout = readTimeout(options.timeout);
    }
  }

  async #encryptAll(
    values: readonly (EncryptableValue | null)[],
    options: CallOptions | undefined,
    many: boolean,
  ): Promise<(string | null)[]> {
    checkOptions(options ?? {}, ["abortSignal"]);
    checkList(values);
    const out = await this.#sendAll<Uint8Array, string>(
      values,
      options,
      many,
      encodeValue,
      this.#encrypting,
      (stored) => stored,
      true,
    );
    return out as (string | null)[]; // an error would have been thrown
  }

  #decryptAll(
    stored: readonly (string | null)[],
    options: CallOptions | undefined,
    many: boolean,
  ): Promise<(DecryptedValue | EnQryptError | null)[]> {
    return this.#sendAll(
      stored,
      options,
      many,
      (text) => this.#checkStored(text),
      this.#decrypting,
      (typed) => decodeValue(typed, this.#settings.exactNumbers),
      false,
    );
  }

  /**
   * Prepares every item, sends those that can be sent, and reads the answers. What fails is an
   * error in its place, or is thrown at once with `strict`.
   */
  async #sendAll<Sent extends { length: number }, Got, Out = Got>(
    items: readonly unknown[],
    options: CallOptions | undefined,
    many: boolean,
    prepare: (item: unknown) => Sent,
    joiner: Joiner<Sent, Got | Refused | TooLarge>,
    read: (answer: Got) => Out,
    strict: boolean,
  ): Promise<(Out | EnQryptError | null)[]> {
    const attempt = <T>(position: number, work: () => T): T | EnQryptError => {
      try {
        return work();
      } catch (error) {
        const known = at(error, many ? position : undefined);
        if (strict) {
          throw known;
        }
        return known;
      }
    };
    const out = new Array<Out | EnQryptError | null>(items.length).fill(null);
    const sent: Sent[] = [];
    const positions: number[] = [];
    // Not forEach: it would jump over the holes of a list, and leave them null.
    for (let position = 0; position < items.length; position++) {
      const item = items[position];
      if (item !== null) {
        const ready = attempt(position, () => prepare(item));
        if (ready instanceof EnQryptError) {
          out[position] = ready;
        } else {
          sent.push(ready);
          positions.push(position);
        }
      }
    }
    const size = { values: sent.length, bytes: sent.reduce((sum, one) => sum + one.length, 0) };
    const answers =
      sent.length === 0
        ? this.#checkOpen([])
        : await this.#track(options, (limit) => joiner.add("", sent, size, limit));
    positions.forEach((position, i) => {
      out[position] = attempt(position, () => {
        const answer = answers[i];
        if (answer === REFUSED || answer === undefined) {
          throw refused("it was changed, or it isn't this app's");
        }
        if (answer === TOO_LARGE) {
          throw new EnQryptError("INVALID_VALUE", "it is too large: at most 16 MB once encrypted");
        }
        return read(answer);
      });
    });
    return out;
  }

  /** The app ID is the only part of a stored text that an SDK reads. */
  #checkStored(stored: unknown): string {
    const appId = typeof stored === "string" ? /^EQ:\d+:([^:]+):/.exec(stored)?.[1] : undefined;
    if (appId === undefined) {
      throw new EnQryptError("INVALID_VALUE", "it isn't a stored text, which starts with EQ:");
    }
    if (appId !== this.#settings.appId) {
      throw refused("another app encrypted it. Use a client for that app");
    }
    return stored as string;
  }

  async #sendDocument(
    kind: Job["kind"],
    data: unknown,
    rules: Rules,
    options: CallOptions,
  ): Promise<Answered> {
    const document = writeDocument(data);
    const job: Job = { kind, document, rules };
    const ruleText = JSON.stringify([kind, rules.fields, rules.patterns]);
    const paths = [...document.dates, ...document.bytes].join("").length;
    const alone = !document.joinable || !canJoin(rules);
    const size: Size = {
      // The engine compares every value with every path, so the paths count too.
      values: alone ? Infinity : 1 + document.values + rules.fields.length,
      bytes: Buffer.byteLength(document.json) + ruleText.length + paths,
    };
    try {
      const [answered] = (await this.#track(options, (limit) =>
        this.#documents.add(ruleText, [job], size, limit),
      )) as [Answered]; // one for each job
      return answered;
    } catch (error) {
      if (error instanceof EnQryptError && error.code === "REFUSED") {
        throw new EnQryptError("REFUSED", whyRefused(document));
      }
      throw error;
    }
  }

  async #sendJobs(jobs: Job[], turn: Turn): Promise<Answered[]> {
    const [{ kind, rules }] = jobs as [Job]; // never empty
    const documents = jobs.map(({ document }) => document);
    const request = writeRequest(kind, documents, rules);
    const answer = await this.#use(turn, (adapter) =>
      kind === "data" ? adapter.encryptJson(request) : adapter.decryptJson(request),
    );
    return readAnswer(kind === "data" ? "encrypted" : "data", answer, jobs.length);
  }

  #migrate<Item, Result>(
    items: readonly Item[],
    options: MigrationOptions<Item>,
    work: (item: Item, options: DeepEncryptOptions) => Promise<Result>,
  ): Promise<MigrationResult<Result, Item>> {
    return migrate(items, options, (item) =>
      work(item, { ...options.exclusionOptions, abortSignal: options.abortSignal }),
    );
  }

  /** One call of the program: its time limit, and whether this client is still open. */
  async #track<T>(
    options: CallOptions | undefined,
    work: (limit: Limit) => Promise<T>,
  ): Promise<T> {
    this.#checkOpen(undefined);
    const limit = new Limit(this.#settings.timeout, options?.abortSignal);
    this.#running++;
    try {
      return await work(limit);
    } finally {
      limit.stop();
      this.#running--;
      if (this.#running === 0) {
        this.#whenIdle.forEach((resolve) => {
          resolve();
        });
        this.#whenIdle = [];
      }
    }
  }

  /** One connection, for as long as `task` needs it. */
  #use<T>(turn: Turn, task: (adapter: Adapter) => Promise<T>): Promise<T> {
    return this.#pool.use(turn, (version, exchange) => task(adapterFor(version, exchange)));
  }

  #checkOpen<T>(result: T): T {
    if (this.#closed) {
      throw new EnQryptError("CLOSED", "this client was closed");
    }
    return result;
  }
}

/** The same error, with the position of its value in the list. */
function at(error: unknown, position: number | undefined): EnQryptError {
  if (!(error instanceof EnQryptError)) {
    throw error;
  }
  return position === undefined
    ? error
    : new EnQryptError(error.code, `the value at position ${String(position)}: ${error.message}`, {
        reason: error.reason,
      });
}

/** The engine refuses a whole document without a reason, so this names the likely ones. */
function whyRefused(document: Document): string {
  return document.values > MAX_VALUES
    ? `the engine refused the document: it has ${String(document.values)} values, and ${String(MAX_VALUES)} can be encrypted or decrypted at once. Split it, or exclude more fields`
    : "the engine refused the document: a path in exclude_fields can't be read, two fields have the same path (such as a field a.b, and a field b in a), or the result is larger than 16 MB";
}

function refused(why: string): EnQryptError {
  return new EnQryptError("REFUSED", `the value can't be decrypted: ${why}`);
}

function checkList(values: unknown): void {
  if (!Array.isArray(values)) {
    throw new EnQryptError("INVALID_VALUE", "give the values as an array");
  }
}
