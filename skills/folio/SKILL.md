---
name: folio
description: Use EuanTop Folio to capture or import scholarly records into a browser library, export BibTeX or formatted references, and verify authoritative citation metadata before inserting citations in a manuscript. Use when Folio is the chosen library for citation export or agent-assisted literature capture.
---

# Folio

Folio is the EuanTop browser-extension project. Its live library is stored in IndexedDB for the extension in the selected browser profile. Dia and Arc have separate libraries, as do different profiles in the same browser. The extension installation directory and source checkout do not contain these libraries. Regular capture stores bibliographic metadata and links. Attached PDF bytes live in browser storage and need a separate backup.

Identify the target browser profile and workspace before adding papers. Use the workspace name and both IDs from MCP discovery. When using the capture popup, check its remembered workspace. Keep all live database access inside Folio.

## Share a Dia workspace across agents

Codex, Antigravity (Gemini), and other local stdio MCP clients can connect concurrently. Register `folio-browser` in each client's user configuration, using the same absolute Node executable and the absolute path to `server/browser-mcp.mjs` in the Folio checkout. Enable the workspace once in Folio Settings → Agent and keep that Dia profile running. Clients running as the same OS user share that workspace grant. The legacy `server/mcp.ts` tools operate on a separate file-based library. See [setup instructions](../../docs/usage.md#通过-mcp-导入到-dia).

1. Call `list_connections`. Match the intended workspace and pass its `installationId` and `workspaceId` together on subsequent calls.
2. Call `import_references` with CSL records, category names, Markdown evidence notes, and optional image attachments. Batch at most 25 records and keep each serialized request below 750,000 UTF-8 bytes. Check the receipt for skipped conflicts.
3. Call `inspect_workspace` to read back records, notes, and attachment metadata. Carry the returned revision through pagination. If another client changes the library between pages, restart from offset 0 with a fresh revision.

## Import a discovered paper

1. Open the publisher, proceedings, DOI, or arXiv record. Confirm title, ordered authors, year, venue, identifier, and version. Prefer the version the manuscript actually cites.
2. For an MCP-enabled workspace, import the verified record through the bridge above. Include the original excerpt or figure that supports the intended citation, with its source and page, section, or figure number when available. Identify missing evidence in Notes.
3. When using the library UI, capture a single canonical page from the toolbar popup, or import BibTeX, RIS, or CSL-JSON from the authoritative source. Read back the saved record and report duplicates, conflicts, or missing fields.

## Export, then check citations

1. Select the exact records in Folio. For LaTeX, export BibTeX, preserve citation keys, and let the venue template control bibliography formatting. For Word or plain text, choose the required style in Folio and use its formatted export. Follow the style instructions for the actual submission.
2. Verify the exported records against publisher or proceedings metadata. Check title, author order, year, venue, publication identifier, and pages or article number when applicable. Check duplicate keys and confirm manuscript citation keys resolve. Fix verified metadata in the authorized source and re-export. Flag discrepancies and unknown fields.
3. When operating from a Folio browser metadata backup, use the read-only helper in this skill to export selected records with Folio's own engine. In a trusted EuanTop/folio checkout with dependencies installed, run:

   ```sh
   node --import tsx skills/folio/scripts/export-backup.mjs --backup /absolute/path/folio-backup.json --format bibtex citekey-1 citekey-2
   ```

   Supply exact existing IDs or citation keys. The helper emits BibTeX, RIS, CSL-JSON (`json`), or formatted text or HTML to stdout. For `txt` or `html`, pass `--style` with a supported Folio style ID and build the native formatting engine once with `npm run setup:formatter` if needed. Metadata backups omit attachment bytes. Keep backups with personal notes out of public repos and never treat the export helper as a live browser import.
