// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { PaperSchema, type Library } from '../core/model.ts';
import { api } from '../src/api.ts';
import App from '../src/App.tsx';

vi.mock('../src/api.ts', () => ({ api: vi.fn(), initializeAPI: vi.fn(async () => {}) }));

class FixtureChannel {
  static instances: FixtureChannel[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  closed = false;
  constructor(public name: string) { FixtureChannel.instances.push(this); }
  close() { this.closed = true; }
  send(revision: number) { this.onmessage?.({ data: { revision } } as MessageEvent); }
}

const paper = (id: string, title: string) => PaperSchema.parse({
  id, title, createdAt: '2026-01-01', updatedAt: '2026-01-01',
});
let host: HTMLDivElement, root: Root, current: Library, visible: boolean;
let visibilityDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
  localStorage.clear();
  location.hash = '';
  visible = true;
  visibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState');
  Object.defineProperty(document, 'visibilityState', {
    configurable: true, get: () => visible ? 'visible' : 'hidden',
  });
  FixtureChannel.instances = [];
  vi.stubGlobal('BroadcastChannel', FixtureChannel);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  current = {
    schemaVersion: 1, revision: 1,
    workspaces: [{ id: 'w', name: 'Test workspace', color: 'blue', createdAt: '2026' }],
    categories: [{ id: 'a', workspaceId: 'w', name: 'Category A' }],
    papers: [paper('first', 'First paper')],
    memberships: [{ workspaceId: 'w', paperId: 'first', categoryIds: ['a'] }],
  };
  vi.mocked(api).mockImplementation(async (route) => {
    if (route === '/library') return structuredClone(current);
    if (route.startsWith('/library?after=')) {
      const revision = Number(route.split('=')[1]);
      return current.revision > revision ? structuredClone(current) : null;
    }
    throw Error('Unexpected API request: ' + route);
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  if (visibilityDescriptor) Object.defineProperty(document, 'visibilityState', visibilityDescriptor);
  else delete (document as any).visibilityState;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function addCategory(id: string, title: string) {
  current = {
    ...current,
    revision: current.revision + 1,
    categories: [...current.categories, { id, workspaceId: 'w', name: 'Category ' + id.toUpperCase() }],
    papers: [...current.papers, paper(id + '-paper', title)],
    memberships: [...current.memberships, { workspaceId: 'w', paperId: id + '-paper', categoryIds: [id] }],
  };
}
function chip(label: string) {
  const button = [...host.querySelectorAll<HTMLButtonElement>('button.category-chip')]
    .find((b) => b.textContent?.includes(label));
  expect(button).toBeDefined();
  return button!;
}

test('外部导入立即刷新；全选跟随新分类，手动筛选保持，恢复可见时补读', async () => {
  await act(async () => root.render(<App />));
  expect(host.textContent).toContain('First paper');
  const channel = FixtureChannel.instances.find((c) => c.name === 'folio-library')!;
  expect(channel).toBeDefined();
  addCategory('b', 'Second paper');
  await act(async () => channel.send(current.revision));
  expect(host.textContent).toContain('Second paper');
  expect(chip('Category B').getAttribute('aria-pressed')).toBe('true');

  await act(() => chip('Category B').click());
  expect(host.textContent).not.toContain('Second paper');
  addCategory('c', 'Third paper');
  await act(async () => channel.send(current.revision));
  expect(host.textContent).toContain('First paper');
  expect(host.textContent).not.toContain('Second paper');
  expect(host.textContent).not.toContain('Third paper');
  expect(chip('Category C').getAttribute('aria-pressed')).toBe('false');

  const all = host.querySelector<HTMLButtonElement>('button[aria-label="全选分类"],button[aria-label="Select all categories"]')!;
  await act(() => all.click());
  expect(host.textContent).toContain('Second paper');
  expect(host.textContent).toContain('Third paper');
  visible = false;
  const priorCalls = vi.mocked(api).mock.calls.length;
  addCategory('d', 'Fourth paper');
  await act(async () => channel.send(current.revision));
  expect(vi.mocked(api).mock.calls).toHaveLength(priorCalls);
  expect(host.textContent).not.toContain('Fourth paper');
  visible = true;
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(host.textContent).toContain('Fourth paper');
  expect(chip('Category D').getAttribute('aria-pressed')).toBe('true');
});
