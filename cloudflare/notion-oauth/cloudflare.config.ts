import { bindings, defineConfig, exports as workerExports } from 'cf/config';

// Deployment identifiers belong to the maintainer's environment.
// Store the Notion client secret through the platform secret manager, never here.
export default defineConfig({
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
  worker: {
    name: 'folio-notion-oauth',
    compatibilityDate: '2026-10-25',
    entrypoint: 'index.ts',
    observability: { enabled: false },
    exports: { OAuthFlow: workerExports.durableObject({ storage: 'sqlite' }) },
    env: {
      PUBLIC_ORIGIN: bindings.text(process.env.FOLIO_NOTION_PUBLIC_ORIGIN || ''),
      NOTION_CLIENT_ID: bindings.text(process.env.FOLIO_NOTION_CLIENT_ID || ''),
      ADDITIONAL_EXTENSION_IDS: bindings.text(process.env.FOLIO_ADDITIONAL_EXTENSION_IDS || ''),
      AUTH_FLOWS: bindings.durableObject({ worker: 'folio-notion-oauth', exportName: 'OAuthFlow' }),
      HANDOFFS: bindings.kv({
        id: process.env.FOLIO_NOTION_KV_NAMESPACE || 'REPLACE_WITH_YOUR_NAMESPACE_ID',
      }),
    },
  },
});
