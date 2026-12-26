/** Where this server's engines listen. */
import { readdir } from "node:fs/promises";
import { Channel } from "./channel.ts";
import { checkSocket } from "./check.ts";
import { openPipe, serviceAccount } from "./pipe.ts";

export interface Place {
  /** The local names of the instances that may be running, in order. */
  list(): Promise<string[]>;
  /** Rejects, with nothing sent, unless it is certain that the engine listens there. */
  connect(name: string, signal: AbortSignal): Promise<Channel>;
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
  connect: async (name, signal) => {
    const socket = `${ENGINES}/${name}/socket`;
    await checkSocket(socket);
    return Channel.open(socket, signal);
  },
};

const windows: Place = {
  list: () => namesIn(PIPES, PREFIX),
  // The pipe has the name of the engine's service.
  connect: async (name, signal) =>
    Channel.on(await openPipe(PIPES + PREFIX + name, serviceAccount(PREFIX + name), signal)),
};

export const systemPlace: Place = process.platform === "win32" ? windows : linux;
