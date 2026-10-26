# Contributing to Folio

Folio is a browser extension with a local IndexedDB library. Start with [the architecture](docs/architecture.md) and [AGENTS.md](AGENTS.md).

## Build from source

Use Node 24 LTS, Python 3.11 or later, and Rust stable with the `wasm32-unknown-unknown` target. Node 22.12 or later supports the extension build; the optional OAuth deployment tooling requires at least Node 22.23.

```sh
npm ci
npm --prefix extension ci
rustup target add wasm32-unknown-unknown
npm run setup:formatter
npm run build
npm run typecheck
npm test
npm run release:prepare
```

Load `artifacts/folio-connector` as an unpacked extension. No API keys, Notion account or running server are required for the local library. Network access is needed for the initial npm/Cargo installation, and for optional online lookups.

Build before the first test run: WXT generates its extension TypeScript configuration, and the browser tests use the newly compiled WASM and packaged citation styles. Generated files are deliberately absent from the source archive.

## Project layout

| Path | Responsibility |
| --- | --- |
| `core/` | Shared data rules, models, parsing and export |
| `extension/runtime/` | Browser database, OAuth, imports and synchronization |
| `extension/entrypoints/` | Background worker, capture popup and app |
| `src/` | React user interface |
| `formatter/` | Independent Rust adapter, native test binary and offline WASM |
| `cloudflare/notion-oauth/` | Optional OAuth service; secrets stay on the service |
| `server/` | Legacy 0.2 tools and regression tests, not the browser runtime |
| `docs/store/` | Store listing, permission explanations and submission checklist |

## Changes and review

Describe the user-visible problem, intended behavior and relevant checks in a pull request. Add regression coverage for data integrity, authorization or synchronization changes. Keep dependencies pinned and commit lockfile changes. Do not include local databases, PDFs, screenshots of personal libraries, tokens, deployment credentials, generated build directories or logs.

Do not copy code from projects with incompatible licenses. Preserve third-party licenses and CSL/font attribution. Unknown bibliographic metrics must remain unknown. A failed remote read must never authorize overwriting remote data.

## Services and independent forks

The compiled default points to Folio's public OAuth broker. Forks should register their own Notion public integration and deploy their own broker; see [OAuth setup](docs/notion-oauth.md). The broker origin and exact manifest host permissions must agree. Do not impersonate the official extension identity or broaden CORS to arbitrary extension origins.

The current repository includes legacy tools so old data remains recoverable. Changes to those tools must not imply that they access the current browser database.
