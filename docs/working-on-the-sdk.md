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

## Release

Nobody publishes from their own computer. [release.yml](../.github/workflows/release.yml) builds the package when a version tag is pushed, and stages it on npm. A second person then looks at it and approves it.

**Once, before the first release:**

1. On GitHub, make an environment named `npm`, and allow only tags that start with `v` to use it. Protect those tags, `main` and `dev`.
2. On npm, add a trusted publisher for the package: this repository, the workflow `release.yml` and the environment `npm`. Don't allow it to publish directly, only to stage. It expires if nothing is published within 2 days.
3. On npm, set the package's publishing access to "Require two-factor authentication and disallow tokens".

**Each release:**

1. On `dev`, set the version in `package.json` and `package-lock.json`, and move the changelog's "Unreleased" lines under it. Merge into `main` by pull request.
2. Run `npm run test:real` on Linux, in Docker and on Windows.
3. Tag the merge, such as `v0.1.0-beta.1`, and push the tag. A version with a `-` gets npm's tag `beta`, any other gets `latest`.
4. A second person runs `npm stage list` and `npm stage download <id>`, and looks inside. There must be only `dist/`, `src/`, `native/pipe-win32-x64.node`, `package.json`, `README.md` and `LICENSE`, with no dependencies and no installation scripts. `dist/` must be the same as after `npm ci` and `npm run build` on the tag. The native file differs with every build, so it can't be compared that way.
5. They run `npm stage approve <id>`, which asks for their second factor. `npm stage reject <id>` throws it away.
6. Install it in an empty project, on Linux and on Windows, and run the README's first example.

A published version can't be replaced. If one is bad, release a fixed one, then mark the bad one with `npm deprecate`.
