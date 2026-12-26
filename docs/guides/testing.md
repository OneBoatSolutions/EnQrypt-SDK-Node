# Testing your app

You don't need an engine for most tests. Give your code something that behaves like the client, and test with a real engine only where it matters.

## A stand-in

Say what your code needs from the client. The real client fits it, and so does a stand-in:

```ts
import type { DecryptedValue, EncryptableValue } from "@cipherion/enqrypt";

export interface Crypt {
  encrypt(value: EncryptableValue): Promise<string>;
  decrypt(stored: string): Promise<DecryptedValue>;
}

/** For tests only: it encrypts nothing, and forgets everything when the test ends. */
export function fakeCrypt(): Crypt {
  const values = new Map<string, EncryptableValue>();
  return {
    encrypt: (value) => {
      const stored = `fake:${String(values.size)}`;
      values.set(stored, value);
      return Promise.resolve(stored);
    },
    decrypt: (stored) =>
      values.has(stored)
        ? Promise.resolve(values.get(stored) as DecryptedValue)
        : Promise.reject(new Error("the stand-in didn't store this")),
  };
}
```

Your code takes the client as a parameter:

```ts
import { EnQrypt } from "@cipherion/enqrypt";

class Users {
  readonly #crypt: Crypt;
  readonly #rows = new Map<number, string>();

  constructor(crypt: Crypt) {
    this.#crypt = crypt;
  }

  async add(id: number, email: string): Promise<void> {
    this.#rows.set(id, await this.#crypt.encrypt(email));
  }

  async email(id: number): Promise<string | undefined> {
    const stored = this.#rows.get(id);
    return stored === undefined ? undefined : String(await this.#crypt.decrypt(stored));
  }
}

const inTests = new Users(fakeCrypt());
const inProduction = new Users(new EnQrypt());
```

⚠️ **Never let the stand-in reach production.** Don't choose it with a setting such as `NODE_ENV`, or a wrong setting stores plain data.

## Test what happens when it fails

Making a client doesn't connect, so a test can make one and replace a method. This one uses Node's own test runner:

```ts
import assert from "node:assert/strict";
import { mock } from "node:test";
import { EnQryptError } from "@cipherion/enqrypt";

const enq = new EnQrypt({ appId: "00000000-0000-0000-0000-000000000000" });

mock.method(enq, "decrypt", () => Promise.reject(new EnQryptError("UNAVAILABLE", "a test")));

await assert.rejects(enq.decrypt("EQ:1:…"), { code: "UNAVAILABLE" });
```

Test at least `UNAVAILABLE`, `NOT_READY` and `REFUSED`: your app should do something sensible for each.

## Test with a real engine

A stand-in can't tell you whether your columns are long enough or your rules are right. Test these once with a real engine:

- Save a record in your real database, read it again and compare every field.
- Use the longest value that a field may have.
- Look at the record in the database: is everything encrypted that should be?

Use **a separate app for tests** and made-up values. An app can't read another app's data, so a mistake can't touch your real records. Test calls count in that app's usage.
