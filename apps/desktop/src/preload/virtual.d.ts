// What screen-build.ts builds into a tab's preload.
declare module 'virtual:cadflow-screen-world' {
  /** cadflow's screen library, as one script for a package's world. */
  const code: string;
  export default code;
}

declare module 'virtual:cadflow-icons' {
  /** Lucide's icons by name, each as its SVG elements and their attributes, as JSON text. */
  const icons: string;
  export default icons;
}
