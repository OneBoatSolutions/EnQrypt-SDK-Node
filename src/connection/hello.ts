/**
 * The first request on each connection: which protocol version to speak, and whose engine this
 * is. Its format never changes; more may be added at the end of the answer.
 */
import { brokenAnswer, message, Reader } from "../wire.ts";

export interface Hello {
  /** The highest version that both speak, or 0 if there is none. */
  version: number;
  release: string;
  appId: string;
  instanceId: string;
}

export function helloRequest(versions: readonly number[]): Uint8Array {
  return message(7, versions.length, ...versions.flatMap((v) => [v >> 8, v & 0xff]));
}

/** `undefined` if the engine is older than hello, so that it can't say whose it is. */
export function readHello(answer: Uint8Array): Hello | undefined {
  const reader = new Reader(answer);
  const kind = reader.u8();
  if (kind === 1) {
    return undefined;
  }
  if (kind !== 0) {
    throw brokenAnswer();
  }
  const version = reader.u16();
  reader.take(reader.u8()); // the operations it knows: every engine with hello knows ours
  const text = (): string => Buffer.from(reader.lp()).toString("utf8");
  return { version, release: text(), appId: text(), instanceId: text() };
}
