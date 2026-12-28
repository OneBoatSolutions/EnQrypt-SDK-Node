# Working on the SDK

For people who change this repository. To use the SDK, start with [Getting started](getting-started.md).

## Set up

You need Node.js 22.18 or later, which runs TypeScript directly.

```
npm ci
npm test
```

On Windows, also install [Rust](https://rustup.rs) and the Visual Studio build tools, and run `npm run build:native` once before the tests.

| Command                 | What it does                                                                                 |
| ----------------------- | -------------------------------------------------------------------------------------------- |
| `npm test`              | All tests, with a fake engine                                                                |
| `npm run coverage`      | The same, and fails under 90%                                                                |
| `npm run typecheck`     | Checks the types                                                                             |
| `npm run lint`          | Checks the code                                                                              |
| `npm run format`        | Formats everything                                                                           |
| `npm run build`         | Makes `dist/`                                                                                |
| `npm run build:native`  | Makes the native part for Windows                                                            |
| `npm run check:package` | Checks the package as npm would get it. Run `build` first                                    |
| `npm run test:real`     | Tests with a real engine on this computer: see [test/real/engine.ts](../test/real/engine.ts) |

CI runs the checks and tests on Linux with Node 22, 24 and 26, and on Windows with Node 22 and 26, for every pull request.

## Where things are

A call goes through these files, from top to bottom:

| File                                  | What it does                                                           |
| ------------------------------------- | ---------------------------------------------------------------------- |
| [src/index.ts](../src/index.ts)       | Everything that is exported                                            |
| [src/client.ts](../src/client.ts)     | The public functions                                                   |
| [src/settings.ts](../src/settings.ts) | Options, the environment and `.env`                                    |
| [src/values.ts](../src/values.ts)     | JavaScript values as typed bytes, and back                             |
| [src/decimal.ts](../src/decimal.ts)   | `decimal()`                                                            |
| [src/json.ts](../src/json.ts)         | Documents: writes and reads their JSON                                 |
| [src/migrate.ts](../src/migrate.ts)   | Batches and retries for the `migrate…` functions                       |
| [src/joiner.ts](../src/joiner.ts)     | Sends calls made at the same time as one request                       |
| [src/adapters/](../src/adapters)      | The engine's protocol, one file for each version                       |
| [src/wire.ts](../src/wire.ts)         | Reading and writing its bytes                                          |
| [src/connection/](../src/connection)  | Finds the engine, checks it, and keeps the connections and time limits |
| [src/errors.ts](../src/errors.ts)     | `EnQryptError`                                                         |
| [native/](../native)                  | The check of the pipe's owner on Windows, in Rust                      |

In `test/`, [fake-engine.ts](../test/fake-engine.ts) speaks the real protocol, and can also answer late, in pieces or wrongly.

## Rules

These protect the people who use the SDK. A change that breaks one needs a very good reason:

1. **No run-time dependencies,** and no scripts at installation.
2. **Nothing is logged, and no error holds a value.** Lint refuses `console` in `src/`.
3. **Nothing is sent before the engine is checked.** If it can't be checked, refuse.
4. **A late answer never reaches another call.** Whatever goes wrong with a connection closes it for good.
5. **What can't be kept exactly is an error,** never a rounded or replaced value.
6. **Every exported thing has a comment:** what it does, its defaults and its errors.

## Make a change

1. Branch from `dev`, with a name such as `fix/late-answer`.
2. For a bug, first write a test that fails because of it.
3. Change the code, and the pages in `docs/` that describe it.
4. Add a line to [CHANGELOG.md](../CHANGELOG.md) if users will notice.
5. Run `npm run format`, `npm run lint`, `npm run typecheck` and `npm test`.
6. Open a pull request into `dev`. Commit messages look like `fix(connection): close after a late answer`.

## Add a protocol version

Add an adapter beside [v1.ts](../src/adapters/v1.ts), and list it in [versions.ts](../src/adapters/versions.ts). The SDK and the engine then agree on a version that both speak. Don't change an adapter for a version that has been released.
