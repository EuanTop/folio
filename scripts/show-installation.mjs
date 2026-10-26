import { fileURLToPath } from 'node:url';
console.log('Folio 0.3 在浏览器中独立运行，无需启动本机服务。');
console.log('在扩展管理页重新加载 Folio，或加载已解压的扩展：');
console.log(fileURLToPath(new URL('../artifacts/folio-connector', import.meta.url)));
