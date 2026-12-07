// Initech report, an example package. It requires Acme views, so cadflow turns Acme on first and
// starts it first in each tab.

// Acme's function, and cadflow's own document.info, called the same way.
cadflow.commands.handle('initech.report.features', async () => {
  const counted = await cadflow.functions.call('acme.views.count');
  const info = await cadflow.functions.call('cadflow.document.info');
  cadflow.notify(`${info.elementName} has ${counted.features} features, as Acme views counts them.`);
  return { ...counted, document: info.documentId };
});

// Acme's own before-event, through the same chain as cadflow's: only turns to the right.
cadflow.events.on('acme.views.turning', { view: 'right' }, (event, next) => {
  if (!cadflow.settings.get('initech.report.noRight')) return next();
  cadflow.log('Turned Acme to the top instead of the right.');
  return next({ ...event, view: 'top' });
});

cadflow.events.on('acme.views.turned', (event) => cadflow.log(`Acme turned to ${event.view}.`));
