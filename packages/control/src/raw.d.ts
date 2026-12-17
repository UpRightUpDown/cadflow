// electron-vite and vitest load `?raw` imports as text; run from source, build.ts loads them.
declare module '*?raw' {
  const text: string;
  export default text;
}
