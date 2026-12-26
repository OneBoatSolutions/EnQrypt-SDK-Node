import { EnQryptError } from "./errors.ts";
import type { ExcludeOptions } from "./json.ts";
import { checkOptions } from "./settings.ts";

export interface MigrationProgress {
  total: number;
  processed: number;
  successful: number;
  failed: number;
  /** From 0 to 100, rounded. */
  percentage: number;
}

export interface MigrationOptions<Item = unknown> {
  /** How many documents at a time, from 1 to 100. Default: 10. */
  batchSize?: number | undefined;
  /** How long to wait after each batch, in milliseconds. Default: 1000. */
  delayBetweenBatches?: number | undefined;
  /** How often to try each document in all, from 1 to 10. Default: 3. */
  maxRetries?: number | undefined;
  /** Called after each document. An error that it throws is ignored. */
  onProgress?: ((progress: MigrationProgress) => void) | undefined;
  /** Called for each document that failed. An error that it throws is ignored. */
  onError?: ((error: EnQryptError, item: Item) => void) | undefined;
  /** The options of `deepEncrypt` and `deepDecrypt`. */
  exclusionOptions?: ExcludeOptions | undefined;
  /** Stops the migration. It then rejects with the signal's reason. */
  abortSignal?: AbortSignal | undefined;
}

export interface MigrationResult<Result, Item = unknown> {
  /** In the order of the items. */
  successful: Result[];
  /** In the order of the items. */
  failed: { item: Item; error: EnQryptError }[];
  summary: MigrationProgress;
}

/** Does `work` for every item, a batch at a time. */
export async function migrate<Item, Result>(
  items: readonly Item[],
  options: MigrationOptions<Item>,
  work: (item: Item) => Promise<Result>,
): Promise<MigrationResult<Result, Item>> {
  checkOptions(options, [
    "batchSize",
    "delayBetweenBatches",
    "maxRetries",
    "onProgress",
    "onError",
    "exclusionOptions",
    "abortSignal",
  ]);
  if (!Array.isArray(items)) {
    throw new EnQryptError("INVALID_VALUE", "give the documents as an array");
  }
  const { onProgress, onError, abortSignal } = options;
  const batchSize = Math.floor(within(options, "batchSize", 10, 1, 100));
  const delay = within(options, "delayBetweenBatches", 1000, 0, 2 ** 31 - 1);
  const tries = within(options, "maxRetries", 3, 1, 10);

  const total = items.length;
  const summary = { total, processed: 0, successful: 0, failed: 0, percentage: 100 };
  const results: ({ result: Result } | { item: Item; error: EnQryptError })[] = [];

  const one = async (item: Item): Promise<(typeof results)[number]> => {
    try {
      const result = await withRetries(() => work(item), tries, abortSignal);
      summary.successful++;
      return { result };
    } catch (error) {
      if (!(error instanceof EnQryptError) || error.code === "CLOSED" || abortSignal?.aborted) {
        throw error; // not this item's fault: the whole migration stops
      }
      summary.failed++;
      ignoreErrors(() => onError?.(error, item));
      return { item, error };
    } finally {
      summary.processed++;
      summary.percentage = Math.round((summary.processed / total) * 100);
      ignoreErrors(() => onProgress?.({ ...summary }));
    }
  };

  for (let start = 0; start < total; start += batchSize) {
    if (start > 0) {
      await sleep(delay, abortSignal);
    }
    results.push(...(await Promise.all(items.slice(start, start + batchSize).map(one))));
  }
  return {
    successful: results.flatMap((r) => ("result" in r ? [r.result] : [])),
    failed: results.flatMap((r) => ("error" in r ? [r] : [])),
    summary,
  };
}

/** Tries again only if the same call may work later, and waits longer each time. */
async function withRetries<T>(
  work: () => Promise<T>,
  tries: number,
  signal: AbortSignal | undefined,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (attempt >= tries || !(error instanceof EnQryptError) || !error.isRetryable()) {
        throw error;
      }
      await sleep(1000 * attempt + Math.random() * 500, signal);
    }
  }
}

function sleep(milliseconds: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const stop = (): void => {
      clearTimeout(timer);
      reject(signal?.reason as Error);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, milliseconds);
    signal?.addEventListener("abort", stop, { once: true });
  });
}

/** A number outside the limits becomes the nearest one inside, as in `@cipherion/client`. */
function within(
  options: MigrationOptions<never>,
  name: "batchSize" | "delayBetweenBatches" | "maxRetries",
  usual: number,
  least: number,
  most: number,
): number {
  const value: unknown = options[name] ?? usual;
  if (typeof value !== "number" || Number.isNaN(value)) {
    throw new EnQryptError("INVALID_SETTINGS", `${name} must be a number`);
  }
  return Math.min(Math.max(value, least), most);
}

/** This SDK never logs, and a mistake in the program's callback must not stop a migration. */
function ignoreErrors(callback: () => void): void {
  try {
    callback();
  } catch {
    // as documented on the options
  }
}
