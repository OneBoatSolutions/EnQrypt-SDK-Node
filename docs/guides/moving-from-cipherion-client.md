# Moving from `@cipherion/client`

`@cipherion/enqrypt` replaces `@cipherion/client`. The functions have the same names, options and results. Where the work happens is new: your data goes to the engine on your own server, not to Cipherion's API.

⚠️ **The new SDK can't read what the old one encrypted.** Every stored value must be decrypted with the old SDK and encrypted with the new one. Both can be installed at the same time.

⚠️ **Do you search by the encrypted value?** The new SDK has no search yet. Wait with those fields.

## Change the code

```ts
// before
import { CipherionClient } from "@cipherion/client";
const client = new CipherionClient({ baseUrl, projectId, apiKey, passphrase });

// after
import { EnQrypt } from "@cipherion/enqrypt";
const client = new EnQrypt(); // ENQRYPT_APP_ID, from the environment or .env
```

The calls stay as they are:

```ts
const rules = { exclude_patterns: ["_id", "*_at"] };
const { encrypted } = await client.deepEncrypt(user, rules);
const { data } = await client.deepDecrypt(encrypted, rules);
```

## What is different

| Old                                                | New                                                                                           |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `CipherionClient`                                  | `EnQrypt`                                                                                     |
| `baseUrl`, `projectId`, `apiKey`, `passphrase`     | Gone. An error tells you to remove them                                                       |
| `retries`, `logLevel`, `enableLogging`             | Gone. The new SDK never logs, and only the `migrate…` functions try again                     |
| `timeout`, `getConfig()`, `updateConfig()`         | Kept, for `timeout`                                                                           |
| `CipherionError`                                   | `EnQryptError`. The same functions, and a stable `code`                                       |
| Numbers come back as text                          | Numbers come back as numbers, and dates as `Date`                                             |
| –                                                  | Booleans and empty text are encrypted too: a boolean column must become a text column         |
| –                                                  | When decrypting, a readable value is an error, unless you exclude it or use `fail_gracefully` |
| `meta.totalFields`, `billableFields`, `totalPrice` | Gone                                                                                          |
| `migrate…` gives results in the order they finish  | In the order of the items                                                                     |

New: `encryptMany`, `decryptMany`, `status`, `close`, `decimal`, and `abortSignal` on every call.

## Move the data

Do it in the same steps as in [Encrypting existing data](existing-data.md#the-order-matters):

1. Back up the database. Install EnQrypt beside your app, and prepare the columns.
2. Release an app that **reads both**.
3. Release an app that **writes only the new format**, and still reads both.
4. Run a script over the old rows.
5. Check that no old value is left. Then remove the old SDK, its API key and the passphrase.

**Keep the passphrase until step 5 is finished.** Without it, old values are lost for good.

Reading both looks like this:

```ts
const old = new CipherionClient({ baseUrl, projectId, apiKey, passphrase });
const isNew = (stored: string): boolean => /^EQ:\d+:/.test(stored);

async function read(stored: string): Promise<string> {
  return isNew(stored) ? String(await client.decrypt(stored)) : old.decrypt(stored);
}
```

The script decrypts each old value and encrypts it again:

```ts
async function moveOne(stored: string): Promise<string> {
  return isNew(stored) ? stored : client.encrypt(await old.decrypt(stored));
}
```

⚠️ **The old SDK gives numbers back as text.** Turn them into numbers before you encrypt them, or they stay text for ever: `client.encrypt(Number(text))`.

For documents, use the old `deepDecrypt` and the new `deepEncrypt`, with the same rules. Then look at one record of each kind before you move the rest.
