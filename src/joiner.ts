import type { Turn } from "./connection/limit.ts";
import { reasonOf } from "./connection/limit.ts";
import { MAX_WAITING, tooManyWaiting } from "./connection/pool.ts";
import { EnQryptError } from "./errors.ts";

/** What fits in one request, whatever the values are: no answer to it is longer than 16 MB. */
export const MAX_VALUES = 1000;
const MAX_BYTES = 1024 * 1024;

/** How much a call sends. */
export interface Size {
  values: number;
  bytes: number;
}

interface Call<Sent, Got> {
  sent: readonly Sent[];
  size: Size;
  signal: AbortSignal;
  resolve: (got: Got[]) => void;
  reject: (error: unknown) => void;
}

interface Line<Sent, Got> {
  waiting: Set<Call<Sent, Got>>;
  /** The calls in the running request that still want its answer. */
  running: Set<Call<Sent, Got>>;
  stop: AbortController;
}

/**
 * Sends the calls that are made while the engine is busy together, as one request: the engine
 * works on one at a time, and a request takes as long for one value as for a hundred.
 *
 * Each call gets its own part of the answer, or its own error.
 */
export class Joiner<Sent, Got> {
  readonly #send: (sent: Sent[], turn: Turn) => Promise<Got[]>;
  readonly #lines = new Map<string, Line<Sent, Got>>();

  /** `send` gives one answer for each thing sent, in the same order. */
  constructor(send: (sent: Sent[], turn: Turn) => Promise<Got[]>) {
    this.#send = send;
  }

  /** Only calls with the same `key` are joined. A large call goes out by itself, at once. */
  add(key: string, sent: Sent[], size: Size, turn: Turn): Promise<Got[]> {
    if (size.values > MAX_VALUES || size.bytes > MAX_BYTES) {
      return this.#send(sent, turn);
    }
    return new Promise((resolve, reject) => {
      const { signal } = turn;
      signal.throwIfAborted();
      const line = this.#lines.get(key) ?? this.#start(key);
      if (line.waiting.size >= MAX_WAITING) {
        throw tooManyWaiting();
      }
      const call = { sent, size, signal, resolve, reject };
      line.waiting.add(call);
      const leave = (): void => {
        line.waiting.delete(call);
        if (line.running.delete(call) && line.running.size === 0) {
          line.stop.abort(signal.reason); // nobody wants the answer any more
        }
        reject(reasonOf(signal));
      };
      signal.addEventListener("abort", leave, { once: true });
    });
  }

  #start(key: string): Line<Sent, Got> {
    const line = {
      waiting: new Set<never>(),
      running: new Set<never>(),
      stop: new AbortController(),
    };
    this.#lines.set(key, line);
    // After the calls that the program makes in the same moment, as with `Promise.all`.
    queueMicrotask(() => void this.#work(key, line));
    return line;
  }

  async #work(key: string, line: Line<Sent, Got>): Promise<void> {
    while (line.waiting.size > 0) {
      await this.#run(line, takeSome(line.waiting));
    }
    this.#lines.delete(key);
  }

  /** One request for these calls. It never rejects: the calls do. */
  async #run(line: Line<Sent, Got>, calls: Call<Sent, Got>[]): Promise<void> {
    line.running = new Set(calls);
    line.stop = new AbortController();
    const turn = { signal: line.stop.signal, restart: () => undefined }; // each call has its own limit
    try {
      const got = await this.#send(
        calls.flatMap((call) => call.sent),
        turn,
      );
      let start = 0;
      for (const { sent, resolve } of calls) {
        resolve(got.slice(start, (start += sent.length)));
      }
    } catch (error) {
      if (calls.length > 1 && error instanceof EnQryptError && error.code === "REFUSED") {
        // One call's mistake must not fail the others.
        for (const call of calls.filter(({ signal }) => !signal.aborted)) {
          await this.#run(line, [call]);
        }
        return;
      }
      for (const { reject } of calls) {
        reject(ownCopy(error));
      }
    }
  }
}

/** The first calls that fit in one request together. */
function takeSome<Sent, Got>(waiting: Set<Call<Sent, Got>>): Call<Sent, Got>[] {
  const calls: Call<Sent, Got>[] = [];
  let values = 0;
  let bytes = 0;
  for (const call of waiting) {
    values += call.size.values;
    bytes += call.size.bytes;
    if (values > MAX_VALUES || bytes > MAX_BYTES) {
      break;
    }
    calls.push(call);
    waiting.delete(call);
  }
  return calls;
}

/** Programs add their own details to an error, which must not end up in another call's error. */
function ownCopy(error: unknown): unknown {
  return error instanceof EnQryptError
    ? new EnQryptError(error.code, error.message, { reason: error.reason, cause: error.cause })
    : error;
}
