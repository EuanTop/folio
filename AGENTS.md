# Folio development

- Architecture is documented in `docs/architecture.md`: browser-extension core with IndexedDB; ordinary use must not require a local Node HTTP service. Optional browser MCP access uses Native Messaging, scoped to the workspace enabled in Settings → Agent. Keep the legacy file-library MCP entry point distinct.
- Preserve generic Markdown/reference exports. Do not make filesystem access a prerequisite for core features.

- Application source is MIT. Keep third-party CSL/locale/font notices separate; do not copy AGPL project code.
- Node ≥22.12. Use exact current stable versions when adding dependencies; retain all lockfiles.
- Business rules belong in `core/` and must be platform-independent for the target architecture. The browser library is the UI source of truth. Optional Node tools use a separate file-based `library.json`; never mutate it directly while a service is running. Do not describe that file-based library as the browser database.
- Organization is workspace → one level of categories → shared paper. Category filters are a union; no independent tags or nested categories. Removing a category must preserve papers.
- Unknown metrics stay null. Metrics require source and update time; quartiles require a year. Never manufacture citation counts, impact factors or quartiles.
- Sync failures cannot discard local capture. Never interpret failed remote reads as empty data; never silently overwrite a conflict. Credentials must not appear in snapshots, exports, logs or tool responses.
- Keep sync setup inside Settings; main library UI should stay quiet and shallow.
- Use `npm run typecheck`, `npm test`, `npm run build`, and `npm run extension:build` as appropriate. Tests require the built Rust formatter (`npm run setup:formatter`). For server changes restart the dev service; Vite only updates the frontend.
- `.folio-data`, `.cache`, `node_modules`, Rust target, logs and local credentials are not release source. Do not touch sibling projects in the parent workspace.
