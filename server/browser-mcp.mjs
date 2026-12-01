import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  MAX_RECORDS,
  REQUEST_LIMIT,
  UUID,
  bridgeDirectory,
  callSocket,
  discoverSockets,
  socketPath,
} from './browser-bridge.mjs';

const server = new McpServer({ name: 'folio-browser', version: '1.0.0' });
const target = {
  installationId: z.string().regex(UUID).describe('Profile installation ID from list_connections.'),
  workspaceId: z.string().min(1).max(256).describe('Workspace ID from the same connection.'),
};
const attachment = z.object({
  name: z.string().min(1).max(255),
  mime: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  dataBase64: z
    .string()
    .min(4)
    .max(REQUEST_LIMIT)
    .describe('Base64 bytes, without a data URL prefix.'),
});
const record = z.object({
  csl: z.object({ title: z.string().min(1) }).catchall(z.unknown()),
  categories: z.array(z.string().trim().min(1).max(150)).max(100).optional(),
  note: z.string().max(REQUEST_LIMIT).optional(),
  attachments: z.array(attachment).max(10).optional(),
});

function register(name, description, inputSchema, handler) {
  server.registerTool(name, { description, inputSchema }, async (input) => {
    try {
      const result = await handler(input);
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error.message }] };
    }
  });
}

register(
  'list_connections',
  'Discover explicitly enabled Folio workspaces in local browser profiles. Use both returned IDs for subsequent calls.',
  {},
  async () => {
    const files = await discoverSockets();
    const attempts = await Promise.allSettled(
      files.map((file) => callSocket(file, { type: 'describe' })),
    );
    const connections = attempts.flatMap((attempt) =>
      attempt.status === 'fulfilled' ? [attempt.value] : [],
    );
    return { connections };
  },
);

async function request(method, params) {
  const file = socketPath(await bridgeDirectory(), params);
  try {
    return await callSocket(file, { type: 'call', method, params });
  } catch (error) {
    if (['ENOENT', 'ECONNREFUSED'].includes(error.code))
      throw new Error(
        'This Folio workspace is disconnected. Open Dia, enable agent access for this workspace, and list connections again.',
      );
    throw error;
  }
}

register(
  'import_references',
  'Import CSL-JSON references, categories, source excerpts in Markdown Notes, and optional evidence files into one authorized workspace. Keep the request under 750,000 UTF-8 bytes. For larger images, attach the original in Folio or provide a smaller excerpt. Inspect skipped conflicts before claiming success.',
  { ...target, records: z.array(record).min(1).max(MAX_RECORDS) },
  (input) => request('import_references', input),
);

register(
  'inspect_workspace',
  'Read a page of references from one authorized workspace. Request notes and attachment metadata explicitly. Continue with nextOffset and the same revision.',
  {
    ...target,
    offset: z.number().int().nonnegative().default(0),
    limit: z.number().int().min(1).max(100).default(20),
    includeNotes: z.boolean().default(false),
    includeAttachments: z.boolean().default(false),
    revision: z.number().int().nonnegative().optional(),
  },
  (input) => request('inspect_workspace', input),
);

await server.connect(new StdioServerTransport());
