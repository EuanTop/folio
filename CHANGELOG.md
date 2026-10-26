# Changelog

## Unreleased — open-source and store preparation

- Separate clean source and Chrome Web Store archives, with repeatable packaging, version checks, hashes and credential-pattern scanning.
- Contribution and security guidance, CI, issue/PR templates, privacy and store-submission drafts.
- Explicit configurable allowlist for a future Chrome Web Store extension ID; no production configuration changed by preparation.
- Generated third-party dependency notices included in the extension build.

## 0.3.3 — 2026-10-26

- Request the two required Notion-related site permissions directly from the connect button; stop clearly on denial.
- User confirmed successful Notion connection. Store identity and first-sync acceptance remain separate work.

## 0.3.2 — 2026-10-26

- Correct Workers token-exchange redirect behavior; persistent OAuth progress and bounded failure/retry states.
- Per-flow Durable Object coordination, encrypted temporary handoff and acknowledgement after local persistence.
- Regression verification in the real Workers runtime.

## 0.3.1 — 2026-10-26

- Exact-origin CORS, preflight handling and explicit connection diagnostics.

## 0.3.0

- Browser-first IndexedDB runtime with offline WASM citation formatting, local capture, notes, imports and attachments.
- Optional Notion OAuth and synchronization; generic Markdown export retained. Native Messaging Agent bridge remains unavailable.
