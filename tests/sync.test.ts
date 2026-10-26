import { test, expect } from 'vitest';
import { planSync, ProviderSchema } from '../core/sync-types.ts';
test('同步判定：首连冲突、单端改变、双端改变', () => {
  expect(planSync('a', null)).toBe('push');
  expect(planSync('a', 'b')).toBe('conflict');
  expect(planSync('a', 'a')).toBe('same');
  expect(planSync('a', 'b', 'b')).toBe('push');
  expect(planSync('a', 'b', 'a')).toBe('pull');
  expect(planSync('a', 'b', 'c')).toBe('conflict');
});

test('同步仅支持 Notion', () => {
  expect(ProviderSchema.safeParse('obsidian').success).toBe(false);
});
