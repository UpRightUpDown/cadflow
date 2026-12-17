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

For a check in Onshape, start with `npm run live -- --user-folder <empty folder> --url <scratch document>` instead of `npx cadflow launch`. It signs a fresh profile in on the shared test session, so it never waits for another thread's run. It works in the scratch document's Main workspace, which other threads use too, so a live check only looks; a check that changes the document is a scenario, which gets a branch of its own. If it says to run `npm run sign-in`, ask the person to. Never ask for their Onshape email or password.

## Take pictures and look at them

Run `npx cadflow screenshot --out <file>.png`, then open the file with your image reading tool and check it shows what the change should show. A picture you have not looked at is not evidence. The picture is of the tab on screen; switch to a tab first to picture it. Add `--window` to picture the shell, the palette and the keys and settings screens too. The system's window buttons are not in it.

## Hover, keys and focus

Outside control sends no pointer or keys. To check them, write a scenario (below): start the app with `launchApp()`, get the page with `findPage` from `packages/testing/src/devtools.ts`, and send real input with `move`, `press`, `drag`, `key` and `typeText` from `packages/testing/src/input.ts`. A target is a point or a selector, found inside closed shadow roots too. The window stays off screen, as every launch's does. Such a scenario runs from source: an installed cadflow (`CADFLOW_APP`) never opens DevTools.

## Close it

Run `npx cadflow quit`. It closes the app by its window, the way a person would. Never kill the process: the session would be lost.

## Scenarios

To keep a check, write a scenario in `packages/testing/scenarios/` with `launchApp()`, or `launchOnshape()` for one in Onshape, from `packages/testing/src/launcher.ts`, and run it with `npm run scenario -- <name>`. A scenario waits on answers and events, with `poll` from `packages/testing/src/poll.ts` or `logLine` from `packages/testing/src/logs.ts`, never on sleeps. What a test needs the app itself to do differently, such as work against a stand-in for GitHub, goes in `launchApp({ test })`, which reaches the app in its one test-run variable, `CADFLOW_TEST_RUN`; `launchApp({ theme })` pictures the shell light or dark.

Print what proves the scenario's point with `saw('<what it saw>')` from `packages/testing/src/evidence.ts`. Wrap a step that moves in `app.record('<name>', () => ...)` to get a GIF of it.

For a PR's proof, run it with `--prove`. It prints the path of `evidence.md`, whose folder holds the pictures and recordings too. Look at every picture before it goes anywhere. Then put the folder in a secret gist and paste the gist's `evidence.md` under Verification. `gh` makes a gist from text files only, so the pictures go in by git:

```sh
folder=<the evidence folder>; clone=<an empty folder in your scratch folder>
url=$(gh gist create --desc "cadflow scenario evidence" "$folder/evidence.md")
id=${url##*/}; owner=$(gh api user --jq .login)
git clone --quiet "https://gist.github.com/$id.git" "$clone"
cp "$folder"/*.png "$folder"/*.gif "$clone"/ 2>/dev/null
sed -i "s#src=\"#src=\"https://gist.githubusercontent.com/$owner/$id/raw/#g" "$clone/evidence.md"
git -C "$clone" add -A && git -C "$clone" commit --quiet -m "Scenario evidence" && git -C "$clone" push --quiet
echo "$url"
```
