// Acme dialogs, an example package. Its commands run and close Onshape's commands by id, for an
// outside program.
// A command that fails answers its error's code and message, so the scenario can check them.

const failure = (error) => ({ code: error.code, message: error.message });
const guarded = (fn) => async (args) => {
  try {
    return await fn(args);
  } catch (error) {
    return failure(error);
  }
};

cadflow.commands.handle(
  'acme.dialogs.list',
  guarded(async () => (await cadflow.onshape.commands()).map((command) => command.id)),
);

cadflow.commands.handle(
  'acme.dialogs.run',
  guarded((args) => cadflow.onshape.run(args.id)),
);

cadflow.commands.handle('acme.dialogs.close', () => cadflow.onshape.closeDialog());

cadflow.commands.handle('acme.dialogs.features', async () =>
  (await cadflow.partStudio.features()).map((feature) => ({ id: feature.id, name: feature.name, type: feature.type })),
);
