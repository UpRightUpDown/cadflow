import { describe, expect, it } from 'vitest';
import type { Tab } from '@cadflow/contracts/operations';
import { tabEvents } from './tab-events.ts';

const tab = (id: number, url: string, active = false): Tab => ({ id, url, title: '', active, loading: false, canGoBack: false, canGoForward: false });

describe('tabEvents', () => {
  it('names the tabs opened, closed, switched to and navigated, and not a title or loading changing', () => {
    const before = [tab(1, 'https://cad.onshape.com/', true), tab(2, 'https://example.com/')];
    const after = [
      { ...tab(1, 'https://cad.onshape.com/'), title: 'Documents', loading: true },
      tab(3, 'https://example.org/', true),
    ];
    expect(tabEvents(before, after)).toEqual([
      { name: 'tab.closed', tab: 2, data: {} },
      { name: 'tab.opened', tab: 3, data: { url: 'https://example.org/' } },
      { name: 'tab.switched', tab: 3, data: {} },
    ]);
    expect(tabEvents(after, [after[0]!, tab(3, 'https://example.org/next', true)])).toEqual([{ name: 'tab.navigated', tab: 3, data: { url: 'https://example.org/next' } }]);
    expect(tabEvents(after, after)).toEqual([]);
  });
});
