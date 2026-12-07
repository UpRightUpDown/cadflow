# Release a package

People get your package from a release on GitHub. cadflow installs the latest release of your repository, checks it, and keeps it up to date by itself. This guide makes a release of the acme package from [Build your first package](01_first-package.md).

## What a release holds

A release holds two files, attached as the release's assets:

- **The archive.** A zip of your built package folder: `manifest.json` at its top, your page code and any data it reads. Keep source, tests and `node_modules` out.
- **`cadflow-package.json`.** It names the archive and gives the archive's SHA-512 in hex:

```json
{
  "archive": "acme-1.1.0.zip",
  "sha512": "<the archive's SHA-512, 128 hex characters>"
}
```

cadflow downloads the archive over HTTPS and refuses it unless it matches that hash. A release with no `cadflow-package.json`, or one that names an archive the release does not have, cannot be installed.

## Make the files

Build your package, then pack the built folder:

```sh
cadflow pack ./dist --out ./release
```

`cadflow pack` checks the manifest and page code as cadflow will, so a release cadflow would refuse is never made. It writes `acme-1.1.0.zip`, named from the manifest's id and version, and `cadflow-package.json`. It leaves out hidden files and `node_modules`. It needs no cadflow running.

## Publish the release

Raise `version` in `manifest.json` for each release. Then make a release with both files, for example with GitHub's command line:

```sh
gh release create v1.1.0 release/acme-1.1.0.zip release/cadflow-package.json
```

cadflow takes the release GitHub marks as latest, so a draft or pre-release is not installed. Each release must be a new archive: cadflow decides that a release is new by its hash, not its version.

Add the topic `cadflow-package` to your repository, in its **About** settings on GitHub, so people find it when they search from cadflow. The repository must be public.

## How people get it

A person pastes your repository's address on the **Packages** screen, finds it by searching, or an outside program runs `cadflow install acme-co/acme`. cadflow shows your package's name, developer, what it adds and what it asks for, and installs it only when the person agrees.

## How updates reach people

cadflow looks for a newer release of every package installed from GitHub when it looks for a new version of itself: on the schedule the person picks in its **Check for updates** setting, and when they run the **Check for updates** command. An outside program can ask with the `packages.checkUpdates` operation.

An update that asks for nothing more than the installed version installs by itself. One that asks for more waits on the **Packages** screen until the person agrees. What a package asks for is what the **Packages** screen lists under **Asks for**, and `reaches` in `packages.list`. Today that is one thing: a package with page code asks to run in Onshape document tabs. So a release that adds page code to a package that had none waits. An install or update finishes whole or changes nothing: if the archive fails its hash, holds a package with another id, or has a mistake in its manifest, the installed version stays exactly as it was.

cadflow follows your repository by GitHub's id for it, so renaming or transferring it is safe: GitHub redirects the old address, and updates carry on. A new repository made at the old address is someone else's, and cadflow takes no update from it.

## Keep people's settings

The person's values live in their `settings.json` under each setting's id. A setting that keeps its id keeps its value through every update. A value that no longer fits the setting, such as a choice you removed, gives way to the default.

To rename a setting, give the new one the old id in `was`, and cadflow moves the person's value across once, if it fits:

```json setting
{
  "id": "acme.side",
  "was": "acme.view",
  "title": "Side to turn to",
  "type": "choice",
  "options": [
    { "value": "isometric", "label": "Isometric" },
    { "value": "top", "label": "Top" }
  ],
  "default": "isometric"
}
```

A setting you drop leaves the person's value in their `settings.json`. When someone removes your package, they choose whether its settings go too.

## Try a release before you publish it

Install the built folder where it is, instead of a release: `cadflow install ./dist`. cadflow loads a folder in place, sees each rebuild within a second, and never updates it.
