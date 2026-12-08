import { Icon } from 'lucide-react';
import icons from 'virtual:cadflow-icons';
import type { ShellState } from '@cadflow/contracts/shell';
import { Button } from '@cadflow/ui/components/button';
import { run } from '../bridge.ts';

type Shape = [string, Record<string, string>][];
// Read once, the first time a package shows an icon here.
let shapes: Record<string, Shape> | undefined;
const shapeOf = (name: string) => (shapes ??= Object.assign(Object.create(null) as Record<string, Shape>, JSON.parse(icons) as Record<string, Shape>))[name];

/**
 * What packages show in the toolbar row for the tab on screen (PRD T30), drawn by the shell from
 * what each said, since no package code runs in cadflow's own screens. An item with a command is a
 * button; one without is a quiet readout.
 */
export function TopRow({ items }: { items: ShellState['topRow'] }) {
  return items.map(({ package: pkg, item }) => {
    const shape = item.icon ? shapeOf(item.icon) : undefined;
    const icon = shape && <Icon iconNode={shape as never} className="size-4" strokeWidth={1.75} aria-hidden />;
    if (!item.command) {
      return (
        <span key={pkg} title={item.title} className="flex max-w-48 shrink-0 items-center gap-1.5 px-2 text-xs text-muted-foreground tabular-nums">
          {icon}
          <span className="truncate">{item.text}</span>
        </span>
      );
    }
    return (
      <Button key={pkg} variant="ghost" size="sm" className="max-w-48 shrink-0" title={item.title ?? item.text} onClick={() => run(item.command!)}>
        {icon}
        <span className="truncate">{item.text}</span>
      </Button>
    );
  });
}
