// Acme finish, an example package. Make the first part a red aluminum bracket names the part, gives
// it a material and paints it, as one step: one Ctrl+Z takes all three back. The other commands put
// features or instances in a folder and unpack the last folder they made in this tab.

let last = null;

const failure = (error) => ({ code: error.code, message: error.message });

// A block away from the model, so it is a part of its own: its sketch, its extrude and its part.
cadflow.commands.handle('acme.finish.spare', async (args) => {
  const x = typeof args.x === 'number' ? args.x : 200;
  const before = new Set((await cadflow.partStudio.parts()).map((part) => part.id));
  const { refs } = await cadflow.partStudio.change([
    { sketch: { on: { plane: 'right' }, ref: 'sketch', entities: [{ rectangle: 'r', from: [x, 0], to: [x + 20, 20] }] } },
    { add: { type: 'extrude', ref: 'block', parameters: { entities: [{ sketchRegions: 'sketch' }], depth: '20 mm' } } },
  ]);
  const part = (await cadflow.partStudio.parts()).find((p) => !before.has(p.id));
  return { sketch: refs.sketch, block: refs.block, part: part?.id ?? null };
});

// One step: a material for one part, then a copy of it on another.
cadflow.commands.handle('acme.finish.match', async (args) => {
  await cadflow.partStudio.change([
    { part: args.from, material: { name: 'Walnut', density: 640 } },
    { part: args.to, material: { from: args.from } },
  ]);
  return (await cadflow.partStudio.parts()).filter((part) => part.id === args.from || part.id === args.to).map((part) => part.material?.name ?? null);
});

// An outside program can name the part and its new name; otherwise the first part, as Bracket.
cadflow.commands.handle('acme.finish.bracket', async (args) => {
  const parts = await cadflow.partStudio.parts();
  const part = typeof args.part === 'string' ? args.part : parts[0]?.id;
  if (!part) throw Object.assign(new Error('This Part Studio has no parts.'), { code: 'no-part' });
  const name = typeof args.name === 'string' ? args.name : 'Bracket';
  await cadflow.partStudio.change([{ part, name, material: { name: 'Aluminum 6061', density: 2700 }, color: '#ff0000' }]);
  return { part, name };
});

// The features an outside program names, or the last two in the feature list.
cadflow.commands.handle('acme.finish.fold', async (args) => {
  const holds = Array.isArray(args.features) ? args.features : (await cadflow.partStudio.features()).slice(-2).map((feature) => feature.id);
  const name = typeof args.name === 'string' ? args.name : 'Finish';
  const { refs } = await cadflow.partStudio.change([{ folder: { name, holds, ref: 'folder' } }]);
  last = { place: 'partStudio', folder: refs.folder };
  return { folder: refs.folder, holds };
});

cadflow.commands.handle('acme.finish.group', async (args) => {
  const tree = await cadflow.assembly.tree();
  const holds = Array.isArray(args.instances) ? args.instances : tree.instances.filter((instance) => instance.folder === null).map((instance) => instance.id);
  const name = typeof args.name === 'string' ? args.name : 'Group';
  const { refs } = await cadflow.assembly.change([{ folder: { name, holds, ref: 'folder' } }]);
  last = { place: 'assembly', folder: refs.folder };
  return { folder: refs.folder, holds };
});

// Steps on the last folder: rename it and move its last item out, after it; then move that item
// back in, last. In an Assembly, then move its first instance last. Answers what the folder holds after each.
cadflow.commands.handle('acme.finish.shuffle', async (args) => {
  if (!last) throw Object.assign(new Error('Make a folder first.'), { code: 'no-folder' });
  const inAssembly = last.place === 'assembly';
  const change = inAssembly ? cadflow.assembly.change : cadflow.partStudio.change;
  const holds = async () =>
    (inAssembly ? (await cadflow.assembly.tree()).folders : await cadflow.partStudio.folders()).find((folder) => folder.id === last.folder)?.holds ?? [];
  const item = (await holds()).at(-1);
  await change([
    { rename: last.folder, name: typeof args.name === 'string' ? args.name : 'Renamed' },
    { move: item, after: last.folder },
  ]);
  const out = await holds();
  await change([{ move: item, into: last.folder }]);
  const back = await holds();
  // In an Assembly, the first instance moves into the folder it is in, which puts it last.
  if (!inAssembly) return { moved: item, out, back };
  await change([{ move: back[0], into: last.folder }]);
  return { moved: item, out, back, reordered: await holds() };
});

// The folder an outside program names, or the last one made here.
cadflow.commands.handle('acme.finish.unfold', async (args) => {
  const folder = typeof args.folder === 'string' ? args.folder : last?.folder;
  if (!folder) throw Object.assign(new Error('Make a folder first.'), { code: 'no-folder' });
  const place = (await cadflow.document.info()).place;
  const change = place === 'assembly' ? cadflow.assembly.change : cadflow.partStudio.change;
  await change([{ unpack: folder }]);
  last = null;
  return { unpacked: folder };
});

// A material copied from a part that is not there fails with a typed error, and nothing is sent.
cadflow.commands.handle('acme.finish.badMaterial', async () => {
  const [part] = await cadflow.partStudio.parts();
  try {
    await cadflow.partStudio.change([{ part: part?.id ?? 'JID', material: { from: 'JZZZZ' } }]);
    return { set: true };
  } catch (error) {
    return failure(error);
  }
});

cadflow.commands.handle('acme.finish.parts', async () => await cadflow.partStudio.parts());
