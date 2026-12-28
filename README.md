# @cipherion/enqrypt

Field-level encryption for Node.js, through the EnQrypt engine on your own server.

> **Under development.** Nothing is published yet, and nothing here is ready for production.

The SDK is a thin library inside your app. It holds no keys, does no cryptography and makes no network calls: it talks to the EnQrypt engine on the same machine, over a Unix socket (Linux) or a named pipe (Windows).

## What you need

- Node.js 22.13 or later, on Linux or Windows.
- An EnQrypt engine for your app, running on the same server. `enqrypt status` shows it.
- Your app ID, from the dashboard.

```
npm install @cipherion/enqrypt
```

## Documentation

- **[Getting started](docs/getting-started.md):** from an empty folder to an encrypted value in a database.
- **[Guides and reference](docs/README.md):** documents, many values, errors, production, testing, existing data, every function and every error.
- **[How it works](docs/how-it-works.md):** what is protected, and what isn't.

## The first value

Put your app ID in the program's environment, or in `.env` in the folder where it starts:

```
ENQRYPT_APP_ID=00000000-0000-0000-0000-000000000000
```

```ts
import { EnQrypt } from "@cipherion/enqrypt";

const enq = new EnQrypt();

const stored = await enq.encrypt("asha@example.com");
// "EQ:1:…": this text goes in your database

const email = await enq.decrypt(stored);
```

Make one client when your program starts, and keep it. For a second app, make a second client: `new EnQrypt({ appId })`.

**Every value comes back with its type:** text, numbers, `bigint`, booleans, `Date` and `Uint8Array`. `null` stays `null`. What can't be kept exactly, such as `NaN`, is an error.

## Documents

`deepEncrypt` encrypts every value in an object or an array, and keeps its form. Exclude the fields that you search or sort by, and exclude the same ones when decrypting:

```ts
const rules = { exclude_fields: ["id"], exclude_patterns: ["*_at"] };

const { encrypted } = await enq.deepEncrypt<typeof user>(user, rules);
const { data } = await enq.deepDecrypt<typeof user>(encrypted, rules); // the same rules
```

| Option             | Leaves out                                             | Examples                                  |
| ------------------ | ------------------------------------------------------ | ----------------------------------------- |
| `exclude_fields`   | Paths. `*` is one name, `[*]` any item, `**` any depth | `profile.id`, `items[*].id`, `**.created` |
| `exclude_patterns` | Field names at any depth                               | `_id`, `*_at`                             |

With `fail_gracefully: true`, `deepDecrypt` leaves a value that it can't decrypt as it is, and names it in `meta.decryptionMetadata.failed_fields`.

An excluded date or bytes become text, as in any JSON. The order of an object's fields may change.

## Many values

- **`encryptMany` and `decryptMany`** take a list of any length. With `{ returnErrors: true }`, `decryptMany` puts an error in the place of each value that it can't decrypt, instead of rejecting.
- **Calls at the same time are sent together,** so `Promise.all` over `encrypt`, `decrypt`, `deepEncrypt` or `deepDecrypt` is fast too. A loop that waits for each call isn't.
- **`migrateEncrypt` and `migrateDecrypt`** work through many documents, a batch at a time, and list what failed: see [examples/many-documents.ts](examples/many-documents.ts).

## Exact numbers

A stored number that a JavaScript `number` can't hold exactly is an error when you decrypt it. With `new EnQrypt({ exactNumbers: true })`, every integer comes back as a `bigint` and every decimal as text. Encrypt money as `decimal("12.50")` to keep every digit.

## Errors

Every error is an `EnQryptError`. Test its `code`, never its message, which may change. No error holds a value, so it is safe to log.

| `code`             | What happened                                                  | Try again?     |
| ------------------ | -------------------------------------------------------------- | -------------- |
| `INVALID_SETTINGS` | An option or a setting is missing or wrong                     | No             |
| `INVALID_VALUE`    | The value can't be sent, or not returned exactly               | No             |
| `REFUSED`          | The value was changed, or another app encrypted it             | No             |
| `NOT_READY`        | Someone must act, on the dashboard or the server: see `reason` | After that     |
| `UNAVAILABLE`      | Cipherion can't be reached, or there are too many requests     | Yes, later     |
| `CANNOT_CONNECT`   | No engine answered in time                                     | Yes, later     |
| `INCOMPATIBLE`     | The SDK or the engine is too old: the message says which       | After updating |
| `CLOSED`           | `close()` was called on this client                            | No             |

`error.isRetryable()` gives the last column. `enq.status()` tells whether the engine is ready, or why not.

## Settings

| Option         | Setting               | Default                                      |
| -------------- | --------------------- | -------------------------------------------- |
| `appId`        | `ENQRYPT_APP_ID`      | Required                                     |
| `instanceId`   | `ENQRYPT_INSTANCE_ID` | Any instance of the app on this server       |
| `timeout`      | –                     | 60,000 ms for each request, waiting included |
| `exactNumbers` | –                     | `false`                                      |

Every call also takes an `abortSignal`.

## Limits

- **A decrypted value is in your program's memory,** and so in reach of whoever controls your program.
- **Before it sends anything, the SDK checks that EnQrypt made the socket or pipe,** so that no other program can pretend to be the engine. An administrator of the server still can.
- **On Windows it needs 64-bit Node on x64.** If you bundle your program, leave this package out of the bundle: a small native file does the check there.
- **Stored text is longer than the value:** about a third, and 126 characters. Check the size of your columns.
- **An encrypted column can't be searched, sorted or summed.** The same value gives another text each time.
- **A document** can hold 1,000 values, not counting `null` and excluded fields, and 120 levels. **A value or a document** can be 16 MB once encrypted.

## Moving from `@cipherion/client`

**This SDK can't read what the old one encrypted.** Decrypt each value with the old SDK, and encrypt it with this one. Both can be installed at the same time. Stored text that starts with `EQ:` is the new one's.

`encrypt`, `decrypt`, `deepEncrypt`, `deepDecrypt`, `migrateEncrypt` and `migrateDecrypt` have the same names, options and results. What is different:

|                              | Now                                                                                                                                |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Client                       | `new EnQrypt()`, with `ENQRYPT_APP_ID`. `baseUrl`, `projectId`, `apiKey` and `passphrase` are gone: remove them from your settings |
| Types                        | Numbers come back as numbers, and dates as `Date`                                                                                  |
| Booleans and empty text      | Encrypted too, so a boolean column must become a text column                                                                       |
| Plain values when decrypting | An error, unless they are excluded or you use `fail_gracefully`                                                                    |
| `meta`                       | Without `totalFields`, `billableFields` and `totalPrice`                                                                           |
| `migrate…`                   | Results are in the order of the items. Only errors that may pass are tried again                                                   |
| Errors                       | `EnQryptError`, with a `code`                                                                                                      |
| Logs                         | None. `logLevel`, `enableLogging` and `retries` are gone                                                                           |

## Working on it

You need Node 22.18 or later.

```
npm ci
npm test
npm run lint
npm run typecheck
npm run build
```

On Windows, run `npm run build:native` before the tests. It builds [the native part](native/src/lib.rs), and needs [Rust](https://rustup.rs) with the Visual Studio build tools.

`npm run test:real` tests with a real engine on your computer: see [test/real/engine.ts](test/real/engine.ts).

## Security

Report a problem privately, as [SECURITY.md](SECURITY.md) says.

## Licence

[Apache-2.0](LICENSE)
