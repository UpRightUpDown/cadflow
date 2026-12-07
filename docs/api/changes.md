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
- Removed: `cadflow.settings.onChange`. Listen for `setting.changed` instead, which comes once for each setting that changed.
