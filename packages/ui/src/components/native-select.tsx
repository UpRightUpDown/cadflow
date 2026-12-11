import { ChevronDown } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '../cn.ts';

/** The system's own select, so its list opens and moves the way the person's system does. */
export function NativeSelect({ className, ...props }: ComponentProps<'select'>) {
  return (
    <div className="relative inline-flex">
      <select
        className={cn(
          'h-7 appearance-none rounded-md border border-input bg-surface pr-7 pl-2 text-sm text-foreground outline-none transition-[border-color] duration-150 hover:duration-0 hover:border-muted-foreground/50 focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-40',
          className,
        )}
        {...props}
      />
      <ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-muted-foreground" strokeWidth={1.75} />
    </div>
  );
}
