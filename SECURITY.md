# Security

Do not post access tokens, authorization codes, PDFs, database backups, personal page URLs or Cloudflare configuration in public issues.

Use GitHub's private vulnerability reporting when the repository's Security tab provides that option. Otherwise, open a minimal issue asking for a private reporting channel, without vulnerability details, exploit code or user data. Never disclose a vulnerability through a public issue merely because a private channel is unavailable.

A useful private report describes the affected version, reproduction steps with synthetic data, impact, and a proposed fix if available. There is currently no guaranteed response time or paid bug bounty.

The browser database contains user content and credentials protected by the browser profile and operating system; it is not a separately encrypted vault. Metadata backups exclude connection credentials and attachment bytes. OAuth application secrets belong only in the deployment platform's secret manager.
