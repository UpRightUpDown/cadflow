// What screen-build.ts builds into the shell: the shapes of Lucide's icons, for what packages show in its top row.
declare module 'virtual:cadflow-icons' {
  import type { IconNode } from '@cadflow/runtime/screen-types';
  /** The shape of one of Lucide's icons, by name or alias: its SVG elements and their attributes. */
  export function iconShape(name: string): IconNode | null;
}
