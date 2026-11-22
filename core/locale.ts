export type Locale = 'en' | 'zh';

export function localeFor(language: string): Locale {
  return /^zh(?:[-_]|$)/i.test(language) ? 'zh' : 'en';
}

export function uiLocale(): Locale {
  return localeFor(globalThis.navigator?.language ?? 'en');
}

export function text(zh: string, en: string, locale = uiLocale()): string {
  return locale === 'zh' ? zh : en;
}

const workspaceLabels = {
  'workspace-default': ['我的文献', 'My Library'],
  'workspace-demo': ['示例工作空间', 'Sample Workspace'],
} as const;

export const demoCategoryLabels = [
  ['深度学习基础', 'Deep Learning Foundations'],
  ['Transformer', 'Transformer'],
  ['参数高效微调', 'Parameter-Efficient Fine-Tuning'],
] as const;

function localizedName(name: string, labels: readonly [string, string] | undefined): string {
  return labels && (name === labels[0] || name === labels[1]) ? text(...labels) : name;
}

export function workspaceName(workspace: { id: string; name: string }): string {
  return localizedName(
    workspace.name,
    workspaceLabels[workspace.id as keyof typeof workspaceLabels],
  );
}

export function categoryName(category: { id: string; workspaceId: string; name: string }): string {
  if (category.workspaceId !== 'workspace-demo') return category.name;
  const index = /^demo-category-([0-9]+)$/.exec(category.id)?.[1];
  return localizedName(
    category.name,
    index === undefined ? undefined : demoCategoryLabels[Number(index)],
  );
}
