import { Popover as PopoverPrimitive, Slider as SliderPrimitive } from 'radix-ui';
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { cn } from '../cn.ts';
import { Input } from './input.tsx';

/** A colour as people type it, `#e0792f`, `e0792f` or `#f80`, as `#rrggbb`; anything else is null. */
export function parseColor(text: string): string | null {
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())?.[1]?.toLowerCase();
  if (!hex) return null;
  return `#${hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex}`;
}

/** Hue in degrees, saturation and brightness from 0 to 1. */
export type Hsv = { h: number; s: number; v: number };

export function hexToHsv(hex: string): Hsv {
  // oxlint-disable-next-line cadflow/tokens-only -- a colour value the picker works on, not a colour it draws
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

// A colour shown in place of `value`: one being dragged in the picker, or one just chosen that the
// screen has not answered yet. It holds only while `value` is still the one it started from.
type Held = { from: string; color: string; chosen: boolean };

/**
 * A colour: a swatch that opens cadflow's own picker, the same on every system, and its hex, which
 * can be typed. A drag shows as it goes and counts once, when the pointer lets go; a key step counts
 * at once. A typed hex counts on Enter or leaving the box, and Esc puts the last one back. `id` goes
 * on the hex box.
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
  // The picker works in hue, saturation and brightness, so a grey keeps the hue it was dragged from.
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(value));
  const [open, setOpen] = useState(false);
  const [byPointer, setByPointer] = useState(false);
  // The pointer dragging in the area. Closing the picker forgets it, so a release that lands while
  // the picker is still fading out counts nothing.
  const dragging = useRef<number | null>(null);
  // Colours sent that the screen has not answered yet, and the `value` last accounted for.
  const [sent, setSent] = useState<readonly string[]>([]);
  const [synced, setSynced] = useState(value);

  // When `value` moves on, a colour from outside, such as a Reset, moves the picker and drops the
  // held colour. An answer to one this field sent leaves the picker alone, since it may already be
  // steps past it, and the newer colour stays shown while it is dragged or still on its way.
  if (value !== synced) {
    setSynced(value);
    const at = sent.indexOf(parseColor(value) ?? '');
    const later = at === -1 ? [] : sent.slice(at + 1);
    setSent(later);
    if (at === -1) setHsv(hexToHsv(value));
    setHeld(held && at !== -1 && (later.length > 0 || !held.chosen) ? { ...held, from: value } : null);
  }
  const shown = held?.from === value ? held.color : value;

  const choose = (color: string) => {
    setHeld({ from: value, color, chosen: true });
    if (color === parseColor(value)) return;
    setSent((before) => [...before, color]);
    onValueChange(color);
  };
  // A drag that never counted goes, and the picker goes back to the last colour chosen: one still on
  // its way to the screen, or else `value`.
  const drop = () => {
    dragging.current = null;
    if (!held || held.chosen) return;
    const back = sent.at(-1);
    setHeld(back ? { from: value, color: back, chosen: true } : null);
    setHsv(hexToHsv(back ?? value));
  };
  const preview = (next: Hsv) => {
    setHsv(next);
    const color = hsvToHex(next);
    // Radix commits a hue key step before it reports the change; the step stays chosen.
    setHeld((before) =>
      color === parseColor(value)
        ? null
        : { from: value, color, chosen: before?.from === value && before.color === color && before.chosen },
    );
  };

  const typed = draft === null ? null : parseColor(draft);
  const commit = (byEnter: boolean) => {
    if (draft === null) return;
    if (typed) {
      setHsv(hexToHsv(typed));
      choose(typed);
    } else if (byEnter) return setInvalid(true);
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
    const next = { h: hsv.h, s: clamp(hsv.s + move[0]!), v: clamp(hsv.v + move[1]!) };
    preview(next);
    choose(hsvToHex(next));
  };

  return (
    <div className={cn('inline-flex items-center gap-2', className)}>
      <PopoverPrimitive.Root
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) drop();
        }}
      >
        <PopoverPrimitive.Trigger asChild disabled={disabled}>
          <button
            type="button"
            aria-label="Pick a colour"
            // A popover opened by the mouse grows from the swatch; one opened by a key appears at once.
            onPointerDown={() => {
              if (!open) setByPointer(true);
            }}
            onKeyDown={() => {
              if (!open) setByPointer(false);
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
            aria-label="Colour"
            data-pointer={byPointer}
            className="z-50 flex w-56 origin-(--radix-popover-content-transform-origin) flex-col gap-3 rounded-lg border border-border bg-surface p-3 shadow-overlay outline-none data-[pointer=true]:animate-tooltip-in"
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
                preview(fromPointer(event));
              }}
              onPointerMove={(event) => {
                if (dragging.current === event.pointerId) preview(fromPointer(event));
              }}
              onPointerUp={(event) => {
                if (dragging.current !== event.pointerId) return;
                dragging.current = null;
                const next = fromPointer(event);
                preview(next);
                choose(hsvToHex(next));
              }}
              onPointerCancel={drop}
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
              }}
              // A hue drag let go of while the picker fades out counts nothing.
              onValueChange={([h]) => {
                if (open) preview({ ...hsv, h: h ?? hsv.h });
              }}
              onValueCommit={([h]) => {
                if (open) choose(hsvToHex({ ...hsv, h: h ?? hsv.h }));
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
