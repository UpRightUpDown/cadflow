// Acme dialogs, an example package. Extrude by the set depth opens Onshape's own Extrude dialog
// with the depth from its setting already in it, for the person to pick what to extrude and press
// OK. The other commands run, commit and close Onshape's commands by id, for an outside program.
// A command that fails answers its error's code and message, so the scenario can check them.

const failure = (error) => ({ code: error.code, message: error.message });
const guarded = (fn) => async (args) => {
  try {
    return await fn(args);
  } catch (error) {
    return failure(error);
  }
};

cadflow.commands.handle('acme.dialogs.extrude', async () => cadflow.onshape.run('extrude', { depth: cadflow.settings.get('acme.dialogs.depth') }));

cadflow.commands.handle('acme.dialogs.list', guarded(async () => (await cadflow.onshape.commands()).map((command) => command.id)));

cadflow.commands.handle('acme.dialogs.run', guarded((args) => cadflow.onshape.run(args.id, args.values)));

cadflow.commands.handle('acme.dialogs.commit', guarded((args) => cadflow.onshape.commit(args.id, args.values)));

cadflow.commands.handle('acme.dialogs.close', () => cadflow.onshape.closeDialog());

cadflow.commands.handle('acme.dialogs.features', async () => (await cadflow.partStudio.features()).map((feature) => ({ id: feature.id, name: feature.name, type: feature.type })));

cadflow.commands.handle('acme.dialogs.remove', (args) => cadflow.partStudio.change([{ delete: args.id }]));
