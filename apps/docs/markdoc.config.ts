import { defineMarkdocConfig, Markdoc, nodes, type AstroMarkdocConfig } from '@astrojs/markdoc/config';
import starlightMarkdoc from '@astrojs/starlight-markdoc';
import { base } from './src/site.ts';

const starlight = starlightMarkdoc();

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
  nodes: { link: onSite({ ...nodes.link, render: 'a' }) },
  tags: { linkcard: onSite(starlight.tags!.linkcard!), linkbutton: onSite(starlight.tags!.linkbutton!) },
});
