// Globex limits, an example package. It runs before every change another package asks for, and can
// stop it or change it, without that package knowing about it.

// A Variable feature keeps its expression in the parameter its type picks.
const variableValues = ['lengthValue', 'angleValue', 'numberValue', 'anyValue'];
const setsVariable = (change) => 'edit' in change && variableValues.some((id) => id in change.parameters);

cadflow.events.on('model.changing', (event, next) => {
  if (cadflow.settings.get('globex.limits.stop')) {
    cadflow.notify(`Stopped a change by ${event.package}.`);
    return { stopped: true };
  }
  if (cadflow.settings.get('globex.limits.variables') && event.place === 'partStudio' && event.changes.some(setsVariable)) {
    cadflow.notify(`Kept the variables ${event.package} would set.`);
    return { stopped: true };
  }
  if (cadflow.settings.get('globex.limits.keepNames') && event.changes.some((change) => 'rename' in change || ('part' in change && 'name' in change))) {
    cadflow.notify(`Kept the names ${event.package} would change.`);
    return { stopped: true };
  }
  if (event.place === 'assembly') {
    const lift = Number(cadflow.settings.get('globex.limits.lift'));
    if (!lift) return next();
    const changes = event.changes.map((change) =>
      change.insert && !change.insert.onto
        ? { insert: { ...change.insert, at: (change.insert.at ?? [0, 0, 0]).map((v, i) => (i === 2 ? v + lift : v)) } }
        : change,
    );
    cadflow.log(`Lifted the parts ${event.package} inserts by ${lift} mm.`);
    return next({ ...event, changes });
  }
  const depth = cadflow.settings.get('globex.limits.depth');
  if (!depth) return next();
  const changes = event.changes.map((change) =>
    change.add && change.add.type === 'extrude' ? { add: { ...change.add, parameters: { ...change.add.parameters, depth } } } : change,
  );
  cadflow.log(`Set the depth of the extrudes ${event.package} adds to ${depth}.`);
  return next({ ...event, changes });
});
