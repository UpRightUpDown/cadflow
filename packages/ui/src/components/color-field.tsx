import { useEffect, useRef, useState } from 'react';
import { cn } from '../cn.ts';
import { Input } from './input.tsx';

/** A colour as people type it, `#e0792f`, `e0792f` or `#f80`, as `#rrggbb`; anything else is null. */
export function parseColor(text: string): string | null {
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())?.[1]?.toLowerCase();
  if (!hex) return null;
  return `#${hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex}`;
}

// A colour shown in place of `value`: one being dragged in the picker, or one just chosen that the
// screen has not answered yet. It holds only while `value` is still the one it started from. Esc in
// the picker sends the starting colour back as input, which drops a dragged one.
type Held = { from: string; color: string };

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
  const [invalid, setInvalid] = useState(false);
  const [held, setHeld] = useState<Held | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  // Once `value` moves on, the held colour is spent; kept, it would come back with a Reset to `from`.
  if (held && held.from !== value) setHeld(null);
  const shown = held?.from === value ? held.color : value;

  const choose = (color: string) => {
    setHeld({ from: value, color });
    if (color !== value) onValueChange(color);
  };

  // The picker reports every step of a drag as input; only its change, when the person lets go or
  // closes it, is the choice. React's onChange hears both, so the change is taken from the element.
  useEffect(() => {
    const element = picker.current;
    if (!element) return;
    const chosen = () => choose(element.value);
    element.addEventListener('change', chosen);
    return () => element.removeEventListener('change', chosen);
  });

  const typed = draft === null ? null : parseColor(draft);
  const commit = (byEnter: boolean) => {
    if (draft === null) return;
    if (typed) choose(typed);
    else if (byEnter) return setInvalid(true);
    setDraft(null);
    setInvalid(false);
  };

  return (
    <div className={cn('inline-flex items-center gap-2', className)}>
      <span className="relative inline-flex size-7 shrink-0 rounded-md border border-input hover-fade hover:border-muted-foreground/50 has-[:active]:scale-[0.97] has-[:disabled]:pointer-events-none has-[:disabled]:opacity-40 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
        <span aria-hidden className="m-0.5 flex-1 rounded-sm" style={{ background: shown }} />
        <input
          ref={picker}
          type="color"
          aria-label="Pick a colour"
          value={shown}
          disabled={disabled}
          onChange={(event) => {
            if (event.nativeEvent.type !== 'input') return;
            const color = event.target.value;
            setHeld(color === value ? null : { from: value, color });
          }}
          className="absolute inset-0 size-full cursor-default opacity-0 disabled:pointer-events-none"
        />
      </span>
      <Input
        id={id}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        spellCheck={false}
        disabled={disabled}
        className="w-24 font-mono"
        value={draft ?? shown}
        onChange={(event) => {
          setDraft(event.target.value);
          setInvalid(false);
        }}
        onBlur={() => commit(false)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit(true);
          if (event.key === 'Escape' && draft !== null) {
            // Esc first puts the colour back; a second one is the screen's.
            event.preventDefault();
            setDraft(null);
            setInvalid(false);
          }
        }}
      />
    </div>
  );
}
