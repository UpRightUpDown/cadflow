// Acme gears, an example package. Gear two wheels together puts a base and two wheels into the
// Assembly, hinges each wheel on the base and gears the hinges, the second turning twice as far,
// as one step. The other commands work on the last gears it made in this tab.

let last = null;

const failure = (error) => ({ code: error.code, message: error.message });
const gears = (args) => {
  const ids = typeof args.first === 'string' ? args : last;
  if (!ids) throw Object.assign(new Error('Gear two wheels first.'), { code: 'no-gears' });
  return ids;
};

cadflow.commands.handle('acme.gears.add', async () => {
  const part = { from: 'Part Studio 1', part: 'Part 1' };
  const { refs } = await cadflow.assembly.change([
    { insert: { ...part, ref: 'base' } },
    { fix: 'base' },
    { insert: { ...part, ref: 'one', at: [0, 0, 60] } },
    { insert: { ...part, ref: 'two', at: [100, 0, 60] } },
    { connector: { on: 'base', offset: [0, 0, 40], ref: 'axleOne' } },
    { connector: { on: 'base', offset: [100, 0, 40], ref: 'axleTwo' } },
    { mate: { type: 'revolute', between: [{ origin: 'one' }, { connector: 'axleOne' }], ref: 'first', name: 'Acme first' } },
    { mate: { type: 'revolute', between: [{ origin: 'two' }, { connector: 'axleTwo' }], ref: 'second', name: 'Acme second' } },
    { relation: { type: 'gear', mates: ['first', 'second'], ratio: 2, ref: 'gear', name: 'Acme gear' } },
  ]);
  await cadflow.view.fit();
  last = refs;
  return refs;
});

cadflow.commands.handle('acme.gears.turn', async (args) => {
  await cadflow.assembly.change([{ drive: gears(args).first, to: { angle: typeof args.angle === 'number' ? args.angle : 90 } }]);
  return { turned: true };
});

cadflow.commands.handle('acme.gears.values', async (args) => ({
  first: await cadflow.assembly.mateValues(gears(args).first),
  second: await cadflow.assembly.mateValues(gears(args).second),
}));

// A third part on a slider on the base, slid 15 mm along it.
cadflow.commands.handle('acme.gears.slide', async (args) => {
  const { refs } = await cadflow.assembly.change([
    { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'carriage', at: [0, 100, 60] } },
    { connector: { on: gears(args).base, offset: [0, 100, 40], ref: 'rail' } },
    { mate: { type: 'slider', between: [{ origin: 'carriage' }, { connector: 'rail' }], ref: 'slide', name: 'Acme slide' } },
  ]);
  await cadflow.assembly.change([{ drive: refs.slide, to: { z: 15 } }]);
  return cadflow.assembly.mateValues(refs.slide);
});

// The hinges hold origins and connectors, not faces: Onshape refuses to replicate from one.
cadflow.commands.handle('acme.gears.copy', async (args) => {
  try {
    await cadflow.assembly.change([{ replicate: { seeds: [gears(args).one], mate: gears(args).first, targets: [gears(args).two] } }]);
    return { copied: true };
  } catch (error) {
    return failure(error);
  }
});

// A revolute mate turns and nothing else: lifting it is refused before anything is sent.
cadflow.commands.handle('acme.gears.lift', async (args) => {
  try {
    await cadflow.assembly.change([{ drive: gears(args).first, to: { z: 10 } }]);
    return { lifted: true };
  } catch (error) {
    return failure(error);
  }
});

cadflow.commands.handle('acme.gears.tree', async () => {
  const tree = await cadflow.assembly.tree();
  return [
    ...tree.mates.map((m) => `${m.name}: ${m.type}, ${m.state}`),
    ...tree.relations.map((r) => `${r.name}: ${r.type} of ${r.mates.length}, ${r.state}`),
  ];
});
