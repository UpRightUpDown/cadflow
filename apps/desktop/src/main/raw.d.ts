// electron-vite builds `?raw` imports into the bundle as text.
declare module '*?raw' {
  const text: string;
  export default text;
}

// electron-vite builds an eager `?raw` glob into the bundle as each file's text, by its path.
interface ImportMeta {
  glob(pattern: string, options: { query: '?raw'; import: 'default'; eager: true }): Record<string, string>;
}
