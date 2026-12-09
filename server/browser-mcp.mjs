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

const server = new McpServer({ name: 'folio-browser', version: '1.1.0' });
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
const citekey = z.string().min(1).max(3000).describe('Exact Folio citation key.');
const metadata = z.strictObject({
  expectedUpdatedAt: z
    .string()
    .min(1)
    .max(100)
    .describe('Current updatedAt from inspect_workspace.'),
  source: z.strictObject({
    url: z
      .string()
      .max(4000)
      .pipe(z.url({ protocol: /^https?$/ })),
    note: z.string().trim().min(1).max(4000).describe('Explain which fields the source supports.'),
  }),
  changes: z.strictObject({
    title: z.string().trim().min(1).max(3000).optional(),
    authors: z
      .array(
        z.strictObject({
          family: z.string().optional(),
          given: z.string().optional(),
          literal: z.string().optional(),
          'dropping-particle': z.string().optional(),
          'non-dropping-particle': z.string().optional(),
          suffix: z.string().optional(),
        }),
      )
      .max(200)
      .optional(),
    containerTitle: z.string().max(3000).optional(),
    doi: z.string().max(400).optional(),
    issuedDate: z
      .string()
      .regex(/^$|^\d{4}(?:-\d{2}(?:-\d{2})?)?$/)
      .optional(),
  }),
});
const update = z.strictObject({
  metadata: metadata.optional().describe('Source-backed corrections. Preview before applying.'),
  reference: z
    .union([z.strictObject({ id: z.string().min(1).max(256) }), z.strictObject({ citekey })])
    .describe('Select one existing reference by its Folio ID or exact citation key.'),
  categories: z
    .array(z.string().trim().min(1).max(150))
    .max(100)
    .optional()
    .describe('Add category names in this workspace, creating them as needed.'),
  note: z
    .discriminatedUnion('mode', [
      z.strictObject({
        mode: z.literal('append'),
        markdown: z.string().min(1).max(REQUEST_LIMIT),
      }),
      z.strictObject({
        mode: z.literal('replace'),
        markdown: z.string().max(REQUEST_LIMIT),
        expectedNotesUpdatedAt: z
          .string()
          .max(100)
          .describe(
            'Current notesUpdatedAt from inspect_workspace, including an empty string for older records.',
          ),
      }),
    ])
    .optional(),
  attachments: z
    .array(attachment)
    .max(10)
    .optional()
    .describe('Store image bytes and add image references to the notes.'),
  links: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(300),
        url: z
          .string()
          .max(4000)
          .pipe(z.url({ protocol: /^https?$/ })),
      }),
    )
    .max(10)
    .optional()
    .describe('Append HTTP(S) evidence links to the notes.'),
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
  'list_citation_styles',
  'List built-in and imported CSL styles and their versions in this browser installation.',
  target,
  (input) => request('list_citation_styles', input),
);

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
  'Filter references in one authorized workspace before pagination. Request notes and attachment metadata explicitly. Continue with the same filters, nextOffset and revision.',
  {
    ...target,
    offset: z.number().int().nonnegative().default(0),
    limit: z.number().int().min(1).max(100).default(20),
    includeNotes: z.boolean().default(false),
    includeAttachments: z.boolean().default(false),
    includeMetadataHistory: z.boolean().default(false),
    query: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe('Case-insensitive title, author, DOI or citation-key substring.'),
    category: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .optional()
      .describe('Exact category ID or case-insensitive category name.'),
    hasNotes: z
      .boolean()
      .optional()
      .describe('Match references with (true) or without (false) non-blank notes.'),
    noteContains: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe('Case-insensitive substring in Markdown notes, e.g. 待补.'),
    lightweight: z
      .boolean()
      .default(false)
      .describe('Return basic bibliographic metadata and evidence counts instead of CSL.'),
    revision: z.number().int().nonnegative().optional(),
  },
  (input) => request('inspect_workspace', input),
);

register(
  'export_citations',
  'Export exact citation keys as BibTeX or formatted plain text. gbt7714 uses the 2015 style. With format text, pass an exact styleId from list_citation_styles.',
  {
    ...target,
    citekeys: z.array(citekey).min(1).max(500),
    format: z.enum(['bibtex', 'gbt7714', 'gbt2015', 'gbt2025', 'apa', 'acm', 'text']),
    styleId: z.string().min(1).max(100).optional(),
  },
  (input) => request('export_citations', input),
);

register(
  'update_references',
  'Update evidence, categories or bibliographic metadata for 1–25 existing references in one authorized workspace. Use preview to read the changes before apply. Metadata applies require the expected reference timestamp. The batch is atomic.',
  {
    ...target,
    updates: z.array(update).min(1).max(MAX_RECORDS),
    mode: z.enum(['preview', 'apply']).optional(),
    previewToken: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional()
      .describe('Token returned by preview for the same metadata corrections.'),
  },
  (input) => request('update_references', input),
);

await server.connect(new StdioServerTransport());
