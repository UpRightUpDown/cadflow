import { useEffect, useRef, useState } from 'react';
import { cn } from '../cn.ts';
import { Input } from './input.tsx';

/** A colour as people type it, `#e0792f`, `e0792f` or `#f80`, as `#rrggbb`; anything else is null. */
export function parseColor(text: string): string | null {
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())?.[1]?.toLowerCase();
  if (!hex) return null;
  return `#${hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex}`;
}

/**
 * A colour: a swatch that opens the system's colour picker, and its hex, which can be typed. A typed
 * hex counts on Enter or leaving the box, and Esc puts the last one back. `id` goes on the hex box.
 */
export function ColorField({
  value,
  onValueChange,
  id,
  disabled,
  className,
  'aria-label': ariaLabel,
}: {
  value: string;
  onValueChange: (value: string) => void;
  id?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
  'aria-label'?: string | undefined;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  // The picker reports every step of a drag as input; only its change, when the person lets go or
  // closes it, is the choice.
  useEffect(() => {
    const element = picker.current;
    if (!element) return;
    const chosen = () => {
      setPicking(null);
      onValueChange(element.value);
    };
    element.addEventListener('change', chosen);
    return () => element.removeEventListener('change', chosen);
  }, [onValueChange]);

  const typed = draft === null ? null : parseColor(draft);
  const commit = () => {
    if (draft === null) return;
    if (typed && typed !== value) onValueChange(typed);
    setDraft(null);
  };
  const shown = picking ?? value;

  return (
    <div className={cn('inline-flex items-center gap-2', className)}>
      <span className="relative inline-flex size-7 shrink-0 rounded-md border border-input transition-[scale] duration-150 has-[:active]:scale-[0.97] has-[:disabled]:opacity-40 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
        <span aria-hidden className="m-0.5 flex-1 rounded-sm" style={{ background: shown }} />
        <input
          ref={picker}
          type="color"
          aria-label="Pick a colour"
          value={shown}
          disabled={disabled}
          onChange={(event) => setPicking(event.target.value)}
          className="absolute inset-0 size-full cursor-default opacity-0 disabled:pointer-events-none"
        />
      </span>
      <Input
        id={id}
        aria-label={ariaLabel}
        aria-invalid={draft !== null && typed === null ? true : undefined}
        spellCheck={false}
        disabled={disabled}
        className="w-24 font-mono"
        value={draft ?? shown}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit();
          if (event.key === 'Escape' && draft !== null) {
            // Esc first puts the colour back; a second one is the screen's.
            event.preventDefault();
            setDraft(null);
          }
        }}
      />
    </div>
  );
}
