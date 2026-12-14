# packages/toolkit

Before changing the toolkit, read [how cadflow reaches Onshape](../../apps/docs/src/content/docs/contribute/internals/onshape/index.mdoc) and the page beside it for the part you change. Look up a message or model by name in [beyond the toolkit](../../apps/docs/src/content/docs/contribute/internals/onshape/beyond-the-toolkit.mdoc) and the three pages after it, `beyond-the-toolkit-*.mdoc`.

- Put a timeout on every call into Onshape's page. A message Onshape never answers holds every later call to that element for minutes, and the `no-wedging-messages` lint rule knows only the messages we have met.
