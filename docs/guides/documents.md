# Documents

`deepEncrypt` encrypts every value in an object or an array, and keeps its form. `deepDecrypt` is the opposite. Use them for JSON columns, document databases and records with many fields.

```ts
import { EnQrypt } from "@cipherion/enqrypt";

const enq = new EnQrypt();

const user = {
  id: 7,
  name: "Asha",
  born: new Date("1990-01-31"),
  address: { city: "Pune", zip: "411001" },
  orders: [{ id: 1, item: "book" }],
  created_at: "2026-01-01",
};
const rules = { exclude_fields: ["id", "orders[*].id"], exclude_patterns: ["*_at"] };

const { encrypted } = await enq.deepEncrypt(user, rules);
// { id: 7, name: "EQ:1:…", born: "EQ:1:…", address: { city: "EQ:1:…", … }, created_at: "2026-01-01" }

const { data } = await enq.deepDecrypt<typeof user>(encrypted, rules); // the same rules
```

`encrypted` is plain JSON: save it as it is. Your own object isn't changed.

**Keep the rules in one place,** and use them for both directions. When decrypting, a value that isn't encrypted and isn't excluded counts as a failure.

## Leave fields out

An excluded field stays readable. If it is an object or an array, **everything in it stays readable too.**

There are two options, and you can use both:

| Option             | What you give      | Where it looks     |
| ------------------ | ------------------ | ------------------ |
| `exclude_fields`   | Paths from the top | At that place only |
| `exclude_patterns` | Field names        | At any depth       |

| Rule                               | Stays readable                                     |
| ---------------------------------- | -------------------------------------------------- |
| `exclude_fields: ["id"]`           | `id` at the top, but not `address.id`              |
| `exclude_fields: ["address.city"]` | That one field                                     |
| `exclude_fields: ["address"]`      | The whole address                                  |
| `exclude_fields: ["orders[0]"]`    | The first order                                    |
| `exclude_fields: ["orders[*].id"]` | The `id` of every order                            |
| `exclude_fields: ["**.id"]`        | Every `id`, at any depth, also at the top          |
| `exclude_patterns: ["id"]`         | The same                                           |
| `exclude_patterns: ["*_at"]`       | `created_at`, `updated_at` and so on, at any depth |

In both, `*` stands for any text in a name. Capital letters matter: `ID` isn't `id`.

⚠️ **A path that matches nothing isn't an error,** because a field may be missing in some records. A misspelt path encrypts a field that you wanted readable. Look at one encrypted record when you write new rules.

## What happens to each value

| In your object                                                            | In the encrypted document                                           |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Text, numbers, booleans, `Date`, `Uint8Array`, `decimal(…)`               | Encrypted. The type comes back on decrypting                        |
| `null`, `{}` and `[]`                                                     | As they are                                                         |
| A field that is `undefined`                                               | Left out, as in any JSON                                            |
| `undefined` in an array                                                   | An error                                                            |
| An object with a `toJSON` method, such as a `URL` or a MongoDB `ObjectId` | What `toJSON` gives, usually text                                   |
| An instance of your own class                                             | An object with its public fields only                               |
| `Map`, `Set`, functions, `NaN`                                            | An error that names the field                                       |
| An excluded `Date` or `Uint8Array`                                        | Text: a date in ISO form, bytes in base64url. It comes back as text |

The order of an object's fields may change.

⚠️ **Private fields, getters and methods of your own classes are left out,** without an error. If you need them, give the class a `toJSON` method that returns them.

## When some values can't be decrypted

By default, `deepDecrypt` rejects with a `REFUSED` error that names the fields. With `fail_gracefully`, it decrypts the rest, leaves the failed values as they are and lists them:

```ts
const mixed = { ...encrypted, name: "never encrypted" };

const result = await enq.deepDecrypt(mixed, { ...rules, fail_gracefully: true });
console.log(result.meta.decryptionMetadata.failed_fields); // ["name"]
```

Always look at `failed_fields` then. A failed value may be one that somebody changed.

## Single fields of a document

Each value in a document is encrypted by itself, so `decrypt` can read one:

```ts
const name = await enq.decrypt(encrypted.name); // "Asha"
```

It also works the other way: a field that you encrypted with `encrypt` can be put in a document. So you can change one field without decrypting the others:

```ts
const changed = { ...encrypted, name: await enq.encrypt("Asha Rao") };
```

## TypeScript

Name the type to have typed results:

```ts
interface User {
  id: number;
  name: string;
  age: number;
}

/** What is in the database: every encrypted field is text. */
interface StoredUser {
  id: number;
  name: string;
  age: string;
}

const person: User = { id: 1, name: "Asha", age: 34 };
const one = await enq.deepEncrypt<StoredUser>(person, { exclude_fields: ["id"] });
const two = await enq.deepDecrypt<User>(one.encrypted, { exclude_fields: ["id"] });
two.data.age; // number
```

The SDK trusts the type that you name, and doesn't check it.

## Limits

- **1,000 values in one document,** not counting `null` and excluded fields. Split a larger one, or exclude more.
- **120 levels** deep.
- **16 MB** once encrypted.

A field called `a.b` next to a field `b` inside `a` has the same path, so such a document may be refused.

For many documents, see [Many values](many-values.md).
