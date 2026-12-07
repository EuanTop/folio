import { defineConfig } from 'wxt';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { EXTENSION_PUBLIC_KEY } from '../core/extension-identity.ts';
export default defineConfig({
  manifest: {
    name: 'Folio',
    default_locale: 'en',
    description: '__MSG_extensionDescription__',
    version: '0.3.7',
    key: EXTENSION_PUBLIC_KEY,
    permissions: [
      'activeTab',
      'scripting',
      'storage',
      'contextMenus',
      'alarms',
      'unlimitedStorage',
    ],
    optional_permissions: ['nativeMessaging'],
    host_permissions: [
      'https://api.notion.com/*',
      'https://folio-notion-oauth.euan-9b2.workers.dev/*',
      'https://api.crossref.org/*',
      'https://export.arxiv.org/*',
      'https://api.openalex.org/*',
      'https://api.semanticscholar.org/*',
      'https://www.easyscholar.cc/*',
    ],
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
    icons: { 16: 'icons/16.png', 32: 'icons/32.png', 48: 'icons/48.png', 128: 'icons/128.png' },
    action: { default_title: 'Folio', default_icon: { 16: 'icons/16.png', 32: 'icons/32.png' } },
    options_ui: { page: 'options.html', open_in_tab: true },
  },
  vite: () => ({ plugins: [react(), tailwindcss()] }),
});
