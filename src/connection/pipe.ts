/**
 * Windows: is it really the engine that listens there? If it is stopped, another program could
 * take its pipe's name and be sent plaintext. The pipe's owner is the account that made it, and
 * nobody but an administrator can make one in another account's name. Node can't ask for the
 * owner, so a small native part does (`native/src/lib.rs`), on the connection that is then used.
 */
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { Socket } from "node:net";
import { EnQryptError } from "../errors.ts";
import { reasonOf } from "./limit.ts";

/** Connects, and gives a file descriptor, or a number below zero: see `native/src/lib.rs`. */
type OpenPipe = (path: string, owner: string) => number | undefined;

const NOT_THE_OWNER = -0x10000;
const NOT_FOUND = -2;
const ACCESS_DENIED = -5;
/** Each of the pipe's connections is taken. One is free again when another program hangs up. */
const BUSY = -231;
const BUSY_WAIT = 10;

/** Connects to a pipe if `owner` made it. Otherwise it sends nothing, and rejects. */
export async function openPipe(
  path: string,
  owner: string,
  signal: AbortSignal,
  open: OpenPipe = loadNative(),
): Promise<Socket> {
  for (;;) {
    signal.throwIfAborted();
    const result = open(path, owner);
    if (result !== undefined && result >= 0) {
      return new Socket({ fd: result, readable: true, writable: true });
    }
    if (result === NOT_THE_OWNER) {
      throw new EnQryptError(
        "CANNOT_CONNECT",
        `${path} can't be trusted: it wasn't made by EnQrypt's service. Nothing was sent`,
      );
    }
    if (result !== BUSY) {
      const code = result === NOT_FOUND ? "ENOENT" : result === ACCESS_DENIED ? "EACCES" : "EIO";
      throw Object.assign(new Error(`${path}: ${code} (${String(result)})`), { code });
    }
    await sleep(BUSY_WAIT, signal);
  }
}

/**
 * The account of a Windows service, `NT SERVICE\<name>`. Windows makes its ID from the name, so
 * it is known without asking anybody: https://learn.microsoft.com/windows/win32/api/ntrtl/nf-ntrtl-rtlcreateservicesid
 */
export function serviceAccount(service: string): string {
  const hash = createHash("sha1").update(service.toUpperCase(), "utf16le").digest();
  const parts = [0, 4, 8, 12, 16].map((start) => hash.readUInt32LE(start));
  return `S-1-5-80-${parts.join("-")}`;
}

/** Without it nothing can be checked, so nothing is sent. */
export function loadNative(file = `pipe-${process.platform}-${process.arch}.node`): OpenPipe {
  try {
    return createRequire(import.meta.url)(`../../native/${file}`) as OpenPipe;
  } catch (cause) {
    throw new EnQryptError(
      "INCOMPATIBLE",
      `the part of @cipherion/enqrypt that checks the engine on Windows can't be loaded (${file}). It is for 64-bit Node on x64. If you bundle your program, leave this package out of the bundle`,
      { cause },
    );
  }
}

function sleep(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = (): void => {
      clearTimeout(timer);
      reject(reasonOf(signal));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, milliseconds);
    signal.addEventListener("abort", stop, { once: true });
  });
}
