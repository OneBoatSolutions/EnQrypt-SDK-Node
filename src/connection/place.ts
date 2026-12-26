/** Where this server's engines listen. */
import { readdir } from "node:fs/promises";
import { checkSocket } from "./check.ts";

export interface Place {
  /** The local names of the instances that may be running, in order. */
  list(): Promise<string[]>;
  address(name: string): string;
  /** Rejects unless it is certain that the engine listens there. Called before connecting. */
  check(name: string): Promise<void>;
}

/** For tests: an option that no customer can name, because it isn't exported. */
export const PLACE: unique symbol = Symbol("place");

const NAME = /^[a-z0-9][a-z0-9-]{0,15}$/;
const ENGINES = "/run/enqrypt/apps";
const PIPES = "\\\\.\\pipe\\";
const PREFIX = "enqrypt-engine-";

export async function namesIn(folder: string, prefix: string): Promise<string[]> {
  let files: string[];
  try {
    files = await readdir(folder);
  } catch {
    return []; // EnQrypt isn't installed here, or nothing is running
  }
  const names = files.filter((f) => f.startsWith(prefix)).map((f) => f.slice(prefix.length));
  return [...new Set(names)].filter((name) => NAME.test(name)).sort();
}

const linux: Place = {
  list: () => namesIn(ENGINES, ""),
  address: (name) => `${ENGINES}/${name}/socket`,
  check: (name) => checkSocket(linux.address(name)),
};

const windows: Place = {
  list: () => namesIn(PIPES, PREFIX),
  address: (name) => PIPES + PREFIX + name,
  // Node can't ask who owns a pipe. Until a native part does, Windows is for testing only.
  check: () => Promise.resolve(),
};

export const systemPlace: Place = process.platform === "win32" ? windows : linux;
