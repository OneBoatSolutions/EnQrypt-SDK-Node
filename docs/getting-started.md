# Getting started

You'll make a small program that keeps email addresses encrypted in a database. It takes about ten minutes.

## Before you start

You need:

- **Node.js 22.13 or later**, on Linux or Windows. On Windows, 64-bit Node on x64.
- **An EnQrypt engine for your app, running on the same computer.** It is installed separately, and does the encryption. `enqrypt status` must say that it is ready.
- **Your app ID**, from the dashboard. It isn't secret.

The engine only answers the account that was named when it was set up. Run the program below as that account.

## 1. Make a project

```
mkdir hello-enqrypt
cd hello-enqrypt
npm init -y
npm pkg set type=module
npm install @cipherion/enqrypt
```

## 2. Say which app it is

Make a file `.env` in that folder, with your own app ID:

```
ENQRYPT_APP_ID=00000000-0000-0000-0000-000000000000
```

This is the only setting that the SDK needs. There is no password or key to keep in your app.

## 3. Check the connection

Make a file `check.js`:

```js
import { EnQrypt } from "@cipherion/enqrypt";

const enq = new EnQrypt(); // reads ENQRYPT_APP_ID

const status = await enq.status();
console.log(status.ready ? "ready" : status.error.message);
```

Run it with `node check.js`. If it doesn't print `ready`, the message says what to do. [Troubleshooting](troubleshooting.md) has more about each message.

## 4. Encrypt a value

Make a file `first.js`:

```js
import { EnQrypt } from "@cipherion/enqrypt";

const enq = new EnQrypt();

const stored = await enq.encrypt("asha@example.com");
console.log(stored); // EQ:1:…

const email = await enq.decrypt(stored);
console.log(email); // asha@example.com
```

`stored` is ordinary text. It is what you save. Run the program again, and the text is different each time, although the value is the same.

## 5. Save it in a database

This uses the SQLite that comes with Node, so there is nothing to install. Any other database works the same way. Make a file `users.js`:

```js
import { DatabaseSync } from "node:sqlite";
import { EnQrypt } from "@cipherion/enqrypt";

const enq = new EnQrypt();
const db = new DatabaseSync("users.db");
db.exec("CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT, email TEXT)");

// Encrypt before you save.
const email = await enq.encrypt("asha@example.com");
db.prepare("INSERT INTO users (name, email) VALUES (?, ?)").run("Asha", email);

// Decrypt after you read.
const rows = db.prepare("SELECT id, name, email FROM users").all();
console.log("in the database:", rows[0].email);

const emails = await enq.decryptMany(rows.map((row) => row.email));
rows.forEach((row, i) => console.log(row.id, row.name, emails[i]));
```

Node may print a warning that SQLite is experimental. The program shows the encrypted text that is in the database, and then the readable address.

`decryptMany` decrypts the whole list in one request. That is much faster than one call after another.

## 6. See what happens to a changed value

Add this at the end of `users.js`:

```js
const changed = email.slice(0, -4) + "AAAA";
try {
  await enq.decrypt(changed);
} catch (error) {
  console.log(error.code, "-", error.message); // REFUSED - …
}
```

A value that was changed is refused. You never get wrong data back.

## What you have learned

- Make one `EnQrypt` client when your program starts, and keep it.
- Encrypt before you save, and decrypt after you read.
- Use the list functions when there are many values.

## Next

- [Storing encrypted fields](guides/storing.md): which fields to encrypt, and what your columns need.
- [Documents](guides/documents.md): encrypt a whole object in one call.
- [Errors](guides/errors.md): what can go wrong, and what to do then.
