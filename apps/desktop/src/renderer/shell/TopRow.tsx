import { Icon } from 'lucide-react';
import icons from 'virtual:cadflow-icons';
import type { ShellState } from '@cadflow/contracts/shell';
import { Button } from '@cadflow/ui/components/button';
import { Tooltip } from '@cadflow/ui/components/tooltip';
import { run } from '../bridge.ts';

type Shape = [string, Record<string, string>][];
// Read once, the first time a package shows an icon here.
let shapes: Record<string, Shape> | undefined;
const shapeOf = (name: string) => (shapes ??= Object.assign(Object.create(null) as Record<string, Shape>, JSON.parse(icons) as Record<string, Shape>))[name];

/**
 * What packages show in the toolbar row for the tab on screen, drawn by the shell from
 * what each said, since no package code runs in cadflow's own screens. An item with a command is a
 * button; one without is a quiet readout.
 */
export function TopRow({ items }: { items: ShellState['topRow'] }) {
  return items.map(({ package: pkg, item }) => {
    const shape = item.icon ? shapeOf(item.icon) : undefined;
    const icon = shape && <Icon iconNode={shape as never} className="size-4" strokeWidth={1.75} aria-hidden />;
    if (!item.command) {
      return (
        <Tooltip side="left" key={pkg} label={item.title ?? item.text} hidden={!item.title}>
          <span className="flex max-w-48 shrink-0 items-center gap-1.5 px-2 text-xs text-muted-foreground tabular-nums">
            {icon}
            <span className="truncate">{item.text}</span>
          </span>
        </Tooltip>
      );
    }
    return (
      <Tooltip side="left" key={pkg} label={item.title ?? item.text}>
        <Button variant="ghost" size="sm" className="max-w-48 shrink-0" onClick={() => run(item.command!)}>
          {icon}
          <span className="truncate">{item.text}</span>
        </Button>
      </Tooltip>
    );
  });
}
