// What crosses between the page runtime and a package's world for its interface.
// The world's side is cadflow's screen library, built in apps/desktop/src/package-screen.

import type { ToolkitAnswer } from '@cadflow/toolkit/onshape-base';
import type { InText } from './keys.ts';

/** A point in the model, in millimeters. */
export type Point = [number, number, number];
/** All of a point, or of the straight line between two. */
export type Extent = [Point] | [Point, Point];
export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/**
 * Where a host element goes. `panel` is one the manifest declares, in the column beside the document
 * or a stack in a corner of the 3D view; `point` follows a point in the model and `pointer` the
 * pointer; `beside` opens a box beside things, or the pointer with none, where it stays; `prompt` and
 * `message` are the ready-made bars at the top and bottom of the view.
 */
export type PlaceSpec =
  | { place: 'panel'; id: string }
  | { place: 'point'; at: Point }
  | { place: 'pointer' }
  | { place: 'beside'; at: Extent[] }
  | { place: 'prompt' }
  | { place: 'message' }
  /** A package's row in a feature dialog that `dialogRow` was told of. */
  | { place: 'dialog'; row: string; dialog: string };

/** A feature dialog a package's row goes in: `dialog` names it for `place`. */
export interface DialogShown {
  dialog: string;
  feature: string;
  featureId: string;
  isNew: boolean;
  parameters: string[];
}

/** What the package holding input is told. Coordinates are the page's, in CSS pixels. */
export type ScreenInput =
  | { type: 'key'; key: string; code: string; shift: boolean; ctrl: boolean; alt: boolean; meta: boolean; repeat: boolean }
  | {
      type: 'pointer';
      phase: 'down' | 'move' | 'up' | 'click';
      x: number;
      y: number;
      /** For a click: what Onshape shows under the pointer as it happens. */ over?: string | null;
    }
  | { type: 'over'; id: string | null }
  | { type: 'end' };

/** A Lucide icon's shape: its SVG elements and their attributes. */
export type IconNode = [string, Record<string, string>][];

/** The screen part of the object a package's world gets. Each call is as that package. */
export interface ScreenRaw {
  /**
   * Makes a host element at a place and answers the value of its `data-cadflow-screen`; the world
   * attaches its shadow root. For a panel or a box, `close` does what the person closing it does.
   */
  place(spec: PlaceSpec, close?: () => void): ToolkitAnswer;
  /**
   * Hands over the code that shows a declared panel, which its show command runs, and answers the
   * panel as the manifest declares it.
   */
  panel(id: string, show: () => void): ToolkitAnswer;
  /** Moves a `point` host to another point. */
  move(id: string, at: Point): void;
  /**
   * The person moved or sized a float panel to `box`, in the page's pixels. Once `done`, where it
   * ended is kept for the next time the panel shows. `sized`: they changed its size too, which is
   * kept as well.
   */
  moveFloat(id: string, box: { left: number; top: number; width: number; height: number }, how: { done: boolean; sized: boolean }): void;
  remove(id: string): void;
  /** The person pressed a panel's close button, or Esc in a box: closes it, and its package hears of it. */
  close(id: string): void;
  /**
   * Takes the keyboard and pointer over the view for this package, or answers `busy`. Without
   * `overView`, only the keyboard matters, as for a question, and no 3D view need be on screen.
   */
  take(handler: (event: ScreenInput) => void, overView?: boolean): ToolkitAnswer;
  /** The focus went in or out of a text box in the package's interface, or of a box it opened. */
  typing(where: InText): void;
  release(): void;
  /** What the item with Onshape's id is, as typed geometry, or null. */
  geometry(id: string): Promise<ToolkitAnswer>;
  /** The point in the model under a point of the page, or null. */
  pointAt(x: number, y: number): Promise<ToolkitAnswer>;
  icon(name: string): IconNode | null;
  topRow(item: unknown): ToolkitAnswer;
  toolbar(items: unknown): ToolkitAnswer;
  menu(items: unknown): ToolkitAnswer;
  /**
   * Asks for a row in each feature dialog of `options.feature` that opens, after the row of
   * `options.after`, and answers its key; `open` runs for each such dialog, and places the row there.
   */
  dialogRow(options: unknown, open: (dialog: DialogShown) => void): ToolkitAnswer;
  /** Takes away a row `dialogRow` asked for, from the dialogs open too. */
  dialogRowRemove(key: string): void;
  /** A component threw: the package's interface turns off in this tab. */
  failed(message: string, stack: string): void;
}
