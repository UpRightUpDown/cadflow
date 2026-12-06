# The screen

cadflow's screens follow the design standards in the product requirements (U1 to U19). This page holds the choices those standards leave open, and the rules for using the tokens and components.

## The look

- **Scene.** Someone models for hours at a desk, in Onshape's light or dark theme. cadflow's own screens sit around Onshape and must not compete with the model.
- **Colour.** Cool tinted neutrals that sit beside Onshape's own greys, and one blue accent for primary actions, selection and focus. Light and dark follow the system.
- **Type.** The system's interface font (Segoe UI, SF Pro) at 13 px, stepping by about 1.15: 11, 12, 13, 15, 17, 20 px. The system's monospace font for ids and code only.
- **Signature.** The tab row sits flush with the window's own title bar, so the shell takes one row and no more.

| Token | Light | Dark | For |
|---|---|---|---|
| `--background` | `#f7f8fa` | `#1a1c1f` | The window behind everything |
| `--surface` | `#ffffff` | `#222428` | Panels, popovers, the palette |
| `--foreground` | `#1b1f24` | `#e8eaed` | Body text |
| `--muted-foreground` | `#5b6470` | `#9aa1ab` | Secondary text, at least 4.5:1 on the background |
| `--border` | `#dfe3e8` | `#33373d` | Dividers and control edges |
| `--primary` | `#2f6fdf` | `#5b93f0` | The one accent |

The full set is in `packages/ui/src/tokens.css`. Its names follow shadcn/ui, so the components work as they come.

## Rules

- Colours, sizes and spacing come from the tokens. A hex value anywhere else is a bug.
- A screen picks a component's variant and size. It never restyles the component with its own classes.
- Icons are Lucide, at one stroke weight.
- Controls are 28 px tall by default and never under 20 px. Spacing sits on a 4 px grid.
- Keyboard-started actions are not animated. Other motion runs 150 to 250 ms with `--ease-out`, on `transform` and `opacity` only.

## What shows

| Shows by default | Waits one key, menu or setting away |
|---|---|
| The tabs and the window controls | The palette (one key) |
| A quiet "Restart to update" when an update is ready | The keys and settings screens |
| A quiet mark while an outside program acts | Logs, ids and timings, which go to outside control only |
