# Use the toolkit

The toolkit is how a package reads and changes the model and controls the 3D view. It is the `document`, `documents`, `partStudio`, `assembly`, `variableStudio`, `drawing`, `view`, `selection` and `onshape` parts of `cadflow`. Each function works through Onshape's own page, so it needs no API key, and none hands your code a raw Onshape object. The [reference](../reference.md#page-code) lists every function, with the places it works in, what it answers and the errors it throws.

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

To make one of Onshape's own features without a dialog, geometry and all, add it as one step of [changing the model](08_changing-the-model.md): a command's `feature` is the `type` an `add` takes, as in `cadflow.partStudio.change([{ add: { type: 'extrude', parameters: { entities: [{ sketchRegions: sketchId }], depth: '25 mm' } } }])`.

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
