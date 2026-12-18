import { z } from 'zod';
import { frames, packageRequest, text, type JsonObject } from './page.ts';
import type { SettingValue } from './shell.ts';

// The messages between the main process and a package's host. The
// host trusts the main process, so what it sends has types only; what a host sends is checked here,
// because a host runs a package's code.

/** What a host may reach, as its manifest asked and the person agreed. */
export interface HostGrants {
  /** Its own folder in the user folder, when its manifest asks for data. */
  data: string | null;
  /** The folders the person chose in its folder settings, by setting. */
  folders: { setting: string; path: string; write: boolean }[];
  /** The hosts it may send requests to. */
  network: string[];
  /** The programs it may run, by name. */
  programs: string[];
}

/** A package as its host gets it. */
export interface HostPackage {
  id: string;
  name: string;
  code: string;
  /** The host code's file inside the user folder, for errors: packages/acme/host.js. */
  file: string;
  /** The package's own settings, but for its secrets. */
  settings: Record<string, SettingValue>;
  /** The ids of its secrets, without their values, so asking settings for one can say how to read it. */
  secrets: string[];
  /** The host functions its manifest declares, by id. */
  functions: string[];
  /**
   * Where each program it may run was found, by name. cadflow looks them up as the host starts,
   * since the host may not read the PATH's folders.
   */
  programPaths: Record<string, string>;
  /** The commands in the app place its manifest declares, by id. */
  commands: string[];
  grants: HostGrants;
}

export type MainToHost =
  | { type: 'start'; package: HostPackage }
  /** Calls one of its host functions. The host answers `result` or `error`. */
  | { type: 'call'; call: number; function: string; args: JsonObject; caller: string }
  /** Runs one of its commands in the app place, for `from` when another package's code ran it. The host answers `result` or `error`. */
  | { type: 'run'; call: number; command: string; args: JsonObject; from?: string }
  | { type: 'settings'; values: Record<string, SettingValue> }
  /** Asks whether the host still answers. It answers `pong`. */
  | { type: 'ping' }
  /** The person canceled a progress note the host showed with a way to cancel. */
  | { type: 'cancel'; task: number }
  /** The answer to a function the host's code called, or to its pick, readPicked or writePicked. */
  | { type: 'answer'; call: number; value?: unknown; error?: { code: string; message: string } };

const failure = { code: text(40), message: text(2000) };

/** The kinds of file a dialog offers, as Electron takes them: `{ name: 'Lists', extensions: ['csv'] }`. */
export const pickFilters = z.array(z.object({ name: z.string().max(100), extensions: z.array(z.string().regex(/^(?:\*|[\w-]{1,20})$/)).max(20) })).max(20);

/** The largest file a host reads or writes, in bytes or characters. */
export const largestHostFile = 50 * 1024 * 1024;

export const hostMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('started') }),
  // Its code stopped as it started; the places are in the host file, top first.
  z.object({ type: z.literal('failed'), message: text(2000), frames: frames.optional() }),
  z.object({ type: z.literal('result'), call: z.number().int(), value: z.json().optional() }),
  z.object({ type: z.literal('error'), call: z.number().int(), ...failure, frames: frames.optional() }),
  // With the memory its process uses, in bytes, as the host runtime reads it.
  z.object({ type: z.literal('pong'), memory: z.number().nonnegative().optional() }),
  z.object({ type: z.literal('log'), level: z.enum(['info', 'warn', 'error']), message: text(10_000) }),
  z.object({ type: z.literal('notice'), text: text(300) }),
  // The host's code asks cadflow for something, as page code can. The main process answers `answer`.
  z.object({ type: z.literal('service'), call: z.number().int(), request: packageRequest }),
  // The host's code calls a function, of its own package or of a package it needs.
  z.object({ type: z.literal('call'), call: z.number().int(), function: z.string().max(200), args: z.record(z.string(), z.json()) }),
  // The host's code runs another package's command, which its manifest's needs list, in the tab named
  // or the active tab. The main process answers `answer`, with `result` and `stoppedBy`.
  z.object({
    type: z.literal('command'),
    call: z.number().int(),
    command: z.string().max(200),
    args: z.record(z.string(), z.json()),
    tab: z.number().int().positive().optional(),
  }),
  // The host's code asks the person to pick a file in a dialog; the main process keeps its path and
  // answers a number for it, which only this host's readPicked and writePicked take.
  z.object({ type: z.literal('pick'), call: z.number().int(), save: z.boolean(), title: text(200), filters: pickFilters }),
  // A progress note the host's code shows, or changes, until it ends it.
  z.object({ type: z.literal('progress'), task: z.number().int(), text: text(300), done: z.number().min(0).max(1).optional(), cancelable: z.boolean() }),
  z.object({ type: z.literal('progressEnd'), task: z.number().int() }),
  // The text is the file's bytes as base64 when `as` says so.
  z.object({ type: z.literal('readPicked'), call: z.number().int(), picked: z.number().int(), as: z.enum(['utf8', 'base64']) }),
  z.object({
    type: z.literal('writePicked'),
    call: z.number().int(),
    picked: z.number().int(),
    text: z.string().max(Math.ceil(largestHostFile / 3) * 4),
    as: z.enum(['utf8', 'base64']),
  }),
]);
export type HostMessage = z.infer<typeof hostMessage>;
