// Acme views, an example package. It runs in each Onshape document tab while it is on.

// The view comes from the command's arguments when it has them, as from an outside program or a
// package that wraps the command, and from the setting otherwise.
cadflow.commands.handle('acme.views.turn', async (args) => {
  const view = typeof args.view === 'string' ? args.view : cadflow.settings.get('acme.views.view');
  await cadflow.view.turnTo(view);
  return { view };
});

cadflow.commands.handle('acme.views.count', async () => {
  const features = await cadflow.partStudio.features();
  const failing = features.filter((feature) => feature.state === 'error' || feature.state === 'warning').length;
  const { elementName } = await cadflow.document.info();
  if (features.length === 0) cadflow.notify(`${elementName} has no features yet.`);
  else cadflow.notify(`${elementName} has ${features.length} ${features.length === 1 ? 'feature' : 'features'}${failing > 0 ? `, ${failing} with a problem` : ''}.`);
  return { part: elementName, features: features.length, failing };
});

cadflow.events.on('setting.changed', { id: 'acme.views.view' }, (event) => cadflow.log(`The view to turn to is now ${event.value}.`));
