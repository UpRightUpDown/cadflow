import { z } from 'zod';
import type { Access } from '@cadflow/contracts/operation';
import type { Tab } from '@cadflow/contracts/operations';
import type { CommandDescription } from '@cadflow/contracts/shell';
import type { FieldProblem } from '@cadflow/contracts/value-type';

// What the station's main process tells its window, and what the window asks of it. The window
// never holds the token: it sees what the main process chooses to show, and asks for one of these.

/** How the station stands with cadflow. */
type Contact =
  | { kind: 'not-running' }
  | { kind: 'ready' }
  | { kind: 'asking' }
  | { kind: 'connected'; access: Access };

/** What a tool runs in: one of cadflow's tabs, by id, or cadflow itself for a command in the app place. */
export type Target = number | 'cadflow';

/** One of a package's commands that runs in the chosen target, with what commands.describe says of it. */
export interface Tool {
  description: CommandDescription;
  /** Whether it can run in the chosen target now. */
  available: boolean;
}

export type Json = z.infer<ReturnType<typeof z.json>>;

/**
 * A run as the station saw it. `not-run` is one cadflow refused before it began; `unknown` is one
 * whose outcome the station lost with contact.
 */
export interface RunView {
  command: string;
  title: string;
  target: Target;
  /** cadflow's id for it, once runs.start answers. */
  id?: string | undefined;
  status: 'starting' | 'running' | 'done' | 'stopped' | 'failed' | 'canceled' | 'not-run' | 'unknown';
  result?: Json | undefined;
  stoppedBy?: string | undefined;
  cancelRequested?: boolean | undefined;
  error?: { code: string; message: string; fields: readonly FieldProblem[] } | undefined;
}

export interface StationState {
  /** The user folder of the cadflow the station looks for. */
  folder: string;
  contact: Contact;
  /** One line on what just changed in the contact, such as cadflow turning the station away. */
  note: string | null;
  /** cadflow's tabs, or null until they are read. */
  tabs: Tab[] | null;
  /** What the person chose to inspect. The station never picks for them. */
  target: Target | null;
  targetNote: string | null;
  /** Counts the main process's answers to the person's choices of target, so the window can tell each one apart. */
  choice: number;
  /** The packages' commands for the chosen target, or null until they are read. */
  tools: Tool[] | null;
  tool: string | null;
  run: RunView | null;
}

const target = z.union([z.number().int().positive(), z.literal('cadflow')]);

/** What the window asks the main process for. Checked in the main process, as anything from a page is. */
export const stationRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('pair') }),
  z.object({ type: z.literal('target'), target: target.nullable() }),
  z.object({ type: z.literal('tool'), id: z.string().min(1).max(200).nullable() }),
  z.object({ type: z.literal('run'), tool: z.string().min(1).max(200), target, args: z.record(z.string(), z.json()) }),
  z.object({ type: z.literal('cancel') }),
]);
export type StationRequest = z.infer<typeof stationRequest>;
