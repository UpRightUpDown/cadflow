import markdoc from '@astrojs/markdoc';
import starlight from '@astrojs/starlight';
import type { StarlightUserConfig } from '@astrojs/starlight/types';
import { defineConfig } from 'astro/config';
import { sections } from './src/sections.ts';
import { base, repository, site } from './src/site.ts';
import { cadflowTheme } from './src/theme/index.ts';

const group = (folder: string, items: NonNullable<StarlightUserConfig['sidebar']>) => ({ label: sections.find((s) => s.base === folder)!.label, items });

export default defineConfig({
  site,
  base,
  trailingSlash: 'always',
  integrations: [
    starlight({
      title: 'cadflow',
      description: 'The IDE for CAD. Bend Onshape to your workflow.',
      logo: { src: './src/assets/logo.svg', alt: 'cadflow' },
      favicon: '/favicon.svg',
      social: [{ icon: 'github', label: 'GitHub', href: repository }],
      editLink: { baseUrl: `${repository}/edit/main/apps/docs/` },
      plugins: [cadflowTheme()],
      sidebar: [
        group('use', [{ autogenerate: { directory: 'use' } }]),
        group('packages', [
          { slug: 'packages' },
          { label: 'Guides', items: [{ autogenerate: { directory: 'packages/guides' } }] },
          { label: 'Reference', items: [{ autogenerate: { directory: 'packages/reference' } }] },
          { slug: 'packages/changes' },
        ]),
        group('contribute', [
          { slug: 'contribute' },
          { slug: 'contribute/development' },
          { slug: 'contribute/releasing' },
          { label: 'Internals', items: [{ autogenerate: { directory: 'contribute/internals' } }] },
        ]),
      ],
    }),
    markdoc(),
  ],
});
