import { EnQryptError } from "../errors.ts";
import type { Exchange } from "../wire.ts";
import { HungUp } from "./channel.ts";
import { findEngine, type Found, knock, type Wanted } from "./find.ts";
import { reasonOf, type Turn } from "./limit.ts";
import type { Place } from "./place.ts";

/** The engine takes 64 from all the app's processes together, and works on one at a time. */
const MAX_CONNECTIONS = 4;
/** Without a limit, a slow engine would fill the app's memory with waiting calls. */
export const MAX_WAITING = 10_000;

/** What a call does with the connection that it was given. */
type Task<T> = (version: number, exchange: Exchange) => Promise<T>;

/** The connections to this app's engine. */
export class Pool {
  readonly #place: Place;
  readonly #wanted: Wanted;
  readonly #versions: readonly number[];
  #idle: Found[] = [];
  #free = MAX_CONNECTIONS;
  #waiting: (() => void)[] = [];
  /** Where the engine was the last time. */
  #name: string | undefined;

  constructor(place: Place, wanted: Wanted, versions: readonly number[]) {
    this.#place = place;
    this.#wanted = wanted;
    this.#versions = versions;
  }

  async use<T>(turn: Turn, task: Task<T>): Promise<T> {
    await this.#turn(turn.signal);
    try {
      const kept = this.#kept();
      if (kept !== undefined) {
        const seen = { answer: false };
        try {
          return await this.#run(kept, turn, task, () => (seen.answer = true));
        } catch (error) {
          // The engine restarted since, so nothing was done: once more, on a new connection.
          // Any other failure is the caller's to see.
          if (!(error instanceof HungUp) || seen.answer) {
            throw error;
          }
          this.close();
        }
      }
      return await this.#run(await this.#open(turn.signal), turn, task);
    } finally {
      const next = this.#waiting.shift();
      if (next === undefined) {
        this.#free++;
      } else {
        next();
      }
    }
  }

  /** Closes the connections that nobody is using. */
  close(): void {
    for (const { channel } of this.#idle) {
      channel.close();
    }
    this.#idle = [];
  }

  async #run<T>(found: Found, turn: Turn, task: Task<T>, answered?: () => void): Promise<T> {
    const { channel, version } = found;
    try {
      return await task(version, async (request, read) => {
        const answer = await channel.request(request, turn.signal);
        answered?.();
        turn.restart();
        try {
          return read(answer);
        } catch (error) {
          channel.close(); // the answer broke the protocol
          throw error;
        }
      });
    } finally {
      if (!channel.closed) {
        this.#idle.push(found);
      }
    }
  }

  #kept(): Found | undefined {
    this.#idle = this.#idle.filter(({ channel }) => !channel.closed);
    return this.#idle.pop();
  }

  async #open(signal: AbortSignal): Promise<Found> {
    if (this.#name !== undefined) {
      const same = await knock(this.#place, this.#name, this.#wanted, this.#versions, signal);
      if ("channel" in same) {
        return same;
      }
    }
    const found = await findEngine(this.#place, this.#wanted, this.#versions, signal);
    this.#name = found.name;
    return found;
  }

  /** One of the connections' places, in the order of asking. */
  #turn(signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      if (this.#free > 0) {
        this.#free--;
        resolve();
        return;
      }
      if (this.#waiting.length >= MAX_WAITING) {
        throw tooManyWaiting();
      }
      const stop = (): void => {
        this.#waiting.splice(this.#waiting.indexOf(go), 1);
        reject(reasonOf(signal));
      };
      const go = (): void => {
        signal.removeEventListener("abort", stop);
        resolve();
      };
      signal.addEventListener("abort", stop, { once: true });
      this.#waiting.push(go);
    });
  }
}

export function tooManyWaiting(): EnQryptError {
  return new EnQryptError(
    "UNAVAILABLE",
    `${String(MAX_WAITING)} calls are waiting for the engine already: use encryptMany and decryptMany, or make fewer calls at once`,
  );
}
