import { EnQryptError } from "./errors.ts";

const JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/** An exact decimal number, such as an amount of money. Make one with {@link decimal}. */
export class ExactDecimal {
  readonly #text: string;

  constructor(text: string) {
    if (typeof text !== "string" || !JSON_NUMBER.test(text)) {
      throw new EnQryptError(
        "INVALID_VALUE",
        'an exact decimal is given as text, such as decimal("12.50")',
      );
    }
    this.#text = text;
  }

  /** The number, digit for digit as it was given. */
  toString(): string {
    return this.#text;
  }

  toJSON(): string {
    return this.#text;
  }
}

/**
 * An exact decimal number to encrypt. Every digit is kept, also zeros at the end.
 *
 * To get all of them back, decrypt with the `exactNumbers` option, which gives decimals as text.
 * Without it you get a `number`, or an error if a `number` can't hold it exactly.
 *
 * @example
 * ```ts
 * await enq.encrypt(decimal("12.50"));
 * ```
 *
 * @throws EnQryptError `INVALID_VALUE` if the text isn't a number.
 */
export function decimal(text: string): ExactDecimal {
  return new ExactDecimal(text);
}
