# Use the toolkit

The toolkit is how a package reads and changes the model and controls the 3D view. It is the `document`, `partStudio`, `assembly`, `view`, `selection` and `onshape` parts of `cadflow`. Each function works through Onshape's own page, so it needs no API key, and none hands your code a raw Onshape object.

## What the toolkit has

| Function | Does | Works in |
|---|---|---|
| `cadflow.document.info()` | Answers the document, workspace and tab ids, the tab's name, its kind and whether the person can edit | Any Onshape document |
| `cadflow.document.name()` | Answers the document's name | Any Onshape document |
| `cadflow.document.units()` | Answers the workspace's length, angle and mass units | Any Onshape document |
| `cadflow.document.setUnits(units)` | Sets the workspace's length, angle or mass units, as Onshape's Workspace units dialog does | Any Onshape document |
| `cadflow.document.switchWorkspace(id)` | Opens another workspace of the document in this tab | Any Onshape document |
| `cadflow.documents.find(options)` | Answers documents the person can open, newest change first or matching a search, as the Insert dialog lists them | Any Onshape document |
| `cadflow.documents.versions(document)` | Answers a document's versions | Any Onshape document |
| `cadflow.documents.contents(document, version)` | Answers the Part Studios and Assemblies in a version of a document, with each Part Studio's parts | Any Onshape document |
| `cadflow.partStudio.features()` | Answers the Part Studio's features in order, with their names, kinds and states | A Part Studio |
| `cadflow.partStudio.feature(feature)` | Answers one of Onshape's own features with its parameters, by the values a change sets | A Part Studio |
| `cadflow.partStudio.sketch(sketch)` | Answers a sketch's lines, circles, arcs and points where Onshape solved them to, with its constraints and dimensions | A Part Studio |
| `cadflow.partStudio.parts()` | Answers the Part Studio's parts, with each one's name, material, colour and opacity | A Part Studio |
| `cadflow.partStudio.geometry(ids)` | Answers what each face, edge and vertex is by its id: a face's surface, normal or axis and radius, whether a cylinder is a hole and where it starts and stops, an edge's ends or circle, a vertex's point | A Part Studio |
| `cadflow.partStudio.folders()` | Answers the folders of the feature list, in order, with what each holds | A Part Studio |
| `cadflow.partStudio.variables()` | Answers the variables Variable features set, with their types and expressions | A Part Studio |
| `cadflow.partStudio.configuration()` | Answers the Part Studio's configuration inputs and the option each list is set to | A Part Studio |
| `cadflow.partStudio.featureTypes()` | Answers the kinds of feature the Part Studio offers, with each one's parameters | A Part Studio |
| `cadflow.partStudio.measure(ids)` | Measures faces, edges and points, as Onshape's Measure tool does | A Part Studio |
| `cadflow.partStudio.massProperties(parts)` | Answers the mass, volume, area, centroid and inertia of parts together, or of every part | A Part Studio |
| `cadflow.partStudio.change(changes, { tab })` | Adds, edits, renames, moves, suppresses and deletes features, sketches, variables and configuration inputs, as one step | A Part Studio, or any tab with `tab` |
| `cadflow.partStudio.export(options)` | Exports the Part Studio or some of its parts to STL, STEP, Parasolid or IGES, as Onshape's Export dialog does, and answers the file or saves it | A Part Studio |
| `cadflow.assembly.tree()` | Answers the Assembly's instances, mates and mate connectors, with where each instance is | An Assembly |
| `cadflow.assembly.configuration(instance)` | Answers an instance's configuration inputs and the option each list is set to | An Assembly |
| `cadflow.assembly.billOfMaterials()` | Answers the Bill of Materials: each part in each configuration, with its part number | An Assembly |
| `cadflow.assembly.setPartNumber(row, number)` | Sets a part's number in one configuration, as the Bill of Materials does | An Assembly |
| `cadflow.assembly.measure(entities)` | Measures faces, edges and points of instances, as Onshape's Measure tool does | An Assembly |
| `cadflow.assembly.massProperties(instances)` | Answers the mass properties of instances together, or of the whole Assembly | An Assembly |
| `cadflow.assembly.change(changes, { tab })` | Inserts parts and Assemblies, mates, groups, patterns and mirrors, makes mate connectors, moves, fixes, hides, suppresses, configures and deletes, as one step | An Assembly, or any tab with `tab` |
| `cadflow.assembly.export(options)` | Exports the Assembly to STL, STEP, Parasolid or IGES, as Onshape's Export dialog does, and answers the file or saves it | An Assembly |
| `cadflow.document.addVariableStudio()` | Adds a Variable Studio to the document | Any Onshape document |
| `cadflow.document.featureStudios()` | Answers the text of every Feature Studio in the workspace, open or not | Any Onshape document |
| `cadflow.document.import(file, options)` | Imports a CAD file, mesh, image or any other file into the workspace, as Onshape's Import dialog does, and answers the Part Studios and Assemblies it made | Any Onshape document |
| `cadflow.variableStudio.variables()` | Answers the variables of the Variable Studio on screen | A Variable Studio |
| `cadflow.variableStudio.setVariable(name, expression)` | Sets a variable of the Variable Studio on screen, as its table does | A Variable Studio |
| `cadflow.variableStudio.addVariable(name, expression, type?)` | Adds a variable to the Variable Studio on screen, as its table does | A Variable Studio |
| `cadflow.variableStudio.deleteVariable(name)` | Deletes a variable of the Variable Studio on screen, as its table does | A Variable Studio |
| `cadflow.view.turnTo(view)` | Turns the view to a standard view and answers once Onshape shows it | A Part Studio or an Assembly |
| `cadflow.view.fit()` | Zooms the view so the whole model fits | A Part Studio or an Assembly |
| `cadflow.selection.items()` | Answers what is selected, each by its kind: face, edge, vertex, point, part, instance, pattern, feature or folder | A Part Studio or an Assembly |
| `cadflow.selection.pointer()` | Answers what is under the pointer, by its kind, and the point in the model under it | A Part Studio or an Assembly |
| `cadflow.selection.set(ids, { add })` | Selects faces, edges, vertices and parts by id, as clicks would, and answers what is selected | A Part Studio |
| `cadflow.onshape.commands()` | Answers the commands Onshape's tool search offers here, by id and name, or a Drawing's own commands | A Part Studio, an Assembly or a Drawing |
| `cadflow.onshape.run(id, values)` | Runs one of Onshape's commands as its button does, and fills in its dialog | A Part Studio, an Assembly or a Drawing |
| `cadflow.onshape.commit(id, values)` | Makes the feature one of Onshape's feature commands makes, as one step | A Part Studio |
| `cadflow.onshape.closeDialog()` | Closes the dialog open in Onshape without its changes, or cancels a Drawing's open command | A Part Studio, an Assembly or a Drawing |
| `cadflow.onshape.undo()` | Undoes as Ctrl+Z does: the newest entry, or a whole step on top | A Part Studio or an Assembly |
| `cadflow.onshape.redo()` | Redoes as Ctrl+Y does: the newest entry, or a whole step one undo took back | A Part Studio or an Assembly |
| `cadflow.drawing.selection()` | Answers the handles of what is selected in the Drawing | A Drawing |
| `cadflow.drawing.entities()` | Answers what is on the sheet: views, lines, notes, each with its kind and layer | A Drawing |

Reading the model and turning the view never change the model. [Change the model](08_changing-the-model.md) says how a package changes it.

A function that takes a feature, part, tab, instance or mate takes it by the name Onshape shows, such as `Extrude 1` or `Bolt <1>`, or by Onshape's id for it. In a change or a read, a name that nothing has, or that more than one thing has, throws `not-found`, and the message lists the names there are or the ids of the ones that share it. The view's functions also take faces and edges by id, so they read a name nothing has as an id.

## Read the document and the model

Every toolkit function answers a promise. This command names the tab on screen and lists the features that failed:

```ts
cadflow.commands.handle('acme.count', async () => {
  const info = await cadflow.document.info();
  const features = await cadflow.partStudio.features();
  const failed = features.filter((feature) => feature.state === 'error').map((feature) => feature.name);
  cadflow.notify(failed.length === 0 ? `Every feature in ${info.elementName} built.` : `${failed.join(', ')} failed.`);
  return { part: info.elementName, failed };
});
```

A feature's `state` is `ok`, `info`, `warning`, `error` or `suppressed`. The default planes and the origin are not in the list.

## Measure, and read mass properties

`measure` answers what Onshape's Measure tool shows for faces, edges and points, by the ids `selection.changed` and `screen.pick` give: distances with the points they run between, lengths, angles and areas. `massProperties` answers what its Mass properties tool shows. Both are worked out by Onshape's server from the model, in millimetres, kilograms and degrees whatever the document's units. A part with no material has no mass, so `mass` is then null and `withoutMaterial` names it:

```ts
cadflow.commands.handle('acme.weigh', async () => {
  const { mass, withoutMaterial } = await cadflow.partStudio.massProperties();
  cadflow.notify(mass === null ? `Give ${withoutMaterial.length} parts a material first.` : `The parts weigh ${mass} kg.`);
});
```

## Control the view

```ts
cadflow.commands.handle('acme.turn', async () => {
  await cadflow.view.turnTo('front');
  await cadflow.view.fit();
  return { view: 'front' };
});
```

The standard views are `isometric`, `dimetric`, `trimetric`, `top`, `front` and `right`.

## Run Onshape's own commands

`cadflow.onshape.commands()` lists what Onshape's own tool search offers in the tab on screen, each with an `id` that stays the same across reloads, such as `extrude`, `fillet` or `mate:FASTENED`. `run` does what the command's button does. This command opens Onshape's Extrude dialog with a depth already in it, and leaves it open for the person to pick what to extrude:

```ts
cadflow.commands.handle('acme.deepExtrude', async () => {
  await cadflow.onshape.run('extrude', { depth: '25 mm', endBound: 'BLIND' });
});
// A way back: closes whatever dialog is open, without its changes, as its own Cancel does.
cadflow.commands.handle('acme.closeDialog', () => cadflow.onshape.closeDialog());
```

Values go in by parameter id, as text the person could type or `true` and `false` for a check box, and Onshape checks each one. The ids are FeatureScript's; a value for a parameter the dialog does not have throws `invalid-args` with a message that lists the ids it has. If it refuses one, `run` closes the dialog and throws `rejected` with Onshape's message. `run` throws `busy` while another dialog is open, because starting a command would commit it.

`undo` and `redo` send Onshape's own undo and redo, as Ctrl+Z and Ctrl+Y do, so a step a package made goes back, and comes back, whole. Each answers the entries it took back or put back.

`commit` makes the feature without a dialog, as one step of [changing the model](08_changing-the-model.md), so it takes geometry too: `cadflow.onshape.commit('extrude', { entities: [{ sketchRegions: sketchId }], depth: '25 mm' })`.

## Places and errors

Each function works only in its places. Called anywhere else, it throws a `CadflowError` with the code `wrong-place` and a message that names the place, so it never does nothing quietly. Each function's errors are listed in the reference. `CadflowError` is a type, not a class, so test an error's `code` rather than using `instanceof CadflowError`:

```ts
cadflow.commands.handle('acme.count', async () => {
  try {
    return { features: (await cadflow.partStudio.features()).length };
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'wrong-place') cadflow.notify('Open a Part Studio first.');
    else throw error;
  }
});
```

A command that names its places in the manifest runs only there, so its handler seldom meets `wrong-place`.

## When Onshape changes

The toolkit relies on parts of Onshape's page that Onshape can change in a release. Each time a document opens, cadflow checks that every part is there. If one is missing, only the functions that need it turn off. They throw `not-available` with a message naming what is missing, the shell tells the person once, and Onshape and every other function keep working. A fix arrives as an ordinary cadflow update.

To see what the check found in the tab on screen, run:

```sh
cadflow call toolkit.checks
```

It answers the place on screen and each part with whether it was found.
