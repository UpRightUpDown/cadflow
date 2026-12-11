import { useId, type ComponentProps } from 'react';
import { cn } from '../cn.ts';

/**
 * A number box with its unit inside it, after the figures, as "0.2 mm". The box holds text, so a
 * screen can take expressions or keep what the person typed until they finish.
 */
export function NumberField({
  unit,
  className,
  'aria-describedby': describedBy,
  ...props
}: ComponentProps<'input'> & { unit?: string | undefined }) {
  const unitId = useId();
  return (
    <div
      // The unit and the padding are part of the box, so pressing them puts the caret in it.
      onPointerDown={(event) => {
        const input = event.currentTarget.querySelector('input');
        if (input && event.target !== input) {
          event.preventDefault();
          input.focus();
        }
      }}
      className={cn(
        'inline-flex h-7 w-24 min-w-0 cursor-text items-center gap-1 rounded-md border border-input bg-surface pr-2 text-sm text-foreground hover-fade hover:not-focus-within:border-muted-foreground/50 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring has-[:disabled]:pointer-events-none has-[:disabled]:opacity-40 has-[[aria-invalid=true]]:border-destructive',
        className,
      )}
    >
      <input
        type="text"
        inputMode="decimal"
        aria-describedby={[describedBy, unit ? unitId : undefined].filter(Boolean).join(' ') || undefined}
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
