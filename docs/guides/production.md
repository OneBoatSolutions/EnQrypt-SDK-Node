# Running in production

> The SDK is still under development. Use this page to prepare, not to go live.

## One client, made once

Make the client when your program starts, and share it:

```ts
// enqrypt.ts
import { EnQrypt } from "@cipherion/enqrypt";

export const enq = new EnQrypt();
```

A client keeps up to 4 connections to the engine. A new client for each web request would connect every time, and couldn't send calls together.

**Connections:** an engine accepts 64 at once, from all programs together. With 4 for each process, more than 16 busy processes on one server can use them all.

## Settings

The SDK looks for each setting in this order:

1. The options that you give to `new EnQrypt()`
2. The program's environment
3. The file `.env` in the folder where the program starts

It never changes `process.env`. A service often starts in another folder than you expect, so set the environment there instead of using `.env`.

## Check it at the start

Making a client doesn't connect. Ask for the status when your program starts, so that you find a problem before your users do:

```ts
const status = await enq.status();
if (!status.ready) {
  console.error("EnQrypt isn't ready:", status.error.message);
}
```

`status()` asks Cipherion too, so it also tells if the instance is frozen or not approved. It suits a health check that runs now and then. Don't call it before each `encrypt`.

Decide what your app does when EnQrypt isn't ready. Most apps can start and show everything that isn't encrypted.

## Stop cleanly

`close()` lets the running calls finish, then closes the connections. New calls fail with `CLOSED`.

```ts
process.once("SIGTERM", () => {
  void enq.close();
});
```

You don't have to call it: an idle client doesn't keep your program running.

## Linux

Your program must run as **the account that was named when the instance was set up.** The engine answers no other account.

Before it sends anything, the SDK checks the owners and permissions of `/run/enqrypt` and the socket in it. Don't change them, and don't run your program as the engine's own account. Otherwise the SDK refuses to connect.

## Docker

Your app's container and its EnQrypt container share one volume, mounted at `/run/enqrypt` in both. The engine's socket is in it:

```yaml
services:
  enqrypt:
    # … EnQrypt's own settings
    volumes:
      - enqrypt-run:/run/enqrypt

  app:
    image: your-app
    user: "1000:1000" # the account that was named when the instance was set up
    environment:
      ENQRYPT_APP_ID: 00000000-0000-0000-0000-000000000000
    volumes:
      - enqrypt-run:/run/enqrypt

volumes:
  enqrypt-run:
```

The app may start before the engine is ready. Its first calls then fail with `CANNOT_CONNECT`: try again, and it connects as soon as the engine answers.

## Windows

- Your program must run as the Windows account that was named when the instance was set up.
- You need 64-bit Node on x64. Node for ARM64 isn't supported.
- The package has a small native file that checks who made the engine's pipe. It is ready to use: nothing is built when you install it. If a security program blocks the file, the SDK refuses to connect.

## Bundlers

Leave this package out of the bundle, and install it on the server with `npm install`. A bundler doesn't take the native file along.

| Tool    | Setting                                                              |
| ------- | -------------------------------------------------------------------- |
| esbuild | `--external:@cipherion/enqrypt`                                      |
| webpack | `externals: { "@cipherion/enqrypt": "commonjs @cipherion/enqrypt" }` |
| Next.js | `serverExternalPackages: ["@cipherion/enqrypt"]`                     |

## Where it can't run

- **In a browser,** or in front-end code. The SDK needs an engine on the same machine.
- **On serverless and edge platforms,** where you can't run an engine beside your app.
- **On macOS,** which has no engine. To develop there, use a stand-in: see [Testing your app](testing.md).

## Checklist

- [ ] One client for the whole program
- [ ] Encrypted columns are text, without a tight limit
- [ ] The exclusion rules are in one place
- [ ] `UNAVAILABLE` and `CANNOT_CONNECT` are tried again, and other codes aren't
- [ ] `NOT_READY` and `REFUSED` alert someone
- [ ] No decrypted value is logged or cached
- [ ] Old settings such as `passphrase` are gone
