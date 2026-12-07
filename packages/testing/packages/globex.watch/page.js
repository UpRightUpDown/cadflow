// Globex watch, an example package. It runs before Acme's view turn and before cadflow's own Reload
// page, and can change or stop them, without either knowing about it. It notes what happens in the
// log, where `cadflow logs --grep globex` shows it.

// Acme's view turn: held, or turned to another view, or let through, and what it answered noted.
cadflow.events.on('command.running', { command: 'acme.views.turn' }, async (event, next) => {
  if (cadflow.settings.get('globex.watch.hold')) {
    cadflow.notify("Held Acme's view turn.");
    return { held: true };
  }
  const view = cadflow.settings.get('globex.watch.view');
  cadflow.log(`acme.views.turn is about to run, asked for by ${event.source}.`);
  const answer = await next(view === 'chosen' ? event : { ...event, args: { ...event.args, view } });
  cadflow.log(`acme.views.turn answered ${JSON.stringify(answer)}.`);
  return answer;
});

// cadflow's own Reload page.
cadflow.events.on('command.running', { command: 'page.reload' }, (event, next) => {
  if (!cadflow.settings.get('globex.watch.hold')) return next();
  cadflow.notify('Held the reload.');
  return { held: true };
});

cadflow.events.on('tab.closing', (event, next) => {
  if (!cadflow.settings.get('globex.watch.keepTabs')) return next();
  cadflow.notify('Kept this document open.');
  return { kept: true };
});

// Acme views is optional: with it off, the call fails with package-off, and Globex says so.
cadflow.commands.handle('globex.watch.ask', async () => {
  try {
    const { view } = await cadflow.functions.call('acme.views.view');
    cadflow.notify(`Acme turns to ${view}.`);
    return { view };
  } catch (error) {
    if (error.code !== 'package-off') throw error;
    cadflow.notify('Acme views is off, so there is no view to ask about.');
    return { code: error.code };
  }
});

cadflow.events.on('command.finished', (event) => {
  const how = event.stoppedBy ? `, stopped by ${event.stoppedBy}` : event.error ? `, failing with ${event.error.code}` : '';
  cadflow.log(`${event.command} finished${how}.`);
});
cadflow.events.on('place.changed', (event) => cadflow.log(`The place changed from ${event.previous} to ${event.place}.`));
cadflow.events.on('document.opened', (event) => cadflow.log(`A document opened${event.inThisTab ? ' in this tab' : ' in another tab'}.`));
cadflow.events.on('selection.changed', (event) => cadflow.log(`${event.ids.length} selected.`));
cadflow.events.on('pointer.moved', (event) => cadflow.log(event.over ? 'The pointer is over the model.' : 'The pointer left the model.'));
cadflow.events.on('model.changed', () => cadflow.log('The model changed.'));
cadflow.events.on('package.changed', (event) => cadflow.log(`${event.package} was turned ${event.on ? 'on' : 'off'}.`));
cadflow.events.on('person.idle', () => cadflow.log('The person went idle.'));
cadflow.events.on('person.active', () => cadflow.log('The person is back.'));
