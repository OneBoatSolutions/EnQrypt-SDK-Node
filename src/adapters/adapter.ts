import type { EnQryptError } from "../errors.ts";

/** Stands in a list for a value that the engine refused. It doesn't say why. */
export const REFUSED: unique symbol = Symbol("refused");
export type Refused = typeof REFUSED;

/** Stands for a value that was not sent, because no request could hold it. */
export const TOO_LARGE: unique symbol = Symbol("too large");
export type TooLarge = typeof TOO_LARGE;

/**
 * One version of the protocol. This is the only place that knows it: its limits, its bytes and
 * its reason numbers. Values are typed bytes, as `values.ts` makes them.
 */
export interface Adapter {
  /** Any number of values, sent in as many requests as needed. The order is kept. */
  encryptMany(
    appId: string,
    values: readonly Uint8Array[],
  ): Promise<(string | Refused | TooLarge)[]>;
  decryptMany(stored: readonly string[]): Promise<(Uint8Array | Refused | TooLarge)[]>;
  /** The request and the answer are JSON. */
  encryptJson(request: string): Promise<string>;
  decryptJson(request: string): Promise<string>;
  /** `undefined` if the engine is ready, or why it isn't. */
  status(): Promise<EnQryptError | undefined>;
}
