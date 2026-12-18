import { CircleAlert, Search, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { problemText } from '@cadflow/contracts/operations';
import type { ShellProblem } from '@cadflow/contracts/shell';
import { Button } from '@cadflow/ui/components/button';
import { Empty } from '@cadflow/ui/components/empty';
import { Input } from '@cadflow/ui/components/input';
import { Tooltip } from '@cadflow/ui/components/tooltip';
import { run } from '../bridge.ts';

const close = () => run('screen.close');
const searchId = 'screen-search';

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
  problems: ShellProblem[];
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
          <div className="w-64">
            <Input
              id={searchId}
              icon={Search}
              autoFocus
              aria-label={`Search ${title.toLowerCase()}`}
              placeholder="Search"
              value={search}
              onChange={(event) => onSearch(event.target.value)}
            />
          </div>
          <Tooltip label="Close" keys="Escape">
            <Button variant="ghost" size="icon" aria-label={`Close ${title.toLowerCase()}`} onClick={close}>
              <X className="size-4" strokeWidth={1.75} />
            </Button>
          </Tooltip>
        </div>
        {problems.map((problem) => (
          <p
            key={`${problem.file}:${problem.line ?? 0}:${problem.message}`}
            className="flex items-start gap-2 rounded-md bg-muted px-3 py-2 text-sm text-foreground"
          >
            <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" strokeWidth={1.75} />
            <span>{problemText(problem)}</span>
          </p>
        ))}
        {children}
      </div>
    </div>
  );
}

/** What a screen shows when its search finds nothing: what search looks at, and a way back to everything. */
export function NoMatch({ what, search, looksAt, onClear }: { what: string; search: string; looksAt: string; onClear: () => void }) {
  return (
    <Empty
      heading={`No ${what} matches "${search}"`}
      line={`Search looks at ${looksAt}.`}
      action={
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            onClear();
            document.getElementById(searchId)?.focus();
          }}
        >
          Clear search
        </Button>
      }
    />
  );
}

export function matches(search: string, ...texts: string[]): boolean {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = texts.join(' ').toLowerCase();
  return words.every((word) => haystack.includes(word));
}
