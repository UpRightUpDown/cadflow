import { z } from 'zod';
import type { Access } from '@cadflow/contracts/operation';
import type { Tab } from '@cadflow/contracts/operations';

// What the station's main process tells its window, and what the window asks of it. The window
// never holds the token: it sees what the main process chooses to show, and asks for one of these.

/** How the station stands with cadflow. */
export type Contact =
  | { kind: 'not-running' }
  | { kind: 'ready' }
  | { kind: 'asking' }
  | { kind: 'connected'; access: Access };

/** One of a package's commands, as the station lists it for the chosen tab. */
export interface Tool {
  id: string;
  title: string;
  package: string;
  available: boolean;
}

export type Json = z.infer<ReturnType<typeof z.json>>;

/**
 * A run as the station saw it. `not-run` is a run cadflow refused before it began; `unknown` is one
 * whose outcome the station lost with contact.
 */
export interface RunView {
  command: string;
  title: string;
  tab: number;
  status: 'starting' | 'running' | 'done' | 'stopped' | 'failed' | 'canceled' | 'not-run' | 'unknown';
  result?: Json | undefined;
  stoppedBy?: string | undefined;
  cancelRequested?: boolean | undefined;
  error?: { code: string; message: string } | undefined;
}

export interface StationState {
  /** The user folder of the cadflow the station looks for. */
  folder: string;
  contact: Contact;
  /** One line on what just changed in the contact, such as cadflow turning the station away. */
  note: string | null;
  /** cadflow's tabs, or null until they are read. */
  tabs: Tab[] | null;
  /** The tab the person chose to inspect. The station never picks one for them. */
  target: number | null;
  targetNote: string | null;
  /** The packages' commands for the chosen tab, or null until they are read. */
  tools: Tool[] | null;
  tool: string | null;
  run: RunView | null;
}

/** What the window asks the main process for. Checked in the main process, as anything from a page is. */
export const stationRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('pair') }),
  z.object({ type: z.literal('target'), tab: z.number().int().positive().nullable() }),
  z.object({ type: z.literal('tool'), id: z.string().min(1).max(200).nullable() }),
  z.object({ type: z.literal('run'), args: z.record(z.string(), z.json()) }),
  z.object({ type: z.literal('cancel') }),
]);
export type StationRequest = z.infer<typeof stationRequest>;
