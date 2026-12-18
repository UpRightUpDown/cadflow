// Acme variables, an example package. Drive the first extrude's depth from #width adds a variable
// #width = 40 mm before every feature, points the first extrude's depth at it, then sets it to
// 60 mm, as one step: one Ctrl+Z takes all of it back. Switch the first configured instance to its
// next option does what it says in an Assembly, as one step.

const failure = (error) => ({ code: error.code, message: error.message });

// The Part Studio's variables: its Variable features, read as any feature is. One that measures or
// reads a table has no expression of its own, so it is left out.
async function variables() {
  const found = [];
  for (const { id, type } of await cadflow.partStudio.features()) {
    if (type !== 'assignVariable') continue;
    const { custom, parameters } = await cadflow.partStudio.feature(id);
    if (custom || parameters.mode !== 'ASSIGNED') continue;
    const kind = String(parameters.variableType).toLowerCase();
    found.push({ name: parameters.name, type: kind, expression: parameters[`${kind}Value`], description: parameters.description ?? '', feature: id });
  }
  return found;
}

async function width() {
  const found = (await variables()).find((variable) => variable.name === 'width');
  if (!found) throw Object.assign(new Error('This Part Studio has no #width.'), { code: 'not-found' });
  return found;
}

cadflow.commands.handle('acme.variables.width', async () => {
  const extrude = (await cadflow.partStudio.features()).find((feature) => feature.type === 'extrude');
  if (!extrude) throw Object.assign(new Error('Add an extrude first.'), { code: 'no-extrude' });
  const { refs } = await cadflow.partStudio.change([
    { add: { type: 'assignVariable', ref: 'width', parameters: { name: 'width', lengthValue: '40 mm' } } },
    { move: 'width', after: null },
    { edit: extrude.id, parameters: { depth: '#width' } },
    { edit: 'width', parameters: { lengthValue: '60 mm' } },
  ]);
  cadflow.log(`${extrude.name} now follows #width, set by ${refs.width}.`);
  return { extrude: extrude.id, variable: refs.width, variables: await variables() };
});

// The first extrude stops following #width, taking the depth an outside program gives, and #width
// goes, as one step.
cadflow.commands.handle('acme.variables.unwidth', async (args) => {
  if (typeof args.depth !== 'string') throw Object.assign(new Error('Give the depth to put back, such as "25 mm".'), { code: 'invalid-args' });
  const extrude = (await cadflow.partStudio.features()).find((feature) => feature.type === 'extrude');
  const found = (await variables()).find((variable) => variable.name === 'width');
  if (extrude && found) await cadflow.partStudio.change([{ edit: extrude.id, parameters: { depth: args.depth } }, { delete: found.feature }]);
  return { variables: await variables() };
});

// Sets #width to the expression an outside program gives, or 50 mm.
cadflow.commands.handle('acme.variables.set', async (args) => {
  const expression = typeof args.expression === 'string' ? args.expression : '50 mm';
  try {
    const found = await width();
    await cadflow.partStudio.change([{ edit: found.feature, parameters: { [`${found.type}Value`]: expression } }]);
  } catch (error) {
    return failure(error);
  }
  return { variables: await variables() };
});

// Onshape cannot read this expression, so it refuses the step and cadflow answers with its message.
cadflow.commands.handle('acme.variables.typo', async () => {
  try {
    const found = await width();
    await cadflow.partStudio.change([{ edit: found.feature, parameters: { [`${found.type}Value`]: '60 mm +' } }]);
    return { code: 'none', message: 'Onshape took it.' };
  } catch (error) {
    return failure(error);
  }
});

cadflow.commands.handle('acme.variables.list', async () => {
  const found = await variables();
  const { inputs, values } = await cadflow.partStudio.configuration();
  const features = (await cadflow.partStudio.features()).length;
  cadflow.notify(found.map((v) => `#${v.name} = ${v.expression}`).join(', ') || 'No variables.');
  return { variables: found, inputs, values, features };
});

cadflow.commands.handle('acme.variables.next', async () => {
  for (const instance of (await cadflow.assembly.tree()).instances) {
    const { inputs, values } = await cadflow.assembly.configuration(instance.id);
    const list = inputs.find((input) => input.type === 'list');
    if (!list) continue;
    const at = list.options.findIndex((option) => option.id === values[list.id]);
    const next = list.options[(at + 1) % list.options.length];
    try {
      await cadflow.assembly.change([{ configure: instance.id, values: { [list.id]: next.id } }]);
    } catch (error) {
      return failure(error);
    }
    cadflow.log(`${instance.name}: ${list.name} is now ${next.name}.`);
    return { instance: instance.id, [list.id]: next.id };
  }
  throw Object.assign(new Error('No instance in this Assembly has a configuration.'), { code: 'no-configuration' });
});

cadflow.commands.handle('acme.variables.instances', async () => {
  const instances = [];
  for (const instance of (await cadflow.assembly.tree()).instances)
    instances.push({ name: instance.name, ...(await cadflow.assembly.configuration(instance.id)).values });
  return instances;
});

// Onshape's own undo and redo, so an outside program can take back a step whole and put it back.
cadflow.commands.handle('acme.variables.undo', () => cadflow.onshape.undo());
cadflow.commands.handle('acme.variables.redo', () => cadflow.onshape.redo());
