import { EnQryptError } from "../errors.ts";

/** What a call may do with the connection: until when, and more time after each answer. */
export interface Turn {
  readonly signal: AbortSignal;
  restart: () => void;
}

/** The time limit of one request at a time, and the caller's own way to stop. */
export class Limit implements Turn {
  readonly signal: AbortSignal;
  readonly #timeUp = new AbortController();
  readonly #milliseconds: number;
  #timer: NodeJS.Timeout | undefined;

  constructor(milliseconds: number, abortSignal?: AbortSignal) {
    this.#milliseconds = milliseconds;
    this.signal =
      abortSignal === undefined
        ? this.#timeUp.signal
        : AbortSignal.any([this.#timeUp.signal, abortSignal]);
    this.restart();
  }

  /** For the next request of the same call. */
  restart(): void {
    this.stop();
    this.#timer = setTimeout(() => {
      this.#timeUp.abort(
        new EnQryptError(
          "CANNOT_CONNECT",
          `no answer from the engine within ${String(this.#milliseconds)} ms`,
        ),
      );
    }, this.#milliseconds);
  }

  stop(): void {
    clearTimeout(this.#timer);
  }
}

/** What stopped it: our error, or whatever the caller gave, as Node's own functions do. */
export function reasonOf(signal: AbortSignal): Error {
  return signal.reason as Error;
}
