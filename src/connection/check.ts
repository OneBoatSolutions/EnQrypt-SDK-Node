/**
 * Linux: is it really the engine that listens there? If it is stopped, another program could
 * take its place and be sent plaintext. Node can't ask who is on the other side of a socket, but
 * the owners and permissions of the files on the way say who can have put it there.
 */
import type { Stats } from "node:fs";
import { lstat } from "node:fs/promises";
import { dirname } from "node:path";
import { EnQryptError } from "../errors.ts";

/** Refuses unless only root, or the one account of this engine, can have made this socket. */
export async function checkSocket(socket: string): Promise<void> {
  const folder = dirname(socket);
  const apps = dirname(folder);
  const [root, list, own, end] = await Promise.all([
    lstat(dirname(apps)),
    lstat(apps),
    lstat(folder),
    lstat(socket),
  ]);
  if (!isTrusted({ root, list, own, end }, process.geteuid?.())) {
    throw new EnQryptError(
      "CANNOT_CONNECT",
      `${socket} can't be trusted: its folders and owners aren't as EnQrypt makes them. Nothing was sent`,
    );
  }
}

/** What the check looks at. */
export type File = Pick<Stats, "uid" | "mode" | "isDirectory" | "isSocket">;

interface Files {
  /** `/run/enqrypt` and `/run/enqrypt/apps`. */
  root: File;
  list: File;
  /** The instance's folder, and the socket in it. */
  own: File;
  end: File;
}

const GROUP_WRITES = 0o020;
const OTHERS_WRITE = 0o002;

export function isTrusted({ root, list, own, end }: Files, me: number | undefined): boolean {
  const folder = (file: File): boolean =>
    file.isDirectory() && (file.mode & (GROUP_WRITES | OTHERS_WRITE)) === 0;
  return (
    folder(root) &&
    root.uid === 0 &&
    folder(list) &&
    list.uid === 0 &&
    folder(own) &&
    own.uid !== me &&
    end.isSocket() &&
    end.uid === own.uid &&
    (end.mode & OTHERS_WRITE) === 0 // its group is the app's, which must be able to connect
  );
}
