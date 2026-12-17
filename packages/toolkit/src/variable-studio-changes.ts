import { z } from 'zod';
import { parseChange, planStep } from './part-studio-changes.ts';

// The changes a package asks for with `cadflow.variableStudio.change`, as packages write them (the
// types are in packages/api/cadflow.d.ts), checked where they enter and planned in Onshape's terms
// for onshape-changes.ts, as part-studio-changes.ts does for a Part Studio.

/** Onshape's names for what a variable holds, as its table's type column has them. */
const types = { length: 'LENGTH', angle: 'ANGLE', number: 'NUMBER', any: 'ANY' } as const;

/** A variable of a Variable Studio's table, by its name without the `#`. */
export type PlannedStudioChange =
  | { add: { name: string; expression: string; type: (typeof types)[keyof typeof types] } }
  | { set: string; expression: string }
  | { delete: string };

// A name Onshape's table takes as it is: one it would rename, or not take, is refused here.
const name = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,99}$/, 'name a variable without its #, of letters, digits and _, not starting with a digit, such as width');
const expression = z
  .string()
  .max(500)
  .refine((text) => text.trim() !== '', "give the variable's expression, such as '40 mm'");
const kinds = {
  add: z.strictObject({ add: z.strictObject({ name, expression, type: z.enum(['length', 'angle', 'number', 'any']).optional() }) }),
  set: z.strictObject({ set: name, expression }),
  delete: z.strictObject({ delete: name }),
};
export const variableStudioKinds = Object.keys(kinds);

function planOne(change: unknown): PlannedStudioChange {
  const c = parseChange(kinds, change);
  // A new row of the table is a length, as Onshape's table makes one.
  if ('add' in c) return { add: { name: c.add.name, expression: c.add.expression.trim(), type: types[c.add.type ?? 'length'] } };
  if ('set' in c) return { set: c.set, expression: c.expression.trim() };
  return c;
}

/**
 * Checks a step's changes to a Variable Studio as a package wrote them and plans them in Onshape's
 * terms. A mistake answers `invalid-args`, naming the change by its place in the list and the field.
 */
export function planVariableStudioChanges(changes: unknown): { plan: PlannedStudioChange[] } | { error: { code: 'invalid-args'; message: string } } {
  return planStep('variableStudio.change', "[{ add: { name: 'width', expression: '40 mm' } }]", changes, planOne, () => undefined);
}
