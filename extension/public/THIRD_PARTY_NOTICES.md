# Third-party notices

Folio application code is MIT. The MIT grant does not relicense third-party software, CSL styles, locales or fonts.

- **Hayagriva 0.10.1** — Typst contributors; MIT OR Apache-2.0. https://github.com/typst/hayagriva . Cargo dependency, invoked through Folio's own small adapter. See its distributed LICENSE files and Cargo dependency notices.
- **Citation Style Language styles and locales** — respective style/locale authors, CC BY-SA 3.0. https://github.com/citation-style-language/styles and https://github.com/citation-style-language/locales . Attribution and original authors are retained inside the CSL/XML files; source URLs and SHA-256 are in public/styles/sources.json. Files are distributed unchanged; any future changes must retain attribution and the applicable share-alike terms. https://creativecommons.org/licenses/by-sa/3.0/ . These data files are separate from the MIT application code.
- **TypeScript 7.0.2** — Microsoft and contributors, Apache-2.0. https://github.com/microsoft/TypeScript .
- **Inter** — Rasmus Andersson and contributors, SIL Open Font License 1.1. https://rsms.me/inter/ . Distributed through @fontsource-variable/inter; original notices and license retained in that package.
- **react-markdown 10.1.0 and remark-gfm 4.0.1** — respective unified/remark authors, MIT. Markdown is rendered without enabling raw HTML.
- **React / React DOM, Vite, Tailwind CSS, Hono, WXT, Phosphor Icons, Citation.js parsing plugins, Zod, Commander, fast-xml-parser, sanitize-html, tsx, Vitest** — respective authors, MIT (see exact installed package LICENSE files). @fontsource's packaging is separate from the font license.
- **@modelcontextprotocol/sdk 1.32.2** — Model Context Protocol contributors; exact npm release license MIT. https://github.com/modelcontextprotocol/typescript-sdk . The lockfile pins this npm distribution; upstream later licensing does not change this notice automatically.

- **csv-parse 7.0.3** — Adaltas and contributors, MIT. Used in the browser and legacy tools for CSV / TSV metric tables. Exact version and transitive dependencies are pinned in package-lock.json.

## Architectural references

Rotero and [SyncNos](https://github.com/chiimagnus/SyncNos) informed product/architecture discussions. No source code from either is included or adapted. SyncNos is AGPL-3.0; Folio independently implements the local-first storage, provider adapters and persistent job concepts against official Notion APIs.

Do not infer that a dependency's entire transitive graph is relicensed MIT. Reproducible versions and dependency licenses are in package-lock.json, extension/package-lock.json and formatter/Cargo.lock. Builds generate `licenses/THIRD_PARTY_DEPENDENCIES.txt` and `licenses/dependency-inventory.json` from installed pinned packages and the resolved WASM graph. Metadata-only attribution is explicitly marked for maintainer review; see `licenses/upstream/README.md` in the source distribution.

- **Phosphor Icons 2.1.10** — Copyright (c) 2020 Phosphor Icons, MIT. Static SVG definitions generated from the installed package are used by the lightweight browser popup. The license is included at `extension/public/PHOSPHOR-LICENSE.txt` and in the compiled extension.

Green Frog, zotero-style, ShowJCR, EasyPubMed and journal-metrics-userscript were reviewed as product, protocol and data-format references for journal metrics. Folio implements its adapter independently; no source from these projects or full third-party metrics database is included.

- **happy-dom 21.0.4** — David Ortner and contributors, MIT. Development-only DOM regression tests; not bundled into the Folio extension.

- **fake-indexeddb 6.2.6** — David Evans and contributors, Apache-2.0. Development-only IndexedDB regression tests; not bundled into the extension.
