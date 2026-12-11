// Acme pairs, an example package. Insert a fastened pair puts the part from its setting into the
// Assembly twice and fastens the second on top of the first, 25 mm up, as one step: one Ctrl+Z
// takes all of it back.
// The other commands change the last pair it made in this tab.

let last = null;

const failure = (error) => ({ code: error.code, message: error.message });
const source = () => {
  const [from, part] = cadflow.settings.get('acme.pairs.part').split('/').map((text) => text.trim());
  return { from, part };
};

cadflow.commands.handle('acme.pairs.add', async () => {
  const { refs } = await cadflow.assembly.change([
    { insert: { ...source(), ref: 'base' } },
    { insert: { ...source(), ref: 'top', at: [0, 0, 60] } },
    { mate: { type: 'fastened', between: [{ origin: 'top' }, { origin: 'base' }], ref: 'mate', name: 'Acme pair' } },
    { edit: 'mate', parameters: { mateOffsetEnabled: true, mateOffsetDistanceZ: '25 mm' } },
  ]);
  await cadflow.view.fit();
  last = refs;
  cadflow.log(`Fastened ${refs.top} to ${refs.base} with ${refs.mate}.`);
  return refs;
});

// One part from a tab in a version of another document, by the ids an outside program gives:
// { from: { documentId, versionId, elementId }, part, configuration }.
cadflow.commands.handle('acme.pairs.insert', async (args) => {
  try {
    const { refs } = await cadflow.assembly.change([{ insert: { from: args.from, part: args.part, configuration: args.configuration, ref: 'part' } }]);
    return { id: refs.part, values: (await cadflow.assembly.configuration(refs.part)).values };
  } catch (error) {
    return failure(error);
  }
});

cadflow.commands.handle('acme.pairs.delete', async (args) => {
  await cadflow.assembly.change([{ delete: args.id }]);
  return { deleted: args.id };
});

// The other commands work on the last pair, or on the one an outside program names.
const pair = (args) => {
  const ids = typeof args.base === 'string' ? args : last;
  if (!ids) throw Object.assign(new Error('Insert a pair first.'), { code: 'no-pair' });
  return ids;
};
const instance = async (id) => (await cadflow.assembly.tree()).instances.find((i) => i.id === id);

// A connector 50 mm above the base, and a third part onto it, on top of the pair.
cadflow.commands.handle('acme.pairs.stack', async (args) => {
  const { refs } = await cadflow.assembly.change([
    { connector: { on: pair(args).base, offset: [0, 0, 50], ref: 'connector', name: 'Acme stack' } },
    { insert: { ...source(), ref: 'third', onto: { connector: 'connector' } } },
  ]);
  await cadflow.view.fit();
  return { ...refs, position: (await instance(refs.third)).position };
});

cadflow.commands.handle('acme.pairs.move', async (args) => {
  const to = Array.isArray(args.to) ? args.to : [0, 50, 0];
  await cadflow.assembly.change([{ move: pair(args).base, to }]);
  return { position: (await instance(pair(args).base)).position };
});

cadflow.commands.handle('acme.pairs.fix', async (args) => {
  const { base } = pair(args);
  const fixed = (await instance(base)).fixed;
  await cadflow.assembly.change([fixed ? { unfix: base } : { fix: base }]);
  return { fixed: !fixed };
});

cadflow.commands.handle('acme.pairs.hide', async (args) => {
  const { top } = pair(args);
  const hidden = (await instance(top)).hidden;
  await cadflow.assembly.change([hidden ? { show: top } : { hide: top }]);
  return { hidden: !hidden };
});

cadflow.commands.handle('acme.pairs.hinge', async (args) => {
  await cadflow.assembly.change([{ edit: pair(args).mate, parameters: { mateType: 'REVOLUTE' } }, { rename: pair(args).mate, name: 'Acme hinge' }]);
  return (await cadflow.assembly.tree()).mates.find((mate) => mate.id === pair(args).mate);
});

cadflow.commands.handle('acme.pairs.remove', async (args) => {
  const ids = pair(args);
  const extra = [ids.third, ids.connector].filter((id) => typeof id === 'string');
  await cadflow.assembly.change([{ delete: ids.mate }, ...extra.map((id) => ({ delete: id })), { delete: ids.top }, { delete: ids.base }]);
  last = null;
  return { deleted: [ids.mate, ...extra, ids.top, ids.base] };
});

// A connector on the base, and a mate from the base's own origin to it: Onshape cannot solve a
// mate that holds a part to itself, the call fails with its message, and the connector goes too.
cadflow.commands.handle('acme.pairs.badMate', async (args) => {
  try {
    await cadflow.assembly.change([
      { connector: { on: pair(args).base, offset: [0, 0, 10], ref: 'here' } },
      { mate: { type: 'revolute', between: [{ origin: pair(args).base }, { connector: 'here' }] } },
    ]);
    return { mated: true };
  } catch (error) {
    return failure(error);
  }
});

// Fixed, the base cannot move: Onshape refuses the move, and the fix is taken back with it.
cadflow.commands.handle('acme.pairs.stuckMove', async (args) => {
  try {
    await cadflow.assembly.change([{ fix: pair(args).base }, { move: pair(args).base, to: [0, -80, 0] }]);
    return { moved: true };
  } catch (error) {
    return failure(error);
  }
});

cadflow.commands.handle('acme.pairs.tree', async () => {
  const tree = await cadflow.assembly.tree();
  return [
    ...tree.instances.map((i) => `${i.name} at ${i.position.join(',')}${i.fixed ? ' fixed' : ''}${i.hidden ? ' hidden' : ''}`),
    ...tree.mates.map((m) => `${m.name}: ${m.type}, ${m.state}`),
    ...tree.connectors.map((c) => `${c.name}: ${c.state}`),
  ];
});
