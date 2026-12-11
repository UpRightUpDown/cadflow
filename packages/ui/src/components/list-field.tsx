import { X } from 'lucide-react';
import { useRef, useState } from 'react';
import { cn } from '../cn.ts';
import { Input } from './input.tsx';
import { Tooltip } from './tooltip.tsx';

/** The list with `text` added at the end, trimmed; the same list when the text is blank or already there. */
export function addItem(items: readonly string[], text: string): readonly string[] {
  const item = text.trim();
  return item === '' || items.includes(item) ? items : [...items, item];
}

/**
 * A list of short texts the person builds up: each item a chip they can remove, and a box that adds
 * what is typed in it on Enter. `id` goes on the box. Needs a TooltipProvider around the screen.
 */
export function ListField({
  items,
  onItemsChange,
  id,
  placeholder = 'Add…',
  disabled,
  className,
  'aria-label': ariaLabel,
}: {
  items: readonly string[];
  onItemsChange: (items: readonly string[]) => void;
  id?: string | undefined;
  placeholder?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
  'aria-label'?: string | undefined;
}) {
  const [text, setText] = useState('');
  const box = useRef<HTMLInputElement>(null);
  return (
    <div className={cn('flex flex-wrap items-center gap-1', className)}>
      {items.map((item, index) => (
        <span
          // A hand-written settings file can repeat an item, so the place is part of the key.
          key={`${index}-${item}`}
          className={cn('inline-flex h-6 max-w-48 items-center gap-0.5 rounded-md bg-muted pr-0.5 pl-2 text-xs text-foreground', disabled && 'opacity-40')}
        >
          <span className="truncate">{item}</span>
          <Tooltip label={`Remove ${item}`}>
            <button
              type="button"
              aria-label={`Remove ${item}`}
              disabled={disabled}
              onClick={() => {
                onItemsChange(items.filter((_, other) => other !== index));
                // The chip goes, so focus goes to the box rather than off the screen.
                box.current?.focus();
              }}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover-fade hover:bg-hover hover:text-foreground active:scale-[0.97] active:bg-pressed focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none"
            >
              <X aria-hidden className="size-3" strokeWidth={1.75} />
            </button>
          </Tooltip>
        </span>
      ))}
      <Input
        ref={box}
        id={id}
        aria-label={ariaLabel}
        placeholder={placeholder}
        disabled={disabled}
        className="w-28"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            const next = addItem(items, text);
            if (next !== items) onItemsChange(next);
            setText('');
          }
          if (event.key === 'Escape' && text !== '') {
            // Esc first clears what is typed; a second one is the screen's.
            event.preventDefault();
            setText('');
          }
        }}
      />
    </div>
  );
}
