# The screen

cadflow's screens follow the design standards in the product requirements (U1 to U19). This page holds the choices those standards leave open, and the rules for using the tokens and components.

## The look

- **Scene.** Someone models for hours at a desk, in Onshape's light or dark theme, often with several documents and reference pages open at once. cadflow's own screens sit around Onshape and must not compete with the model.
- **Shape.** A plain browser: a tab strip on top and a toolbar below it with back, forward, reload and the address bar. Quiet like Helium; finished like Zen and Arc, with small motion where it tells you something happened.
- **Colour.** Cool tinted neutrals that sit beside Onshape's own greys, and one blue accent for primary actions, selection and focus. The tab strip is a shade darker than the toolbar, and the tab on screen takes the toolbar's colour, so it reads as joined to the page. Light and dark follow the system.
- **Type.** The system's interface font (Segoe UI, SF Pro) at 13 px, stepping by about 1.15: 11, 12, 13, 15, 17, 20 px. Tab titles are 12 px. The system's monospace font for ids and code only.
- **Signature.** The tab strip is the window's title bar: its empty space moves the window and the system's own window buttons sit at its end.

| Token | Light | Dark | For |
|---|---|---|---|
| `--chrome` | `#e3e6ea` | `#111214` | The tab strip and the window behind it |
| `--toolbar` | `#f7f8fa` | `#1c1e21` | The toolbar and the tab on screen |
| `--background` | `#f7f8fa` | `#1a1c1f` | The keys and settings screens |
| `--surface` | `#ffffff` | `#222428` | Popovers, the palette, a focused address bar |
| `--foreground` | `#1b1f24` | `#e8eaed` | Body text |
| `--muted-foreground` | `#5b6470` | `#9aa1ab` | Secondary text, at least 4.5:1 on the background |
| `--border` | `#dfe3e8` | `#33373d` | Dividers and control edges |
| `--primary` | `#2f6fdf` | `#5b93f0` | The one accent |

The full set is in `packages/ui/src/tokens.css`. Its names follow shadcn/ui, so the components work as they come.

## Rules

- Colours, sizes and spacing come from the tokens. A hex value anywhere else is a bug.
- A screen picks a component's variant and size. It never restyles the component with its own classes.
- Icons are Lucide, at one stroke weight (1.75).
- Controls are 28 px tall by default and never under 20 px. Spacing sits on a 4 px grid.
- Keyboard-started actions are not animated. A tab opened with the mouse grows in and one closed with the mouse shrinks out; the same tab opened or closed by a key appears or goes at once. Other motion runs 150 to 250 ms with `--ease-out`, on `transform` and `opacity` only.
- Nothing repaints while idle. A loading page shows a stop button in place of reload, not a spinner.

## Where things are drawn

A tab's page is drawn over the window's own page, so the shell is two pages: the window's own draws the two rows, and an overlay page above the tabs draws the palette and the keys and settings screens. The overlay is see-through, so the page shows behind the palette, and stays loaded so the palette opens at once.

Hidden, the shell gives the page the whole window on macOS. On Windows and Linux a bare strip stays at the top for the window's buttons, because the system will not remove them and they would cover the top corner of the page, where Onshape keeps its own menu.

## What shows

| Shows by default | Waits one key, menu or setting away |
|---|---|
| The tabs, back, forward, reload and the address bar | The palette (one key, or the menu button) |
| The system's window buttons | The keys and settings screens |
| A quiet "Restart to update" when an update is ready | Hiding the tabs and address bar |
| The first mistake in settings.json or keys.json, with its file and line | Every mistake, on the keys or settings screen |
| A quiet mark while an outside program acts | Logs, ids and timings, which go to outside control only |
| The tour's row under the toolbar, on a new user folder's first start | The tour, again from the palette |
