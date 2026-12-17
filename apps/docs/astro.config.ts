import markdoc from '@astrojs/markdoc';
import starlight from '@astrojs/starlight';
import type { StarlightUserConfig } from '@astrojs/starlight/types';
import { defineConfig } from 'astro/config';
import { madePages } from './src/made-pages.ts';
import { sections } from './src/sections.ts';
import { base, repository, site } from './src/site.ts';
import { cadflowTheme } from './src/theme/index.ts';

const group = (folder: string, items: NonNullable<StarlightUserConfig['sidebar']>) => ({ label: sections.find((s) => s.base === folder)!.label, items });
// The goals and the glossary belong to no section: every section's sidebar ends with links to them.
const shared = [
  { label: 'Goals and principles', link: '/goals/' },
  { label: 'Glossary', link: '/glossary/' },
];

export default defineConfig({
  site,
  base,
  trailingSlash: 'always',
  integrations: [
    madePages(),
    starlight({
      title: 'cadflow',
      description: 'The IDE for CAD.',
      logo: { src: './src/assets/logo.svg', alt: 'cadflow' },
      favicon: '/favicon.svg',
      social: [{ icon: 'github', label: 'GitHub', href: repository }],
      editLink: { baseUrl: `${repository}/edit/main/apps/docs/` },
      lastUpdated: true,
      plugins: [cadflowTheme()],
      sidebar: [
        group('use', [{ autogenerate: { directory: 'use' } }, ...shared]),
        group('packages', [
          { slug: 'packages' },
          { label: 'Guides', items: [{ autogenerate: { directory: 'packages/guides' } }] },
          { label: 'Reference', items: [{ autogenerate: { directory: 'packages/reference' } }] },
          { slug: 'packages/changes' },
          ...shared,
        ]),
        group('contribute', [
          { slug: 'contribute' },
          { slug: 'contribute/development' },
          { slug: 'contribute/docs' },
          { slug: 'contribute/releasing' },
          {
            label: 'Internals',
            items: [
              { label: 'Architecture', collapsed: true, items: [{ autogenerate: { directory: 'contribute/internals/architecture' } }] },
              { label: "Onshape's page", collapsed: true, items: [{ autogenerate: { directory: 'contribute/internals/onshape' } }] },
              { slug: 'contribute/internals/control' },
              { slug: 'contribute/internals/proposals' },
              { slug: 'contribute/internals/screen' },
              { slug: 'contribute/internals/testing' },
              { slug: 'contribute/internals/release' },
            ],
          },
          ...shared,
        ]),
      ],
    }),
    markdoc(),
  ],
  // The built pages import Astro's cookie 2 from apps/docs/dist, where Node would find the older
  // cookie hoisted to the root. Bundled, it is read from Astro's own folder.
  vite: { resolve: { noExternal: ['cookie'] } },
});
