/** The protocol versions that this SDK speaks. A new one is a new file, and one line here. */
import { brokenAnswer, type Exchange } from "../wire.ts";
import type { Adapter } from "./adapter.ts";
import { AdapterV1 } from "./v1.ts";

const ADAPTERS: ReadonlyMap<number, new (exchange: Exchange) => Adapter> = new Map([
  [1, AdapterV1],
]);

export const VERSIONS: readonly number[] = [...ADAPTERS.keys()];

export function adapterFor(version: number, exchange: Exchange): Adapter {
  const Version = ADAPTERS.get(version);
  if (Version === undefined) {
    throw brokenAnswer(); // the engine chose a version that it wasn't offered
  }
  return new Version(exchange);
}
