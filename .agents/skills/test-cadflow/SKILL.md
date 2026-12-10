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

A test profile that has gone signed out is signed in again by `node packages/testing/src/onshape-sign-in.ts <profile>`, with the stored test account. Never ask the person for their Onshape email or password. If the helper reports that Onshape refused it, stop and tell the person.

## Take pictures and look at them

Run `npx cadflow screenshot --out <file>.png`, then open the file with your image reading tool and check it shows what the change should show. A picture you have not looked at is not evidence. The picture is of the tab on screen; switch to a tab first to picture it. Add `--window` to picture the shell, the palette and the keys and settings screens too. The system's window buttons are not in it.

## Close it

Run `npx cadflow quit`. It closes the app by its window, the way a person would. Never kill the process: the session would be lost.

## Scenarios

To keep a check, write a scenario in `packages/testing/scenarios/` with `launchApp()` from `packages/testing/src/launcher.ts`, and run it with `npm run scenario -- <name>`. A scenario waits on answers and events, never on sleeps.
