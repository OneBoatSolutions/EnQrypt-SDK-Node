# Several apps and instances

- **An app** has its own keys. One app can't read what another app encrypted.
- **An instance** is one place where an app runs, with its own engine. All instances of an app can read each other's values.

## Several apps in one program

Make one client for each app:

```ts
import { EnQrypt } from "@cipherion/enqrypt";

const billing = new EnQrypt(); // the app in ENQRYPT_APP_ID
const orders = new EnQrypt({ appId: process.env.ORDERS_APP_ID });

const invoice = await billing.encrypt("invoice 17");
const parcel = await orders.encrypt("parcel 4");
```

Each app needs its own engine on this server. If you give a client a value of another app, `decrypt` fails with `REFUSED` before anything is sent.

A stored text names its app, so you can tell them apart:

```ts
const appOf = (stored: string): string | undefined => stored.split(":")[2];
```

If `appId` is missing or `undefined`, the client uses `ENQRYPT_APP_ID`. Check your own settings first, or a missing setting gives you a client for the wrong app.

## Several instances of one app

**On several servers,** give every server the same `ENQRYPT_APP_ID`. Each finds its own engine. A value that one server stored can be read on every other.

**On one server,** a client uses the first engine that it finds for the app. If you need a certain one, name it:

```
ENQRYPT_APP_ID=00000000-0000-0000-0000-000000000000
ENQRYPT_INSTANCE_ID=11111111-1111-1111-1111-111111111111
```

Or give the option `instanceId`. The client then never uses another engine, also not if this one is stopped. `ENQRYPT_INSTANCE_ID` only counts for the app in `ENQRYPT_APP_ID`.

If the client stays connected to the same engine and that one stops, a client without an instance ID looks for another engine of the app at the next call.
