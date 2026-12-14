---
title: "Outside control operations"
description: "Every operation the command line, JSON-RPC and MCP run, with its arguments, answer and errors."
editUrl: false
sidebar:
  order: 4
---

<!-- Made by `npm run docs` from the doc comments in packages/api/cadflow.d.ts, the manifest schema in packages/contracts/src/package.ts and the operations in packages/contracts. Edit those, never this file. -->

Every operation runs the same way from the command line (`cadflow call <name> <json>`), over JSON-RPC (the method is the name) and over MCP (the tool is the name). Access is the level a client needs: read, act or full. Besides the errors listed, any call can end with `unknown-operation`, `invalid-args`, `not-allowed` or `internal`. MCP also offers a program with act access each function of the packages the person lets outside programs call, as a tool named by its id, which runs as `functions.call` does.

## `app.quit`

Close cadflow by its windows, the way a person would, through the app.quit command, which a package's chain can stop. Answers before it closes. Access: act.

Arguments: none.

Answers: `{ stoppedBy?: string }`

## `commands.list`

List every command, with its keys and whether it can run now. Access: read.

Arguments: none.

Answers: `{ commands: { id: string; title: string; keys: string[]; available: boolean; package?: string; takes?: string }[] }`

## `commands.run`

Run a command, as its key or the palette would, and answer what it gave back. It runs through its chain first, so a package listening for command.running in the tab on screen can act before it, change its arguments or stop it. The commands that manage packages, such as packages.turnOff, skip the chain, so no package can stop them, and need the access of the operation of the same name. A package's command runs in the tab on screen. Access: act.

Arguments:

- `id`: `string`.
- `args` (optional): `{ [key: string]: JSON }`. Arguments for the command, which a package's command gets as an object. What one of cadflow's own must be given is its takes in commands.list. tabs.close may take a tab's id as id, and closes the tab on screen without one.

Answers: `{ result?: JSON; stoppedBy?: string }`

Errors:

- `command-not-found`: There is no command with that id.
- `not-available`: The command cannot run now, or not in the place on screen.
- `not-allowed`: Only the person can run this command, from a key or the palette.
- `refused`: The person refused a change the command made, or it may only read; what it did before that stays done.
- `failed`: The command ran and failed. The message says why.

## `docs.read`

Read the developer docs of the cadflow that answers, so they match it exactly. llms.txt says where each part of the docs is and links to the rest by path, such as reference/page-code.md or guides/first-package.md; cadflow.d.ts holds the api's types for a package's code; manifest.schema.json is the JSON Schema of a package's manifest.json. Access: read.

Arguments:

- `file` (optional): `string`. Which file to read: llms.txt, a path it links to, cadflow.d.ts or manifest.schema.json. Without it: `"llms.txt"`.

Answers: `{ version: string; file: string; text: string }`

Errors:

- `no-file`: The docs have no file at that path. llms.txt links to every file they have.

## `events.read`

Read what happened in cadflow since it started: tabs opened, closed, switched and navigated, commands finished, documents opened and closed, packages and settings changed, the place, the model and the selection changed, and the person going idle and coming back. Also the events that packages declare, by their ids such as acme.views.turned, from the packages the person lets outside programs call: an after-event once it is sent, a before-event once its handlers let it go ahead, with what they changed. Pass `next` back as `after` with `wait` to follow them. model.changed, selection.changed and packages' events come only while a program reads them. Access: read.

Arguments:

- `after` (optional): `number`. Only events after this seq. Without it, the latest events.
- `names` (optional): `("tab.opened" | "tab.closed" | "tab.switched" | "tab.navigated" | "command.finished" | "document.opened" | "document.closed" | "package.changed" | "setting.changed" | "person.idle" | "person.active" | "place.changed" | "model.changed" | "selection.changed" | string)[]`. Only these events, cadflow's or packages'. Without it, every one.
- `limit` (optional): `number`. Without it: `200`.
- `wait` (optional): `boolean`. If no event matches yet, wait for one, for up to 25 seconds. Without it: `false`.

Answers: `{ events: ({ seq: number; time: string; name: "tab.opened" | "tab.closed" | "tab.switched" | "tab.navigated" | "command.finished" | "document.opened" | "document.closed" | "package.changed" | "setting.changed" | "person.idle" | "person.active" | "place.changed" | "model.changed" | "selection.changed" | string; tab?: number; data: { [key: string]: JSON } })[]; next: number }`

## `functions.call`

Call a package's function, as another package would, or one of the toolkit's by its name in cadflow.d.ts, such as cadflow.document.info, and answer what it gave back: a page function or the toolkit's in the tab on screen, a host function in the package's host, with no tab needed. The person must first allow outside programs to call a package's functions, on the Packages screen; the toolkit's need no allowing. Access: act.

Arguments:

- `id`: `string`. The function's id, such as acme.features.
- `args` (optional): `{ [key: string]: JSON }`. Its arguments, which must fit its manifest.
- `tab` (optional): `number`. The tab you mean, from tabs.list, which must be the tab on screen. Without it, the tab on screen.

Answers: `{ result?: JSON; error?: { code: string; message: string } }`

Errors:

- `package-not-found`: No package in the packages folder offers the function.
- `not-allowed`: The person has not let outside programs call the package's functions.
- `package-off`: The package is off, missing or broken, or has not started in the tab on screen.
- `function-not-found`: The package, or cadflow, offers no function with that id.
- `invalid-args`: The arguments do not fit the function's manifest. The message names the field.
- `no-handler`: The package runs, but its code has not handed cadflow the function.
- `not-available`: No tab is open, the tab you named has no page yet, the tab is not an Onshape document or not ready, or the part of Onshape's page the function needs is off.
- `failed`: The function failed, answered something its manifest does not allow, or did not finish in time.
- `host-stopped`: The package's host stopped before it answered: it stopped by itself, stopped answering, or used too much memory. The next call starts it again.
- `host-off`: The package's host stopped twice, or its code failed as it started, so cadflow left it off until the package changes or is turned off and on.
- `tab-not-found`: No open tab has that id.
- `not-on-screen`: The tab you named is not on screen: switch to it first.

## `keys.add`

Bind keys to a command. The binding is saved to keys.json. A key runs its command as the person, without asking, so it needs full access. Access: full.

Arguments:

- `keys`: `string`. Such as Ctrl+Shift+T, or Ctrl+K Ctrl+S.
- `command`: `string`.
- `inText` (optional): `boolean`. Run it while typing in a text box too.

Answers: `{}`

Errors:

- `not-saved`: keys.json could not be written.
- `not-allowed`: Only the person can bind a key to this command, on the Keys screen.
- `command-not-found`: There is no command with that id.
- `invalid-keys`: cadflow cannot read those keys.

## `keys.change`

Give a binding new keys, in one save. Your own binding keeps whether it runs in text boxes. A key runs its command as the person, without asking, so it needs full access. Access: full.

Arguments:

- `command`: `string`.
- `from`: `string`. The keys it has now.
- `to`: `string`. The new keys.
- `source`: `"cadflow" | "you"`. Which binding: yours, or the one cadflow suggests.
- `row` (optional): `{ entry: number; inText: boolean }`. For one of yours, which one, as keys.list showed it. Refused if keys.json has changed since.

Answers: `{}`

Errors:

- `not-saved`: keys.json could not be written.
- `not-allowed`: Only the person can bind a key to this command, on the Keys screen.
- `invalid-keys`: cadflow cannot read the new keys.
- `binding-not-found`: No binding has those keys and that command.

## `keys.list`

List every binding with its command, keys, place and source, and any mistakes in keys.json. Access: read.

Arguments: none.

Answers: `{ bindings: ({ keys: string; command: string; place: "app"; source: "cadflow" | "you"; inText: boolean; runs: boolean; runsInText: boolean; clashesWith: string[]; entry?: number; package?: string })[]; problems: { file: string; line?: number; message: string; package?: string }[] }`

## `keys.remove`

Take a binding away, the person's own or one cadflow suggested. The person's keys are theirs to keep, so it needs full access. Access: full.

Arguments:

- `keys`: `string`.
- `command`: `string`.
- `source` (optional): `"cadflow" | "you"`. Which binding, when yours and cadflow's have the same keys. Without it, yours.
- `row` (optional): `{ entry: number; inText: boolean }`. For one of yours, which one, as keys.list showed it. Refused if keys.json has changed since.

Answers: `{}`

Errors:

- `not-saved`: keys.json could not be written.
- `binding-not-found`: No binding has those keys and that command.

## `logs.read`

Read the log lines written since cadflow started. Earlier runs' logs stay in the user folder's logs folder. Access: read.

Arguments:

- `after` (optional): `number`. Only lines after this seq. Without it, the latest lines.
- `grep` (optional): `string`. Only lines containing this text, ignoring case.
- `limit` (optional): `number`. Without it: `200`.
- `wait` (optional): `boolean`. If no line matches yet, wait for one, for up to 25 seconds. Without it: `false`.

Answers: `{ lines: ({ seq: number; time: string; level: "info" | "warn" | "error"; source: string; message: string })[]; next: number }`

## `packages.agree`

Install a package that waits for review and turn it on, or apply an update that waits because it asks for more. Installing and turning on are one step: if the package cannot be turned on, nothing is installed and it still waits. The install or update finishes whole or changes nothing. It runs the command of the same name. Access: full.

Arguments:

- `id`: `string`. The waiting package's id.
- `review` (optional): `string`. The review value of what the person saw: the package's review, or its update's. If something else waits now, nothing is installed.

Answers: `{ package: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string } }`

Errors:

- `nothing-waiting`: No install or update of that package waits for review.
- `changed`: What waits is not what was reviewed: another release, or a picked folder that changed since. Review it again.
- `needs`: It cannot be turned on: a package it requires is missing or cannot be used. The message names it. Nothing was installed.
- `invalid`: It cannot be turned on: its manifest has a mistake. Nothing was installed.
- `installed`: A package with that id was installed meanwhile. Remove it first.
- `not-saved`: The packages folder or packages.json could not be written. Nothing changed.
- `other-repository`: An update's address now holds another repository than the one the package was installed from. The update is dropped, and the package's refused says so.
- `no-release`: GitHub has no repository at an update's address. Nothing changed, and the update still waits.
- `github-failed`: GitHub could not be reached, refused the request, or sent something cadflow could not read. The message says which.

## `packages.allowOutside`

Let outside programs call a package's functions and hear its events, or stop them. Only the person can allow it, from the Packages screen or by editing packages.json; an outside program can stop it but not allow it. Saved to packages.json. Access: full.

Arguments:

- `id`: `string`.
- `allowed`: `boolean`.

Answers: `{ package: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string } }`

Errors:

- `package-not-found`: No package in the user folder has that id.
- `not-saved`: packages.json could not be written.
- `not-allowed`: An outside program asked to allow it. Only the person can.

## `packages.checkUpdates`

Look for a newer release of each package installed from GitHub. One that asks for nothing more than the installed version is installed at once, whole or not at all, and keeps the person's settings. One that asks for more waits for packages.agree. cadflow also checks by itself, on the schedule of its own updates. Access: full.

Arguments: none.

Answers: `{ updated: string[]; waiting: string[]; failed: { id: string; message: string }[] }`

## `packages.chooseFolder`

Ask the person to pick a package folder in a dialog, then get it ready to install as packages.install does, on the Packages screen. It runs the packages.addFolder command, so a package listening for command.running hears it. Answers no package when the person cancels. Access: full.

Arguments: none.

Answers: `{ package?: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string }; stoppedBy?: string }`

Errors:

- `bad-address`: The address names no GitHub repository and no folder on this computer.
- `no-release`: GitHub has no release of the repository, or the repository is private and the GitHub CLI is not signed in to an account that can read it.
- `no-archive`: The latest release has no cadflow-package.json, or it does not name an archive attached to the release.
- `hash-mismatch`: The archive does not match the SHA-512 in the release's cadflow-package.json, so cadflow refused it.
- `too-large`: The archive is larger than cadflow takes.
- `github-failed`: GitHub could not be reached, refused the request, or sent something cadflow could not read. The message says which.
- `invalid`: The archive or folder holds no package cadflow can use. The message names the file and line.
- `installed`: A package with that id, or one that starts the same way, is already installed. Remove it first.
- `waiting`: A package with that id already waits for review. Install it or cancel it first.

## `packages.decline`

Drop an install or an update that waits for review. Nothing is installed. A declined update is offered again when the next check finds it. Access: full.

Arguments:

- `id`: `string`.

Answers: `{}`

Errors:

- `nothing-waiting`: No install or update of that package waits for review.

## `packages.dev`

Load a package from a folder on this computer where it is, and run it: a developer's one call after each build, as `cadflow dev` makes. A package loaded from that folder is read again and restarted in every tab, or turned on if it is off. Otherwise it is installed from the folder and turned on at once, with no review, since the program asking holds full access. It runs the packages.reload, packages.turnOn or packages.agree command. Access: full.

Arguments:

- `folder`: `string`. The package folder's full path.

Answers: `{ package: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string }; logAfter: number }`

Errors:

- `bad-address`: The address names no GitHub repository and no folder on this computer.
- `no-release`: GitHub has no release of the repository, or the repository is private and the GitHub CLI is not signed in to an account that can read it.
- `no-archive`: The latest release has no cadflow-package.json, or it does not name an archive attached to the release.
- `hash-mismatch`: The archive does not match the SHA-512 in the release's cadflow-package.json, so cadflow refused it.
- `too-large`: The archive is larger than cadflow takes.
- `github-failed`: GitHub could not be reached, refused the request, or sent something cadflow could not read. The message says which.
- `invalid`: The archive or folder holds no package cadflow can use. The message names the file and line.
- `installed`: A package with that id, or one that starts the same way, is already installed. Remove it first.
- `waiting`: A package with that id already waits for review. Install it or cancel it first.
- `package-not-found`: No package in the user folder has that id.
- `needs`: It cannot be turned on: a package it requires is missing or cannot be used. The message names it.
- `changed`: The folder changed while it was read. Run it again.
- `not-saved`: The packages folder or packages.json could not be written. Nothing changed.

## `packages.docs`

A package's reference, made from its manifest: its functions, events, commands and settings in Markdown, and the TypeScript types of its functions and events. Save the types beside your page code, next to cadflow.d.ts, and calls to its functions are checked. Access: read.

Arguments:

- `id`: `string`.

Answers: `{ markdown: string; types: string }`

Errors:

- `package-not-found`: No package in the user folder has that id.
- `invalid`: The package cannot be used: its manifest has a mistake.

## `packages.eval`

Run code in a package's world in a tab, as its page code runs, and answer what it returns. The code is the body of an async function: it reaches the package's `cadflow`, can await, and answers with `return`, such as `return await cadflow.partStudio.features()`. The answer must turn into JSON. Without a tab, the tab on screen. Access: full.

Arguments:

- `id`: `string`. The package whose world runs the code.
- `code`: `string`.
- `tab` (optional): `number`. The tab's id, from tabs.list.

Answers: `{ result?: JSON; error?: { code: string; message: string } }`

Errors:

- `package-not-found`: No package in the user folder has that id.
- `tab-not-found`: No open tab has that id.
- `package-off`: The package is off, or has not started in the tab.
- `not-available`: No tab is open, or the tab has no page yet or is not an Onshape document.
- `invalid-args`: The code does not parse. The message says where.
- `failed`: Its answer could not be turned into JSON, the package stopped first, or it did not finish within 60 seconds.

## `packages.install`

Get a package ready to install, from a GitHub repository's latest release or from a folder on this computer, and show it on the Packages screen for the person to review. A release's archive is downloaded and checked against the SHA-512 in its cadflow-package.json. Nothing is installed until packages.agree: until then the packages folder and packages.json are unchanged. Access: full.

Arguments:

- `from`: `string`. A GitHub repository, as owner/repo or its address such as https://github.com/acme/notes, or a folder's full path.

Answers: `{ package: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string } }`

Errors:

- `bad-address`: The address names no GitHub repository and no folder on this computer.
- `no-release`: GitHub has no release of the repository, or the repository is private and the GitHub CLI is not signed in to an account that can read it.
- `no-archive`: The latest release has no cadflow-package.json, or it does not name an archive attached to the release.
- `hash-mismatch`: The archive does not match the SHA-512 in the release's cadflow-package.json, so cadflow refused it.
- `too-large`: The archive is larger than cadflow takes.
- `github-failed`: GitHub could not be reached, refused the request, or sent something cadflow could not read. The message says which.
- `invalid`: The archive or folder holds no package cadflow can use. The message names the file and line.
- `installed`: A package with that id, or one that starts the same way, is already installed. Remove it first.
- `waiting`: A package with that id already waits for review. Install it or cancel it first.

## `packages.list`

List the packages in the user folder's packages folder, with what each adds and whether it is on. The ones that are on come first, in the order they run. Access: read.

Arguments: none.

Answers: `{ packages: ({ id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string })[]; installs: ({ id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string })[]; problems: { file: string; line?: number; message: string; package?: string }[] }`

## `packages.log`

Read a package's log since cadflow started: each event it handled, command it ran and function it answered, how long each took, what it called, and what failed, with the place in your source. Kept in memory, the latest few hundred entries per package. Failures also go to cadflow's log. Access: read.

Arguments:

- `id`: `string`.
- `after` (optional): `number`. Only entries after this seq. Without it, the latest entries.
- `limit` (optional): `number`. Without it: `200`.
- `wait` (optional): `boolean`. If no entry is there yet, wait for one, for up to 25 seconds. Without it: `false`.

Answers: `{ entries: ({ seq: number; time: string; package: string; kind: "started" | "event" | "command" | "function" | "call" | "sent" | "screen"; name: string; ms?: number; error?: { code?: string; message: string; at?: string; stack?: string[] }; values?: JSON })[]; next: number }`

Errors:

- `package-not-found`: No package in the user folder has that id.

## `packages.move`

Move a package that is on to another place in the order packages run in, counted from 0. When packages handle the same event, the one earlier in the order runs first. Saved to packages.json, and it applies at once, with no restart. It runs the command of the same name. Access: act.

Arguments:

- `id`: `string`.
- `index`: `number`. Its new place. Past the end means last.

Answers: `{ packages: ({ id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string })[] }`

Errors:

- `package-not-found`: No package in the user folder has that id.
- `not-saved`: packages.json could not be written.
- `not-on`: The package is off: only packages that are on have a place in the order.

## `packages.reload`

Read a package again from its folder and restart its code in every tab, as after a rebuild. It runs the command of the same name. Access: full.

Arguments:

- `id`: `string`.

Answers: `{ package: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string } }`

Errors:

- `package-not-found`: No package in the user folder has that id.

## `packages.remove`

Remove a package: turn it off and delete its folder from the packages folder. A package loaded from a folder the person picked is only forgotten; its folder stays. The person's values for its settings stay in settings.json, ready for when it comes back, unless settings is true. Its secrets are cleared either way. Access: full.

Arguments:

- `id`: `string`.
- `settings` (optional): `boolean`. Also remove the person's values for its settings from settings.json. Without it: `false`.

Answers: `{}`

Errors:

- `package-not-found`: No package in the user folder has that id.
- `not-saved`: The package, its secrets, its settings or packages.json could not be changed. The message says whether the package is still installed, and whether its secrets are cleared.

## `packages.search`

Search GitHub for repositories marked with the cadflow-package topic: public ones, and, for a caller with full access, the private ones the person's GitHub account can read when the GitHub CLI is signed in. Install one with packages.install. Access: read.

Arguments:

- `words` (optional): `string`. Words to search for. Empty lists every package repository. Without it: `""`.

Answers: `{ results: { repo: string; description: string; stars: number; installed: boolean }[] }`

Errors:

- `github-failed`: GitHub could not be reached or refused the search. The message says why, such as its limit on requests.

## `packages.turnOff`

Turn a package off: its commands, bindings and settings go at once, and every tab its code ran in loads again, which is the only way to stop that code. Saved to packages.json. It runs the command of the same name. Access: act.

Arguments:

- `id`: `string`.

Answers: `{ package: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string } }`

Errors:

- `package-not-found`: No package in the user folder has that id.
- `not-saved`: packages.json could not be written.

## `packages.turnOn`

Turn a package on: its code runs in every Onshape tab and its commands, bindings and settings appear. Saved to packages.json. It runs the command of the same name. Access: full.

Arguments:

- `id`: `string`.

Answers: `{ package: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string } }`

Errors:

- `package-not-found`: No package in the user folder has that id.
- `not-saved`: packages.json could not be written.
- `invalid`: The package cannot be used: its manifest has a mistake.
- `needs`: A package it requires is missing or cannot be used. The message names it.

## `programs.approve`

Pair the program waiting to pair, at the access it asked for or lower. Only the person can approve, on the Programs screen. Access: full.

Arguments:

- `access` (optional): `"read" | "act" | "full"`. The access to give it, no more than it asked for. Leave it out to give what it asked for.

Answers: `{ program: { id: string; name: string; access: "read" | "act" | "full"; changes: "read" | "ask" | "allow"; documents: ({ id: string; name: string; changes: "read" | "ask" | "allow" })[]; paired: string; lastActed: string | null } }`

Errors:

- `nothing-waiting`: No program is waiting to pair.
- `not-allowed`: An outside program asked to approve. Only the person can.
- `too-much`: The access is more than the program asked for.
- `not-saved`: programs.json could not be written. Nothing was paired.

## `programs.decline`

Turn away the program waiting to pair. Access: full.

Arguments: none.

Answers: `{}`

Errors:

- `nothing-waiting`: No program is waiting to pair.

## `programs.list`

List the paired programs, and the program waiting to pair if one is. Access: full.

Arguments: none.

Answers: `{ programs: ({ id: string; name: string; access: "read" | "act" | "full"; changes: "read" | "ask" | "allow"; documents: ({ id: string; name: string; changes: "read" | "ask" | "allow" })[]; paired: string; lastActed: string | null })[]; waiting: { name: string; access: "read" | "act" | "full" } | null }`

## `programs.revoke`

Unpair a program: its token stops working at once and its open connections close. Access: full.

Arguments:

- `id`: `string`.

Answers: `{}`

Errors:

- `program-not-found`: No paired program has that id.
- `not-saved`: programs.json could not be written. The program is unpaired until cadflow closes.

## `programs.setChanges`

Choose what a program at act access may do to models: read, ask before each change, or allow. With document, only in that document, and null changes forgets the choice there. Only the person can choose, on the Programs screen or the palette. Access: full.

Arguments:

- `id`: `string`.
- `changes`: `"read" | "ask" | "allow" | null`.
- `document` (optional): `{ id: string; name: string }`.

Answers: `{ program: { id: string; name: string; access: "read" | "act" | "full"; changes: "read" | "ask" | "allow"; documents: ({ id: string; name: string; changes: "read" | "ask" | "allow" })[]; paired: string; lastActed: string | null } }`

Errors:

- `program-not-found`: No paired program has that id.
- `not-allowed`: An outside program asked. Only the person can choose.
- `not-act`: The program does not have act access: one at read access only reads, one at full access changes freely.
- `invalid-args`: null changes needs a document: a program always has a choice of its own.
- `not-saved`: programs.json could not be written. Nothing changed.

## `screen.ask`

Ask the person a question in a tab's Onshape page, with one to four choices as buttons, and answer the one they pressed, or null when they pressed Esc or nobody answered within five minutes. The first choice is the main one. Each choice names its action, such as 'Replace bolts', not 'Yes'. Access: act.

Arguments:

- `question`: `string`.
- `choices`: `string[]`.
- `tab` (optional): `number`. The tab, from tabs.list. Without it, the tab on screen.

Answers: `{ choice: string | null }`

Errors:

- `tab-not-found`: No open tab has that id.
- `not-available`: No tab is open, or the tab has no page yet, is not an Onshape document or is still loading, so nothing can show in it.
- `screen-off`: What outside programs show was turned off in the tab after it failed. It comes back when the tab reloads.
- `busy`: A package or another program is already asking the person something, or taking their input, in the tab.

## `screen.label`

Pin a short label in a tab's Onshape page: at a point in the model, where it follows the view, or beside the pointer. Answers its id for screen.update and screen.remove. It stays until it is removed, the program is unpaired, or the tab reloads. Access: act.

Arguments:

- `text`: `string`.
- `at`: `JSON[] | "pointer"`. A point in the model, or "pointer" to follow the pointer.
- `tab` (optional): `number`. The tab, from tabs.list. Without it, the tab on screen.

Answers: `{ id: number }`

Errors:

- `tab-not-found`: No open tab has that id.
- `not-available`: No tab is open, or the tab has no page yet, is not an Onshape document or is still loading, so nothing can show in it.
- `screen-off`: What outside programs show was turned off in the tab after it failed. It comes back when the tab reloads.

## `screen.pick`

Let the person pick faces, edges or vertices in the 3D view of a tab, with the prompt shown, and answer what they picked, each as cadflow.d.ts's Item with the point they clicked, or null when they pressed Esc or nobody finished within five minutes. Enter finishes a pick of several. Access: act.

Arguments:

- `kind`: `"face" | "edge" | "vertex" | ("face" | "edge" | "vertex")[]`. What can be picked.
- `prompt`: `string`. What to pick, such as "Pick a face to measure".
- `count` (optional): `number | { min?: number; max?: number }`. How many: exactly a number, or { min, max }. Without it, one.
- `tab` (optional): `number`. The tab, from tabs.list. Without it, the tab on screen.

Answers: `{ picked: { [key: string]: JSON }[] | null }`

Errors:

- `tab-not-found`: No open tab has that id.
- `not-available`: No tab is open, or the tab has no page yet, is not an Onshape document or is still loading, so nothing can show in it.
- `screen-off`: What outside programs show was turned off in the tab after it failed. It comes back when the tab reloads.
- `busy`: A package or another program is already asking the person something, or taking their input, in the tab.
- `wrong-place`: The tab is not a Part Studio or an Assembly, where there is a 3D view to pick in.

## `screen.progress`

Show a progress note at the bottom of a tab's 3D view, and answer its id for screen.update and screen.remove. It stays until it is removed, the program is unpaired, or the tab reloads. Access: act.

Arguments:

- `text`: `string`.
- `done` (optional): `number`. How much is done, from 0 to 1. Without it, no bar shows.
- `tab` (optional): `number`. The tab, from tabs.list. Without it, the tab on screen.

Answers: `{ id: number }`

Errors:

- `tab-not-found`: No open tab has that id.
- `not-available`: No tab is open, or the tab has no page yet, is not an Onshape document or is still loading, so nothing can show in it.
- `screen-off`: What outside programs show was turned off in the tab after it failed. It comes back when the tab reloads.

## `screen.remove`

Take away a progress note or a label this program showed. Taking away one that is already gone does nothing. Access: act.

Arguments:

- `id`: `number`. What screen.progress or screen.label answered.

Answers: `{}`

## `screen.update`

Change what a progress note or a label says, how much of a progress note is done, or move a label at a point to another point. Access: act.

Arguments:

- `id`: `number`. What screen.progress or screen.label answered.
- `text` (optional): `string`.
- `done` (optional): `number`. A progress note's part done.
- `at` (optional): `JSON[]`. A point label's new point.

Answers: `{}`

Errors:

- `not-found`: Nothing this program showed has that id: it was removed, or its tab reloaded or closed.
- `invalid-args`: done is only for a progress note, and at only for a label at a point.

## `settings.chooseFolder`

Ask the person to choose a folder for a folder setting in a dialog, and set it. A package's host code may then read the files in it, and change them when the setting allows. Answers no setting when the person cancels. Access: full.

Arguments:

- `id`: `string`.

Answers: `{ setting?: { id: string; title: string; description: string; group: string; type: "boolean" | "choice" | "text" | "number" | "choices" | "key" | "colour" | "list" | "folder" | "secret"; options?: { value: string; label: string }[]; min?: number; max?: number; step?: number; unit?: string; section?: string; when?: { setting: string; is: boolean | string | number }; default: boolean | string | number | string[]; value: boolean | string | number | string[]; changed: boolean; package?: string } }`

Errors:

- `setting-not-found`: There is no setting with that id.
- `not-saved`: settings.json could not be written.
- `not-a-folder`: The setting is not a folder setting.
- `invalid-value`: cadflow cannot give that folder to a package. The message says why.

## `settings.list`

List cadflow's settings with their values and defaults, and any mistakes in settings.json. Access: read.

Arguments: none.

Answers: `{ settings: ({ id: string; title: string; description: string; group: string; type: "boolean" | "choice" | "text" | "number" | "choices" | "key" | "colour" | "list" | "folder" | "secret"; options?: { value: string; label: string }[]; min?: number; max?: number; step?: number; unit?: string; section?: string; when?: { setting: string; is: boolean | string | number }; default: boolean | string | number | string[]; value: boolean | string | number | string[]; changed: boolean; package?: string })[]; problems: { file: string; line?: number; message: string; package?: string }[] }`

## `settings.reset`

Put a setting back to its default. For a secret, clear it. Access: act.

Arguments:

- `id`: `string`.

Answers: `{ setting: { id: string; title: string; description: string; group: string; type: "boolean" | "choice" | "text" | "number" | "choices" | "key" | "colour" | "list" | "folder" | "secret"; options?: { value: string; label: string }[]; min?: number; max?: number; step?: number; unit?: string; section?: string; when?: { setting: string; is: boolean | string | number }; default: boolean | string | number | string[]; value: boolean | string | number | string[]; changed: boolean; package?: string } }`

Errors:

- `setting-not-found`: There is no setting with that id.
- `not-saved`: settings.json could not be written.
- `not-allowed`: An outside program needs full access to clear a secret.

## `settings.set`

Change a setting. It applies at once and is saved to settings.json, or for a secret, encrypted with the system's key store. An empty secret clears it. Access: act.

Arguments:

- `id`: `string`.
- `value`: `boolean | string | number | string[]`.

Answers: `{ setting: { id: string; title: string; description: string; group: string; type: "boolean" | "choice" | "text" | "number" | "choices" | "key" | "colour" | "list" | "folder" | "secret"; options?: { value: string; label: string }[]; min?: number; max?: number; step?: number; unit?: string; section?: string; when?: { setting: string; is: boolean | string | number }; default: boolean | string | number | string[]; value: boolean | string | number | string[]; changed: boolean; package?: string } }`

Errors:

- `setting-not-found`: There is no setting with that id.
- `not-saved`: settings.json could not be written.
- `invalid-value`: The value does not fit the setting.
- `not-allowed`: A folder setting gives a package's host its files, and a secret is the person's to give a package or take away, so an outside program needs full access to set either.

## `shell.notify`

Tell the person something, as a package's notify does: a short notice in the shell, and with system, the computer's own notification too while cadflow is not in front. A click on that brings cadflow forward. Such as when a program waits on the person. Access: act.

Arguments:

- `text`: `string`.
- `system` (optional): `boolean`. Also the computer's own notification, while cadflow is not in front.

Answers: `{}`

## `shell.show`

Show the palette, or the keys, settings, packages or programs screen, or close the one open with null. Access: act.

Arguments:

- `screen`: `"palette" | "keys" | "settings" | "packages" | "programs" | null`.
- `search` (optional): `string`. Text to put in the screen's search box, such as a package's name.

Answers: `{}`

## `tabs.close`

Close a tab. A package in the tab listening for tab.closing can stop it, as to ask the person first. Access: act.

Arguments:

- `id`: `number`. The tab's id, from tabs.list.

Answers: `{ stoppedBy?: string }`

Errors:

- `tab-not-found`: No open tab has that id.

## `tabs.list`

List the open tabs, in order. Access: read.

Arguments: none.

Answers: `{ tabs: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string; window?: true }[] }`

## `tabs.move`

Move a tab to a place in the tab strip, counted from 0. Access: act.

Arguments:

- `id`: `number`. The tab's id, from tabs.list.
- `index`: `number`. Past the end means last.

Answers: `{ tabs: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string; window?: true }[] }`

Errors:

- `tab-not-found`: No open tab has that id.
- `not-available`: That tab is in a window of its own: move it back to the strip first.

## `tabs.navigate`

Go to what was typed in the address bar: an address, or words to search for. Without an id, the tab on screen. Access: act.

Arguments:

- `id` (optional): `number`. The tab's id, from tabs.list.
- `to`: `string`.

Answers: `{ tab: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string; window?: true } }`

Errors:

- `tab-not-found`: No open tab has that id.
- `no-tab`: No tab is open.

## `tabs.open`

Open a page in a new tab and show it. Access: act.

Arguments:

- `url`: `string`. An http or https address.

Answers: `{ tab: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string; window?: true } }`

## `tabs.reopen`

Open the tab closed last again, at its address. Access: act.

Arguments: none.

Answers: `{ tab: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string; window?: true } }`

Errors:

- `nothing-closed`: No tab has been closed since cadflow started.
- `cancelled`: A package's command.running handler stopped it.

## `tabs.screenshot`

Take a picture of a tab as it is on screen. Without an id, the tab on screen. Access: read.

Arguments:

- `id` (optional): `number`. The tab's id, from tabs.list.

Answers: `{ png: string; width: number; height: number }`

Errors:

- `tab-not-found`: No open tab has that id.
- `no-tab`: No tab is open.
- `not-on-screen`: The tab is not on screen: switch to it, or show the window.

## `tabs.switch`

Show a tab. Access: act.

Arguments:

- `id`: `number`. The tab's id, from tabs.list.

Answers: `{ tab: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string; window?: true } }`

Errors:

- `tab-not-found`: No open tab has that id.

## `toolkit.checks`

What the toolkit found in a tab's Onshape page at its last self-test, and the place on screen. A piece that failed turns off only the functions that need it. Without an id, the tab on screen. Access: read.

Arguments:

- `id` (optional): `number`. The tab's id, from tabs.list.

Answers: `{ place: "none" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing"; tested: boolean; checks: { piece: string; ok: boolean; message?: string }[] }`

Errors:

- `tab-not-found`: No open tab has that id.
- `not-available`: No tab is open, or the tab has no page yet: switch to it first.

## `window.screenshot`

Take a picture of the window as it is on screen: the shell and the tab on screen. Access: read.

Arguments: none.

Answers: `{ png: string; width: number; height: number }`

Errors:

- `not-on-screen`: The window is not drawn: it is covered, minimised or on a locked screen.
- `code-on-screen`: A GitHub sign-in code is on screen. Whoever enters it signs the person's GitHub CLI in, so no outside program sees the window until the sign-in ends.
