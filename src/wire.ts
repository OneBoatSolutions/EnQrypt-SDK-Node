/** Reading and writing messages: big-endian numbers, and `LP(x)`: a length in 4 bytes, then x. */
import { EnQryptError } from "./errors.ts";

/** The longest message, both ways, without its own length. */
export const MAX_MESSAGE: number = 16 * 1024 * 1024;

/**
 * Sends one request, without its length, and gives what `read` makes of the answer. If `read`
 * throws, the answer broke the protocol, and the connection must be closed.
 */
export type Exchange = <T>(request: Uint8Array, read: (answer: Uint8Array) => T) => Promise<T>;

/** Parts of a message: a number is one byte. */
export function message(...parts: (number | Uint8Array)[]): Uint8Array {
  return Buffer.concat(
    parts.map((part) => (typeof part === "number" ? Uint8Array.of(part) : part)),
  );
}

export function u32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);
  return out;
}

/** Reads an answer from left to right. Every length is checked before it is used. */
export class Reader {
  #rest: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.#rest = bytes;
  }

  take(length: number): Uint8Array {
    if (length > this.#rest.length) {
      throw brokenAnswer();
    }
    const taken = this.#rest.subarray(0, length);
    this.#rest = this.#rest.subarray(length);
    return taken;
  }

  u8(): number {
    return this.#number(1);
  }

  u16(): number {
    return this.#number(2);
  }

  u32(): number {
    return this.#number(4);
  }

  lp(): Uint8Array {
    return this.take(this.u32());
  }

  /** Everything that is left. */
  rest(): Uint8Array {
    return this.take(this.#rest.length);
  }

  /** Nothing may be left over. */
  finish(): void {
    if (this.#rest.length > 0) {
      throw brokenAnswer();
    }
  }

  #number(size: number): number {
    return this.take(size).reduce((sum, byte) => sum * 256 + byte, 0);
  }
}

/** The engine's answer doesn't follow the protocol. The connection can't be used any more. */
export function brokenAnswer(): EnQryptError {
  return new EnQryptError(
    "INCOMPATIBLE",
    "the engine's answer can't be read: update EnQrypt on this server, and @cipherion/enqrypt",
  );
}
