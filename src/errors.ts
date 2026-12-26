/**
 * What kind of problem it is. Test this, never the message, which may change.
 *
 * - `INVALID_SETTINGS`: the client's options or the program's settings are missing or wrong.
 * - `INVALID_VALUE`: the SDK can't send this value, or can't return it exactly.
 * - `REFUSED`: the engine refused. The value was changed, or another app encrypted it.
 * - `NOT_READY`: a person must act, on the dashboard or the server. See `reason`.
 * - `UNAVAILABLE`: Cipherion can't be reached, or there are too many requests. Try again later.
 * - `CANNOT_CONNECT`: there is no engine to talk to, or no time left. Try again later.
 * - `INCOMPATIBLE`: the SDK and the engine don't understand each other: update the one named. Or
 *   the SDK can't work with this kind of computer.
 * - `CLOSED`: `close()` was called on this client before.
 */
export type EnQryptErrorCode =
  | "INVALID_SETTINGS"
  | "INVALID_VALUE"
  | "REFUSED"
  | "NOT_READY"
  | "UNAVAILABLE"
  | "CANNOT_CONNECT"
  | "INCOMPATIBLE"
  | "CLOSED";

/** Why the engine isn't ready or available, when it says so. */
export type EnQryptReason =
  | "MALFORMED_REQUEST"
  | "INVALID_CREDENTIALS"
  | "INSTANCE_REVOKED"
  | "INSTANCE_ARCHIVED"
  | "INSTANCE_FROZEN"
  | "INSTANCE_NOT_APPROVED"
  | "SETUP_ALREADY_FINISHED"
  | "SETUP_KEY_EXPIRED"
  | "NOT_SET_UP"
  | "CHALLENGE_INVALID"
  | "SIGNATURE_INVALID"
  | "OWNER_NOT_FOUND"
  | "SETUP_CONFLICT"
  | "RATE_LIMITED"
  | "UNAVAILABLE";

export interface EnQryptErrorOptions extends ErrorOptions {
  reason?: EnQryptReason | undefined;
}

const STATUS_CODES: Record<EnQryptErrorCode, number> = {
  INVALID_SETTINGS: 400,
  INVALID_VALUE: 400,
  REFUSED: 400,
  NOT_READY: 403,
  UNAVAILABLE: 503,
  CANNOT_CONNECT: 0,
  INCOMPATIBLE: 501,
  CLOSED: 0,
};

/**
 * Every error of this SDK. It never holds a value, so it is safe to log.
 *
 * @example
 * ```ts
 * try {
 *   await enq.decrypt(stored);
 * } catch (error) {
 *   if (error instanceof EnQryptError && error.isRetryable()) {
 *     // wait, then try again
 *   }
 * }
 * ```
 */
export class EnQryptError extends Error {
  override readonly name: string = "EnQryptError";
  readonly code: EnQryptErrorCode;
  /** Why the engine isn't ready or available. Often missing. */
  readonly reason: EnQryptReason | undefined;
  /** The HTTP status that `@cipherion/client` would have given; 0 if there was no connection. */
  readonly statusCode: number;
  readonly timestamp: string = new Date().toISOString();

  constructor(code: EnQryptErrorCode, message: string, options?: EnQryptErrorOptions) {
    super(message, options);
    this.code = code;
    this.reason = options?.reason;
    this.statusCode = this.reason === "RATE_LIMITED" ? 429 : STATUS_CODES[code];
  }

  /** Whether the same call may work later, with nothing changed. Wait longer after each try. */
  isRetryable(): boolean {
    return this.code === "UNAVAILABLE" || this.code === "CANNOT_CONNECT";
  }

  /** A text for the people who use your app. It says nothing about your servers. */
  getUserMessage(): string {
    if (this.reason === "RATE_LIMITED") {
      return "Too many requests. Please wait before trying again.";
    }
    if (this.isRetryable()) {
      return "The service is temporarily unavailable. Please try again later.";
    }
    if (this.code === "INVALID_VALUE" || this.code === "REFUSED") {
      return "The data could not be processed.";
    }
    return "The service is not available. Please contact support.";
  }

  /** For logs, without the stack. */
  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      reason: this.reason,
      statusCode: this.statusCode,
      message: this.message,
      timestamp: this.timestamp,
    };
  }
}
