// Acme views, an example package. It runs in each Onshape document tab while it is on.

// The view comes from the command's arguments when it has them, as from an outside program or a
// package that wraps the command, and from the setting otherwise. Packages that need Acme views
// hear acme.views.turning first, and can turn to another view or stop the turn.
cadflow.commands.handle('acme.views.turn', async (args) => {
  const view = typeof args.view === 'string' ? args.view : cadflow.settings.get('acme.views.view');
  const { value } = await cadflow.events.emit('acme.views.turning', { view }, async (event) => {
    await cadflow.view.turnTo(event.view);
    await cadflow.events.emit('acme.views.turned', { view: event.view });
    return { view: event.view };
  });
  return value;
});

async function count() {
  const features = await cadflow.partStudio.features();
  const failing = features.filter((feature) => feature.state === 'error' || feature.state === 'warning').length;
  const { elementName } = await cadflow.document.info();
  return { part: elementName, features: features.length, failing };
}

cadflow.commands.handle('acme.views.count', async () => {
  const { part, features, failing } = await count();
  if (features === 0) cadflow.notify(`${part} has no features yet.`);
  else cadflow.notify(`${part} has ${features} ${features === 1 ? 'feature' : 'features'}${failing > 0 ? `, ${failing} with a problem` : ''}.`);
  return { part, features, failing };
});

// The same count, for other packages. The toolkit's own wrong-place error keeps its code, which
// the manifest lists.
cadflow.functions.handle('acme.views.count', (args, info) => {
  cadflow.log(`${info.caller} asked for the count.`);
  return count();
});
cadflow.functions.handle('acme.views.view', () => ({ view: cadflow.settings.get('acme.views.view') }));

cadflow.events.on('setting.changed', { id: 'acme.views.view' }, (event) => cadflow.log(`The view to turn to is now ${event.value}.`));
