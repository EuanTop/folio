# Folio

[简体中文](README.md) · [Agent Skill](skills/folio/SKILL.md)

Folio is an open-source, local-first reference manager for Chromium browsers. Save papers from the toolbar, organize them by workspace and category, add notes and attachments, and generate bibliographies offline.

The extension interface and built-in sample follow the browser language. Folio uses Simplified Chinese for Chinese browser locales and English otherwise. The sample preserves original publication metadata in either language.

## Install

Requires Node.js 22.12 or newer, Python 3.11 or newer, and a Rust toolchain.

```sh
git clone https://github.com/EuanTop/folio.git
cd folio
npm ci
npm --prefix extension ci
rustup target add wasm32-unknown-unknown
npm run build
```

1. Open the extension manager in Chrome, Arc, or Dia. In Dia, enter `dia://extensions`.
2. Enable **Developer mode**, choose **Load unpacked**, and select `artifacts/folio-connector`.
3. Open **Folio Library** from the toolbar menu. Use **Settings → Library → Load sample workspace** to explore the built-in references. Use **Reset sample** to regenerate the sample notes in the current browser language.

## Work with references

- Save from the capture popup or import BibTeX, RIS, or CSL-JSON from the library.
- Export BibTeX, RIS, or CSL-JSON for reuse. For formatted bibliographies, Folio includes GB/T 7714-2015, APA, IEEE, ACM, Chicago, Harvard, and MLA.
- The library belongs to the active browser profile and is stored in IndexedDB. Back up metadata from the library settings and save PDF attachments separately. Backups and Notion sync omit attachment bytes.

## Use with an agent

Install the [English Folio Skill](skills/folio/SKILL.md) by linking or copying the `skills/folio` directory into your agent's skill directory. On macOS, the optional [browser MCP bridge](docs/usage.md#通过-mcp-导入到-dia) imports references, evidence notes and attachments into the workspace enabled in Dia. The skill covers browser-based capture and import, export using Folio's formatting engine, and verification against the original publication. Run its optional backup exporter from the repository checkout.

Folio is licensed under [MIT](LICENSE). Third-party resources have their own [license notices](THIRD_PARTY_NOTICES.md).
