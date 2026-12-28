/**
 * JavaScript values as the protocol's typed bytes, and back: one byte for the type, then the
 * value. A value comes back with the type it had. What can't be kept exactly is an error, and no
 * error ever says what the value was.
 */
import { types } from "node:util";
import { ExactDecimal } from "./decimal.ts";
import { EnQryptError } from "./errors.ts";

/** What `encrypt` takes, besides `null`. */
export type EncryptableValue =
  string | number | bigint | boolean | Date | Uint8Array | ExactDecimal;

/** What `decrypt` gives, besides `null`. */
export type DecryptedValue = string | number | bigint | boolean | Date | Uint8Array;

const TEXT = 1;
const INTEGER = 2;
const DECIMAL = 3;
const BOOLEAN = 4;
const DATE = 5;
const JSON_TEXT = 6;
const BYTES = 7;

const MIN_INTEGER = -(2n ** 63n);
const MAX_INTEGER = 2n ** 63n - 1n;

/** Half of a surrogate pair, which UTF-8 can't hold: Node would replace it without a word. */
const LONE_SURROGATE = /\p{Surrogate}/u;

// `ignoreBOM` keeps a byte order mark at the start of a text; without it, it would be dropped.
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** One value as typed bytes. */
export function encodeValue(value: unknown): Uint8Array {
  switch (typeof value) {
    case "string":
      checkText(value);
      return tagged(TEXT, Buffer.from(value, "utf8"));
    case "number":
      if (!Number.isFinite(value)) {
        throw invalid("NaN and infinite numbers can't be encrypted");
      }
      // -0 is not the integer 0, so it is kept as a decimal.
      return Number.isSafeInteger(value) && !Object.is(value, -0)
        ? integer(BigInt(value))
        : tagged(DECIMAL, Buffer.from(Object.is(value, -0) ? "-0" : String(value), "latin1"));
    case "bigint":
      if (value < MIN_INTEGER || value > MAX_INTEGER) {
        throw invalid("a bigint must fit in 64 bits");
      }
      return integer(value);
    case "boolean":
      return tagged(BOOLEAN, Uint8Array.of(value ? 1 : 0));
    case "object":
      if (types.isDate(value)) {
        return tagged(DATE, Buffer.from(dateToText(value), "latin1"));
      }
      if (types.isUint8Array(value)) {
        return tagged(BYTES, value);
      }
      if (value instanceof ExactDecimal) {
        return tagged(DECIMAL, Buffer.from(value.toString(), "latin1"));
      }
      throw invalid("objects and arrays can't be encrypted as one value: use deepEncrypt");
    default:
      throw invalid(`a value of type ${typeof value} can't be encrypted`);
  }
}

/**
 * Typed bytes as a value. With `exactNumbers`, every integer is a `bigint` and every decimal is
 * text; without it, a number that a JavaScript `number` can't hold exactly is an error.
 */
export function decodeValue(bytes: Uint8Array, exactNumbers: boolean): DecryptedValue {
  const body = bytes.subarray(1);
  switch (bytes[0]) {
    case TEXT:
    case JSON_TEXT: // this SDK never writes one; its text is the most that can be promised
      return text(body);
    case INTEGER: {
      if (body.length !== 8) {
        throw unreadable();
      }
      const value = new DataView(body.buffer, body.byteOffset, 8).getBigInt64(0);
      if (exactNumbers) {
        return value;
      }
      const number = Number(value);
      if (!Number.isSafeInteger(number)) {
        throw inexact();
      }
      return number;
    }
    case DECIMAL: {
      const value = text(body);
      const number = exactNumber(value);
      if (exactNumbers) {
        return value;
      }
      if (number === undefined) {
        throw inexact();
      }
      return number;
    }
    case BOOLEAN:
      if (body.length !== 1 || (body[0] !== 0 && body[0] !== 1)) {
        throw unreadable();
      }
      return body[0] === 1;
    case DATE:
      return textToDate(text(body));
    case BYTES:
      return new Uint8Array(body); // a copy: the answer's memory holds other values too
    default:
      throw unreadable();
  }
}

/** Whether UTF-8 can hold a text. */
export function isWhole(value: string): boolean {
  return !LONE_SURROGATE.test(value);
}

/** Text that UTF-8 can hold, or an error. */
export function checkText(value: string): void {
  if (!isWhole(value)) {
    throw invalid("the text has half of a surrogate pair, so it can't be stored exactly");
  }
}

/** A date as RFC 3339 text in UTC. */
export function dateToText(date: Date): string {
  const time = date.getTime();
  if (Number.isNaN(time)) {
    throw invalid("the date is invalid");
  }
  const result = new Date(time).toISOString();
  if (result.length !== 24) {
    throw invalid("the date's year must be between 0 and 9999"); // RFC 3339 has four digits
  }
  return result;
}

const RFC_3339 = /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}:\d{2}(?:\.(\d+))?(?:Z|[+-]\d{2}:\d{2}))?$/;

/** The opposite. Other programs may have written it, so it is checked like a stranger's. */
export function textToDate(value: string): Date {
  const [, day, fraction] = RFC_3339.exec(value) ?? [];
  const date = new Date(value);
  if (day === undefined || Number.isNaN(date.getTime()) || !isDay(day)) {
    throw invalid("the stored date can't be read as a Date");
  }
  if (fraction !== undefined && /[1-9]/.test(fraction.slice(3))) {
    throw invalid("the stored date is more exact than a Date, which holds milliseconds");
  }
  return date;
}

/** JavaScript takes February 30 for March 2. */
function isDay(day: string): boolean {
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day);
}

/**
 * The number that a text such as `12.50` names, or `undefined` if a `number` can't hold it
 * exactly: it would come back with other digits.
 */
export function exactNumber(value: string): number | undefined {
  const wanted = digitsOf(value);
  const number = Number(value);
  const got = digitsOf(String(number));
  return got !== undefined && wanted?.digits === got.digits && wanted.exponent === got.exponent
    ? number
    : undefined;
}

const NUMBER = /^-?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

/** A number's digits without the zeros around them, and its power of ten: `12.50` is 125, -1. */
function digitsOf(value: string): { digits: string; exponent: number } | undefined {
  const [, whole, fraction = "", power = "0"] = NUMBER.exec(value) ?? [];
  if (whole === undefined) {
    return undefined;
  }
  const all = whole + fraction;
  let start = 0;
  let end = all.length;
  while (all[start] === "0") {
    start++;
  }
  if (start === end) {
    return { digits: "0", exponent: 0 };
  }
  while (all[end - 1] === "0") {
    end--;
  }
  return {
    digits: all.slice(start, end),
    exponent: Number(power) - fraction.length + (all.length - end),
  };
}

function tagged(type: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(1 + body.length);
  out[0] = type;
  out.set(body, 1);
  return out;
}

function integer(value: bigint): Uint8Array {
  const out = new Uint8Array(9);
  out[0] = INTEGER;
  new DataView(out.buffer).setBigInt64(1, value);
  return out;
}

function text(body: Uint8Array): string {
  try {
    return utf8.decode(body);
  } catch {
    throw unreadable();
  }
}

function invalid(message: string): EnQryptError {
  return new EnQryptError("INVALID_VALUE", message);
}

function inexact(): EnQryptError {
  return invalid(
    "the stored number has more digits than a JavaScript number can hold: use the exactNumbers option",
  );
}

function unreadable(): EnQryptError {
  return new EnQryptError(
    "INCOMPATIBLE",
    "the stored value has a type that this SDK can't read: update @cipherion/enqrypt",
  );
}
