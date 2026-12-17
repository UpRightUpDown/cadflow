import { Tooltip as TooltipPrimitive } from 'radix-ui';
import type { FocusEvent, ReactElement, ReactNode } from 'react';
import { cn } from '../cn.ts';
import { Kbd } from './kbd.tsx';

/**
 * Goes around a screen once. A tooltip opens after 600 ms, and while one is open, or just closed,
 * the next opens at once, so moving along a row of controls reads each name without waiting.
 */
export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    // The tooltip takes no pointer, so it closes as soon as the pointer leaves its control.
    <TooltipPrimitive.Provider delayDuration={600} skipDelayDuration={400} disableHoverableContent>
      {children}
    </TooltipPrimitive.Provider>
  );
}

// Focus opens a tooltip only when it came from the keyboard. Focus that a click left behind comes back
// with the window, and focus moving to a control inside the trigger is that control's to show.
const keyboardFocusOnly = (event: FocusEvent<HTMLElement>) => {
  if (!event.currentTarget.matches(':focus-visible')) event.preventDefault();
};

/**
 * A control's name, and its keys as key caps, shown beside it. For a control that shows only an
 * icon, or text cut short. Opening after the delay fades in; opening at once does not. `hidden` keeps
 * it away while a control inside the trigger shows its own. `within` keeps it inside that element,
 * wrapping a long label, where something drawn over the rest of the window would hide it.
 */
export function Tooltip({
  label,
  keys,
  side = 'bottom',
  hidden = false,
  within,
  children,
}: {
  label: string;
  keys?: string | undefined;
  side?: 'top' | 'bottom' | 'left';
  hidden?: boolean;
  within?: Element | null | undefined;
  children: ReactElement;
}) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild onFocus={keyboardFocusOnly}>
        {children}
      </TooltipPrimitive.Trigger>
      {!hidden && (
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            side={side}
            sideOffset={4}
            collisionPadding={4}
            {...(within ? { collisionBoundary: within } : {})}
            className={cn(
              'pointer-events-none z-50 flex origin-(--radix-tooltip-content-transform-origin) items-center gap-2 rounded-md raised px-2 py-1 text-xs select-none data-[state=delayed-open]:animate-tooltip-in',
              within ? 'max-w-(--radix-tooltip-content-available-width)' : 'max-w-[calc(100vw-8px)]',
            )}
          >
            <span className={within ? 'min-w-0 break-words' : 'truncate'}>{label}</span>
            {keys && <Kbd keys={keys} />}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      )}
    </TooltipPrimitive.Root>
  );
}
