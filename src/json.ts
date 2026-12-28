/**
 * Documents: objects and arrays whose values the engine encrypts one by one. JSON has no dates and
 * bytes, and `JSON.stringify` changes some values without a word, so this file writes the JSON
 * itself: what can't be kept exactly is an error, which names the field and never its value.
 */
import { types } from "node:util";
import { ExactDecimal } from "./decimal.ts";
import { EnQryptError } from "./errors.ts";
import { checkOptions } from "./settings.ts";
import { checkText, dateToText, encodeValue, exactNumber, isWhole, textToDate } from "./values.ts";
import { brokenAnswer } from "./wire.ts";

/** Which fields stay as they are. */
export interface ExcludeOptions {
  /** Paths, such as `profile.id`, `items[0]`, `items[*].id` or `**.created`. */
  exclude_fields?: readonly string[] | undefined;
  /** Field names at any depth, where `*` is any text, such as `*_at`. */
  exclude_patterns?: readonly string[] | undefined;
  /**
   * When decrypting: leave a value that can't be decrypted as it is, and name its path in
   * `failed_fields`, instead of rejecting. It changes nothing when encrypting. Default: `false`.
   */
  fail_gracefully?: boolean | undefined;
}

export interface EncryptionMetadata {
  excluded_fields: string[];
  excluded_patterns: string[];
  operation: string;
}

export interface DecryptionMetadata extends EncryptionMetadata {
  /** The paths of the values that couldn't be decrypted. */
  failed_fields: string[];
  fail_gracefully: boolean;
}

/** The checked options. */
export interface Rules {
  fields: string[];
  patterns: string[];
  gracefully: boolean;
}

/** A document that is ready to be sent. */
export interface Document {
  json: string;
  /** How many values it has: at least as many as are encrypted, because some may be excluded. */
  values: number;
  dates: string[];
  bytes: string[];
  /** Its paths mean the same inside a list of documents. */
  joinable: boolean;
}

/** What the engine made of one document. Its numbers and dates aren't JavaScript's yet. */
export interface Answered {
  document: unknown;
  failed: string[];
  dates: string[];
  bytes: string[];
}

/**
 * How numbers come back. A `number` can't hold every one exactly: such a one is an error if
 * `strict`, and a `bigint` or text if `lenient`. If `exact`, every number is a `bigint` or text.
 */
export type Numbers = "strict" | "lenient" | "exact";

/** The engine reads about 120 levels. This also stops at a document that contains itself. */
const MAX_DEPTH = 120;

export function readRules(options: ExcludeOptions, more: readonly string[] = []): Rules {
  checkOptions(options, ["exclude_fields", "exclude_patterns", "fail_gracefully", ...more]);
  const { fail_gracefully = false } = options;
  if (typeof fail_gracefully !== "boolean") {
    throw new EnQryptError("INVALID_SETTINGS", "fail_gracefully must be true or false");
  }
  return {
    fields: texts("exclude_fields", options.exclude_fields),
    patterns: texts("exclude_patterns", options.exclude_patterns),
    gracefully: fail_gracefully,
  };
}

function texts(name: string, value: unknown = []): string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new EnQryptError("INVALID_SETTINGS", `${name} must be an array of texts`);
  }
  if (!value.every(isWhole)) {
    // The engine would refuse the whole request, without saying why.
    throw new EnQryptError("INVALID_SETTINGS", `a text in ${name} has half of a surrogate pair`);
  }
  return [...value];
}

/** Checks a document, and writes it as JSON. */
export function writeDocument(data: unknown): Document {
  const out: Document = { json: "", values: 0, dates: [], bytes: [], joinable: true };
  const parts: string[] = [];
  const top = resolve(data, "");
  if (typeof top !== "object" || top === null || isValue(top)) {
    throw invalid("", "a document must be an object or an array. For one value, use encrypt");
  }
  // Inside a list, a path that starts so would be read in another way.
  out.joinable = Array.isArray(top) || !Object.keys(top).some((name) => /^(?:\[|$)/.test(name));
  write(top, "", 1, parts, out);
  out.json = parts.join("");
  return out;
}

/** What `JSON.stringify` would write in the place of an object that has a `toJSON`. */
function resolve(value: unknown, key: string): unknown {
  return typeof value === "object" &&
    value !== null &&
    !isValue(value) &&
    "toJSON" in value &&
    typeof value.toJSON === "function"
    ? (value.toJSON as (key: string) => unknown)(key)
    : value;
}

/** An object that is one value, not a part of the document. */
function isValue(value: object): value is Date | Uint8Array | ExactDecimal {
  return types.isDate(value) || types.isUint8Array(value) || value instanceof ExactDecimal;
}

function write(value: unknown, path: string, depth: number, parts: string[], out: Document): void {
  if (value === null) {
    parts.push("null");
    return;
  }
  if (typeof value !== "object" || isValue(value)) {
    out.values++;
    parts.push(atPath(path, () => writeValue(value, path, out)));
    return;
  }
  if (depth > MAX_DEPTH) {
    throw invalid("", `the document has more than ${String(MAX_DEPTH)} levels, or contains itself`);
  }
  if (Array.isArray(value)) {
    parts.push("[");
    // Not forEach: it would jump over the holes.
    for (let i = 0; i < value.length; i++) {
      parts.push(i === 0 ? "" : ",");
      write(resolve(value[i], String(i)), `${path}[${String(i)}]`, depth + 1, parts, out);
    }
    parts.push("]");
    return;
  }
  if (Object.prototype.toString.call(value) !== "[object Object]") {
    // A Map, a Set, a RegExp …: JSON would write {} and lose what is in it.
    throw invalid(path, "this kind of object can't be encrypted: make it a plain object first");
  }
  parts.push("{");
  let first = true;
  for (const [name, child] of Object.entries(value)) {
    const item = resolve(child, name);
    if (item !== undefined) {
      const inner = join(path, name);
      atPath(inner, () => {
        checkText(name);
      });
      parts.push(first ? "" : ",", JSON.stringify(name), ":");
      write(item, inner, depth + 1, parts, out);
      first = false;
    }
  }
  parts.push("}");
}

function writeValue(value: unknown, path: string, out: Document): string {
  if (types.isDate(value)) {
    out.dates.push(path);
    return `"${dateToText(value)}"`;
  }
  if (types.isUint8Array(value)) {
    out.bytes.push(path);
    const { buffer, byteOffset, length } = value;
    return `"${Buffer.from(buffer, byteOffset, length).toString("base64url")}"`;
  }
  if (typeof value === "string") {
    checkText(value);
    return JSON.stringify(value);
  }
  encodeValue(value); // checks it, as `encrypt` does
  return Object.is(value, -0) ? "-0" : String(value);
}

/** The path of a field, written as the engine does. */
function join(path: string, name: string): string {
  return path === "" ? name : `${path}.${name}`;
}

/** Whether two documents with these rules can go in one request. */
export function canJoin(rules: Rules): boolean {
  // Such a pattern is a path from the top, and in a list there is one more level.
  return !rules.patterns.some((pattern) => /[.[]/.test(pattern));
}

/** The request for one document as it is, or for several as a list. */
export function writeRequest(
  kind: "data" | "encrypted",
  documents: Document[],
  rules: Rules,
): string {
  const [only] = documents;
  const alone = documents.length === 1 && only !== undefined;
  const paths = (of: (document: Document) => string[]): string =>
    JSON.stringify(
      alone ? of(only) : documents.flatMap((document, i) => of(document).map((p) => inList(i, p))),
    );
  const parts = [
    `"${kind}":${alone ? only.json : `[${documents.map(({ json }) => json).join(",")}]`}`,
    `"exclude_fields":${paths(() => rules.fields)}`,
    `"exclude_patterns":${JSON.stringify(rules.patterns)}`,
  ];
  if (kind === "data") {
    parts.push(`"date_fields":${paths((d) => d.dates)}`, `"bytes_fields":${paths((d) => d.bytes)}`);
  } else {
    // Always, so that an error can name the fields.
    parts.push('"fail_gracefully":true');
  }
  return `{${parts.join(",")}}`;
}

/** A path in document `i` of a list. */
function inList(i: number, path: string): string {
  return `[${String(i)}]${path.startsWith("[") ? "" : "."}${path}`;
}

/** Reads the answer to a request with this many documents. */
export function readAnswer(kind: "data" | "encrypted", answer: string, count: number): Answered[] {
  const body = parse(answer);
  const document = isObject(body) ? body[kind] : undefined;
  const meta = isObject(body) ? body["meta"] : undefined;
  if (typeof document !== "object" || document === null) {
    throw brokenAnswer();
  }
  const paths = (name: string): string[] => {
    const list = isObject(meta) ? (meta[name] ?? []) : [];
    if (!Array.isArray(list) || !list.every((path) => typeof path === "string")) {
      throw brokenAnswer();
    }
    return list;
  };
  const [failed, dates, bytes] = [
    paths("failed_fields"),
    paths("date_fields"),
    paths("bytes_fields"),
  ];
  if (count === 1) {
    return [{ document, failed, dates, bytes }];
  }
  if (!Array.isArray(document) || document.length !== count) {
    throw brokenAnswer();
  }
  const out = document.map((item: unknown): Answered => ({
    document: item,
    failed: [],
    dates: [],
    bytes: [],
  }));
  const share = (all: string[], of: (one: Answered) => string[]): void => {
    for (const path of all) {
      const [, i, rest] = /^\[(\d+)\]\.?(.*)$/s.exec(path) ?? [];
      const one = out[Number(i)];
      if (one === undefined || rest === undefined) {
        throw brokenAnswer();
      }
      of(one).push(rest);
    }
  };
  share(failed, (one) => one.failed);
  share(dates, (one) => one.dates);
  share(bytes, (one) => one.bytes);
  return out;
}

/** `JSON.parse`, but a number that a `number` can't hold exactly stays an `ExactDecimal`. */
function parse(json: string): unknown {
  type Reviver = (key: string, value: unknown, context: { source?: string }) => unknown;
  const reviver: Reviver = (_, value, { source = "" }) =>
    typeof value === "number" && source !== String(value) ? new ExactDecimal(source) : value;
  try {
    return JSON.parse(json, reviver as (key: string, value: unknown) => unknown);
  } catch {
    throw brokenAnswer(); // without the cause, which quotes the document
  }
}

/** Turns numbers, dates and bytes into JavaScript's, in place. */
export function finish(answered: Answered, numbers: Numbers): unknown {
  const dates = new Set(answered.dates);
  const bytes = new Set(answered.bytes);
  let found = 0;
  const read = (value: unknown, path: string): unknown => {
    if (value instanceof ExactDecimal || (typeof value === "number" && numbers === "exact")) {
      return readNumber(String(value), numbers);
    }
    if (typeof value !== "string" || !(dates.has(path) || bytes.has(path))) {
      return value;
    }
    found++;
    return dates.has(path) ? textToDate(value) : new Uint8Array(Buffer.from(value, "base64url"));
  };
  const walk = (parent: object, name: string | number, path: string): void => {
    const value: unknown = Reflect.get(parent, name);
    if (typeof value === "object" && value !== null && !(value instanceof ExactDecimal)) {
      visit(value, path);
      return;
    }
    const result = atPath(path, () => read(value, path));
    if (result !== value) {
      // Not an assignment: a field may be called __proto__.
      Object.defineProperty(parent, name, {
        value: result,
        configurable: true,
        enumerable: true,
        writable: true,
      });
    }
  };
  const visit = (node: object, path: string): void => {
    if (Array.isArray(node)) {
      node.forEach((_, i) => {
        walk(node, i, `${path}[${String(i)}]`);
      });
    } else {
      for (const name of Object.keys(node)) {
        walk(node, name, join(path, name));
      }
    }
  };
  visit(answered.document as object, "");
  const wanted = answered.dates.length + answered.bytes.length;
  if (found !== wanted || answered.bytes.some((path) => dates.has(path))) {
    throw invalid("", "two fields of the document have the same path, so their types are unclear");
  }
  return answered.document;
}

const INTEGER = /^(?:0|-?[1-9]\d{0,18})$/;

function readNumber(source: string, numbers: Numbers): number | bigint | string {
  const number = numbers === "exact" ? undefined : exactNumber(source);
  if (number !== undefined) {
    return number;
  }
  if (numbers === "strict") {
    throw new EnQryptError(
      "INVALID_VALUE",
      "the number has more digits than a JavaScript number can hold: use the exactNumbers option",
    );
  }
  if (INTEGER.test(source) && BigInt.asIntN(64, BigInt(source)) === BigInt(source)) {
    return BigInt(source);
  }
  return source;
}

/** Adds the field's path to an error. */
function atPath<T>(path: string, work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof EnQryptError) {
      throw invalid(path, error.message);
    }
    throw error;
  }
}

function invalid(path: string, message: string): EnQryptError {
  return new EnQryptError("INVALID_VALUE", path === "" ? message : `${path}: ${message}`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
