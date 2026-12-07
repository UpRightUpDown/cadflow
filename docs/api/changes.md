# Api changes

Each release lists every change to the package api, and what a package must do about it. The release notes carry the section for their version. Before a release, rename **Unreleased** to the version.

## Unreleased

- New: packages. A package is a folder in the user folder's `packages` folder with a `manifest.json` and page code. Its manifest declares commands, with places and suggested keys, and settings of the types `boolean`, `choice` and `text`.
- New: the `cadflow` object in page code, with `commands.handle`, `settings.get`, `settings.onChange`, `notify` and `log`, and the toolkit functions `document.info`, `partStudio.features`, `view.turnTo` and `view.fit`.
- New: a manifest may name its schema in `$schema`. cadflow ignores the field.
- New: the `docs.read` operation and `cadflow docs` serve the running version's docs, types and manifest schema.
