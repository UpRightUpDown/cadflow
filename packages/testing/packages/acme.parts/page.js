// Acme parts' page code. It has no files of its own: it asks its host for the parts list.
cadflow.commands.handle('acme.parts.show', async () => {
  const list = await cadflow.functions.call('acme.parts.list');
  cadflow.notify(list.map((part) => `${part.name} × ${part.count}`).join(', '));
  return { parts: list };
});
