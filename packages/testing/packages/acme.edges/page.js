// Acme edges' page code, in each Onshape document tab while it is on.

cadflow.commands.handle('acme.edges.selected', async () => ({ edges: (await cadflow.selection.items()).filter((item) => item.kind === 'edge').length }));
