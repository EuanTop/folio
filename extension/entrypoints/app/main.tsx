import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '../../../src/style.css';
import { text } from '../../../core/locale.ts';
import App from '../../../src/App.tsx';

document.documentElement.lang = text('zh-CN', 'en');
document.title = text('Folio · 文献库', 'Folio · Library');
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
