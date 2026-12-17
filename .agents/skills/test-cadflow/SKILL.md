---
name: test-cadflow
description: Use to see a change working in the real cadflow app, or when asked to run, drive or screenshot it. Starts the built app on a test user folder, drives it through outside control, and takes pictures to look at.
---

# Test cadflow

Drive the real app the way an outside program does. Never use the person's own user folder (`~/.cadflow`) or profile.

## Start it

1. `npm run build`. The command line runs the built app, so build again after every change.
2. Make an empty folder in your scratch or temp folder, then run `npx cadflow launch --user-folder <folder> --url https://example.com`. It returns once the app answers, and the app gets its own profile in the system's temp folder. The window works off screen, so it never covers the person's screen or takes the focus, and pictures still show the real page. Add `--show` only when the person asks to watch (it takes effect on a fresh start, so quit a running one first); scenarios take `CADFLOW_SHOW_WINDOW=1` for the same.

An empty user folder starts with the first-run tour over the page. Unless you are testing it, end it with `npx cadflow call commands.run '{"id":"tour.end"}'`.

Pass the same `--user-folder` to every later command. `--json` prints any answer as JSON. A failed operation exits non-zero and prints its error code.

## Drive it

- `npx cadflow tabs list`, `tabs open <url>`, `tabs switch <id>`, `tabs close <id>`.
- `npx cadflow call <operation> '<json arguments>'` runs any operation by name, such as `commands.run '{"id":"tabs.new"}'` or `shell.show '{"screen":"palette"}'`.
- `npx cadflow logs --grep <text>` reads the app's log; `--follow` keeps reading.

Nothing here may use a signed-in Onshape unless the task names the scratch document. Pages that need no sign-in, such as https://example.com, are always fine.

For a check in Onshape, start with `npm run live -- --user-folder <empty folder> --url <scratch document>` instead of `npx cadflow launch`. It signs a fresh profile in on the shared test session, so it never waits for another thread's run. It works in the scratch document's Main workspace, which other threads use too, so a live check only looks; a check that changes the document is a scenario, which gets a branch of its own. If it says cadflow could not sign the shared session back in, ask the person to run `npm run sign-in`. Never ask for their Onshape email or password.

## Take pictures and look at them

Run `npx cadflow screenshot --out <file>.png`, then open the file with your image reading tool and check it shows what the change should show. A picture you have not looked at is not evidence. The picture is of the tab on screen; switch to a tab first to picture it. Add `--window` to picture the shell, the palette and the keys and settings screens too. The system's window buttons are not in it.

## Hover, keys and focus

Outside control cannot send pointer or key input. To check those, write a stand-alone Electron script in your scratch folder that loads the built renderer, and send input through the DevTools protocol (`webContents.debugger` with `Input.dispatchMouseEvent`, `Input.dispatchKeyEvent` and `Emulation.setFocusEmulationEnabled`).

Its window stays off screen, as the app's does, unless the person asks to watch: create it with `show: false`, `skipTaskbar: true`, `focusable: false` and a `title` that names the check, move it to the left of every screen with `setBounds`, then call `showInactive()`. Add the `disable-features=CalculateNativeWinOcclusion` switch so it keeps drawing. Give it its own `userData` folder and an `app.exit` after a minute, so a stuck one ends by itself.

## Close it

Run `npx cadflow quit`. It closes the app by its window, the way a person would. Never kill the process: the session would be lost.

## Scenarios

To keep a check, write a scenario in `packages/testing/scenarios/` with `launchApp()`, or `launchOnshape()` for one in Onshape, from `packages/testing/src/launcher.ts`, and run it with `npm run scenario -- <name>`. A scenario waits on answers and events, never on sleeps. What a test needs the app itself to do differently, such as answer a file dialog, goes in `launchApp({ test })`, which reaches the app in its one test-run variable, `CADFLOW_TEST_RUN`; `launchApp({ theme })` pictures the shell light or dark.

For a PR's proof, run it with `--prove --gist`: it prints a gist whose `evidence.md`, with the pictures, recordings and checks, pastes under Verification. Look at every picture in it before it goes in the PR. Wrap a step that moves in `app.record('<name>', () => ...)` to get a GIF of it.
