import { EnQryptError } from "../errors.ts";
import { Channel } from "./channel.ts";
import { helloRequest, readHello } from "./hello.ts";
import type { Place } from "./place.ts";

/** Which engine to use: any of the app's, or exactly one. */
export interface Wanted {
  appId: string;
  instanceId: string | undefined;
}

/** A connection to the right engine, and the protocol version that both speak. */
export interface Found {
  name: string;
  channel: Channel;
  version: number;
}

/** Why an engine isn't the one: the first of these that happened explains the most. */
type Problem =
  | { kind: "no common version"; release: string }
  | { kind: "instance of another app" }
  | { kind: "too old" }
  | { kind: "not trusted"; error: EnQryptError }
  | { kind: "not for this account" }
  | { kind: "no answer" }
  | { kind: "other" };

/** An engine that takes longer to say who it is doesn't hold up the others. */
const HELLO_LIMIT = 5000;

/**
 * The first engine, in the order of their names, that is this app's (and this instance's). All
 * are asked at once. Plaintext is only ever sent to the one that this returns.
 */
export async function findEngine(
  place: Place,
  wanted: Wanted,
  versions: readonly number[],
  signal: AbortSignal,
): Promise<Found> {
  const names = await place.list();
  const answers = names.map((name) => knock(place, name, wanted, versions, signal));
  const problems: Problem[] = [];
  for (const [i, answer] of answers.entries()) {
    const result = await answer;
    if ("channel" in result) {
      for (const other of answers.slice(i + 1)) {
        void other.then((it) => {
          if ("channel" in it) {
            it.channel.close();
          }
        });
      }
      return result;
    }
    problems.push(result);
  }
  signal.throwIfAborted();
  throw explain(problems, wanted, versions);
}

/** Connects to one engine and asks whose it is. Never rejects. */
export async function knock(
  place: Place,
  name: string,
  wanted: Wanted,
  versions: readonly number[],
  signal: AbortSignal,
): Promise<Found | Problem> {
  let channel: Channel | undefined;
  const slow = new AbortController();
  const timer = setTimeout(() => {
    slow.abort();
  }, HELLO_LIMIT);
  try {
    const both = AbortSignal.any([signal, slow.signal]);
    await place.check(name);
    channel = await Channel.open(place.address(name), both);
    const hello = readHello(await channel.request(helloRequest(versions), both));
    if (hello === undefined) {
      return { kind: "too old" };
    }
    const rightInstance = wanted.instanceId === undefined || hello.instanceId === wanted.instanceId;
    if (hello.appId !== wanted.appId) {
      const named = wanted.instanceId !== undefined && rightInstance;
      return { kind: named ? "instance of another app" : "other" };
    }
    if (!rightInstance) {
      return { kind: "other" };
    }
    if (!versions.includes(hello.version)) {
      return { kind: "no common version", release: hello.release };
    }
    const found = { name, channel, version: hello.version };
    channel = undefined; // it is the caller's now
    return found;
  } catch (error) {
    if (error instanceof EnQryptError && channel === undefined && !signal.aborted) {
      return { kind: "not trusted", error };
    }
    const code = (error as NodeJS.ErrnoException).code;
    return { kind: code === "EACCES" || code === "EPERM" ? "not for this account" : "no answer" };
  } finally {
    clearTimeout(timer);
    channel?.close();
  }
}

function explain(
  problems: readonly Problem[],
  { appId, instanceId }: Wanted,
  versions: readonly number[],
): EnQryptError {
  const of = <K extends Problem["kind"]>(kind: K): (Problem & { kind: K }) | undefined =>
    problems.find((problem): problem is Problem & { kind: K } => problem.kind === kind);
  const wanted = `app ${appId}` + (instanceId === undefined ? "" : `, instance ${instanceId}`);

  const noVersion = of("no common version");
  if (noVersion !== undefined) {
    return new EnQryptError(
      "INCOMPATIBLE",
      `this SDK speaks version ${versions.join(", ")} of EnQrypt's protocol, and the engine (release ${noVersion.release}) doesn't: update the older one`,
    );
  }
  if (of("instance of another app") !== undefined) {
    return new EnQryptError(
      "CANNOT_CONNECT",
      `the instance ${String(instanceId)} on this server belongs to another app than ${appId}: check ENQRYPT_APP_ID and ENQRYPT_INSTANCE_ID`,
    );
  }
  const notTrusted = of("not trusted");
  if (notTrusted !== undefined) {
    return notTrusted.error;
  }
  if (of("too old") !== undefined) {
    return new EnQryptError(
      "INCOMPATIBLE",
      `no engine on this server says that it is for ${wanted}, and one is too old to say whose it is: update EnQrypt on this server`,
    );
  }
  const hints = [
    of("not for this account") && "Some engines don't accept the account that this program runs as",
    of("no answer") && "Some engines didn't answer",
  ].filter((hint) => hint !== undefined);
  return new EnQryptError(
    "CANNOT_CONNECT",
    [`no running engine on this server for ${wanted}`, ...hints].join(". "),
  );
}
