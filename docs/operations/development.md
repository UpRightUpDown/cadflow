# Set up for development

## Before you begin

You need Node.js 24 or later and Git.

## Run the app

1. Clone the repository and run `npm install`. It also downloads Electron's binary.
2. Run `npm run dev`. The app opens with hot reload for the shell.

A run from source keeps its own profile, `cadflow-dev` in the app data folder, apart from an installed cadflow's. To start on an empty profile instead, set `CADFLOW_PROFILE_DIR` to an empty folder:

```sh
CADFLOW_PROFILE_DIR=/tmp/cadflow-run npm run dev
```

## Drive the app from outside

To start the built app on a user folder and profile of its own, run:

```sh
npm run build
npx cadflow launch --user-folder /tmp/cadflow-run --url https://example.com
```

The command returns once the app answers. An installed cadflow carries the same command line as `cadflow` ([docs/user/command-line.md](../user/command-line.md)). `npx cadflow --help` lists the commands for tabs, screenshots, logs and quitting; pass the same `--user-folder` to each. `npx cadflow screenshot --window --out <file>.png` pictures the shell as well as the page. `npm run scenario` builds the app and runs the scenarios in `packages/testing/scenarios`.

To picture the shell in light or dark whatever your system uses, set `CADFLOW_THEME` to `light` or `dark` before starting the app. An empty user folder starts with the first-run tour over the page; `npx cadflow call commands.run '{"id":"tour.end"}'` ends it.

## Check a change

Run `npm run check:changed` before each commit. It lints, typechecks and tests only what your branch changed against `origin/main`, then runs the checks that look at the whole repo: the api docs, unused code and the size of AGENTS.md. `npm run check` runs everything, as CI does.

After changing the api's types, a doc comment, the manifest's schema, an operation or a guide, run `npm run docs` to make `docs/api/reference.md`, `docs/api/llms.txt` and `packages/api/manifest.schema.json` again. A merge never conflicts on `reference.md` or `llms.txt`: it keeps your branch's copy, so run `npm run docs` after merging `main`.
