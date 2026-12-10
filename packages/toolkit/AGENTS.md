# packages/toolkit

The toolkit is the only code that names anything inside Onshape. Before changing it, read [docs/internals/02_onshape.md](../../docs/internals/02_onshape.md). Look up a message or model by name in [03_onshape_reference.md](../../docs/internals/03_onshape_reference.md).

- Put a timeout on every call into Onshape's page. A message Onshape never answers holds every later call to that element for minutes, and the `no-wedging-messages` lint rule knows only the messages we have met.
