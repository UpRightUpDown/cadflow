// The Starlight Markdoc preset ships no types.
declare module '@astrojs/starlight-markdoc' {
  import type { AstroMarkdocConfig } from '@astrojs/markdoc/config';
  export default function starlightMarkdoc(options?: { headingLinks?: boolean }): AstroMarkdocConfig;
}
