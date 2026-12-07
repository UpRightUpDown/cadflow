# Change and check a package

The loop is: change the code, build it, run the command, read what happened, and look. An agent can do all of it through outside control, with no one at the screen. The examples here use the acme package from [Build your first package](01_first-package.md).

## Before you begin

Start a cadflow of its own for the work, so the loop never touches your own setup. To start it signed in, pass a copy of a signed-in browser profile with `--profile`; never pass the profile your own cadflow uses.

```sh
cadflow launch --user-folder /tmp/acme-run --profile /tmp/acme-profile --url https://cad.onshape.com/documents/<document>/w/<workspace>/e/<tab>
```

Pass the same `--user-folder` to every command below. Copy the built package into `/tmp/acme-run/packages/acme`, in the run's user folder, and turn it on once:

```sh
cadflow --user-folder /tmp/acme-run call packages.turnOn '{"id":"acme"}'
```

Or load your build folder where it is, then install it and turn it on:

```sh
cadflow --user-folder /tmp/acme-run install ./dist
cadflow --user-folder /tmp/acme-run call packages.agree '{"id":"acme"}'
```

## Change the code

Change `page.ts`, build it again and copy `page.js` into the run's `packages/acme` folder. cadflow sees the changed files within a second and starts the package's new code in every Onshape tab, in place: the document stays open and Onshape does not load again. To start it again yourself, as after a change cadflow could not see:

```sh
cadflow --user-folder /tmp/acme-run call packages.reload '{"id":"acme"}'
```

A change to `manifest.json` applies the same way: new commands, keys and settings appear, and ones you removed go.

## Run the command and read the answer

```sh
cadflow --user-folder /tmp/acme-run call commands.run '{"id":"acme.count"}'
```

The answer is what the handler returned. A handler that threw answers its message instead, with the code `failed`.

## Read the log

`cadflow.log` writes to cadflow's log under your package's id, beside cadflow's own lines about your package: when it started in a tab and what failed.

```sh
cadflow --user-folder /tmp/acme-run logs --grep acme
```

Add `--follow` to keep printing new lines as they come.

## Find what broke

If the page code throws as it starts, or the manifest has a mistake, the package stops. `packages.list` gives its state and the problem, with the file and line:

```sh
cadflow --user-folder /tmp/acme-run call packages.list
```

A manifest mistake also names the field, such as `packages/acme/manifest.json, line 7: commands.0.places.0: Invalid option`. Code that fails as it starts gives the line in `page.js`, the built file. Fix it and build again; the package starts again by itself.

## Look at it

Take a picture of the tab on screen, or of another with `--tab <id>`. To see cadflow's shell, such as a notice your package showed, picture the window with `--window`. A notice shows for a few seconds, so take the picture straight after the command, or check the command's answer instead.

```sh
cadflow --user-folder /tmp/acme-run screenshot --out acme.png
cadflow --user-folder /tmp/acme-run screenshot --window --out acme-window.png
```

## Finish

Close the run's cadflow by its windows:

```sh
cadflow --user-folder /tmp/acme-run quit
```

## Not built yet

- Dev mode: loading a package from your own working folder instead of the user folder. Build into the user folder's `packages` folder instead.
- Errors that name your source file, such as `page.ts`, through the source map. Errors name `page.js`.
- A log of each call a package made and how long it took.
- Running code in a package's world from outside, selecting geometry, and calling toolkit functions from outside without a command.
- Hearing events from outside: an outside program cannot subscribe to them yet. Have your package log what it hears, and read the log.
