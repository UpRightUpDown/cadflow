import { useId, type ComponentProps } from 'react';
import { cn } from '../cn.ts';

/**
 * A number box with its unit inside it, after the figures, as "0.2 mm". The box holds text, so a
 * screen can take expressions or keep what the person typed until they finish.
 */
export function NumberField({ unit, className, ...props }: ComponentProps<'input'> & { unit?: string | undefined }) {
  const unitId = useId();
  return (
    <div
      className={cn(
        'inline-flex h-7 w-24 min-w-0 items-center gap-1 rounded-md border border-input bg-surface pr-2 text-sm text-foreground transition-[border-color] duration-150 hover:border-muted-foreground/50 hover:duration-0 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring has-[:disabled]:opacity-40 has-[[aria-invalid=true]]:border-destructive',
        className,
      )}
    >
      <input
        type="text"
        inputMode="decimal"
        aria-describedby={unit ? unitId : undefined}
        className="h-full w-full min-w-0 bg-transparent pl-2 text-right tabular-nums outline-none placeholder:text-muted-foreground"
        {...props}
      />
      {unit && (
        <span id={unitId} className="shrink-0 text-xs text-muted-foreground select-none">
          {unit}
        </span>
      )}
    </div>
  );
}
