# Change the model

Your package changes the Part Studio on screen with `cadflow.partStudio.change`, and the Assembly on screen with `cadflow.assembly.change`. You give it a list of changes, and cadflow sends them to Onshape as one step: one Ctrl+Z takes the whole step back, and one Ctrl+Y puts it back. Each change goes through Onshape's own page, as its dialogs send it, so others in the document see it live and it is in the document's history as the person's own work.

## Add a sketch and a feature

This command draws a 40 by 20 mm rectangle on the Top plane, dimensions two of its sides, and extrudes it 25 mm:

```ts
cadflow.commands.handle('acme.block', async () => {
  const { refs } = await cadflow.partStudio.change([
    {
      sketch: {
        on: { plane: 'top' },
        ref: 'outline',
        entities: [{ rectangle: 'r', from: [0, 0], to: [40, 20] }],
        constraints: [
          { length: 'r.bottom', value: '40 mm' },
          { length: 'r.left', value: '20 mm' },
        ],
      },
    },
    { add: { type: 'extrude', ref: 'block', name: 'Block', parameters: { entities: [{ sketchRegions: 'outline' }], depth: '25 mm' } } },
  ]);
  return refs;
});
```

In Onshape's undo list, each change a step makes ends with your package's name in brackets, such as `Insert feature : Sketch (Acme)`, so the person can see what your package did. Onshape names a few in its own words: a new or unpacked folder of instances, a configuration option added or deleted, and a configuration input renamed or deleted.

A `ref` names a feature the step adds, so a later change in the same step can point at it. The answer gives the id Onshape gave each feature, by its ref, and `added` lists every feature the step added.

A change names what it acts on, such as a feature, folder, part, tab, configuration option, instance or mate, by name, id or ref: a ref from earlier in the same step, Onshape's id for it, or the name Onshape shows, such as `Extrude 1` or `Bolt <1>`. Names are read when the step starts, so name something the step itself made or renamed by its ref. A name that nothing has, or that more than one thing has, throws `not-found` with nothing sent, and the message lists the names there are or the ids of the ones that share it.

## Sketches

A sketch goes `on` a default plane, `{ plane: 'top' }`, `'front'` or `'right'`, or on a planar face, `{ id: '<face id>' }`. Its `entities` are what it draws. Positions are millimetres in the sketch's plane. On a face, the sketch's origin is where the model's origin falls on the face's plane.

Each entity has an id, and its points are named after it:

| Entity | Written as | Names you can constrain |
|---|---|---|
| Line | `{ line: 'a', from: [0, 0], to: [30, 0] }` | `a`, `a.start`, `a.end` |
| Circle | `{ circle: 'c', center: [5, 5], radius: 2.5 }` | `c`, `c.center` |
| Rectangle | `{ rectangle: 'r', from: [0, 0], to: [40, 20] }` | `r.bottom`, `r.right`, `r.top`, `r.left`, and each line's `.start` and `.end` |
| Arc | `{ arc: 'a', center: [0, 0], from: [10, 0], to: [0, 10] }` | `a`, `a.start`, `a.end`, `a.center` |
| Point | `{ point: 'p', at: [5, 5] }` | `p` |
| Ellipse | `{ ellipse: 'e', center: [0, 0], radius: 8, minorRadius: 4, angle: 30 }` | `e`, `e.center` |

A rectangle's four lines are joined at the corners, with two level and two upright. An arc runs counter-clockwise from `from` round to the direction of `to`, unless you add `clockwise: true`. Add `construction: true` to any entity but a rectangle to make it construction geometry.

Splines, slots and text are drawn by Onshape's own sketch tools, as if you drew them with the sketch open. Each tool adds the constraints it adds when you draw with it, and names what it draws itself, so these have no id for your constraints:

| Entity | Written as |
|---|---|
| Spline through points | `{ spline: [[0, 0], [10, 10], [20, 0]] }`, with `closed: true` to close it |
| Slot round a line or arc of the sketch | `{ slot: 'a', width: 6 }` |
| Text from its lower left corner, as wide as its letters | `{ text: 'cadflow', at: [0, -20], height: 10, font: 'OpenSans-Regular.ttf' }` |

A font Onshape does not offer is refused with `invalid-args`, and the message lists the fonts it does.

Constraints hold entities and points: `coincident`, `parallel`, `perpendicular`, `equal`, `concentric` and `tangent` take two names, and `horizontal`, `vertical` and `fix` take one. Dimensions take a `value` with its unit: `length` of a line, `radius` and `diameter` of a circle or arc, and `distance` between two names, at the shortest or only across (`direction: 'horizontal'`) or up (`'vertical'`).

## Features and their parameters

`add` takes Onshape's name for a kind of feature, such as `extrude`, `revolve`, `fillet` or `cPlane`, and the parameters to set, by the ids Onshape's FeatureScript gives them. `cadflow.partStudio.featureTypes()` lists the kinds of feature the Part Studio offers, with each parameter's id and kind. Parameters you leave out keep the defaults Onshape's own dialog starts with. A custom feature from a Feature Studio adds the same way, by its type, once the Part Studio knows it: `featureTypes()` lists those too, each with where it is from, as Onshape's toolbar names it: `FRC tools / V17 / Belt` for a Feature Studio in another document, with its document and version, or the Feature Studio's own name in this one. If it lists the same type from two places, such as two versions, give that `from` as well.

A parameter's value depends on its kind:

| Kind | Value | Example |
|---|---|---|
| A number with a unit | an expression, as text | `depth: '25 mm'`, `angle: '30 deg'`, `depth: '#height * 2'` |
| A choice | the choice's name | `endBound: 'THROUGH_ALL'` |
| A check box | `true` or `false` | `oppositeDirection: true` |
| A selection | a list of geometry | `entities: [{ sketchRegions: 'outline' }]` |
| A list of features | a list of features, by name, id or ref | `instanceFunction: [{ feature: 'boss' }]` |
| A lookup table | its dropdowns' choices by name | `ansiHoleTableEx: { holeType: 'Tapped', size: '#8' }` |
| An array | its items, each with its own parameters | `pointOnEdgeSettings: [{ edge: [{ id: 'JHl' }], pointOnEdgeRadius: '2 mm' }]` |

Geometry is `{ plane: 'top' }`, an item by Onshape's id, `{ id: 'JHK' }`, or every region of a sketch, `{ sketchRegions: '<sketch>' }`. The ids are the ones `selection.changed` gives, or `partStudio.partGeometry` lists for a part you name.

cadflow checks every change against Onshape's description of the feature before it sends anything. A parameter that does not exist, or a value of the wrong kind, fails with `invalid-args`, and the message lists the parameters the feature has. A choice the parameter does not offer fails with `not-found`, and the message lists the choices it takes.

## Change features

`edit` sets parameters of a feature, `rename` gives it a name, `move` puts it after another feature (or first, with `after: null`), `suppress` and `unsuppress` turn it off and on, and `delete` takes it out. This command adds a spacer, then makes it taller and renames it by the name the feature list shows, then deletes it, in three steps:

```ts
cadflow.commands.handle('acme.blockTwice', async () => {
  const { refs } = await cadflow.partStudio.change([
    { sketch: { on: { plane: 'front' }, ref: 'outline', entities: [{ rectangle: 'r', from: [0, 0], to: [10, 10] }] } },
    { add: { type: 'extrude', name: 'Spacer', parameters: { entities: [{ sketchRegions: 'outline' }], depth: '5 mm' } } },
  ]);
  await cadflow.partStudio.change([
    { edit: 'Spacer', parameters: { depth: '15 mm', endBound: 'Blind' } },
    { rename: 'Spacer', name: 'Tall spacer' },
  ]);
  await cadflow.partStudio.change([{ delete: 'Tall spacer' }, { delete: refs.outline }]);
});
```

A choice parameter, such as an extrude's `endBound`, takes the option's id, `'BLIND'`, or the name its dialog shows, `'Blind'`.

A change the model already shows, such as a rename to the name a feature has, sends nothing.

## Variables

`addVariable` adds a Variable feature at the end of the feature list, a length unless you give another `type`. A feature uses a variable only if its Variable feature comes before it, so move a new one first in the same step. `setVariable` sets a variable's expression and `deleteVariable` deletes its Variable feature, each by the variable's name without the `#`. `cadflow.partStudio.variables()` reads them. This command adds a block whose depth follows `#boxDepth`, then makes it deeper by setting the variable:

```ts
cadflow.commands.handle('acme.drivenBlock', async () => {
  const { refs } = await cadflow.partStudio.change([
    { addVariable: { name: 'boxDepth', expression: '10 mm', ref: 'depth' } },
    { move: 'depth', after: null },
    { sketch: { on: { plane: 'top' }, ref: 'outline', entities: [{ rectangle: 'r', from: [0, 0], to: [10, 10] }] } },
    { add: { type: 'extrude', parameters: { entities: [{ sketchRegions: 'outline' }], depth: '#boxDepth' } } },
  ]);
  await cadflow.partStudio.change([{ setVariable: 'boxDepth', expression: '25 mm' }]);
  return refs;
});
```

An expression Onshape cannot read leaves a feature failing, so the step is refused, as the next sections say.

## Build on the face the person picked

`selection.changed` tells your code what the person selects. Keep the face they picked, and sketch on it when the command runs:

```ts
let face = '';
cadflow.events.on('selection.changed', (event) => {
  face = event.ids.length === 1 ? (event.ids[0] ?? '') : '';
});

cadflow.commands.handle('acme.boss', async () => {
  if (!face) {
    cadflow.notify('Select one flat face, then run Add a boss.');
    return null;
  }
  const { refs } = await cadflow.partStudio.change([
    { sketch: { on: { id: face }, ref: 'circle', entities: [{ circle: 'c', center: [0, 0], radius: 5 }], constraints: [{ diameter: 'c', value: '10 mm' }] } },
    { add: { type: 'extrude', parameters: { entities: [{ sketchRegions: 'circle' }], depth: '10 mm', operationType: 'ADD' } } },
  ]);
  return refs;
});
```

A sketch on something that is not a flat face fails with `rejected`, as described next.

## When Onshape refuses a step

If Onshape refuses a change, or the step leaves a feature failing that did not fail before, cadflow takes back everything the step made and `change` throws `rejected` with Onshape's own message, such as "Select face or sketch region to extrude." No dialog is left open and the feature list is as it was. Onshape keeps the taken-back changes in its redo list until the next change. cadflow takes back only what it knows the step made. If the person edited the model while the step ran, it takes back nothing, so it never undoes their work, and `change` throws `failed` saying what is left.

```ts
cadflow.commands.handle('acme.tryExtrude', async () => {
  try {
    await cadflow.partStudio.change([{ add: { type: 'extrude', parameters: { entities: [{ id: 'JZZZZ' }] } } }]);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'rejected') cadflow.notify(error.message);
    else throw error;
  }
});
```

`change` also throws `busy` while the person has a feature or sketch open for editing in Onshape, and `cannot-edit` in a document they can only view. Steps never overlap: a second step waits for the first. The reference lists every error.

## Change an Assembly

`cadflow.assembly.change` changes the Assembly on screen the same way, as one step. This command inserts Part 1 twice and fastens the second to the first:

```ts
cadflow.commands.handle('acme.pair', async () => {
  const { refs } = await cadflow.assembly.change([
    { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'base' } },
    { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'top', at: [0, 0, 60] } },
    { mate: { type: 'fastened', between: [{ origin: 'top' }, { origin: 'base' }], name: 'Pair' } },
  ]);
  return refs;
});
```

`insert` takes a part from a Part Studio of this document, by the tab's name and the part's name, or a whole Assembly of this document, by the tab's name. It goes `at` a point in millimetres, or `onto` a connector: `{ insert: { from: 'Part Studio 1', part: 'Part 1', onto: { connector: 'top' } } }` fastens the new instance's origin to the connector, which takes it there.

A mate joins two connectors: an instance's own origin, `{ origin: '<instance>' }`, a mate connector, `{ connector: '<connector>' }`, or anywhere else Onshape's mate dialog attaches one, such as the centre of a hole's rim, `{ instance: '<instance>', id: '<edge>', at: 'center' }`, or a connector of the part's own, `{ instance: '<instance>', partConnector: '<feature id>' }`, by the id `cadflow.partStudio.features()` gives it in the part's Part Studio. Onshape moves instances to solve a mate, so the fastened mate above brings the second part down onto the first, whatever its `at`. To keep a gap, mate onto a connector placed there, or give the mate an offset. `{ connector: { on: '<instance>', offset: [0, 0, 25], ref: 'top' } }` makes one at an instance's origin, 25 mm up. The kinds of mate are `fastened`, `revolute`, `slider`, `cylindrical`, `pinSlot`, `planar`, `ball` and `parallel`, with `tangent` and `width` mates taking other sides. `edit` sets a mate's or connector's settings in plain words, such as `{ edit: '<mate>', settings: { type: 'revolute', offset: [0, 0, 10] } }`: offsets are millimetres and turns degrees, as `drive` takes them. `cadflow.assembly.mate('<mate>')` reads every setting back.

An instance can `move` `to` a point, keeping how it is turned, and be fixed, unfixed, hidden and shown: `{ fix: '<instance>' }`, `{ unfix }`, `{ hide }`, `{ show }`. An instance of an Assembly cannot be fixed or unfixed, as Onshape offers no fix for one. `delete` takes out an instance, mate or connector: delete a mate and the connectors on an instance before the instance. A move that mates or fixing hold is refused, with Onshape's message. `cadflow.assembly.tree()` reads the instances, mates and connectors at the top of the Assembly, with their names and ids.

`suppress` and `unsuppress` act on an instance, a mate, a group, a pattern or a mirror. `group` makes instances move as one. `pattern` copies instances: `{ pattern: { type: 'linear', seeds: ['<instance>'], direction: { instance: '<instance>', id: '<edge>' }, distance: '30 mm', count: 3 } }`, or `type: 'circular'` round an `axis`, over an `angle`. `mirror` copies instances across the plane of a face: `{ mirror: { seeds: ['<instance>'], plane: { instance: '<instance>', id: '<face>' } } }`. Edge and face ids are the ones `selection.changed` gives. A pattern or mirror is known by the id the step answers, and `cadflow.assembly.tree()` lists them in `patterns`; `delete` and `suppress` take it.

`cadflow.assembly.billOfMaterials()` reads each part in each configuration with its part number, and `cadflow.assembly.setPartNumber(row, number)` sets one, as typing in the Bill of Materials does. A part number is not a step and has no undo: set it back to take it back.

## Read the model between changes

Some steps need to see what their first changes did before they make the rest, such as where an inserted part landed before it is mated. Give `change` a function in place of the list: it sends each part of the step with `step.change`, reads the model with any of the toolkit's reads between them, and all the parts stay one step. One Ctrl+Z takes every part back, and if Onshape refuses a part or your function throws, cadflow takes back every part and `change` throws. Each `step.change` answers what that part added, and a ref an earlier part gave works in a later one. Send each part only once the last one answered, and the next within a minute of it, since the step holds the tab while it runs:

```ts
cadflow.commands.handle('acme.lid', async () => {
  await cadflow.assembly.change(async (step) => {
    const { refs } = await step.change([
      { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'base' } },
      { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'lid', at: [0, 0, 60] } },
    ]);
    const lid = (await cadflow.assembly.tree()).instances.find((instance) => instance.id === refs.lid);
    if (lid && lid.position[2] < 60) throw Object.assign(new Error('The lid did not land on top.'), { code: 'no-room' });
    await step.change([{ mate: { type: 'fastened', between: [{ origin: 'lid' }, { origin: 'base' }] } }]);
  });
});
```

Each part goes through `model.changing` on its own. Inside the function, `change` itself throws `busy`: send those changes with `step.change`. Undo, redo and the other calls that wait their turn in the tab throw `busy` there too. Another package's change waits until the step ends, so a `model.changing` handler that changes the model itself holds up a step in parts until it times out.

While any step runs, cadflow's bars say how far it has got, and the person can stop it with Stop what is running, from the palette, a key or outside control. The step stops before its next change, cadflow takes back what it made, and `change` throws `cancelled`.

## Configurations

`cadflow.partStudio.configuration()` reads the Part Studio's configuration inputs and the value each is set to. In an Assembly, `cadflow.assembly.configuration(instance)` reads the inputs of the tab an instance comes from and the values its configuration sets, and `{ configure: '<instance>', values: { '<input>': <value> } }` sets them, as a change in a step: an option of a list, `true` or `false` for a checkbox, text, or a number with or without its units. A part from a configured Part Studio is inserted in the `configuration` an `insert` names, and in the defaults for inputs it leaves out. This command switches the first instance to the next option of its first list:

```ts
cadflow.commands.handle('acme.nextOption', async () => {
  const [instance] = (await cadflow.assembly.tree()).instances;
  if (!instance) return null;
  const { inputs, values } = await cadflow.assembly.configuration(instance.id);
  const list = inputs.find((input) => input.type === 'list');
  if (!list?.options) return null;
  const at = list.options.findIndex((option) => option.id === values[list.id]);
  const next = list.options[(at + 1) % list.options.length];
  if (!next) return null;
  await cadflow.assembly.change([{ configure: instance.id, values: { [list.id]: next.id } }]);
  return next.id;
});
```

In a Part Studio, `addInput` adds an input: a list with its options, or a checkbox, text or number with its default, `addOption` adds an option, `renameInput` and `deleteInput` rename and delete an input, and `configuration` shows the Part Studio in another option. Each is a change in a step, so one Ctrl+Z takes it back. This command adds a Size input and shows its Large option:

```ts
cadflow.commands.handle('acme.addSize', async () => {
  const { refs } = await cadflow.partStudio.change([
    { addInput: { name: 'Size', options: ['Small', 'Large'], ref: 'size' } },
    { configuration: { size: 'Large' } },
  ]);
  return refs.size;
});
```

In a Variable Studio, `cadflow.variableStudio.variables()` reads its variables and `cadflow.variableStudio.setVariable(name, expression)` sets one, as typing in its table does, with Onshape's own undo entry. `cadflow.variableStudio.addVariable(name, expression, type)` adds one, a length unless you give another type, and `cadflow.variableStudio.deleteVariable(name)` deletes one, each as its table does. `cadflow.document.addVariableStudio()` adds a Variable Studio to the document, and the change `{ useVariableStudio: '<name or id>' }` makes a Part Studio use every variable in it.

## Parts: names, materials and colours

`cadflow.partStudio.parts()` reads the parts of the Part Studio on screen, each with its id, name, material, colour and opacity. A `part` change sets them on one part, and hides or shows it, each as Onshape's own Rename, Assign material, Change part appearance, Hide or Show sends it, and the step's one Ctrl+Z takes them all back. This command adds a block, then names it, gives it a material and paints it red:

```ts
cadflow.commands.handle('acme.bracket', async () => {
  const before = new Set((await cadflow.partStudio.parts()).map((part) => part.id));
  const { refs } = await cadflow.partStudio.change([
    { sketch: { on: { plane: 'right' }, ref: 'outline', entities: [{ rectangle: 'r', from: [100, 0], to: [120, 20] }] } },
    { add: { type: 'extrude', ref: 'block', parameters: { entities: [{ sketchRegions: 'outline' }], depth: '20 mm' } } },
  ]);
  const block = (await cadflow.partStudio.parts()).find((part) => !before.has(part.id));
  if (block) await cadflow.partStudio.change([{ part: block.id, name: 'Bracket', material: { name: 'Aluminum - 6061' }, color: '#ff0000' }]);
  return refs;
});
```

A material is picked as Onshape's material dialog picks one. `{ name }` takes it from Onshape's Material Library by the name the dialog shows, and `{ name, library }` from another library your account has. `{ name, density }` makes one of your own, with the density in kilograms per cubic metre, as the dialog's Custom tab does. `{ from: '<part>' }` copies another part's, keeping the library it came from. A name the library does not have fails with nothing sent, and the message lists names close to it. Each library read is a request Onshape limits per account, so a step reads each library once. When Onshape answers that this account has asked too much, cadflow waits as long as Onshape asks and asks again, a few times at most, and answers `busy` when the tries run out or Onshape asks for a long wait. cadflow neither reads nor sets a part's description. A part's number is set through an Assembly's Bill of Materials. `color` is `#rrggbb`, and `opacity` runs from 0, clear, to 1.

## Folders

A `folder` change puts features that sit together in the feature list into a new folder, and `unpack` takes a folder away and leaves what it held where it was. `move` puts a feature last `into` a folder, or `after` a whole folder, and `rename` renames a folder. `cadflow.partStudio.folders()` reads the folders and what each holds. This command puts every feature in one folder, then unpacks it:

```ts
cadflow.commands.handle('acme.fold', async () => {
  const features = await cadflow.partStudio.features();
  if (features.length === 0) return null;
  const { refs } = await cadflow.partStudio.change([{ folder: { name: 'Everything', holds: features.map((feature) => feature.id), ref: 'all' } }]);
  await cadflow.partStudio.change([{ unpack: refs.all }]);
  return refs;
});
```

An Assembly's instance list has folders too, made, renamed and unpacked the same way with `assembly.change`. There, `move` puts an instance last `into` a folder, or right `after` another instance or folder. `cadflow.assembly.tree()` says which folder each instance is in, and lists the folders. Onshape does not rename an instance, so neither does cadflow.

```ts
cadflow.commands.handle('acme.pairFolder', async () => {
  const { refs } = await cadflow.assembly.change([
    { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'left' } },
    { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'right', at: [60, 0, 0] } },
    { folder: { name: 'Pair', holds: ['left', 'right'], ref: 'pair' } },
  ]);
  await cadflow.assembly.change([{ unpack: refs.pair }]);
  return refs;
});
```

## Change a tab that is not on screen

Give a step the `tab` of a Part Studio or Assembly of the document, by the name its tab shows or its id, and it goes there from whichever tab is on screen. Onshape shows that tab for the step, then goes back to the tab the person was on. Each tab keeps its own undo list, so the step's Ctrl+Z is in its own tab. A feature, sketch or mate dialog open in the Part Studio or Assembly on screen makes the step throw `busy`, since leaving the tab would close it. `model.changing` runs before Onshape shows the tab, so a handler that reads the model reads the tab the person is on. While the step is away, a read by another package sees the tab the step went to. This command remembers the first Part Studio it runs in, and from then on draws a circle there, from whichever tab you are in:

```ts
let home = '';
cadflow.commands.handle('acme.circleAtHome', async () => {
  const info = await cadflow.document.info();
  if (!home && info.place === 'partStudio') home = info.elementId;
  if (!home) return;
  await cadflow.partStudio.change([{ sketch: { on: { plane: 'top' }, entities: [{ circle: 'c', center: [0, 0], radius: 10 }] } }], { tab: home });
});
```

## Change or stop another package's step

Every step goes through the `model.changing` before-event before anything is sent. Its handlers run as a chain, as `command.running`'s do, and get the step's `changes`, the `package` that asked and the `place` it goes to, `partStudio` or `assembly`. A handler can pass on changed `changes`, or stop the step, which then throws `cancelled` naming your package. This handler makes every extrude Initech parts adds 10 mm deep. An add whose `from` names a Feature Studio is a custom feature, which can share a type with one of Onshape's own, so the handler leaves those alone:

```ts
cadflow.events.on('model.changing', { package: 'initech.parts' }, (event, next) => {
  if (event.place !== 'partStudio') return next();
  const changes = event.changes.map((change) => ('add' in change && change.add.type === 'extrude' && !change.add.from ? { add: { ...change.add, parameters: { ...change.add.parameters, depth: '10 mm' } } } : change));
  return next({ ...event, changes });
});
```

The changes you pass on are checked as the package's own were. If they cannot be sent, your handler is skipped and the step goes ahead unchanged. Once your handler has passed the step on, `change` answers what Onshape did, whatever your handler returns.

## Changes for an outside program

While an outside program's call into your package runs, as `functions.call` or `commands.run` from an agent, every change to the model in that tab may be the program's doing. Where the person chose to be asked, each one waits for them after the `model.changing` chain, and a refused one throws `refused` with their reason. Finish your changes before your function answers: what your code goes on doing after it answers counts as your package's own.

## Check it

To see what a step left, read the feature list. From outside, run your command and look at the tab:

```sh
cadflow call commands.run '{"id":"acme.block"}'
cadflow screenshot --out block.png
```
