# Onshape's page

`packages/toolkit` is the only code that names anything inside Onshape's page. This page holds what it relies on and the traps. Everything else known about the page is in the [Onshape internals research notes](https://claude.ai/artifact/WB4Z7H65bjNMWpNAn5Ddka); read them with a Claude Docs connector before adding to the toolkit.

## Where the toolkit runs

The toolkit has to run in the page's own world, where Onshape's objects are, and nothing else of cadflow's does. The tab's preload copies one self-contained function there with Electron's `executeInMainWorld`, so that function can use nothing from outside its own body. What it hands back is reached through Electron's bridge, which copies data across and passes functions as calls. It keeps nothing on `window`, so Onshape's code cannot see it.

## Pieces and the self-test

Each thing the toolkit finds in the page is a piece, with the shape it must have. Each toolkit function names the pieces it needs and the places it works in.

- The self-test looks for every piece the place on screen uses, once per kind of place. It runs only once Onshape has the tab of the document on screen: the document model exists a while before the tab does, and a test in that gap reports false misses.
- A piece that is missing, or not in the shape the toolkit expects, stays off until the page loads again. Only the functions that need it answer `not-available`. The rest keep working.
- A page where Onshape never gets ready still reports what it found once the wait runs out.
- `CADFLOW_TOOLKIT_FAIL=<piece,...>` makes the named pieces miss, as an Onshape release might. The `toolkit-off` scenario uses it.

The pieces today come from `btTs`, Onshape's namespace of readable names, filled once a document loads, and from the canvas's `data-view-shown` attribute. The events come from three of them: `btTs.selectionMgr`'s selection and preselection lists, each with an `eventObservable` that tells of every change, and the active element's `change:microversionId`, which fires on every edit and every undo, by anyone. None of them sends anything to Onshape. The research notes give the needle searches to fall back on if `btTs` goes.

## Traps

- **Messages that wedge an element.** Message `859`, and `544` sent after a `551` with `measureDuringDragCall: null`, were never answered. Every later call to that element then queued for about two minutes, and a reload did not help. Never send them, and put a timeout on every call.
- **Dropped edits look like success.** An edit for an unregistered element, or with no open session, answers cleanly and changes nothing. Read the state back.
- **Views animate.** `animateToStandardView` returns at once and turns the camera over the next half second, and it ignores a name it does not know. `view.turnTo` answers only once the canvas reports the view, and fails if it never does.
- **Signed out, a document still loads.** The whole app starts, then the address changes to `/signin` about a second later. "A document is open" means the address starts with `/documents/` and the document controller exists.
- **Module numbers and export names change every build.** Find code by its text, never by number or export name.
- **Watchers run inside Onshape's code.** A selection or version listener is called while Onshape is still changing things. The toolkit hands what it saw to cadflow on a task of its own, so a slow or failing package never holds Onshape up.
- **The selection manager replaces its lists on a reset.** Keep the accessors, never the lists: the toolkit subscribes again whenever the place changes.
- **Client-only changes do not last.** Colours reset on the next model update, and fades reset across tab switches.
