# Developer documentation

How to encrypt fields in a Node.js app with `@cipherion/enqrypt`.

> **Under development.** Nothing is published on npm yet, and nothing here is ready for production. Before 1.0.0, a minor version may change what these pages describe.

## Start here

**[Getting started](getting-started.md):** from an empty folder to an encrypted value in a database, in about ten minutes.

## Guides

| I want to…                                         | Guide                                                                     |
| -------------------------------------------------- | ------------------------------------------------------------------------- |
| Store encrypted fields, and choose what to encrypt | [Storing encrypted fields](guides/storing.md)                             |
| Encrypt whole objects and leave some fields out    | [Documents](guides/documents.md)                                          |
| Encrypt and decrypt many values quickly            | [Many values](guides/many-values.md)                                      |
| Handle errors, retries and time limits             | [Errors](guides/errors.md)                                                |
| Use several apps or instances                      | [Several apps](guides/several-apps.md)                                    |
| Run it on Linux, in Docker, on Windows or bundled  | [Running in production](guides/production.md)                             |
| Test my app, with or without an engine             | [Testing your app](guides/testing.md)                                     |
| Encrypt data that is already in my database        | [Encrypting existing data](guides/existing-data.md)                       |
| Replace `@cipherion/client`                        | [Moving from `@cipherion/client`](guides/moving-from-cipherion-client.md) |

## Look something up

- **[API reference](reference.md):** every function, option, type and error code.
- **[Troubleshooting](troubleshooting.md):** what an error message means, and what to do.

## Understand it

- **[How it works](how-it-works.md):** what happens in a call, what is protected and what isn't.
- **[Working on the SDK](working-on-the-sdk.md):** for people who change this repository.

Report a security problem privately, as [SECURITY.md](../SECURITY.md) says.
