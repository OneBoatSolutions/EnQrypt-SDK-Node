# Storing encrypted fields

Encrypt a value before you save it, and decrypt it after you read it. This page says which fields to choose and what your database needs.

## Choose the fields

Encrypting a field has a price: **the database can't work with it any more.** The same value gives another text each time, so an encrypted column can't be searched, compared, sorted, summed or made unique.

**Encrypt** what would harm someone if it leaked: names, addresses, phone numbers, ID numbers, health and bank details, notes.

**Leave readable:**

- IDs and foreign keys
- what you filter, sort or join by, such as a status or a date
- what the database must check, such as a unique value

If you must find a record by an encrypted value, the SDK has no search yet. Look it up by another field, such as an ID.

## Prepare the columns

**An encrypted value is always text.** A number, date or boolean column must become a text column.

**The text is longer than the value:** 126 characters, plus about a third more than the value itself.

| Value                               | Stored text      |
| ----------------------------------- | ---------------- |
| A boolean                           | 129 characters   |
| An integer                          | 138 characters   |
| A date                              | 160 characters   |
| Text, 16 bytes (`asha@example.com`) | 149 characters   |
| Text, 100 bytes                     | 261 characters   |
| Text, 1,000 bytes                   | 1,461 characters |

A letter outside English often takes 2 to 4 bytes. Use a column without a tight limit, such as `TEXT`. If a column cuts the text off, the value is lost.

`null` stays `null`, so `IS NULL` still works. Empty text is encrypted like any other text.

## Save and read

```ts
import { EnQrypt } from "@cipherion/enqrypt";

const enq = new EnQrypt(); // one for the whole program

const stored = await enq.encrypt("asha@example.com"); // save this
const email = await enq.decrypt(stored); // "asha@example.com"
```

For a row with several encrypted columns, use the list functions. The order is kept:

```ts
const user = { name: "Asha", phone: "+91 98765 43210", born: new Date("1990-01-31") };

const [name, phone, born] = await enq.encryptMany([user.name, user.phone, user.born]);
// INSERT INTO users (name, phone, born) VALUES (…)

const [plainName, plainPhone, plainBorn] = await enq.decryptMany([name!, phone!, born!]);
```

With the `pg` package, a function that reads one page of users looks like this:

```ts
import type { Pool } from "pg";

async function listUsers(db: Pool, after: number) {
  const { rows } = await db.query<{ id: number; email: string | null }>(
    "SELECT id, email FROM users WHERE id > $1 ORDER BY id LIMIT 50",
    [after],
  );
  const emails = await enq.decryptMany(rows.map((row) => row.email));
  return rows.map((row, i) => ({ ...row, email: emails[i] }));
}
```

There is no ready-made integration for Prisma or other database libraries yet. Encrypt before the call that saves, and decrypt after the call that reads.

For a JSON column or a document database, see [Documents](documents.md).

## Types

Values keep their type. The table shows the few exceptions:

| You encrypt              | You get back                                  |
| ------------------------ | --------------------------------------------- |
| Text                     | The same text                                 |
| `number`                 | The same `number`                             |
| `bigint`, up to 64 bits  | A `number` if it fits, or an error: see below |
| `boolean`                | `boolean`                                     |
| `Date`                   | `Date`, to the millisecond                    |
| `Uint8Array` or `Buffer` | `Uint8Array`                                  |
| `decimal("12.50")`       | The `number` 12.5: see below                  |
| `null`                   | `null`                                        |

Anything that can't be kept exactly is an `INVALID_VALUE` error, and nothing is stored: `undefined`, `NaN`, infinite numbers, invalid dates and larger integers. For an object, use `deepEncrypt`.

### Money and large numbers

A JavaScript `number` can't hold every number exactly. Encrypt money as text with `decimal`, which keeps every digit:

```ts
import { decimal, EnQrypt } from "@cipherion/enqrypt";

const exact = new EnQrypt({ exactNumbers: true });

const price = await exact.encrypt(decimal("12.50"));
await exact.decrypt(price); // "12.50"

const large = await exact.encrypt(9007199254740993n);
await exact.decrypt(large); // 9007199254740993n
```

With `exactNumbers`, **every** decimal comes back as text and **every** integer as a `bigint`, also `42`. Without it, you get a `number`. If a `number` can't hold the value exactly, you get an error, never a rounded value.

You can use two clients in one program: one with `exactNumbers` for amounts, and one without.

## Good habits

- **Decrypt late.** Decrypt only the fields and rows that you show.
- **Don't log decrypted values,** and don't keep them in a cache or a session.
- **Back up as before.** A backup holds the encrypted text. You need EnQrypt and the same app to read it.
