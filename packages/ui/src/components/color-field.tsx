import { Popover as PopoverPrimitive, Slider as SliderPrimitive } from 'radix-ui';
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { cn } from '../cn.ts';
import { Input } from './input.tsx';

/** A color as people type it, `#e0792f`, `e0792f` or `#f80`, as `#rrggbb`; anything else is null. */
export function parseColor(text: string): string | null {
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())?.[1]?.toLowerCase();
  if (!hex) return null;
  return `#${hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex}`;
}

/** Hue in degrees, saturation and brightness from 0 to 1. */
export type Hsv = { h: number; s: number; v: number };

export function hexToHsv(hex: string): Hsv {
  // oxlint-disable-next-line cadflow/tokens-only -- a color value the picker works on, not a color it draws
  const full = parseColor(hex) ?? '#000000';
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(full.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const range = max - Math.min(r, g, b);
  let h = 0;
  if (range > 0) {
    if (max === r) h = ((g - b) / range + 6) % 6;
    else if (max === g) h = (b - r) / range + 2;
    else h = (r - g) / range + 4;
  }
  return { h: h * 60, s: max === 0 ? 0 : range / max, v: max };
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const channel = (n: number) => {
    const k = (n + h / 60) % 6;
    const value = v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, '0');
  };
  return `#${channel(5)}${channel(3)}${channel(1)}`;
}

const clamp = (n: number) => Math.min(1, Math.max(0, n));
// oxlint-disable-next-line cadflow/tokens-only -- the picker shows every hue itself, which no theme token holds
const hues = `linear-gradient(to right, ${[0, 60, 120, 180, 240, 300, 360].map((h) => `hsl(${h} 100% 50%)`).join(', ')})`;

/**
 * The picker's own state: whether it is open, the color it works on, whether that moved since it
 * opened or last sent, and the color it sent that `value` has not answered yet, which shows until
 * `value` moves on from the one it was sent from.
 */
export type Picker = { open: boolean; hsv: Hsv; moved: boolean; pending: { from: string; color: string } | null };

/** Something the person does: open the picker, move its color, let go of a drag, close it, or type a hex. */
export type PickerAction = { type: 'open' } | { type: 'move'; to: Hsv } | { type: 'let go'; to: Hsv } | { type: 'close' } | { type: 'type'; color: string };

const kept = (picker: Picker, value: string) => (picker.pending?.from === value ? picker.pending.color : value);

/** The picker once `value` has moved on from where its pending color left it: answered or overtaken, that color goes. */
export const settled = (picker: Picker, value: string): Picker => (picker.pending && picker.pending.from !== value ? { ...picker, pending: null } : picker);

/** The color the field shows: the picker's own while it is open, and `value` from outside while it is closed. */
export const shownColor = (picker: Picker, value: string) => (picker.open ? hsvToHex(picker.hsv) : kept(picker, value));

/**
 * The picker after `action`, and the color to send, if any. Moving only shows a color; letting go
 * and typing send it, and so does closing after a move, once, and only when it differs from the
 * one kept. A picker closed untouched sends nothing, so it never undoes a change from outside.
 */
export function pick(picker: Picker, action: PickerAction, value: string): { picker: Picker; send: string | null } {
  if (action.type === 'open') {
    // A gray keeps the hue it was dragged from, so the picker keeps its color while that still matches.
    const from = parseColor(kept(picker, value));
    return { picker: { ...picker, open: true, moved: false, hsv: hsvToHex(picker.hsv) === from ? picker.hsv : hexToHsv(from ?? '') }, send: null };
  }
  if (action.type === 'move') {
    // A step that changes no color, such as ArrowUp at full brightness, is no move.
    const moved = picker.moved || hsvToHex(action.to) !== hsvToHex(picker.hsv);
    return { picker: picker.open ? { ...picker, hsv: action.to, moved } : picker, send: null };
  }
  const hsv = action.type === 'type' ? hexToHsv(action.color) : action.type === 'let go' && picker.open ? action.to : picker.hsv;
  const next = { ...picker, hsv, moved: false, open: picker.open && action.type !== 'close' };
  // A drag let go of after the picker closed, while it fades out, sends nothing.
  if (!picker.open && action.type !== 'type') return { picker: next, send: null };
  if (action.type === 'close' && !picker.moved) return { picker: next, send: null };
  const color = hsvToHex(hsv);
  if (color === parseColor(kept(picker, value))) return { picker: next, send: null };
  return { picker: { ...next, pending: { from: value, color } }, send: color };
}

/**
 * A color: a swatch that opens cadflow's own picker, the same on every system, and its hex, which
 * can be typed. While the picker is open it shows its own color as it moves, and sends it when a
 * drag lets go, on Enter, or when the picker closes, by Esc too; `value` from outside shows only
 * while it is closed. A typed hex counts on Enter or leaving the box, and Esc puts the last one
 * back. `id` goes on the hex box.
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
  const [state, setPicker] = useState<Picker>(() => ({ open: false, hsv: hexToHsv(value), moved: false, pending: null }));
  const picker = settled(state, value);
  if (picker !== state) setPicker(picker);
  const [byPointer, setByPointer] = useState(false);
  // The pointer dragging the area or the hue. Closing the picker forgets it.
  const dragging = useRef<number | null>(null);
  const { open, hsv } = picker;
  const shown = shownColor(picker, value);

  const act = (action: PickerAction) => {
    if (action.type === 'close') dragging.current = null;
    const next = pick(picker, action, value);
    setPicker(next.picker);
    if (next.send) onValueChange(next.send);
  };

  const typed = draft === null ? null : parseColor(draft);
  const commit = (byEnter: boolean) => {
    if (draft === null) return;
    if (typed) act({ type: 'type', color: typed });
    else if (byEnter) return setInvalid(true);
    setDraft(null);
    setInvalid(false);
  };

  const fromPointer = (event: PointerEvent<HTMLDivElement>): Hsv => {
    const box = event.currentTarget.getBoundingClientRect();
    return { h: hsv.h, s: clamp((event.clientX - box.left) / box.width), v: clamp(1 - (event.clientY - box.top) / box.height) };
  };
  const areaKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.1 : 0.01;
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key];
    if (!move) return;
    event.preventDefault();
    act({ type: 'move', to: { h: hsv.h, s: clamp(hsv.s + move[0]!), v: clamp(hsv.v + move[1]!) } });
  };

  return (
    <div className={cn('inline-flex items-center gap-2', className)}>
      <PopoverPrimitive.Root
        open={open}
        onOpenChange={(next) => act({ type: next ? 'open' : 'close' })}
      >
        <PopoverPrimitive.Trigger asChild disabled={disabled}>
          <button
            type="button"
            aria-label="Pick a color"
            // A popover opened by the mouse grows from the swatch; one opened by a key appears at once.
            onPointerDown={() => {
              if (!open) setByPointer(true);
            }}
            onKeyDown={(event) => {
              if (!open) setByPointer(false);
              // Enter held down closes the picker; its repeats would open it again from here.
              if (event.key === 'Enter' && event.repeat) event.preventDefault();
            }}
            className="inline-flex size-7 shrink-0 rounded-md border border-input p-0.5 outline-none hover-fade hover:border-muted-foreground/50 active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"
          >
            <span aria-hidden className="flex-1 rounded-sm" style={{ background: shown }} />
          </button>
        </PopoverPrimitive.Trigger>
        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Content
            side="bottom"
            align="start"
            sideOffset={4}
            collisionPadding={4}
            aria-label="Color"
            data-pointer={byPointer}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              if (!event.repeat) act({ type: 'close' });
            }}
            className="z-50 flex w-56 origin-(--radix-popover-content-transform-origin) flex-col gap-3 rounded-lg raised p-3 outline-none data-[pointer=true]:animate-tooltip-in"
          >
            <div
              role="slider"
              tabIndex={0}
              aria-label="Saturation and brightness"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(hsv.s * 100)}
              aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                dragging.current = event.pointerId;
                act({ type: 'move', to: fromPointer(event) });
              }}
              onPointerMove={(event) => {
                if (dragging.current === event.pointerId) act({ type: 'move', to: fromPointer(event) });
              }}
              onPointerUp={(event) => {
                if (dragging.current !== event.pointerId) return;
                dragging.current = null;
                act({ type: 'let go', to: fromPointer(event) });
              }}
              onPointerCancel={() => {
                dragging.current = null;
              }}
              onKeyDown={areaKeys}
              className="relative h-32 w-full cursor-crosshair touch-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
              // oxlint-disable-next-line cadflow/tokens-only -- the picker shows the chosen hue itself, which no theme token holds
              style={{ background: `linear-gradient(to top, black, transparent), linear-gradient(to right, white, transparent), hsl(${hsv.h} 100% 50%)` }}
            >
              <span
                aria-hidden
                className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-thumb outline outline-1 outline-black/40"
                style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }}
              />
            </div>
            <SliderPrimitive.Root
              min={0}
              max={360}
              step={1}
              value={[Math.round(hsv.h)]}
              // Only the main button moves the hue; Radix skips a press already prevented.
              onPointerDown={(event) => {
                if (event.button !== 0) event.preventDefault();
                else dragging.current = event.pointerId;
              }}
              onValueChange={([h]) => act({ type: 'move', to: { ...hsv, h: h ?? hsv.h } })}
              // Radix commits each key step too; only a drag letting go sends. It lets go of the
              // pointer after the commit, and on a press that moved nothing, which commits nothing.
              onValueCommit={([h]) => {
                if (dragging.current !== null) act({ type: 'let go', to: { ...hsv, h: h ?? hsv.h } });
              }}
              onLostPointerCapture={() => {
                dragging.current = null;
              }}
              className="relative flex h-5 w-full touch-none items-center select-none"
            >
              <SliderPrimitive.Track className="relative h-3 grow rounded-full" style={{ background: hues }} />
              <SliderPrimitive.Thumb
                aria-label="Hue"
                className="block size-4 rounded-full border-2 border-thumb outline outline-1 outline-black/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </SliderPrimitive.Root>
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>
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
            // Esc first puts the color back; a second one is the screen's.
            event.preventDefault();
            setDraft(null);
            setInvalid(false);
          }
        }}
      />
    </div>
  );
}
