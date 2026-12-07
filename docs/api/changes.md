# Api changes

Each release lists every change to the package api, and what a package must do about it. The release notes carry the section for their version. Before a release, rename **Unreleased** to the version.

## Unreleased

- New: packages. A package is a folder in the user folder's `packages` folder with a `manifest.json` and page code. Its manifest declares commands, with places and suggested keys, and settings of the types `boolean`, `choice` and `text`.
- New: the `cadflow` object in page code, with `commands.handle`, `settings.get`, `settings.onChange`, `notify` and `log`, and the toolkit functions `document.info`, `partStudio.features`, `view.turnTo` and `view.fit`.
- New: a manifest may name its schema in `$schema`. cadflow ignores the field.
- New: the `docs.read` operation and `cadflow docs` serve the running version's docs, types and manifest schema.
- New: events. `cadflow.events.on` listens for `command.running`, `command.finished`, `tab.closing`, `place.changed`, `document.opened`, `document.closed`, `setting.changed`, `package.changed`, `person.idle`, `person.active`, `selection.changed`, `pointer.moved` and `model.changed`, with an optional filter. Handlers of `command.running` and `tab.closing` run as a chain in the order of the **Packages** screen, and can change or stop what is about to happen.
- New: a command's handler gets its arguments. `commands.run` takes `args`, and answers `stoppedBy` when a package stopped the command. `tabs.close` answers `stoppedBy` when a package kept the tab open.
- New: the `packages.move` operation changes the order packages run in. `packages.list` lists the packages that are on first, in that order.
- New: packages call each other. A manifest declares `functions`, `events` and `needs`. `cadflow.functions.handle` offers a function and `cadflow.functions.call` calls one, of another package or of cadflow's toolkit under the name `cadflow`, with its arguments and answer checked against the manifest. `cadflow.events.emit` sends a package's own events through the same filters and chain as cadflow's.
- New: required packages are turned on first. `packages.turnOn` ends with `needs` when one is missing or broken, and `packages.list` gives the state `waiting` while one is off.
- New: the `functions.call` operation calls a package's function from outside, once the person allows it with `packages.allowOutside` or on the **Packages** screen. `packages.list` gives each package's `functions`, `events`, `needs` and `outside`.
- New: the `packages.docs` operation makes a package's reference and TypeScript types from its manifest. `FunctionMap` and `EventMap` take the types it makes.
- New: `cadflow.partStudio.change` changes the Part Studio on screen with one step: add features and sketches, edit, rename, move, suppress, unsuppress and delete. One Ctrl+Z takes the step back. A refused step is taken back whole and throws `rejected` with Onshape's message. `cadflow.functions.call` offers it as `cadflow.partStudio.change`.
- New: the `model.changing` before-event runs before a step is sent. A handler can change the step's changes or stop it, which throws `cancelled`.
- New: packages come from GitHub releases. A release holds a zip of the built package and `cadflow-package.json`, which names the archive and its SHA-512; `cadflow pack` writes both. The operations `packages.install`, `packages.agree`, `packages.decline`, `packages.remove`, `packages.search`, `packages.checkUpdates` and `packages.chooseFolder` get, update and remove packages, and `cadflow install` asks for one. `packages.list` answers the installs that wait for the person in `installs`, and gives each package its `source` and any `update` that waits.
- New: a setting may name its old id in `was`. cadflow moves the person's value to the new id once, if it fits.
- New: dev mode. `cadflow dev <folder>` installs a working folder where it is and turns it on. A folder loaded in place is read again when its manifest, page code or source map changes, and nothing else in it.
- New: an error names the place in your source through the page code's source map, in `packages.list`, the log and the package's log.
- New: the `packages.log` operation reads a package's log: each event it handled, command it ran and function it answered, how long each took, each call it made and each failure, with the event or arguments it was handling.
- New: the `packages.eval` operation runs code in a package's world in a tab and answers what it returns.
- Changed: a package's command that fails shows one notice naming the package, whether it ran from a key, the palette or outside control. So does a function that throws an error its manifest does not list.
- New: host code. A manifest names it in `host`, and what it may reach in `asks`: its own `data` folder, hosts on the `network` and `programs`. It runs in the package's host, a process of its own, and gets `cadflow.files`, `cadflow.net.fetch` and `cadflow.programs.run`, which throw `not-available` in page code. A function with `"host": true` runs there, and a command in the new `app` place runs there with no document open. A call to the host fails with `host-stopped` when the host stops, and with `host-off` once cadflow left it off.
- New: the `folder` setting type, chosen in a dialog with the `settings.chooseFolder` operation. Host code reads the files in the chosen folder, and changes them with `write`. `settings.set` needs full access to set one.
- New: `packages.list` gives the `host` of a package with host code: its state and process id. An update that asks for a new host, data folder, network host, program or folder waits for the person.
- Removed: `cadflow.settings.onChange`. Listen for `setting.changed` instead, which comes once for each setting that changed.
