import { defineMarkdocConfig, Markdoc, nodes } from '@astrojs/markdoc/config';
import starlightMarkdoc from '@astrojs/starlight-markdoc';
import { base } from './src/site.ts';

export default defineMarkdocConfig({
  extends: [starlightMarkdoc()],
  nodes: {
    // Pages link to each other by their path on the site, and the site is served under `base`.
    link: {
      ...nodes.link,
      transform(node, config) {
        const attributes = node.transformAttributes(config);
        if (typeof attributes.href === 'string' && attributes.href.startsWith('/')) attributes.href = base + attributes.href;
        return new Markdoc.Tag('a', attributes, node.transformChildren(config));
      },
    },
  },
});
