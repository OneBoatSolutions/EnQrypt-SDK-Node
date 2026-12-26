import { connect, type Socket } from "node:net";
import { EnQryptError } from "../errors.ts";
import { brokenAnswer, MAX_MESSAGE, u32 } from "../wire.ts";
import { reasonOf } from "./limit.ts";

/** The engine hung up. */
export class HungUp extends EnQryptError {
  constructor(cause: Error | undefined) {
    super("CANNOT_CONNECT", "the engine closed the connection", { cause });
  }
}

interface Pending {
  resolve: (answer: Uint8Array) => void;
  reject: (error: Error) => void;
}

/**
 * One connection to an engine: one request at a time. Whatever goes wrong closes it for good, so
 * that a late answer can never be taken for the answer to another request.
 */
export class Channel {
  readonly #socket: Socket;
  #pending: Pending | undefined;
  #chunks: Uint8Array[] = [];
  #received = 0;
  #expected: number | undefined;
  #error: Error | undefined;

  private constructor(socket: Socket) {
    this.#socket = socket;
    socket.on("data", (chunk: Buffer) => {
      this.#read(chunk);
    });
    socket.on("error", (error) => {
      this.#error = error;
    });
    socket.on("close", () => {
      this.#fail(new HungUp(this.#error));
    });
    socket.unref();
  }

  /** For a socket that is connected already. */
  static on(socket: Socket): Channel {
    return new Channel(socket);
  }

  /** Rejects with Node's own error if nobody listens there, or not to this account. */
  static open(address: string, signal: AbortSignal): Promise<Channel> {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const socket = connect(address);
      const stop = (): void => {
        socket.destroy();
        reject(reasonOf(signal));
      };
      signal.addEventListener("abort", stop, { once: true });
      socket.once("error", (error) => {
        signal.removeEventListener("abort", stop);
        reject(error);
      });
      socket.once("connect", () => {
        signal.removeEventListener("abort", stop);
        socket.removeAllListeners("error");
        resolve(new Channel(socket));
      });
    });
  }

  get closed(): boolean {
    return this.#socket.destroyed;
  }

  close(): void {
    this.#socket.destroy();
  }

  request(message: Uint8Array, signal: AbortSignal): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      if (this.closed) {
        throw new HungUp(this.#error);
      }
      const stop = (): void => {
        this.#fail(reasonOf(signal));
      };
      const done = (): void => {
        signal.removeEventListener("abort", stop);
        this.#pending = undefined;
        this.#chunks = [];
        this.#received = 0;
        this.#expected = undefined;
      };
      signal.addEventListener("abort", stop, { once: true });
      this.#pending = {
        resolve: (answer) => {
          done();
          this.#socket.unref(); // an idle connection doesn't keep the program alive
          resolve(answer);
        },
        reject: (error) => {
          done();
          reject(error);
        },
      };
      this.#socket.ref();
      this.#socket.cork();
      this.#socket.write(u32(message.length));
      this.#socket.write(message);
      this.#socket.uncork();
    });
  }

  /** An answer may come in pieces of any size. Anything more than one answer breaks the rules. */
  #read(chunk: Uint8Array): void {
    this.#chunks.push(chunk);
    this.#received += chunk.length;
    if (this.#expected === undefined && this.#received >= 4) {
      this.#expected = 4 + Buffer.concat(this.#chunks).readUInt32BE(0);
    }
    const expected = this.#expected ?? 4;
    if (this.#pending === undefined || expected > 4 + MAX_MESSAGE || this.#received > expected) {
      this.#fail(brokenAnswer());
    } else if (this.#received === this.#expected) {
      this.#pending.resolve(Buffer.concat(this.#chunks).subarray(4));
    }
  }

  #fail(error: Error): void {
    this.close();
    this.#pending?.reject(error);
  }
}
