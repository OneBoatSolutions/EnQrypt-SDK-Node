# Encrypting existing data

How to encrypt a column that is already full of readable values, while your app keeps running.

If your data was encrypted with `@cipherion/client`, read [Moving from `@cipherion/client`](moving-from-cipherion-client.md) instead.

## The order matters

1. **Back up the database,** and try the whole way on a copy first.
2. **Prepare the column.** It must be text, and long enough: see [Storing encrypted fields](storing.md#prepare-the-columns).
3. **Release an app that reads both** readable and encrypted values, but still writes readable ones. Every server must run it before the next step.
4. **Release an app that writes encrypted values,** and still reads both.
5. **Run a script** over the old rows.
6. **Check that no readable value is left.** Then remove the code that reads both.

If you skip step 3, a server that still runs the old version shows encrypted text to your users.

## Read both

A stored text of EnQrypt starts with `EQ:`, a number and another colon:

```ts
import { EnQrypt } from "@cipherion/enqrypt";

const enq = new EnQrypt();
const isEncrypted = (text: string): boolean => /^EQ:\d+:/.test(text);

async function readEmail(stored: string): Promise<string> {
  return isEncrypted(stored) ? String(await enq.decrypt(stored)) : stored;
}
```

⚠️ **Use this only while you move.** It accepts a readable value that somebody put in the place of an encrypted one. After step 6, call `decrypt` directly.

## The script

This one uses Node's SQLite, so you can try it. It goes through the table 500 rows at a time:

```ts
import { DatabaseSync } from "node:sqlite";

const db = new DatabaseSync("app.db");

const read = db.prepare("SELECT id, email FROM users WHERE id > ? ORDER BY id LIMIT 500");
const save = db.prepare("UPDATE users SET email = ? WHERE id = ? AND email = ?");

let last = 0;
let done = 0;
for (;;) {
  const rows = read.all(last) as { id: number; email: string | null }[];
  const end = rows.at(-1);
  if (end === undefined) {
    break;
  }
  const old = rows.flatMap(({ id, email }) =>
    email !== null && !isEncrypted(email) ? [{ id, email }] : [],
  );
  const encrypted = await enq.encryptMany(old.map(({ email }) => email));

  db.exec("BEGIN");
  for (const [i, { id, email }] of old.entries()) {
    save.run(encrypted[i] ?? null, id, email);
  }
  db.exec("COMMIT");

  last = end.id;
  done += old.length;
  console.log(`${String(done)} encrypted, up to id ${String(last)}`);
}
```

- **You can stop it and start it again.** It skips what is already encrypted.
- **It doesn't overwrite a change.** `AND email = ?` saves only if the row still has the value that was read. If your app changed it in the meantime, the app wrote the new value encrypted.
- **`encryptMany` doesn't change your data.** If it fails, nothing was saved for these 500 rows.

For whole documents, use `deepEncrypt` with your rules, or `migrateEncrypt` for a list of them.

⚠️ **Encrypting twice isn't an error.** `encrypt` takes text that starts with `EQ:` like any other text. Always check first, as the script does.

## Check the result

Count the rows that aren't encrypted yet. It must be 0:

```sql
SELECT count(*) FROM users WHERE email IS NOT NULL AND email NOT LIKE 'EQ:%';
```

Then decrypt some of them, and compare them with the backup.

**Old copies stay readable:** backups, exports, logs and the database's own history still hold the old values. Decide when to delete them.
