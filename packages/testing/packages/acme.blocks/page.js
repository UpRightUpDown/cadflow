// Acme blocks, an example package. Add a block draws a 40 by 20 mm rectangle on the Top plane, with
// two dimensions, and extrudes it, as one step: one Ctrl+Z takes both back. The other commands
// change the last block it added in this tab.

let last = null;

const failure = (error) => ({ code: error.code, message: error.message });

cadflow.commands.handle('acme.blocks.add', async () => {
  const { refs } = await cadflow.partStudio.change([
    {
      sketch: {
        on: { plane: 'top' },
        ref: 'sketch',
        entities: [{ rectangle: 'outline', from: [0, 0], to: [40, 20] }],
        constraints: [
          { length: 'outline.bottom', value: '40 mm' },
          { length: 'outline.left', value: '20 mm' },
        ],
      },
    },
    { add: { type: 'extrude', ref: 'block', parameters: { entities: [{ sketchRegions: 'sketch' }], depth: cadflow.settings.get('acme.blocks.depth') } } },
  ]);
  last = refs;
  cadflow.log(`Added block ${refs.block} on sketch ${refs.sketch}.`);
  return refs;
});

// The other commands work on the last block, or on the one an outside program names.
const block = (args) => {
  const ids = typeof args.block === 'string' ? { block: args.block, sketch: args.sketch } : last;
  if (!ids) throw Object.assign(new Error('Add a block first.'), { code: 'no-block' });
  return ids;
};

cadflow.commands.handle('acme.blocks.deepen', async (args) => {
  const depth = typeof args.depth === 'string' ? args.depth : '50 mm';
  await cadflow.partStudio.change([{ edit: block(args).block, parameters: { depth } }]);
  return { depth };
});

cadflow.commands.handle('acme.blocks.rename', async (args) => {
  const name = typeof args.name === 'string' ? args.name : 'Acme block';
  await cadflow.partStudio.change([{ rename: block(args).block, name }]);
  return { name };
});

cadflow.commands.handle('acme.blocks.suppress', async (args) => {
  const { block: id } = block(args);
  const features = await cadflow.partStudio.features();
  const suppressed = features.find((feature) => feature.id === id)?.state === 'suppressed';
  await cadflow.partStudio.change([suppressed ? { unsuppress: id } : { suppress: id }]);
  return { suppressed: !suppressed };
});

cadflow.commands.handle('acme.blocks.remove', async (args) => {
  const ids = block(args);
  await cadflow.partStudio.change([{ delete: ids.block }, { delete: ids.sketch }]);
  last = null;
  return { deleted: [ids.block, ids.sketch] };
});

// Onshape rejects an extrude of a face that is not there: the call fails with Onshape's own
// message, and nothing is left behind.
cadflow.commands.handle('acme.blocks.badReference', async () => {
  try {
    await cadflow.partStudio.change([{ add: { type: 'extrude', parameters: { entities: [{ id: 'JZZZZ' }] } } }]);
    return { added: true };
  } catch (error) {
    return failure(error);
  }
});

// The sketch is made, then the extrude fails: the whole step is taken back, sketch and all.
cadflow.commands.handle('acme.blocks.halfBlock', async () => {
  try {
    await cadflow.partStudio.change([
      { sketch: { on: { plane: 'front' }, entities: [{ circle: 'hole', center: [0, 0], radius: 5 }], constraints: [{ diameter: 'hole', value: '10 mm' }] } },
      { add: { type: 'extrude', parameters: { entities: [] } } },
    ]);
    return { added: true };
  } catch (error) {
    return failure(error);
  }
});

// Moved above its sketch, the block cannot build: the rename and the move are both taken back.
cadflow.commands.handle('acme.blocks.misorder', async (args) => {
  try {
    await cadflow.partStudio.change([
      { rename: block(args).block, name: 'Misplaced' },
      { move: block(args).block, after: null },
    ]);
    return { moved: true };
  } catch (error) {
    return failure(error);
  }
});

// A part from a version of a document, which an outside program names by Onshape's ids.
cadflow.commands.handle('acme.blocks.insert', async (args) => {
  try {
    const { refs } = await cadflow.partStudio.change([{ insert: { from: args.from, part: args.part, configuration: args.configuration, ref: 'part' } }]);
    return { id: refs.part };
  } catch (error) {
    return failure(error);
  }
});

cadflow.commands.handle('acme.blocks.delete', async (args) => {
  await cadflow.partStudio.change([{ delete: args.id }]);
  return { deleted: args.id };
});

cadflow.commands.handle('acme.blocks.list', async () => (await cadflow.partStudio.features()).map((feature) => `${feature.name}: ${feature.state}`));
