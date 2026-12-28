# Many values

One rule matters most: **don't wait for each call in a loop.**

```ts
import { EnQrypt } from "@cipherion/enqrypt";

const enq = new EnQrypt();
const emails = ["asha@example.com", "ravi@example.com", "meera@example.com"];

// Slow: one request after another
for (const email of emails) {
  await enq.encrypt(email);
}

// Fast: one request
const stored = await enq.encryptMany(emails);

// As fast: the SDK sends calls that are made at the same time together
const same = await Promise.all(emails.map((email) => enq.encrypt(email)));
```

A request takes about as long for a hundred values as for one. We measured this with 100 short texts, on a development computer that also ran the engine and Cipherion's gateway:

| How                                                                  | Time           |
| -------------------------------------------------------------------- | -------------- |
| `encrypt` in a loop                                                  | about 1,200 ms |
| `encrypt`, then `decrypt`, with `Promise.all`                        | about 40 ms    |
| `encryptMany`, then `decryptMany`                                    | about 30 ms    |
| `deepEncrypt`, then `deepDecrypt` on 100 records, with `Promise.all` | about 40 ms    |

Your times will differ. On a real server, each request also waits for the network to Cipherion, so sending values together matters even more.

## Which function to use

| You have                                  | Use                                               |
| ----------------------------------------- | ------------------------------------------------- |
| A list of values                          | `encryptMany`, `decryptMany`                      |
| A page of records                         | `Promise.all` over `deepEncrypt` or `deepDecrypt` |
| Thousands of records, in a script         | `migrateEncrypt`, `migrateDecrypt`                |
| Many web requests, each with a few values | Nothing special: the SDK joins them               |

Documents are only sent together if they have the same rules.

## Lists

`encryptMany` and `decryptMany` take a list of any length and keep its order. `null` stays `null`. The SDK splits a long list into several requests by itself.

If one value can't be decrypted, `decryptMany` rejects and names its position. To get the good ones anyway, ask for the errors in the list:

```ts
import { EnQryptError } from "@cipherion/enqrypt";

const results = await enq.decryptMany(stored, { returnErrors: true });
for (const [i, result] of results.entries()) {
  if (result instanceof EnQryptError) {
    console.error(`row ${String(i)}: ${result.code}`);
  }
}
```

This is about single values. If the engine can't be reached, the whole call still rejects.

`encryptMany` checks every value first. If one can't be encrypted, nothing is sent.

## Thousands of records

`migrateEncrypt` and `migrateDecrypt` work through a list of documents, a batch at a time. One that fails doesn't stop the others:

```ts
const users = Array.from({ length: 250 }, (_, id) => ({ id, name: `User ${String(id)}` }));

const { successful, failed, summary } = await enq.migrateEncrypt(users, {
  batchSize: 100,
  delayBetweenBatches: 100,
  exclusionOptions: { exclude_fields: ["id"] },
  onProgress: ({ processed, total }) => {
    if (processed % 100 === 0) {
      console.log(`${String(processed)} of ${String(total)}`);
    }
  },
});

for (const { item, error } of failed) {
  console.error(item.id, error.code);
}
console.log(summary.successful, successful[0]?.encrypted);
```

- **Problems that may pass,** such as a busy service, are tried again. A bad record isn't.
- **The default pace is slow:** 10 documents, then a pause of a second. For a script of your own, raise `batchSize` up to 100 and shorten `delayBetweenBatches`.
- **All results are in memory.** For a large table, read and save a part at a time: see [Encrypting existing data](existing-data.md).

All options are in the [reference](../reference.md#migrateencrypt-and-migratedecrypt).

## Don't fill the queue

The engine works on one request at a time. A client keeps up to 10,000 calls waiting. The next one fails with `UNAVAILABLE`. The time limit also counts the time spent waiting. If you see either, use the list functions or start fewer calls at once.
