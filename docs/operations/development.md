# Set up for development

## Before you begin

You need Node.js 24 or later and Git.

## Run the app

1. Clone the repository and run `npm install`. It also downloads Electron's binary.
2. Run `npm run dev`. The app opens with hot reload for the shell.

To keep the app away from your own sign-in and caches, set `CADFLOW_PROFILE_DIR` to an empty folder before you start it:

```sh
CADFLOW_PROFILE_DIR=/tmp/cadflow-run npm run dev
```

## Check a change

Run `npm run check:changed` before each commit. It lints, typechecks and tests only what your branch changed against `origin/main`. `npm run check` runs everything, as CI does.
