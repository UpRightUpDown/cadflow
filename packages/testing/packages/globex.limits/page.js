// Globex limits, an example package. It runs before every change another package asks for, and can
// stop it or change it, without that package knowing about it.

cadflow.events.on('model.changing', (event, next) => {
  if (cadflow.settings.get('globex.limits.stop')) {
    cadflow.notify(`Stopped a change by ${event.package}.`);
    return { stopped: true };
  }
  const depth = cadflow.settings.get('globex.limits.depth');
  if (!depth) return next();
  const changes = event.changes.map((change) => (change.add && change.add.type === 'extrude' ? { add: { ...change.add, parameters: { ...change.add.parameters, depth } } } : change));
  cadflow.log(`Set the depth of the extrudes ${event.package} adds to ${depth}.`);
  return next({ ...event, changes });
});
