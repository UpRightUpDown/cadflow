import { component, defineMarkdocConfig, Markdoc, nodes, type AstroMarkdocConfig } from '@astrojs/markdoc/config';
import starlightMarkdoc from '@astrojs/starlight-markdoc';
import { markTerms, readGlossary, term } from './src/glossary.ts';
import { base } from './src/site.ts';

const starlight = starlightMarkdoc();
// Vite reads the glossary page when it renders the pages. Astro and knip also load this file outside Vite,
// where only the tags' names are used.
const glossaryPage = import.meta.env?.SSR
  ? Object.values(import.meta.glob<string>('./src/content/docs/glossary.mdoc', { query: '?raw', import: 'default', eager: true }))[0]
  : undefined;
const glossary = glossaryPage ? readGlossary(glossaryPage) : [];

// Pages link to each other by their path on the site, as the app's plain-Markdown copy needs, and
// the site is served under `base`. Each node or tag that takes an href adds it.
type Schema = NonNullable<NonNullable<AstroMarkdocConfig['tags']>[string]>;
const onSite = (schema: Schema): Schema => ({
  ...schema,
  transform(node, config) {
    const attributes = node.transformAttributes(config);
    if (typeof attributes.href === 'string' && attributes.href.startsWith('/')) attributes.href = base + attributes.href;
    return new Markdoc.Tag(this.render as string, attributes, node.transformChildren(config));
  },
});

export default defineMarkdocConfig({
  extends: [starlight],
  nodes: {
    link: onSite({ ...nodes.link, render: 'a' }),
    document: {
      ...nodes.document,
      transform(node, config) {
        markTerms(node, glossary, `${base}/glossary/`);
        return new Markdoc.Tag(this.render as string, node.transformAttributes(config), node.transformChildren(config));
      },
    },
    tr: { ...nodes.tr, attributes: { id: { type: String } } },
  },
  tags: {
    linkcard: onSite(starlight.tags!.linkcard!),
    linkbutton: onSite(starlight.tags!.linkbutton!),
    term,
    section: {
      render: component('./src/components/Section.astro'),
      attributes: { title: { type: String, required: true }, subtitle: { type: String, required: true }, icon: { type: String, required: true } },
    },
  },
});
