// electron-vite and vitest load `?raw` imports as text.
declare module '*?raw' {
  const text: string;
  export default text;
}
