// docs-build.ts makes this module: each file docs.read serves, by its path.
declare module 'virtual:cadflow-docs' {
  const files: ReadonlyMap<string, string>;
  export default files;
}
