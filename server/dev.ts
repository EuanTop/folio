import { serve } from '@hono/node-server';
import app from './app.ts';
const server = serve({ fetch: app.fetch, port: 4174, hostname: '127.0.0.1' });
console.log('Folio 后台服务已就绪');
const stop = () => server.close(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
