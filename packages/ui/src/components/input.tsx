import { cva, type VariantProps } from 'class-variance-authority';
import type { LucideIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '../cn.ts';

const inputVariants = cva(
  'w-full min-w-0 border text-sm text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-40',
  {
    variants: {
      variant: {
        default:
          'h-7 rounded-md border-input bg-surface px-2 transition-[border-color] duration-150 focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring aria-invalid:border-destructive',
        // The toolbar's address bar: a filled field that shows its edge on hover and lifts to the surface while you type in it.
        address:
          'h-8 rounded-lg border-transparent bg-field px-3 transition-[background-color,border-color] duration-150 ease-out hover:border-border hover:duration-0 focus:border-ring focus:bg-surface',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

/** A text field. With an icon, the icon sits at its start, such as a search box's magnifier. */
export function Input({
  className,
  type = 'text',
  variant,
  icon: Icon,
  ...props
}: ComponentProps<'input'> & VariantProps<typeof inputVariants> & { icon?: LucideIcon }) {
  const input = <input type={type} className={cn(inputVariants({ variant }), Icon && 'pl-7', className)} {...props} />;
  if (!Icon) return input;
  return (
    <span className="relative flex w-full min-w-0 items-center">
      <Icon aria-hidden className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground" strokeWidth={1.75} />
      {input}
    </span>
  );
}
