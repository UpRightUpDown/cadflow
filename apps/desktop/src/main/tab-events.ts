import type { OutsideEventName } from '@cadflow/contracts/events';
import type { Tab } from '@cadflow/contracts/operations';

/**
 * What changed between two lists of the tabs, as outside control's events. Tabs only say that
 * something changed, so the main process compares what it listed before with what it lists now.
 */
export function tabEvents(before: readonly Tab[], after: readonly Tab[]): { name: OutsideEventName; tab: number; data: { url?: string } }[] {
  const was = new Map(before.map((t) => [t.id, t]));
  const now = new Set(after.map((t) => t.id));
  const events: ReturnType<typeof tabEvents> = before.filter((t) => !now.has(t.id)).map((t) => ({ name: 'tab.closed', tab: t.id, data: {} }));
  for (const t of after) {
    const old = was.get(t.id);
    if (!old) events.push({ name: 'tab.opened', tab: t.id, data: { url: t.url } });
    else if (old.url !== t.url) events.push({ name: 'tab.navigated', tab: t.id, data: { url: t.url } });
  }
  const active = after.find((t) => t.active);
  if (active && !before.find((t) => t.active && t.id === active.id)) events.push({ name: 'tab.switched', tab: active.id, data: {} });
  return events;
}
