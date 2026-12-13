import type { ReactNode } from 'react';

/** What shows where a list or page has nothing: what goes here, one line on how it gets here, and the action that does it. */
export function Empty({ heading, line, action }: { heading: string; line: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1 py-8 text-center">
      <p className="text-md font-semibold text-foreground">{heading}</p>
      <p className="max-w-[48ch] text-sm text-muted-foreground">{line}</p>
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}
