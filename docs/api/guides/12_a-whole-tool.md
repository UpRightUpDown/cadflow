# Build a whole tool

Most tools that change a model follow the same three steps. They ask you to pick something, show what they will do, then make the change. This guide builds one such tool from start to finish. **Round a face's edges** asks you to pick a flat face, then rounds every edge of it with one Fillet feature, and one Ctrl+Z takes the Fillet back. The `worked-example` scenario runs this guide's manifest and page code on a real Part Studio, so the code here works as written.

It builds on [Build your first package](01_first-package.md), [Change the model](08_changing-the-model.md) and [Show an interface](11_screen.md).

## The manifest

The package has one command with a key, and one setting for the size of the round:

```json manifest
{
  "id": "acme.round",
  "name": "Acme round",
  "version": "1.0.0",
  "developer": "Acme",
  "description": "Rounds the edges of the face you pick.",
  "page": "page.js",
  "commands": [
    { "id": "acme.round.face", "title": "Round a face's edges", "places": ["partStudio"], "keys": ["Alt+Shift+R"] }
  ],
  "settings": [
    {
      "id": "acme.round.radius",
      "title": "Round radius",
      "description": "How big a round Round a face's edges makes.",
      "type": "choice",
      "options": [
        { "value": "1 mm", "label": "1 mm" },
        { "value": "2 mm", "label": "2 mm" },
        { "value": "5 mm", "label": "5 mm" }
      ],
      "default": "2 mm"
    }
  ]
}
```

A pick works only in a Part Studio, so the command names only that place. A command can be run from the palette, from its key or from outside control, so the tool works the same way from all three.

## The page code

Here is all of `page.js`. The sections after it go through each step.

```ts
// Step 1: ask for a flat face. Esc cancels the pick, and the tool then stops with nothing changed.
async function pickFace() {
  try {
    return await cadflow.screen.pick({ kind: 'face', prompt: 'Pick a flat face to round its edges', filter: (face) => face.surface === 'plane' });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'cancelled') return null;
    throw error;
  }
}

cadflow.commands.handle('acme.round.face', async () => {
  const face = await pickFace();
  if (!face) return { cancelled: true };
  const radius = String(cadflow.settings.get('acme.round.radius'));

  // Step 2, a preview of the round, comes here once packages can draw in the 3D view.

  // Step 3: make the change as one step, which one Ctrl+Z takes back.
  try {
    const { refs } = await cadflow.partStudio.change([
      { add: { type: 'fillet', ref: 'round', name: `Round ${radius}`, parameters: { entities: [{ id: face.id }], radius } } },
    ]);
    cadflow.notify(`Rounded the edges by ${radius}. Ctrl+Z takes it back.`);
    return { fillet: refs.round, radius };
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'rejected') {
      cadflow.notify(`Onshape could not round that face: ${error.message}`);
      return { rejected: error.message };
    }
    throw error;
  }
});
```

## Step 1: ask for the face

`screen.pick` shows its prompt at the top of the 3D view and holds the keyboard and pointer until you answer it. As you move the pointer, a label says what a click would pick. The `filter` accepts only flat faces, so a curved face cannot be picked. The answer is the face, with the id that Onshape gives it.

A pick has two endings. Your click answers the face. Esc, or moving to another place, makes `pick` throw `cancelled`. The tool treats that as an ordinary way out: it changes nothing and its answer says so. Any other error is rethrown, so cadflow names it in a notice and in the package's log.

## Step 2: show the preview

This step is not built yet. Once packages can draw their own geometry in the 3D view, the tool will draw the round before it makes it, and you will press Enter to make it or Esc to leave the model as it was.

## Step 3: make the change

`partStudio.change` sends the Fillet to Onshape as one step. The `ref` names the new feature, and the answer gives the id Onshape gave it. In Onshape's undo list the step ends with the package's name, `(Acme round)`, so you can see which package made it. One Ctrl+Z takes it back, as `cadflow.onshape.undo()` does.

Onshape refuses some rounds, such as one too big for the face. Then cadflow takes back what the step made and `change` throws `rejected` with Onshape's own message, and the tool passes that message on to you. The setting offers a few sizes rather than free text, so the commonest mistake cannot happen.

## Try it

Copy the two files into a working folder, `acme.round`, and run it in dev mode, as [the loop](05_the-loop.md) shows:

```sh
cadflow dev ./acme.round
```

Open a Part Studio with a part in it and press Alt+Shift+R. Click a flat face, and its edges come out rounded. Press Esc instead, and nothing changes. To change the size, run **Open settings** from the palette and set **Round radius**.

From outside control, the command waits for the pick in the tab on screen and then answers:

```sh
cadflow call commands.run '{"id":"acme.round.face"}'
```

```json
{ "result": { "fillet": "FWa7Kq3xYz1_2", "radius": "2 mm" } }
```
