import { ShieldQuestion } from 'lucide-react';
import type { ApprovalInfo } from '@cadflow/contracts/programs';
import { Button } from '@cadflow/ui/components/button';
import { run } from '../bridge.ts';

/**
 * The bar under the address bar while a change an outside program asked for waits for the person:
 * who asked, where, and what it does, with the answers. Every button runs one of the person's own
 * commands, as the palette and a key do. The whole change is on the Programs screen.
 */
export function ApprovalBar({ approval }: { approval: ApprovalInfo }) {
  const who = approval.programs.join(' and ');
  const where = approval.document?.name ?? 'this tab';
  const what = approval.what.join(' · ');
  return (
    <section aria-label={`${who} asks to change ${where}`} aria-live="polite" className="flex h-10 shrink-0 items-center gap-3 border-b border-border bg-surface px-3">
      <ShieldQuestion className="size-4 shrink-0 text-warning" strokeWidth={1.75} aria-hidden />
      <p className="min-w-0 flex-1 truncate text-sm text-foreground">
        <span className="font-medium">{who}</span> wants to change <span className="font-medium">{where}</span>: <span className="text-muted-foreground">{what}</span>
      </p>
      {approval.more > 0 && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{approval.more} more waiting</span>}
      <Button size="sm" variant="ghost" onClick={() => run('programs.open')}>
        Details
      </Button>
      {approval.document && (
        <Button size="sm" variant="ghost" onClick={() => run('outside.allowAlways')}>
          Always allow here
        </Button>
      )}
      <Button size="sm" variant="outline" onClick={() => run('outside.refuse')}>
        Refuse
      </Button>
      <Button size="sm" onClick={() => run('outside.allow')}>
        Allow
      </Button>
    </section>
  );
}
