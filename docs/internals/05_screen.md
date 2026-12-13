# The screen

This page holds the standards every cadflow screen meets, the look chosen within them, and the rules for using the tokens and components.

## Standards

- **Familiar first.** Standard controls behave as the system's do. The look lends cadflow a palette, a type scale, a density and at most one signature detail, never a new way to use a button.
- **The model is the content.** The shell stays out of the way and gives Onshape the space. Each screen has one accent colour at most.
- **Every element earns its place.** Detail appears when someone asks for it. A decision offers four choices or fewer.
- **Every screen says** where you are, what is here, where you can go and how to get out.
- **Desktop conventions.** On macOS every command is in the menu bar. Standard shortcuts work, windows use the system's controls and resize freely, right-click menus exist where people expect them, and settings sit under the app menu.
- **Type.** Never below 11 px. Weights are regular, medium and semibold, never light. Numbers in tables and readouts use tabular figures.
- **Colour.** Tokens are named by role, not by hue. Body text meets 4.5:1 contrast, and large text and controls 3:1. Colour never carries meaning alone.
- **Every state is designed.** Each control has default, hover, keyboard focus, pressed, disabled, loading and error states, and a comfortable hit area. Focus is always visible.
- **Respond on press.** Feedback starts on pointer-down, not release, and never waits on a timer.
- **Loading shows the shape of what is coming.** Skeletons, not spinners. Progress is real or not shown.
- **Empty states teach.** An empty screen says what goes there and offers one next action.
- **Interrupt only for what matters.** Status sits next to the thing it describes. A dialog is only for an action that loses work and cannot be undone. Success is confirmed only for large actions; failure is always shown, with what failed and how to recover.
- **Motion has a job.** It shows where something came from or that something changed. Pressed buttons scale to 0.97. Popovers grow from the control that opened them. Input is never locked while something moves. With reduced motion on, movement becomes a short fade and state feedback stays.
- **Labels name the action.** A button says a verb and its object ("Insert bolt", not "OK"). Errors say what failed and what to do next. Words come from the [glossary](00_glossary.md).
- **Never:** gradients or gradient text, glows, purple or cyan on dark, cards inside cards, an icon tile above a heading, a coloured bar down the side of a card, a small capitalised label above a heading, emoji as icons, or a continuously repainting animation. A dropped frame is a bug.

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

- Sizes and spacing come from the tokens.
- Icons are Lucide.
- A screen picks a component's variant and size. It never restyles the component with its own classes.
- A layer raised over the page takes the `raised` class, a warning or error beside its subject is a `Notice`, and a list or page with nothing in it shows an `Empty`.
- Controls are 28 px tall by default and never under 20 px. Spacing sits on a 4 px grid.
- Keyboard-started actions are not animated. A tab opened with the mouse grows in and one closed with the mouse shrinks out; the same tab opened or closed by a key appears or goes at once. Other motion runs 150 to 250 ms with `--ease-out`, on `transform` and `opacity` only: press feedback 100 to 150 ms, overlays up to 300 ms, exits faster than entrances, and no bounce or ease-in.
- Nothing repaints while idle. A loading page shows a stop button in place of reload, not a spinner.

## Checklist

Check a screen against these, in light and dark, before calling it done. They hold cadflow to the bar of Apple's own apps, Linear and T3 Code.

**Motion**

- [ ] A hover background appears at once and fades out over 150 ms. Only the fade out is animated.
- [ ] A pressed control scales to 0.97 on pointer-down, over 100 to 150 ms.
- [ ] An overlay opened with the mouse grows from 0.98 scale and zero opacity, in 150 to 200 ms. One opened by a key appears at once. Exits take at most the entrance's time.
- [ ] Springs and curves never bounce. Nothing waits for an animation to end before taking input.

**States and focus**

- [ ] Every control has its hover, pressed, focus and disabled state; disabled is 40% opacity and takes no pointer.
- [ ] The focus ring is 2 px in `--ring`. It sits outside the control, or inside it (inset) where a parent would clip it, as on tabs and list rows.
- [ ] Closing an overlay returns focus to where it was. Nothing moves focus that the person did not move.
- [ ] Esc closes only the topmost layer: a field's typed text first, then the overlay.
- [ ] The address bar leaves out `https://` and a bare site's slash. Clicking into it shows the full address, selected. Any other scheme always shows.

**Tooltips and keys**

- [ ] A control with an icon and no words has a tooltip with its name. It opens after 600 ms, and the next one opens at once while the pointer moves along a row.
- [ ] A tooltip shows the command's key beside its name, as a key cap, never as "(Ctrl+T)". The palette shows the same key caps.

**Density and type**

- [ ] Controls are 28 px tall, list and menu rows 32 px, key caps 20 px.
- [ ] A heading is semibold and at least one step larger than the rows under it. Body text is regular, labels are medium.
- [ ] Each screen uses at most four sizes, for its title, section headings, rows and notes (key caps have their own size), and two text colours (foreground and muted).

**Colour and elevation**

- [ ] Hover, pressed and hairline colours are the foreground at a low alpha, so they suit any surface below them.
- [ ] In dark, a switch's thumb, a check and a selected row still meet 3:1 against what is around them.

**Scroll and layout**

- [ ] Scrollbars are a thin thumb in the palette's colours, with no arrow buttons, in light and dark.
- [ ] A screen keeps its scrollbar's room whether it scrolls or not, so its title never shifts between screens.

**Empty and loading**

- [ ] An empty view has a semibold title, one line saying what goes here, and one action with its key.
- [ ] Loading shows the shape of what is coming. No spinner sits in the shell.

## Where things are drawn

A tab's page is drawn over the window's own page, so the shell is two pages: the window's own draws the two rows, and an overlay page above the tabs draws the palette, the keys and settings screens and the tour. The overlay is see-through, so the page shows behind the palette, and stays loaded so the palette opens at once.

While a change an outside program asked for waits, the window's own page draws a third row, the approval bar, and the tab's page moves down to make room. Hidden, the shell gives the page the whole window on macOS. On Windows and Linux a bare strip stays at the top for the window's buttons, because the system will not remove them and they would cover the top corner of the page, where Onshape keeps its own menu.

## What shows

| Shows by default | Waits one key, menu or setting away |
|---|---|
| The tabs, back, forward, reload and the address bar | The palette (one key, or the menu button) |
| The system's window buttons | The keys and settings screens |
| A round update button beside the menu when an update is found: download, its progress, restart, or try again | Hiding the tabs and address bar |
| The first mistake in settings.json or keys.json, with its file and line | Every mistake, on the keys or settings screen |
| A quiet mark while an outside program acts | Logs, ids and timings, which go to outside control only |
| A bar under the address bar while a change a program asked for waits: who, where and what, with Refuse, Allow and Always allow here. It shows with the rows hidden too | Every line of the change, up to twenty with a count of the rest, and what each program may do, on the Programs screen |
| The tour, on a new user folder's first start: a welcome, then a card under each control it shows, over a dimmed page | The tour, again from the palette |

## Packages' interfaces

A package's interface sits inside Onshape's page, so it takes Onshape's light or dark theme, not the system's: the page runtime puts Onshape's theme on each host element, and the tokens in a shadow root follow it. The page's zoom reaches it as it reaches Onshape. Everything a package shows is under Onshape's dialogs, so a feature dialog is never covered.

| Place | Where |
|---|---|
| Beside the document | A column at the right, below Onshape's own bars; Onshape's document gives up the room. Panels stack in it |
| Floating | A stack in a corner of the 3D view. A float panel moves by its title and sizes from its lower right corner, or with the arrow keys on its title, and stays where it was put, kept by panel id against the nearest corner, until Put panels back |
| On a point | Centred above the point, with a dot on it, following each frame of the view |
| By the pointer | Below and right of the pointer |
| Prompt and messages | The top and bottom centre of the view |
| The top row | Beside the address bar, drawn by the shell |

A panel is declared in its package's manifest, so cadflow gives it a command to show it and one to close it, which the palette, a key and outside control all run. Its close button and its close command close it the same way. Labels, messages and the prompt come and go with what the package is doing, so they have no commands.

cadflow draws a panel's title and close button, and the frame of every label and message, so two packages' screens look the same. A package lays out its own content with the classes its guide lists; Tailwind builds only those and the components' own, so any other class does nothing.
