# Folio privacy policy — publication draft

Prepared: 2026-10-26. This draft describes the current 0.3 browser extension. Before publication, the publisher must add a monitored contact, publish a stable HTTPS copy, and replace this draft heading with an effective date.

Folio is a reference manager that stores a user's library in their browser. The application does not include advertising, analytics or tracking SDKs. Optional external services are described below. The publisher must not describe the application as transmitting no data.

## Data and purpose

| Feature | Data handled | Where it goes |
| --- | --- | --- |
| Save a page or selection | User-selected page URL, bibliographic metadata and available abstract/selection | Local browser storage. Folio reads a page when the user invokes capture, not a continuous browsing-history feed. |
| Library and notes | References, authors, workspaces, categories, Markdown notes, attachment records and PDF/file bytes | IndexedDB in the current browser profile. Attachments are not sent to the OAuth service. |
| Metadata lookup | DOI, arXiv identifier and related bibliographic lookup parameters | Crossref and arXiv when the corresponding lookup runs. |
| Citation metrics | DOI/arXiv identifiers, provider work IDs and bibliographic information used for matching | OpenAlex, Semantic Scholar and Crossref during metric lookup. |
| Journal metrics | Journal name and the user's easyScholar API key | easyScholar, only after the user connects it. Its API receives the key in HTTPS query parameters; the provider can retain it according to its own practices. Imported local metric tables remain local. |
| Connect Notion | OAuth authorization code, PKCE proof, account access/refresh tokens | The Folio OAuth service hosted on Cloudflare and Notion, solely for connecting or refreshing the user's chosen account. |
| Use Notion sync | Authorized page names/IDs, references, notes, organization, metric fields and recovery snapshots | Directly between the extension and Notion. No PDF bytes are uploaded. The OAuth service does not receive the document library. |
| Export | User-requested files | A download selected by the user. Metadata backups exclude connection credentials and PDF/file bytes. |

External services receive connection information such as IP addresses as part of handling HTTPS requests and apply their own privacy policies. This applies even when Folio does not deliberately log those values. Services may process information outside the user's country.

## OAuth service retention

The service holds an individual authorization flow for up to ten minutes. Any temporary access/refresh-token handoff is encrypted using AES-GCM and requires proof from the extension that initiated the flow. Active handoff credentials are deleted after acknowledgement by the extension or flow expiry. A short delivery receipt can remain for up to sixty seconds. Application request logging and Worker observability are disabled in the supplied configuration; Cloudflare may still process operational or security data under its own policies. This statement does not promise immediate erasure from infrastructure backups or provider systems.

Refresh tokens are forwarded to Notion when refreshing an account; the service does not deliberately create a persistent token database. Folio's Notion application secret stays in the service's secret manager, not the extension.

## Local retention, controls and deletion

Local data remains until the user deletes it, clears the extension's storage or removes the extension. The database and saved connection credentials rely on the browser profile and operating-system protections; they are not a separately encrypted vault.

Users can remove references and notes, disconnect Notion or easyScholar in Settings, and revoke Folio in the provider account. Disconnecting stops local use and clears saved connection credentials; it does not delete material already written to a Notion workspace or user-created export files. Delete those copies in Notion or the filesystem. Clearing extension storage or uninstalling may permanently remove local PDFs and notes; back them up first. Folio does not collect a separate publisher-hosted copy of the library from which it can restore that data.

## Sharing and limited use

Folio does not sell user data, use it for advertising, or use it to determine creditworthiness or lending eligibility. Data is used only to provide the reference-management functions described here. The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements. This statement does not imply Google account access; the extension currently does not use Google OAuth.

Data is transmitted to the services needed for features the user invokes or enables. The maintainer does not routinely read a user's library. Users seeking support should send only redacted messages and synthetic examples, and never send access tokens, authorization codes, private Notion URLs or unredacted library exports in public issues.

## Contact and changes

Publication blocker: the publisher must supply a monitored support/privacy contact and the stable policy URL before submitting the extension. The intended source repository is `EuanTop/folio`; its existence and support channels have not yet been established. A private reporting route must be set up before accepting confidential requests.

Material changes will be reflected in the effective date and policy text, and in product disclosures when required. Third-party services and browser stores govern their own account and transaction data.
