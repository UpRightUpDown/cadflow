import type { z } from 'zod';

/**
 * How much an operation may do, lowest first. A caller holds one level and may run every operation
 * at or below it: `read` only looks, `act` runs commands and changes tabs and models, `full` also
 * installs packages and runs development operations.
 */
export const accessLevels = ['read', 'act', 'full'] as const;
export type Access = (typeof accessLevels)[number];

export function allows(held: Access, needed: Access): boolean {
  return accessLevels.indexOf(held) >= accessLevels.indexOf(needed);
}

/**
 * One operation: something the shell, a package or an outside program can ask cadflow to do. Its
 * name is the same in JSON-RPC, MCP and the command line. Arguments and answers are objects, so
 * MCP can describe them as a tool's input and output.
 */
export interface OperationDefinition<
  Args extends z.ZodObject = z.ZodObject,
  Result extends z.ZodObject = z.ZodObject,
> {
  name: string;
  description: string;
  access: Access;
  args: Args;
  result: Result;
  /** Each error this operation can end with: its code, and what it means. */
  errors: Readonly<Record<string, string>>;
}

export function defineOperation<Args extends z.ZodObject, Result extends z.ZodObject>(
  definition: OperationDefinition<Args, Result>,
): OperationDefinition<Args, Result> {
  return definition;
}

export type ArgsOf<D extends OperationDefinition> = z.input<D['args']>;
export type ResultOf<D extends OperationDefinition> = z.output<D['result']>;
