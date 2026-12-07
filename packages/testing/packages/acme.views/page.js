// Acme views, an example package. It runs in each Onshape document tab while it is on.

cadflow.commands.handle('acme.views.turn', async () => {
  const view = cadflow.settings.get('acme.views.view');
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

cadflow.settings.onChange((values) => cadflow.log(`The view to turn to is now ${values['acme.views.view']}.`));
