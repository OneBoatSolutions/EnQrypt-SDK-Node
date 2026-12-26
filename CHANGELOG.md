# Changelog

All notable changes to this SDK are recorded in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Before 1.0.0, a minor version may break things.

## [Unreleased]

### Added

- The project: TypeScript, tests, lint and CI.
- `EnQrypt`, with `encrypt`, `decrypt`, `encryptMany`, `decryptMany`, `status` and `close`. It finds its app's engine on this server by `ENQRYPT_APP_ID`.
- `deepEncrypt` and `deepDecrypt`, for the values in an object or an array. Dates and bytes keep their type.
- `migrateEncrypt` and `migrateDecrypt`, for many documents.
- Calls made at the same time are sent to the engine together.
- On Linux and Windows, it checks that EnQrypt made the socket or pipe before it sends anything.
- `decimal("12.50")`, to encrypt an exact decimal number.
- `EnQryptError`, with a `code` for each kind of problem.
- Documentation in `docs/`: a first tutorial, guides, a reference and troubleshooting.
