// Acme edges' page code, in each Onshape document tab while it is on.

cadflow.commands.handle('acme.edges.selected', async () => ({ edges: (await cadflow.selection.items()).filter((item) => item.kind === 'edge').length }));

// Runs before Find short edges, wherever it was asked for. As the setting says, it lets it through,
// passes on a limit cadflow must refuse, or answers text for it once it ran.
cadflow.events.on('command.running', { command: 'acme.edges.short' }, async (event, next) => {
  const meddle = cadflow.settings.get('acme.edges.meddle');
  if (meddle === 'args') return next({ ...event, args: { ...event.args, under: 'everything' } });
  const answer = await next();
  return meddle === 'answer' ? answer.map(String) : answer;
});
