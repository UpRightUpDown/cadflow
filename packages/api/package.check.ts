// Checked by tsc with the authoring module's types: run gets each field's type, with defaults
// present and optional fields possibly undefined, and must answer the output's type.
import { boolean, choice, command, integer, list, number, object, text } from './package.ts';

type Is<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

export const typed = command({
  id: 'check',
  title: 'Check',
  input: {
    under: number({ default: 2, min: 0 }),
    label: text({ optional: true }),
    count: integer(),
    strict: boolean({ optional: true, default: false }),
    view: choice(['top', 'front'], { default: 'top' }),
    lengths: list(number()),
    box: object({ width: number(), note: text({ optional: true }) }),
  },
  output: list(number()),
  run(args) {
    const checks: [
      Is<typeof args.under, number>,
      Is<typeof args.label, string | undefined>,
      Is<typeof args.strict, boolean>,
      Is<typeof args.view, 'top' | 'front'>,
      Is<typeof args.box, { width: number; note?: string }>,
    ] = [true, true, true, true, true];
    return checks.length > 0 ? args.lengths.filter((n) => n < args.under) : [];
  },
});

export const untyped = command({ id: 'free', title: 'Free', run: () => ({ anything: true }) });

// @ts-expect-error run must answer the output's type
command({ id: 'wrong', title: 'Wrong', output: number(), run: () => 'two' });

// @ts-expect-error a field that is not in the input is not in the arguments
command({ id: 'missing', title: 'Missing', input: { a: number() }, run: ({ b }) => b });

// @ts-expect-error a choice's default is one of its values
choice(['top', 'front'], { default: 'side' });

// @ts-expect-error a command's place is never a package's own tab
command({ id: 'tab', title: 'Tab', places: ['tab'], run: () => null });

// @ts-expect-error app runs in host code, so it goes alone
command({ id: 'both', title: 'Both', places: ['app', 'partStudio'], run: () => null });

// @ts-expect-error run cannot ask for an argument the input does not declare
command({ id: 'more', title: 'More', input: { n: number() }, run: (args: { n: number; extra: string }) => args.extra.length });

const shared = { optional: true };
// @ts-expect-error options shared through a variable may still leave the field out
command({ id: 'shared', title: 'Shared', input: { label: text(shared) }, run: ({ label }) => label.length });
