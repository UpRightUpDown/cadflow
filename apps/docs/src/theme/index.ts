import { readFileSync } from 'node:fs';
import type { StarlightPlugin } from '@astrojs/starlight/types';
import { starlightPalette } from './palette.ts';

const paletteId = 'virtual:cadflow/palette.css';
const tokens = new URL('../../../../packages/ui/src/tokens.css', import.meta.url);

/**
 * cadflow's Starlight theme, modelled on Team 581's: Source Sans 3 headings, with the colours read
 * from the app's tokens. It adds the section tabs to the header and the sidebar, and the home page's hero.
 */
export function cadflowTheme(): StarlightPlugin {
  return {
    name: 'cadflow-theme',
    hooks: {
      'config:setup'({ config, updateConfig, addIntegration, addRouteMiddleware }) {
        updateConfig({
          customCss: ['./src/theme/theme.css', paletteId, ...(config.customCss ?? [])],
          // Code blocks take the boxes' corners, which theme.css sets for everything else, and wrap
          // long lines rather than hide them past the edge.
          expressiveCode: config.expressiveCode ?? { styleOverrides: { borderRadius: 'var(--cf-radius-lg)' }, defaultProps: { wrap: true } },
          components: {
            Head: './src/theme/Head.astro',
            Header: './src/components/Header.astro',
            Hero: './src/components/Hero.astro',
            Sidebar: './src/components/Sidebar.astro',
            ...config.components,
          },
        });
        addRouteMiddleware({ entrypoint: './src/route-data.ts' });
        addIntegration({
          name: 'cadflow-palette',
          hooks: {
            'astro:config:setup'({ updateConfig: updateAstro, addWatchFile }) {
              addWatchFile(tokens);
              updateAstro({
                vite: {
                  plugins: [
                    {
                      name: 'cadflow-palette',
                      resolveId: (id) => (id === paletteId ? `\0${paletteId}` : undefined),
                      load: (id) => (id === `\0${paletteId}` ? starlightPalette(readFileSync(tokens, 'utf8')) : undefined),
                    },
                  ],
                },
              });
            },
          },
        });
      },
    },
  };
}
