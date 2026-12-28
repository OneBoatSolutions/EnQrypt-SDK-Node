# Errors

Every problem that the SDK finds is an `EnQryptError`. Test its `code`, never its message, which may change.

```ts
import { EnQrypt, EnQryptError } from "@cipherion/enqrypt";

const enq = new EnQrypt();

try {
  await enq.decrypt("not encrypted");
} catch (error) {
  if (error instanceof EnQryptError) {
    console.error(error.code, error.message); // INVALID_VALUE it isn't a stored text, …
  } else {
    throw error;
  }
}
```

**No error holds a value,** so you can log it. `JSON.stringify(error)` gives its code, reason, message and time, without the stack.

## What each code means

| `code`             | What happened                                                              | What to do                                                      |
| ------------------ | -------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `INVALID_SETTINGS` | An option or a setting is missing or wrong                                 | Fix your code or your settings                                  |
| `INVALID_VALUE`    | The value can't be encrypted, or can't be returned exactly                 | Fix your code. For large numbers, use `exactNumbers`            |
| `REFUSED`          | The value was changed, or another app encrypted it                         | Look into it: your data may be damaged. Trying again won't help |
| `NOT_READY`        | Someone must act on the dashboard or the server                            | Tell the people who run the server. `reason` says more          |
| `UNAVAILABLE`      | Cipherion can't be reached, or there are too many requests                 | Wait, then try again                                            |
| `CANNOT_CONNECT`   | No engine answered in time                                                 | Wait, then try again. If it stays, check the engine             |
| `INCOMPATIBLE`     | The SDK or the engine is too old, or this kind of computer isn't supported | Update the one that the message names                           |
| `CLOSED`           | `close()` was called on this client                                        | Fix your code                                                   |

The reasons are in the [reference](../reference.md#reasons).

## Try again

`isRetryable()` is true for `UNAVAILABLE` and `CANNOT_CONNECT`. Encrypting and decrypting change nothing, so it is safe to repeat them:

```ts
import { setTimeout as sleep } from "node:timers/promises";

async function withRetries<T>(work: () => Promise<T>, tries = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (attempt >= tries || !(error instanceof EnQryptError) || !error.isRetryable()) {
        throw error;
      }
      await sleep(500 * 2 ** attempt + Math.random() * 500); // longer each time
    }
  }
}

const stored = await withRetries(() => enq.encrypt("asha@example.com"));
```

In a web request, one or two tries are enough: a person is waiting. Only the `migrate…` functions try again by themselves.

After a restart of the engine, you don't have to do anything. The next call connects again.

## Answer a web request

`getUserMessage()` gives a text that is safe to show. It says nothing about your servers:

```ts
function toHttp(error: unknown): { status: number; message: string } {
  if (error instanceof EnQryptError) {
    // statusCode is 0 if there was no connection to the engine
    return { status: error.statusCode || 503, message: error.getUserMessage() };
  }
  return { status: 500, message: "Something went wrong." };
}
```

`REFUSED` has status 400. If the value came from your own database and not from the caller, answer with 500 instead.

## Time limits

Each request to the engine may take 60 seconds, waiting included. Change it for the whole client:

```ts
const quick = new EnQrypt({ timeout: 5000 });
```

A long list is sent as several requests, and each one has the full time. To limit the whole call, or to stop it when nobody needs the answer any more, use an `abortSignal`:

```ts
const emails = ["asha@example.com", "ravi@example.com"];
try {
  await enq.encryptMany(emails, { abortSignal: AbortSignal.timeout(2000) });
} catch (error) {
  if (error instanceof Error && error.name === "TimeoutError") {
    console.error("it took longer than 2 seconds");
  }
}
```

⚠️ **A call that you stop rejects with the signal's own reason,** as Node's functions do. That is a `TimeoutError`, an `AbortError` or whatever you gave to `abort()`, and not an `EnQryptError`.
