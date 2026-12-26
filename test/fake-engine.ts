/** An engine for tests: it "encrypts" by base64url, and can be told to misbehave. */
import { rm } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EnQrypt } from "../src/client.ts";
import { Channel } from "../src/connection/channel.ts";
import { PLACE, type Place } from "../src/connection/place.ts";
import type { EnQryptOptions } from "../src/settings.ts";

export const APP = "3f0c9a7e-5b1d-4c8e-9a2f-1d7e6b21d000";
export const OTHER_APP = "aaaaaaaa-0000-4000-8000-000000000001";
export const INSTANCE = "bbbbbbbb-0000-4000-8000-000000000001";

let count = 0;

export function lp(body: string | Uint8Array): Buffer {
  const bytes = typeof body === "string" ? Buffer.from(body) : body;
  return Buffer.concat([u32(bytes.length), bytes]);
}

export function u32(value: number): Buffer {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value);
  return out;
}

/** What the engine says to one request, or `undefined` to say nothing. */
type Answer = (request: Buffer, socket: Socket) => Uint8Array | undefined;

export class FakeEngine {
  readonly address: string;
  appId: string = APP;
  instanceId: string = INSTANCE;
  /** Instead of the usual answer to hello. */
  hello: Answer = (request) => {
    const versions = Array.from({ length: request[1] ?? 0 }, (_, i) =>
      request.readUInt16BE(2 + 2 * i),
    );
    const version = versions.includes(1) ? 1 : 0;
    const head = Buffer.from([0, 0, version, 7, 1, 2, 3, 4, 5, 6, 7]);
    return Buffer.concat([head, lp("0.2.0"), lp(this.appId), lp(this.instanceId)]);
  };
  answer: Answer = (request) => this.work(request);
  /** Sends an answer. Changed to send it in pieces, or late. */
  send = (socket: Socket, message: Buffer): void => {
    socket.write(message);
  };
  readonly requests: Buffer[] = [];
  readonly sockets: Set<Socket> = new Set<Socket>();
  connections = 0;
  #server: Server | undefined;

  constructor() {
    const name = `enqrypt-test-${String(process.pid)}-${String(count++)}`;
    this.address = process.platform === "win32" ? `\\\\.\\pipe\\${name}` : join(tmpdir(), name);
  }

  async start(): Promise<this> {
    if (process.platform !== "win32") {
      await rm(this.address, { force: true });
    }
    const server = createServer((socket) => {
      this.connections++;
      this.sockets.add(socket);
      socket.on("error", () => undefined);
      socket.on("close", () => this.sockets.delete(socket));
      let bytes = Buffer.alloc(0);
      socket.on("data", (chunk: Buffer) => {
        bytes = Buffer.concat([bytes, chunk]);
        while (bytes.length >= 4 && bytes.length >= 4 + bytes.readUInt32BE(0)) {
          const end = 4 + bytes.readUInt32BE(0);
          const request = bytes.subarray(4, end);
          bytes = bytes.subarray(end);
          this.requests.push(request);
          const answer = (request[0] === 7 ? this.hello : this.answer)(request, socket);
          if (answer !== undefined) {
            this.send(socket, lp(answer));
          }
        }
      });
    });
    this.#server = server;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.address, resolve);
    });
    return this;
  }

  async stop(): Promise<void> {
    const server = this.#server;
    this.#server = undefined;
    if (server !== undefined) {
      const closed = new Promise((resolve) => server.close(resolve));
      this.hangUp();
      await closed;
    }
  }

  hangUp(): void {
    for (const socket of this.sockets) {
      socket.destroy();
    }
  }

  /** The operations that were asked for, without hello. */
  operations(): number[] {
    return this.requests.map((request) => request[0] ?? 0).filter((byte) => byte !== 7);
  }

  work(request: Buffer): Buffer {
    let rest = request.subarray(5);
    const next = (): Buffer => {
      const end = 4 + rest.readUInt32BE(0);
      const body = rest.subarray(4, end);
      rest = rest.subarray(end);
      return body;
    };
    const out: Uint8Array[] = [Uint8Array.of(0)];
    if (request[0] === 4) {
      return Buffer.concat(out);
    }
    if (request[0] === 5 || request[0] === 6) {
      return this.workOnJson(request.subarray(1).toString(), request[0] === 5);
    }
    while (rest.length > 0) {
      if (request[0] === 1) {
        const app = next().toString();
        next();
        next();
        rest = rest.subarray(1);
        out.push(Uint8Array.of(0), lp(`EQ:1:${app}:${next().toString("base64url")}`));
      } else {
        const typed = /^EQ:1:[^:]+:([\w-]+)$/.exec(next().toString())?.[1];
        out.push(
          ...(typed === undefined
            ? [Uint8Array.of(1)]
            : [Uint8Array.of(0), lp(Buffer.from(typed, "base64url"))]),
        );
      }
    }
    return Buffer.concat(out);
  }

  /** As the engine does it, but of the wildcards it knows only `*` in a name, and `[*]`. */
  workOnJson(text: string, encrypting: boolean): Buffer {
    const request = parseExactly(text) as {
      data?: unknown;
      encrypted?: unknown;
      exclude_fields: string[];
      exclude_patterns: string[];
      date_fields?: string[];
      bytes_fields?: string[];
    };
    const wild = (path: string): RegExp =>
      new RegExp(
        `^${path.replace(/[.[\]]/g, "\\$&").replace(/\*/g, (_, at: number) => (path[at - 1] === "[" ? "\\d+" : "[^.[]*"))}$`,
      );
    const fields = request.exclude_fields.map(wild);
    const patterns = request.exclude_patterns.map(wild);
    const found = { failed: [] as string[], 5: [] as string[], 7: [] as string[] };
    let values = 0;
    const seen = new Set<string>();
    const change = (value: unknown, path: string): unknown => {
      if (value === null) {
        return null;
      }
      if (Array.isArray(value)) {
        return value.map((item, i) => visit(item, `${path}[${String(i)}]`));
      }
      if (typeof value === "object" && !(value instanceof Digits)) {
        return Object.fromEntries(
          Object.entries(value).map(([name, item]) => [
            name,
            patterns.some((pattern) => pattern.test(name))
              ? item
              : visit(item, path === "" ? name : `${path}.${name}`),
          ]),
        );
      }
      values++;
      if (encrypting) {
        const kind = request.date_fields?.includes(path)
          ? 5
          : request.bytes_fields?.includes(path)
            ? 7
            : 0;
        if (kind !== 0 && seen.size === seen.add(path).size) {
          throw new Error("two values with this path");
        }
        const typed = JSON.stringify([kind, value instanceof Digits ? [value.text] : value]);
        return `EQ:1:${this.appId}:${Buffer.from(typed).toString("base64url")}`;
      }
      const typed = new RegExp(`^EQ:1:${this.appId}:([\\w-]+)$`).exec(asText(value))?.[1];
      if (typed === undefined) {
        found.failed.push(path);
        return value;
      }
      const [kind, plain] = JSON.parse(Buffer.from(typed, "base64url").toString()) as [
        0 | 5 | 7,
        unknown,
      ];
      if (kind !== 0) {
        found[kind].push(path);
      }
      return Array.isArray(plain) ? new Digits(plain[0] as string) : plain;
    };
    const visit = (value: unknown, path: string): unknown =>
      fields.some((field) => field.test(path)) ? value : change(value, path);
    try {
      const document = change(encrypting ? request.data : request.encrypted, "");
      if (values > 1000) {
        return Buffer.from([1]);
      }
      const meta = { failed_fields: found.failed, date_fields: found[5], bytes_fields: found[7] };
      const answer = { [encrypting ? "encrypted" : "data"]: document, meta, more: 1 };
      return Buffer.concat([Uint8Array.of(0), Buffer.from(JSON.stringify(answer))]);
    } catch {
      return Buffer.from([1]);
    }
  }
}

/** A number, digit for digit. */
class Digits {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
  toJSON(): unknown {
    return (JSON as unknown as { rawJSON: (text: string) => unknown }).rawJSON(this.text);
  }
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function parseExactly(json: string): unknown {
  type Reviver = (key: string, value: unknown, context: { source: string }) => unknown;
  const reviver: Reviver = (_, value, context) =>
    typeof value === "number" ? new Digits(context.source) : value;
  return JSON.parse(json, reviver as (key: string, value: unknown) => unknown);
}

/** A place where only these engines are, named a, b, c … */
export function placeOf(...engines: FakeEngine[]): Place {
  const names = engines.map((_, i) => String.fromCharCode(97 + i));
  return {
    list: () => Promise.resolve(names),
    connect: (name, signal) => Channel.open(engines[names.indexOf(name)]?.address ?? "", signal),
  };
}

/** The same for an engine in another program. */
export function placeAt(address: string): Place {
  return {
    list: () => Promise.resolve(["a"]),
    connect: (_, signal) => Channel.open(address, signal),
  };
}

export function clientAt(place: Place, options: EnQryptOptions = {}): EnQrypt {
  const all = { appId: APP, timeout: 5000, ...options, [PLACE]: place };
  return new EnQrypt(all);
}
