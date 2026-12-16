# packages/toolkit

Before changing the toolkit, read [how cadflow reaches Onshape](../../apps/docs/src/content/docs/contribute/internals/onshape/index.mdoc) and the page beside it for the part you change.

- Send every message to Onshape through `sendToOnshape`, and put a timeout on every call into Onshape's page. A message Onshape never answers holds every later call to that element for minutes, and `sendToOnshape` refuses only the ones we have met.
