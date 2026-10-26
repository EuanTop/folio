import { test, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { agentConfiguration } from '../server/agent-config.ts';
test('真实 CLI 与 MCP 客户端访问同一文献库、写入并导出', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "folio-agent's 文献-"));
  const exec = promisify(execFile);
  const cwd = path.resolve('.');
  const cli = async (args: string[]) =>
    JSON.parse(
      (
        await exec(process.execPath, ['--import', 'tsx', 'server/cli.ts', '--data', dir, ...args], {
          cwd,
        })
      ).stdout,
    );
  const config = agentConfiguration(dir);
  const launch = JSON.parse(config.json).mcpServers.folio;
  const transport = new StdioClientTransport({
    command: launch.command,
    args: launch.args,
    cwd: tmpdir(),
    env: { ...process.env, ...launch.env } as Record<string, string>,
    stderr: 'pipe',
  });
  const client = new Client({ name: 'folio-integration-test', version: '1.0.0' });
  try {
    const w = await cli(['create-workspace', 'Agent workspace']);
    await client.connect(transport);
    const listed = await client.listTools();
    expect(listed.tools.map((t) => t.name)).toContain('sync_library');
    expect(listed.tools.map((t) => t.name)).toContain('update_journal_metrics');
    const call = async (name: string, args: Record<string, unknown>) => {
      const value = await client.callTool({ name, arguments: args });
      if (value.isError) throw Error(JSON.stringify(value.content));
      return JSON.parse((value.content as any)[0].text);
    };
    const added = await call('add_paper', {
      workspaceId: w.result.id,
      paper: {
        title: 'Agent integration fixture',
        year: 2024,
        authors: [{ family: 'Example', given: 'A' }],
      },
      categoryIds: [],
    });
    const rows = await cli(['list', '--workspace', w.result.id]);
    expect(rows[0].id).toBe(added.result.paper.id);
    const shellList = JSON.parse(
      (await exec('/bin/sh', ['-c', config.cli], { cwd: tmpdir() })).stdout,
    );
    expect(shellList.map((p: any) => p.id)).toEqual(rows.map((p: any) => p.id));
    const bibliography = await call('export_bibliography', {
      paperIds: [rows[0].id],
      style: 'ieee',
    });
    expect(bibliography.text).toContain('2024');
    const metadata = await call('get_paper', { paperId: rows[0].id });
    expect(metadata.paper.metrics.citations).toBeNull();
    const savedNote = await call('update_notes', {
      paperId: rows[0].id,
      markdown: '## Agent note',
      expectedNotesUpdatedAt: '',
    });
    expect(savedNote.result.notesUpdatedAt).not.toBe('');
    const note = await call('read_notes', { paperId: rows[0].id });
    expect(note.markdown).toBe('## Agent note');
    const status = await call('sync_status', {});
    expect(status.config.notion.enabled).toBe(false);
    const journalStatus = await call('journal_metrics_status', {});
    expect(journalStatus.connected).toBe(false);
    const imported = await call('import_journal_metrics', {
      text: 'journal,if,year\nFixture Journal,3,2025',
      source: 'Isolated test table',
    });
    expect(imported.localCount).toBe(1);
  } finally {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 20000);
