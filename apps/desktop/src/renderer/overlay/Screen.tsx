import { CircleAlert, Search, X } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Problem } from '@cadflow/contracts/operations';
import { Button } from '@cadflow/ui/components/button';
import { Input } from '@cadflow/ui/components/input';
import { Tooltip } from '@cadflow/ui/components/tooltip';
import { run } from '../bridge.ts';

const close = () => run('screen.close');

/**
 * A full screen over the tabs, below the shell's rows: a title, a search box and a way out.
 * Esc closes it too.
 */
export function Screen({
  title,
  search,
  onSearch,
  problems,
  children,
}: {
  title: string;
  search: string;
  onSearch: (text: string) => void;
  problems: Problem[];
  children: ReactNode;
}) {
  return (
    <div
      // Room for the scrollbar on both sides, scrolling or not, so the column never shifts between screens.
      className="h-full overflow-y-auto bg-background [scrollbar-gutter:stable_both-edges]"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) close();
      }}
    >
      <div className="mx-auto flex max-w-[760px] flex-col gap-4 px-6 pt-6 pb-12" data-screen-column>
        <div className="flex items-center gap-3">
          <h1 className="flex-1 text-lg font-semibold tracking-[-0.01em]">{title}</h1>
          <div className="relative w-64">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" strokeWidth={1.75} />
            <Input autoFocus aria-label={`Search ${title.toLowerCase()}`} placeholder="Search" value={search} onChange={(event) => onSearch(event.target.value)} className="pl-7" />
          </div>
          <Tooltip label="Close" keys="Escape">
            <Button variant="ghost" size="icon" aria-label={`Close ${title.toLowerCase()}`} onClick={close}>
              <X className="size-4" strokeWidth={1.75} />
            </Button>
          </Tooltip>
        </div>
        {problems.map((problem) => (
          <p key={`${problem.file}:${problem.line ?? 0}:${problem.message}`} className="flex items-start gap-2 rounded-md bg-muted px-3 py-2 text-sm text-foreground">
            <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" strokeWidth={1.75} />
            <span>
              {problem.file}
              {problem.line ? `, line ${problem.line}` : ''}: {problem.message}
            </span>
          </p>
        ))}
        {children}
      </div>
    </div>
  );
}

export function matches(search: string, ...texts: string[]): boolean {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = texts.join(' ').toLowerCase();
  return words.every((word) => haystack.includes(word));
}
