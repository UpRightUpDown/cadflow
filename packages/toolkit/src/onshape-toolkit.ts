// The toolkit in an Onshape tab: every kit on one shared base, as the page runtime reaches it.
// The build bundles this file and what it imports into one script that the tab's preload runs in
// the page's own world (apps/desktop/toolkit-build.ts), so nothing here may import from outside
// the toolkit's page code.

import { pageWorld, type CallFlags, type Place, type ToolkitAnswer, type ToolkitCheck } from './onshape-base.ts';
import { changesKit } from './onshape-changes.ts';
import { commandsKit } from './onshape-commands.ts';
import { dialogsKit } from './onshape-dialogs.ts';
import { documentKit } from './onshape-document.ts';
import { exportKit } from './onshape-export.ts';
import { importKit } from './onshape-import.ts';
import { pageKit, type WatchPage } from './onshape-page.ts';
import { screenKit, type OnshapeScreen } from './onshape-screen.ts';
import { shapesKit } from './onshape-shapes.ts';
import { viewKit } from './onshape-view.ts';

export interface OnshapePage {
  /** Whether a document is open with its tab on screen, so the self-test can run. */
  ready(): boolean;
  /**
   * Looks for every piece the place on screen uses. With `commit`, a piece not found stays
   * off until the page loads again; without it, the test only looks, as while Onshape still loads.
   */
  selfTest(commit?: boolean): ToolkitCheck[];
  place(): Place;
  /** The id of the tab of the document on screen, or null before one is open. */
  element(): string | null;
  /** The id of the workspace open in the tab, or null before a document is open. */
  workspace(): string | null;
  /** How the page runtime sends each function that has flags, by name. */
  calls: Record<string, CallFlags>;
  /** Runs a toolkit function by name. Never throws. */
  call(name: string, args: unknown): ToolkitAnswer | Promise<ToolkitAnswer>;
  watch: WatchPage;
  /** Calls `fn` with each piece a kit turns off after the self-test, as Onshape changes under it. */
  lost(fn: (check: ToolkitCheck) => void): void;
}

/** The toolkit and the screen packages' interfaces use, from one base in the page's own world. */
export function onshapeToolkit(options: { fail: string[] }, root: unknown = globalThis): { toolkit: OnshapePage; screen: OnshapeScreen } {
  const world = pageWorld(options, root);
  const dialogs = dialogsKit(world);
  const { watch } = pageKit(world, dialogs);
  changesKit(world);
  commandsKit(world);
  documentKit(world);
  viewKit(world);
  const shapes = shapesKit(world);
  exportKit(world);
  importKit(world);
  const screen = screenKit(world, dialogs);
  return {
    toolkit: {
      ready: world.ready,
      selfTest: world.selfTest,
      place: world.place,
      element: world.element,
      workspace: world.workspace,
      watch,
      lost: world.lost,
      call: (name, args) => {
        // Ending effects ends shapes too: both are what a caller shows in the view.
        if (name === 'view.endEffects') {
          const owner = typeof args === 'object' && args !== null && typeof (args as { owner?: unknown }).owner === 'string' ? (args as { owner: string }).owner : '';
          shapes.endEffects(owner);
        }
        return world.call(name, args);
      },
      calls: world.calls(),
    },
    screen,
  };
}
