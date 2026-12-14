# packages/toolkit

Before changing the toolkit, read [how cadflow reaches Onshape](../../apps/docs/src/content/docs/contribute/internals/onshape.mdoc). Look up a message or model by name in [the Onshape reference](../../apps/docs/src/content/docs/contribute/internals/onshape-reference.mdoc).

- Put a timeout on every call into Onshape's page. A message Onshape never answers holds every later call to that element for minutes, and the `no-wedging-messages` lint rule knows only the messages we have met.
