// The picture a link to each page shows when it is shared: the page's title and description on the
// app's dark background. src/theme/Head.astro points each page's og:image here.
import { fileURLToPath } from 'node:url';
import { getCollection } from 'astro:content';
import { OGImageRoute } from 'astro-og-canvas';
import tokensCss from '../../../../../packages/ui/src/tokens.css?raw';
import { readTokens } from '../../theme/palette.ts';

const [, dark] = readTokens(tokensCss);
const rgb = (token: string): [number, number, number] => {
  const hex = dark[token]?.match(/^#([0-9a-f]{6})$/i)?.[1];
  if (!hex) throw new Error(`The social cards need --${token} in packages/ui/src/tokens.css as a #rrggbb colour.`);
  return [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];
};
const font = fileURLToPath(import.meta.resolve('@fontsource-variable/source-sans-3/files/source-sans-3-latin-wght-normal.woff2'));

export const { getStaticPaths, GET } = await OGImageRoute({
  pages: Object.fromEntries((await getCollection('docs')).map(({ id, data }) => [id, data])),
  getImageOptions: (_, page: { title: string; description?: string }) => ({
    title: page.title,
    description: page.description ?? '',
    // A path from apps/docs, where Astro runs, as astro-og-canvas reads it.
    logo: { path: '../../build/icon.png', size: [96] },
    bgGradient: [rgb('background')],
    border: { color: rgb('primary'), width: 12, side: 'inline-start' },
    padding: 72,
    fonts: [font],
    font: {
      title: { families: ['Source Sans 3'], weight: 'SemiBold', size: 72, lineHeight: 1.1, color: rgb('foreground') },
      description: { families: ['Source Sans 3'], size: 36, lineHeight: 1.35, color: rgb('muted-foreground') },
    },
  }),
});
