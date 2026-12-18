import { CircleAlert, ShieldQuestion } from 'lucide-react';
import { cn } from '@cadflow/ui/cn';
import type { ApprovalInfo } from '@cadflow/contracts/programs';
import { Button } from '@cadflow/ui/components/button';
import { Tooltip } from '@cadflow/ui/components/tooltip';
import { approvalHeight } from '@cadflow/ui/window';
import { run } from '../bridge.ts';

/**
 * The bar under the address bar while a change an outside program asked for waits for the person:
 * who asked, where, and what it does, with the answers. Every button runs one of the person's own
 * commands, as the palette and a key do. The Programs screen lists the change line by line, up to
 * twenty lines and a count of the rest.
 */
export function ApprovalBar({ approval, besideWindowButtons }: { approval: ApprovalInfo; besideWindowButtons: boolean }) {
  const who = approval.programs.join(' and ');
  const where = approval.document?.name ?? 'this tab';
  const what = approval.what.join(' · ');
  return (
    <section
      aria-label={`${who} asks to change ${where}`}
      aria-live="polite"
      // At the top of a Mac window with the rows hidden, the window's own buttons sit at its left.
      className={cn(
        'flex shrink-0 items-center gap-3 border-b border-border bg-surface px-3',
        besideWindowButtons && 'pl-[max(12px,env(titlebar-area-x,0px))]',
      )}
      // The main process moves the pages down by this much while it shows.
      style={{ height: approvalHeight }}
    >
      <ShieldQuestion className="size-4 shrink-0 text-warning" strokeWidth={1.75} aria-hidden />
      <p className="min-w-0 flex-1 truncate text-sm text-foreground">
        <span className="font-medium">{who}</span> wants to change <span className="font-medium">{where}</span>:{' '}
        <span className="text-muted-foreground">{what}</span>
      </p>
      {approval.unsaved && (
        <Tooltip side="left" label={approval.unsaved}>
          <p role="status" className="flex max-w-[30%] items-center gap-1.5 text-xs text-warning">
            <CircleAlert aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span className="truncate">{approval.unsaved}</span>
          </p>
        </Tooltip>
      )}
      {approval.more > 0 && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{approval.more} more waiting</span>}
      <Button size="sm" variant="ghost" onClick={() => run('programs.open')}>
        Details
      </Button>
      {approval.document && (
        <Button size="sm" variant="ghost" onClick={() => run('outside.allowAlways', { id: approval.id })}>
          Always allow here
        </Button>
      )}
      <Button size="sm" variant="outline" onClick={() => run('outside.refuse', { id: approval.id })}>
        Refuse
      </Button>
      <Button size="sm" onClick={() => run('outside.allow', { id: approval.id })}>
        Allow
      </Button>
    </section>
  );
}
