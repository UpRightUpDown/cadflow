# Show an interface

Your package's page code shows its interface with `cadflow.screen`: React, cadflow's own components and Lucide's icons, places to put them, ready-made messages, a pick and input over the 3D view. What you show inside Onshape's page takes Onshape's light or dark theme and the page's zoom, and looks like the rest of cadflow, so two packages' screens read as one product.

Your code gets its own copy of React and the components, apart from every other package's, and each thing you show lives in a closed shadow root that only your code holds.

## Show a panel beside the document

Declare the panel in your manifest, with an id, a title and a place:

```json
{ "panels": [{ "id": "acme.panel", "title": "Acme", "place": "side", "keys": ["Alt+Shift+A"] }] }
```

cadflow then adds two commands: `acme.panel.show`, titled **Show Acme**, and `acme.panel.close`, titled **Close Acme**. Each one is offered only when it can act, so the palette lists whichever applies, and an outside program sees in `commands.list` whether the panel is open. `keys` suggests keys for the show command.

Your page code says what the panel draws with `screen.panel`. Build it with `React.createElement`, here called `h`; your package needs no build step for it. This panel has a count and a button:

```ts
const { React, ui, Icon } = cadflow.screen;
const h = React.createElement;

function Counter() {
  const [count, setCount] = React.useState(0);
  return h(
    'div',
    { className: 'flex items-center gap-2' },
    h(ui.Button, { onClick: () => setCount(count + 1) }, h(Icon, { name: 'plus' }), 'Add one'),
    h('span', { className: 'tabular-nums' }, `${count} added`),
  );
}

const panel = cadflow.screen.panel('acme.panel', () => h(Counter), { onClose: () => cadflow.log('Acme closed.') });
```

cadflow draws the panel's title and close button. The document makes room for the panel, and panels from several packages stack in one column. A `float` panel sits over a corner of the 3D view instead, the one its manifest's `corner` names. The person moves a float panel by its title and sizes it from its lower right corner, or with the arrow keys on its title and Shift with them to size it. It stays where they put it until they run Put panels back.

The close button and the close command take the panel away the same way, and both call `onClose`. Your own code can use the panel too: `panel.show()`, `panel.close()`, `panel.render()` to draw it again, and `panel.shown`. Everything you show goes when your package is turned off.

`screen.show` takes no `side` or `float`: a panel needs its manifest entry so that its commands can show and close it.

## Label a point in the model

A `point` label stays on a point in the model as the person turns and zooms the view. Points are millimetres in the Part Studio's coordinates:

```ts
const label = cadflow.screen.show({ place: 'point', at: [0, 0, 0] }, 'Origin');
label.move([0, 0, 25]);
label.close();
```

A `pointer` label follows the pointer over the view instead.

## Ask the person to pick

`screen.pick` asks for a face, an edge or a vertex. The prompt shows at the top of the view, a label by the pointer says what a click would pick, and the answer is the item, typed, with `at`, the point clicked. A `filter` allows only the items it answers true for. Esc, or moving to another place, ends the pick, and it answers null, as `ask` does:

```ts
cadflow.commands.handle('acme.hole', async () => {
  // A face cadflow could not read fully has no `hole` or radius, so the filter leaves it out.
  const face = await cadflow.screen.pick({ kind: 'face', prompt: 'Pick the inside of a hole', filter: (item) => item.hole === true && item.radius !== undefined });
  if (face === null) return { cancelled: true };
  const across = (face.radius ?? Number.NaN) * 2;
  if (face.at) cadflow.screen.show({ place: 'point', at: face.at }, `${across.toFixed(1)} mm across`);
  return { across };
});
```

## Take the keyboard and pointer

While a command runs, `screen.takeInput` gives your package the keys the person presses, and presses, drags and clicks of the left button over the view. Onshape gets none of them meanwhile; the other buttons still turn and move the view. One package holds input at a time, and Esc always gives it back, which calls your `end`. Look at the `takeInput` reference for an example.

## Messages

Three messages need no screen code: `cadflow.notify` shows a short notice in the shell, `screen.progress` a progress note with a Cancel button, and `screen.ask` a question with up to four choices, which answers null when the person presses Esc:

```ts
const choice = await cadflow.screen.ask('Clear the 3 labels?', ['Clear labels', 'Keep them']);
if (choice === 'Clear labels') cadflow.notify('Cleared.');
```

Name each choice by what it does, as "Clear labels" does, never "OK".

## Add to Onshape's toolbar and menu, and the top row

`screen.toolbar` adds a section of your commands to Onshape's toolbar, each with a Lucide icon in Onshape's look and the command's title as its tooltip. `screen.menu` adds your commands to the 3D view's right-click menu. `screen.topRow` puts a button or readout beside the shell's address bar while the tab is on screen:

```ts
cadflow.screen.toolbar([{ command: 'acme.hole', icon: 'circle-dot' }]);
cadflow.screen.menu([{ command: 'acme.hole' }]);
cadflow.screen.topRow({ text: '3 holes', icon: 'circle-dot', command: 'acme.panel.show' });
```

A panel's show and close commands count as your commands here. Each click runs the command as a click in cadflow's own screens does, so it goes through the `command.running` chain.

## Add to Onshape's dialogs

`screen.dialogRow` puts a row of yours in Onshape's feature dialogs, such as Extrude, a sketch or a mate. It goes after the row you name, draws with cadflow's components in Onshape's theme, and goes with its dialog. Onshape keeps nothing of yours in its feature, so keep what the person chooses yourself, by the feature's id. This adds a supplier after Extrude's Depth:

```ts
const { React, ui } = cadflow.screen;
const h = React.createElement;
const suppliers = new Map();
const row = cadflow.screen.dialogRow({ feature: 'extrude', after: 'depth' }, (dialog) =>
  h('label', { className: 'flex items-center justify-between gap-2 text-xs' }, 'Supplier',
    h(ui.NativeSelect, {
      value: suppliers.get(dialog.featureId) ?? 'Misumi',
      onChange: (event) => {
        suppliers.set(dialog.featureId, event.target.value);
        row.render();
      },
    }, h('option', { value: 'Misumi' }, 'Misumi'), h('option', { value: 'McMaster' }, 'McMaster'))),
);
```

`screen.css` restyles Onshape's own dialogs and controls with a stylesheet of yours, in place of the one you gave before. Empty text takes it away, and it goes when your package is turned off. Name a dialog's parts with cadflow's names, `:--dialog(extrude)`, `:--dialog-title`, `:--row(depth)` and `:--label`, and cadflow puts them as Onshape names them:

```ts
cadflow.screen.css(':--dialog(extrude) :--row(depth) :--label { font-weight: 600; }');
```

cadflow checks each feature dialog that opens. If one is not as it expects, your rows and any stylesheet that uses cadflow's names go, `dialog.opened` stops, and the person is told once that part of cadflow is off; Onshape's dialog works as before.

Your code shares Onshape's page, so it can also change a dialog itself, after `dialog.opened` tells you one opened, and your stylesheet can name anything else in Onshape's page. Those names are Onshape's: cadflow does not check them, and Onshape changes them without notice. A selector that no longer matches does nothing, and one that matches something else changes that instead. Keep each rule narrow, look for what you change before you change it, and never hide what the person needs to work, such as a dialog's buttons.

## Lay out your interface

The components come styled; pick a variant and a size, and do not restyle them. For layout, plain elements take these classes in `className`:

- `flex`, `inline-flex`, `grid`, `grid-cols-2`, `grid-cols-3`, `flex-col`, `flex-row`, `flex-wrap`, `flex-1`, `shrink-0`, `grow`, `hidden`, `block`, `contents`
- `gap-`, `p-`, `px-`, `py-`, `pt-`, `pb-`, `m-`, `mt-` and `mb-`, each followed by `0`, `0.5`, `1`, `1.5`, `2`, `3`, `4`, `6` or `8`, in steps of 4 pixels
- `items-start`, `items-center`, `items-end`, `justify-start`, `justify-center`, `justify-end`, `justify-between`
- `w-full`, `h-full`, `min-w-0`, `truncate`, `border-t`, `border-b`, `border-border`, `rounded-md`
- `text-2xs`, `text-xs`, `text-sm`, `text-md`, `text-lg`, `font-medium`, `font-semibold`, `font-mono`, `tabular-nums`, `text-muted-foreground`, `text-destructive`, `text-warning`

For a drag inside your own content, plain elements take `onPointerDown`, `onPointerMove`, `onPointerUp` and `onPointerCancel`. Call `event.currentTarget.setPointerCapture(event.pointerId)` on the press, so the moves still come once the pointer leaves the element.

## Copy to the clipboard

`cadflow.clipboard.writeText` puts text on the system's clipboard, for the person to paste elsewhere. Reading the clipboard is not offered:

```ts
const info = await cadflow.document.info();
await cadflow.clipboard.writeText(`${info.elementName}: ${info.documentId}`);
cadflow.notify('Copied.');
```

## When a component fails

If one of your components throws while it draws, your interface turns off in that tab: everything you showed, your dialog rows, toolbar section, menu entries, top-row item and stylesheet go, and input is given back. The person sees one message naming your package, and your commands and Onshape carry on. The failure, with its place in your source, is in your package's log. Reloading the tab brings your interface back.

## Write JSX

To write JSX instead of `h` calls, build your page code with a bundler that turns JSX into calls to `cadflow.screen.React.createElement`, such as esbuild with `--jsx-factory=cadflow.screen.React.createElement` and `--jsx-fragment=cadflow.screen.React.Fragment`.
