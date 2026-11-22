---
name: folio
description: Use EuanTop Folio to capture or import scholarly records into a browser library, export BibTeX or formatted references, and verify authoritative citation metadata before inserting citations in a manuscript. Use when Folio is the chosen library for citation export or agent-assisted literature capture.
---

# Folio

Folio is the EuanTop browser-extension project. Its live library is stored in IndexedDB for the extension in the selected browser profile. Dia and Arc have separate libraries, as do different profiles in the same browser. The extension installation directory and source checkout do not contain these libraries. Regular capture stores bibliographic metadata and links. Attached PDF bytes live in browser storage and need a separate backup.

Confirm the browser and profile before searching or adding papers. In the capture popup, confirm the target workspace. A fresh profile opens with a personal library and an optional demo collection. Built-in labels follow the browser language. The capture popup normally remembers the previously selected workspace. Access the live library through a browser UI connection that actually reaches that Folio installation and profile, or work from a user-exported snapshot. Do not read or modify browser database files directly.

The browser UI and the read-only backup exporter below are the integration paths for this skill. The legacy Node tools operate on a separate file-based library.

## Import a discovered paper

1. Open the publisher, proceedings, DOI, or arXiv record. Confirm title, ordered authors, year, venue, identifier, and version. Prefer the version the manuscript actually cites.
2. If asked to add the record, select the target Folio workspace and category. Search first by DOI or arXiv ID, then by title when the identifier is missing. For a single paper, open the canonical page, open the Folio toolbar popup, review the captured fields, and save. For a batch, import an existing BibTeX, RIS, or CSL-JSON export from the authoritative source through the Folio library UI.
3. Reopen or search the saved record to verify the workspace, identifier, and import outcome. Report duplicates and any missing fields. If the selected browser cannot be controlled, hand over the verified links or import file and state the import is pending. Library sync and attachment transfers require their own requested scope.

## Export, then check citations

1. Select the exact records in Folio. For LaTeX, export BibTeX, preserve citation keys, and let the venue template control bibliography formatting. For Word or plain text, choose the required style in Folio and use its formatted export. Follow the style instructions for the actual submission.
2. Verify the exported records against publisher or proceedings metadata. Check title, author order, year, venue, publication identifier, and pages or article number when applicable. Check duplicate keys and confirm manuscript citation keys resolve. Fix verified metadata in the authorized source and re-export. Flag discrepancies and unknown fields.
3. When operating from a Folio browser metadata backup, use the read-only helper in this skill to export selected records with Folio's own engine. In a trusted EuanTop/folio checkout with dependencies installed, run:

   ```sh
   node --import tsx skills/folio/scripts/export-backup.mjs --backup /absolute/path/folio-backup.json --format bibtex citekey-1 citekey-2
   ```

   Supply exact existing IDs or citation keys. The helper emits BibTeX, RIS, CSL-JSON (`json`), or formatted text or HTML to stdout. For `txt` or `html`, pass `--style` with a supported Folio style ID and build the native formatting engine once with `npm run setup:formatter` if needed. Metadata backups omit attachment bytes. Keep backups with personal notes out of public repos and never treat the export helper as a live browser import.
