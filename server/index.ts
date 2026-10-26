import { serve } from '@hono/node-server';
import app from './app.ts';
serve({ fetch: app.fetch, hostname: '127.0.0.1', port: Number(process.env.PORT || 4174) });
console.log('Folio 后台服务已就绪');
