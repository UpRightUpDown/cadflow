// What screen-build.ts builds into a tab's preload.
declare module 'virtual:cadflow-screen-world' {
  /** cadflow's screen library, as one script for a package's world. */
  const code: string;
  export default code;
}

declare module 'virtual:cadflow-icons' {
  import type { IconNode } from '@cadflow/runtime/screen-types';
  /** The shape of one of Lucide's icons, by name or alias: its SVG elements and their attributes. */
  export function iconShape(name: string): IconNode | null;
}
