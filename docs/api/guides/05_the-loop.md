# Change and check a package

The loop is: change the code, build it, run the command, read what happened, and look. An agent can do all of it through outside control, with no one at the screen. The examples here use the acme package from [Build your first package](01_first-package.md).

## Before you begin

Start a cadflow of its own for the work, so the loop never touches your own setup. To start it signed in, pass a copy of a signed-in browser profile with `--profile`; never pass the profile your own cadflow uses.

```sh
cadflow launch --user-folder /tmp/acme-run --profile /tmp/acme-profile --url https://cad.onshape.com/documents/<document>/w/<workspace>/e/<tab>
```

Pass the same `--user-folder` to every command below.

## Load your working folder

Dev mode runs the package from your working folder, where you build it:

```sh
cadflow --user-folder /tmp/acme-run dev ./acme --follow
```

This installs the folder where it is and turns it on. Nothing is copied. Run it again later and it starts the package again. With `--follow`, it keeps printing the package's log.

`manifest.json` may name the page code in a folder of its own, such as `"page": "dist/page.js"`. cadflow reads `manifest.json`, the page code and its source map. Changes to anything else in the folder, such as `src` or `node_modules`, are ignored.

## Change the code

Change `page.ts` and build it again. Within a second, cadflow starts the package's new code in every Onshape tab, and only that package and those that need it. The document stays open, and Onshape does not load again. To start it again yourself, as after a change cadflow could not see:

```sh
cadflow --user-folder /tmp/acme-run call packages.reload '{"id":"acme"}'
```

A change to `manifest.json` applies the same way: new commands, bindings and settings appear, and ones you removed go.

## Run the command and read the answer

```sh
cadflow --user-folder /tmp/acme-run call commands.run '{"id":"acme.count"}'
```

The answer is what the handler returned. A handler that threw answers its message instead, with the code `failed`.

## Read the package's log

Each package has a log of its own. It holds each event the package handled, command it ran and function it answered, with how long each took. It also holds each call it made to the toolkit or another package, and each failure:

```sh
cadflow --user-folder /tmp/acme-run call packages.log '{"id":"acme"}'
```

```json
{
  "entries": [
    { "seq": 4, "time": "2026-12-07T10:00:00.120Z", "package": "acme", "kind": "call", "name": "cadflow.partStudio.features", "ms": 31.2 },
    {
      "seq": 5, "time": "2026-12-07T10:00:00.123Z", "package": "acme", "kind": "command", "name": "acme.count", "ms": 34.5,
      "error": { "code": "failed", "message": "Cannot count 3 parts.", "at": "src/count.ts:3:11", "stack": ["src/count.ts:3:11", "src/page.ts:4:49"] },
      "values": { "parts": 3 }
    }
  ],
  "next": 5
}
```

A handler of a before-event counts only its own time, not the time it waited for the rest of the chain. Pass `next` back as `after`, with `"wait": true`, to wait for new entries. The log keeps the latest few hundred entries for each package, until cadflow closes.

`cadflow.log` writes to cadflow's own log, under your package's id, beside cadflow's lines about your package. These say when it started in a tab, when its files changed, and what failed:

```sh
cadflow --user-folder /tmp/acme-run logs --grep acme
```

Add `--follow` to keep printing new lines as they come.

## Find what broke

An error names the place in your own source, such as `src/count.ts:3:11`, when the page code has a source map. cadflow reads the map named by the page code's last `sourceMappingURL` comment: written into the page code, or a file inside the package folder. Without a map, it names the place in the page code.

When something fails, you see one short notice that names the package. The details go to both logs: what failed, where, and the event or arguments it was given.

If the page code throws as it starts, or the manifest has a mistake, the package stops. `packages.list` gives its state and the problem, with the file and line:

```sh
cadflow --user-folder /tmp/acme-run call packages.list
```

A manifest mistake also names the field, such as `packages/acme/manifest.json, line 7: commands.0.places.0: Invalid option`. Fix it and build again; the package starts again by itself.

## Run code in the package's world

To try something without writing a command, run code in the package's world in the tab on screen. It runs as your page code does, with your package's `cadflow`. It is the body of an async function: `await` works, and `return` gives the answer:

```sh
cadflow --user-folder /tmp/acme-run call packages.eval '{"id":"acme","code":"return (await cadflow.partStudio.features()).map((f) => f.name);"}'
```

The answer has `result`, which must turn into JSON. If the code throws, the answer has `error` instead, with the error's `code`, such as a toolkit error's `wrong-place`, or `failed` when it has none, and its `message`. Add `"tab"` with an id from `tabs.list` to run it in another tab. This is how to read the model back after a change: ask the toolkit, through your own package, what is there now.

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

- Selecting geometry from outside.
- Calling toolkit functions from outside without a package. Run them in your package's world instead.
- Hearing events from outside: an outside program cannot subscribe to them yet. Read the package's log instead.
