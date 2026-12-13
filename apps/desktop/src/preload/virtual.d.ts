// What screen-build.ts and toolkit-build.ts build into a tab's preload.
declare module 'virtual:cadflow-toolkit' {
  import type { PageHost } from '@cadflow/runtime/page-runtime';
  /** The toolkit's `onshapeToolkit` and all it imports in one function, for the page's own world. */
  export default function toolkitWorld(options: { fail: string[] }): ReturnType<PageHost['toolkit']>;
}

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
