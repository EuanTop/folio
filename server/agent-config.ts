import path from 'node:path';
import { fileURLToPath } from 'node:url';
const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const quote = (value: string) => "'" + value.replaceAll("'", "'\"'\"'") + "'";
export function agentConfiguration(dataDirectory: string) {
  const command = process.execPath;
  const args = [
    '--import',
    path.join(projectRoot, 'node_modules/tsx/dist/loader.mjs'),
    path.join(projectRoot, 'server/mcp.ts'),
  ];
  const env = { FOLIO_DATA_DIR: path.resolve(dataDirectory) };
  const launch = [command, ...args].map(quote).join(' ');
  return {
    transport: 'stdio',
    json: JSON.stringify({ mcpServers: { folio: { command, args, env } } }, null, 2),
    codex: `codex mcp add folio --env ${quote('FOLIO_DATA_DIR=' + env.FOLIO_DATA_DIR)} -- ${launch}`,
    claude: `claude mcp add --transport stdio --scope user folio --env ${quote('FOLIO_DATA_DIR=' + env.FOLIO_DATA_DIR)} -- ${launch}`,
    cli: [
      command,
      '--import',
      args[1],
      path.join(projectRoot, 'server/cli.ts'),
      '--data',
      env.FOLIO_DATA_DIR,
      'list',
    ]
      .map(quote)
      .join(' '),
  };
}
