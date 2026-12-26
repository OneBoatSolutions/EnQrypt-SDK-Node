# API reference

Everything that `@cipherion/enqrypt` exports. Your editor shows the same descriptions.

- [`new EnQrypt()`](#new-enqryptoptions)
- Values: [`encrypt`](#encrypt), [`decrypt`](#decrypt), [`encryptMany`](#encryptmany), [`decryptMany`](#decryptmany)
- Documents: [`deepEncrypt`](#deepencrypt), [`deepDecrypt`](#deepdecrypt), [`migrateEncrypt` and `migrateDecrypt`](#migrateencrypt-and-migratedecrypt)
- The client: [`status`](#status), [`close`](#close), [`getConfig`](#getconfig), [`updateConfig`](#updateconfig)
- [`decimal`](#decimaltext)
- [`EnQryptError`](#enqrypterror)
- [Types](#types)
- [Limits](#limits)
- [Versions](#versions)

The package is an ES module with its own types. `import` and `require()` both work.

## `new EnQrypt(options?)`

A client for one app. It reads the settings, and doesn't connect until the first call.

| Option         | Type      | Setting               | Default                                       |
| -------------- | --------- | --------------------- | --------------------------------------------- |
| `appId`        | `string`  | `ENQRYPT_APP_ID`      | Required, as an option or a setting           |
| `instanceId`   | `string`  | `ENQRYPT_INSTANCE_ID` | Any instance of the app on this server        |
| `timeout`      | `number`  | –                     | `60000` ms for each request, waiting included |
| `exactNumbers` | `boolean` | –                     | `false`                                       |

Settings come from the options, then the environment, then `.env` in the folder where the program starts. `ENQRYPT_INSTANCE_ID` is ignored if `appId` is another app than `ENQRYPT_APP_ID`.

**Throws** `INVALID_SETTINGS` if something is missing or wrong, or if there is an option that it doesn't know. Each method also refuses unknown options.

**Every call that returns a promise** (except `close`) takes `abortSignal` in its options. A stopped call rejects with the signal's reason. It can also reject with `NOT_READY`, `UNAVAILABLE`, `CANNOT_CONNECT`, `INCOMPATIBLE` or `CLOSED`. `status` returns the first four instead.

## Values

### `encrypt`

```ts
encrypt(value: EncryptableValue, options?: CallOptions): Promise<string>
encrypt(value: EncryptableValue | null, options?: CallOptions): Promise<string | null>
```

Encrypts one value and gives the text to store. `null` stays `null`.

**Rejects** with `INVALID_VALUE` if the value can't be stored exactly.

### `decrypt`

```ts
decrypt(stored: string, options?: CallOptions): Promise<DecryptedValue>
decrypt(stored: string | null, options?: CallOptions): Promise<DecryptedValue | null>
```

Decrypts one stored text. The value has the type that it had. `null` stays `null`.

**Rejects** with

- `REFUSED` if the text was changed, or another app encrypted it
- `INVALID_VALUE` if it isn't a stored text, or if its number doesn't fit a `number`: see `exactNumbers`

### `encryptMany`

```ts
encryptMany(values: readonly EncryptableValue[], options?: CallOptions): Promise<string[]>
encryptMany(values: readonly (EncryptableValue | null)[], options?: CallOptions): Promise<(string | null)[]>
```

Encrypts a list of any length and keeps its order.

**Rejects** with `INVALID_VALUE`, and the position of the first value that can't be stored exactly. Nothing is sent then.

### `decryptMany`

```ts
decryptMany(stored: readonly string[], options?: DecryptManyOptions): Promise<DecryptedValue[]>
decryptMany(stored: readonly (string | null)[], options?: DecryptManyOptions): Promise<(DecryptedValue | null)[]>
decryptMany(stored: readonly (string | null)[], options: { returnErrors: true }): Promise<(DecryptedValue | EnQryptError | null)[]>
```

Decrypts a list of any length and keeps its order.

| Option         | Default | Meaning                                                                                        |
| -------------- | ------- | ---------------------------------------------------------------------------------------------- |
| `returnErrors` | `false` | Put an `EnQryptError` in the place of each value that can't be decrypted, instead of rejecting |

**Rejects** as `decrypt` does, with the position of the first value that failed.

## Documents

### `deepEncrypt`

```ts
deepEncrypt<T = any>(data: object, options?: DeepEncryptOptions): Promise<DeepEncryptResult<T>>
```

Encrypts every value in an object or an array, and keeps its form. Your object isn't changed.

| Option             | Default | Meaning                                                                        |
| ------------------ | ------- | ------------------------------------------------------------------------------ |
| `exclude_fields`   | `[]`    | Paths that stay readable: `id`, `a.b`, `items[0]`, `items[*].id`, `**.id`      |
| `exclude_patterns` | `[]`    | Field names that stay readable at any depth: `_id`, `*_at`                     |
| `fail_gracefully`  | `false` | Changes nothing here, so that you can use the same options for both directions |

**Gives**

```ts
{
  encrypted: T;
  meta: {
    encryptionMetadata: {
      excluded_fields: string[];
      excluded_patterns: string[];
      operation: string; // "deep_encrypt"
    };
  };
}
```

**Rejects** with

- `INVALID_VALUE` and the field's path, if a value can't be stored exactly
- `REFUSED` if the document is too large, has two fields with the same path, or a path in `exclude_fields` can't be read

[Documents](guides/documents.md) explains the rules with examples.

### `deepDecrypt`

```ts
deepDecrypt<T = any>(encrypted: object, options?: DeepDecryptOptions): Promise<DeepDecryptResult<T>>
```

Decrypts every value in a document. Exclude the same fields as when encrypting.

It has the same options. With `fail_gracefully: true`, a value that can't be decrypted stays as it is, and `failed_fields` names it.

**Gives**

```ts
{
  data: T;
  meta: {
    decryptionMetadata: {
      excluded_fields: string[];
      excluded_patterns: string[];
      failed_fields: string[]; // paths, such as "orders[0].item"
      fail_gracefully: boolean;
      operation: string; // "deep_decrypt"
    };
  };
}
```

**Rejects** with

- `REFUSED` and the fields that can't be decrypted
- `INVALID_VALUE` and the field's path, if a number doesn't fit a `number`

### `migrateEncrypt` and `migrateDecrypt`

```ts
migrateEncrypt<Item extends object>(items: readonly Item[], options?: MigrationOptions<Item>): Promise<MigrationResult<DeepEncryptResult, Item>>
migrateDecrypt<Item extends object>(items: readonly Item[], options?: MigrationOptions<Item>): Promise<MigrationResult<DeepDecryptResult, Item>>
```

Does `deepEncrypt` or `deepDecrypt` for many documents, a batch at a time. One that fails doesn't stop the others.

| Option                | Default | Meaning                                                                                               |
| --------------------- | ------- | ----------------------------------------------------------------------------------------------------- |
| `batchSize`           | `10`    | Documents at a time, from 1 to 100                                                                    |
| `delayBetweenBatches` | `1000`  | Pause after each batch, in ms                                                                         |
| `maxRetries`          | `3`     | How often to try each document in all, from 1 to 10. Only errors with `isRetryable()` are tried again |
| `exclusionOptions`    | –       | The options of `deepEncrypt` and `deepDecrypt`                                                        |
| `onProgress`          | –       | Called after each document, with the numbers of `summary` so far                                      |
| `onError`             | –       | Called for each document that failed, with the error and the document                                 |
| `abortSignal`         | –       | Stops the migration                                                                                   |

A number outside its limits becomes the nearest one inside. An error that your callback throws is ignored.

**Gives**

```ts
{
  successful: DeepEncryptResult[]; // or DeepDecryptResult[], in the order of the items
  failed: { item: Item; error: EnQryptError }[];
  summary: {
    total: number;
    processed: number;
    successful: number;
    failed: number;
    percentage: number; // 0 to 100
  };
}
```

**Rejects** only if it is stopped, the client is closed or an option is wrong. You then don't get the results so far.

## The client

### `status`

```ts
status(options?: CallOptions): Promise<{ ready: true } | { ready: false; error: EnQryptError }>
```

Whether the engine can encrypt and decrypt now, or why not. It asks Cipherion too, so it also tells if the instance is frozen or not approved.

**Rejects** only with `CLOSED`, or if you stop it.

### `close`

```ts
close(): Promise<void>
```

Lets the running calls finish, then closes the connections. New calls fail with `CLOSED`. You can call it more than once.

### `getConfig`

```ts
getConfig(): Readonly<EnQryptConfig>
```

The settings in use: `appId`, `instanceId`, `timeout` and `exactNumbers`. None of them is secret.

### `updateConfig`

```ts
updateConfig(options: { timeout?: number }): void
```

Changes the time limit for later calls. The other settings can't change: make another client.

## `decimal(text)`

```ts
decimal(text: string): ExactDecimal
```

An exact decimal number to encrypt, such as `decimal("12.50")`. Every digit is kept, also zeros at the end. To get all of them back, decrypt with `exactNumbers`.

**Throws** `INVALID_VALUE` if the text isn't a number, such as `"1,5"`.

## `EnQryptError`

| Member             | Meaning                                                                   |
| ------------------ | ------------------------------------------------------------------------- |
| `code`             | What kind of problem it is. Test this                                     |
| `reason`           | Why the engine isn't ready or available, if it says so. Often `undefined` |
| `message`          | An explanation for developers. It may change                              |
| `statusCode`       | A matching HTTP status, or 0 if there was no connection                   |
| `timestamp`        | When it happened, in ISO form                                             |
| `isRetryable()`    | Whether the same call may work later                                      |
| `getUserMessage()` | A text for the people who use your app                                    |
| `toJSON()`         | All of the above that is data, without the stack                          |

### Codes

| `code`             | `statusCode`                   | `isRetryable()` |
| ------------------ | ------------------------------ | --------------- |
| `INVALID_SETTINGS` | 400                            | No              |
| `INVALID_VALUE`    | 400                            | No              |
| `REFUSED`          | 400                            | No              |
| `NOT_READY`        | 403                            | No              |
| `UNAVAILABLE`      | 503, or 429 for `RATE_LIMITED` | Yes             |
| `CANNOT_CONNECT`   | 0                              | Yes             |
| `INCOMPATIBLE`     | 501                            | No              |
| `CLOSED`           | 0                              | No              |

[Errors](guides/errors.md) says what to do for each.

### Reasons

| `reason`                 | What to do                                                               |
| ------------------------ | ------------------------------------------------------------------------ |
| `INSTANCE_NOT_APPROVED`  | Compare the instance's fingerprint, and approve it on the dashboard      |
| `INSTANCE_FROZEN`        | Unfreeze it on the dashboard                                             |
| `INSTANCE_ARCHIVED`      | Restore the instance, its app or its project on the dashboard            |
| `INSTANCE_REVOKED`       | It is revoked for good. Add a new instance on the dashboard              |
| `INVALID_CREDENTIALS`    | The instance's API key isn't known. Check its settings on the server     |
| `SIGNATURE_INVALID`      | The server's keys aren't the ones that Cipherion has. Add a new instance |
| `NOT_SET_UP`             | Run `enqrypt add` on the server                                          |
| `SETUP_ALREADY_FINISHED` | The instance is set up already                                           |
| `SETUP_KEY_EXPIRED`      | Add a new instance on the dashboard                                      |
| `SETUP_CONFLICT`         | The instance was set up somewhere else a moment ago                      |
| `OWNER_NOT_FOUND`        | The account that owns the project no longer exists. Contact support      |
| `MALFORMED_REQUEST`      | Update EnQrypt on the server                                             |
| `CHALLENGE_INVALID`      | It took too long to answer Cipherion. Try again                          |
| `RATE_LIMITED`           | Too many requests from this instance. Wait a minute                      |
| `UNAVAILABLE`            | Cipherion can't be reached. Try again later                              |

A later version may add codes and reasons. Handle ones that you don't know.

## Types

```ts
type EncryptableValue = string | number | bigint | boolean | Date | Uint8Array | ExactDecimal;
type DecryptedValue = string | number | bigint | boolean | Date | Uint8Array;
```

| Type                                                                           | What it is                                                 |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| `EnQryptOptions`                                                               | The options of `new EnQrypt()`                             |
| `EnQryptConfig`                                                                | What `getConfig()` gives                                   |
| `EnQryptStatus`                                                                | What `status()` gives                                      |
| `CallOptions`                                                                  | `{ abortSignal?: AbortSignal }`                            |
| `DecryptManyOptions`                                                           | The options of `decryptMany`                               |
| `ExcludeOptions`                                                               | `exclude_fields`, `exclude_patterns` and `fail_gracefully` |
| `DeepEncryptOptions`, `DeepDecryptOptions`                                     | `ExcludeOptions` and `CallOptions`                         |
| `DeepEncryptResult<T>`, `DeepDecryptResult<T>`                                 | What the document functions give                           |
| `EncryptionMetadata`, `DecryptionMetadata`                                     | The parts of `meta`                                        |
| `MigrationOptions<Item>`, `MigrationResult<Result, Item>`, `MigrationProgress` | For the `migrate…` functions                               |
| `EnQryptErrorCode`, `EnQryptReason`, `EnQryptErrorOptions`                     | For `EnQryptError`                                         |
| `ExactDecimal`                                                                 | What `decimal()` gives                                     |

## Limits

|                                       |                                                |
| ------------------------------------- | ---------------------------------------------- |
| Values in one document                | 1,000, not counting `null` and excluded fields |
| Levels in one document                | 120                                            |
| One value or document, once encrypted | 16 MB                                          |
| Length of a list                      | No limit but memory: the SDK splits it         |
| Integers                              | 64 bits with a sign                            |
| Dates                                 | Years 0 to 9999, to the millisecond            |
| Calls that can wait in one client     | 10,000                                         |
| Connections of one client             | 4                                              |

## Versions

| SDK              | Node.js        | Systems                   | Engine                                          |
| ---------------- | -------------- | ------------------------- | ----------------------------------------------- |
| 0.1 (unreleased) | 22.13 or later | Linux, and Windows on x64 | One that speaks version 1 of EnQrypt's protocol |

If the two don't fit, you get an `INCOMPATIBLE` error that says which one to update.
