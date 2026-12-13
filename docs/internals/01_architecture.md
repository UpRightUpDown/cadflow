# Architecture

cadflow is four layers over Onshape's page. Each layer uses only the layer below it, so a change to how Onshape works inside is fixed in one place and nothing above it notices.

```
apps/desktop        the browser: window, tabs, shell screens
   |       \
packages/control    outside control: socket, MCP, command line
   |       /
packages/runtime    commands, events, packages, settings, hosts
   |
packages/toolkit    the only code that names anything inside Onshape
   |
Onshape's page and its WebSocket (not in the repo)

packages/contracts and packages/ui are shared by every layer.
packages/api holds the types developers write packages against.
```

## Why the layers are drawn this way

- **The browser knows nothing about CAD.** It shows pages, tabs and cadflow's own screens. The shell's screens call the runtime directly, the same way a package would.
- **Outside control enters at the runtime.** An outside program sees the same commands and functions a package sees, so every capability is built once. Control never reaches the toolkit directly, or it would bypass the checks the runtime makes on every call.
- **The runtime knows what a command, an event and a package are,** and nothing about what any of them do.
- **The toolkit hides Onshape's page** behind plain, typed functions. Only this layer may name Onshape's internals, which the `onshape-only-in-toolkit` lint rule enforces.
- **contracts** holds every message that crosses a process boundary, as a Zod schema. A message defined anywhere else cannot be checked at the edge.
- **ui** holds the design tokens and the shared components, so a fix to a component reaches the shell and every package at once.
- **api** holds the types of `cadflow` in page code, with the doc comments the reference is made from. It imports nothing. The desktop app builds it in as docs, so outside control serves the docs of the version that runs.

The `layer-imports` lint rule fails any import that reaches up a layer or past its neighbour, and any relative import into another package.

## What cadflow holds and what a package holds

cadflow holds how things are done; a package holds what to do. When a package needs something the toolkit cannot do, the toolkit gains a primitive that any package could use, never a feature for that one package. A primitive has no default key, shows nothing until a package asks, and knows nothing of any field of work.

The toolkit never guesses. If it is not sure it understands Onshape's page, it does not write to the model: a read that might be wrong is an error, and a write that might be wrong is not sent.

Left out on purpose: a package template or scaffold, editor plugins, a log screen or console, telemetry or a server of cadflow's own, and going back to an earlier version of a package.

cadflow starts no package in Onshape's own world, the one the toolkit uses, where code can reach Onshape's objects and the toolkit's own. A package that needs more of Onshape gets it as a toolkit primitive, or asks for `onshape`, which lets its page code send Onshape's site requests of its own, as the person, in every document they can open. Packages are code the person installs and agrees to, so they get what they ask for as long as the review says it plainly. No package loads code from outside its folder, because that code could change after the person agreed to it.

## Processes

| Process | Runs | Trust |
|---|---|---|
| Main | Electron's main process: windows, the user folder, outside control, hosts | Full |
| Shell | cadflow's own screens: the window's page and the overlay above the tabs. They reach cadflow only through operations | Sandboxed, context isolated |
| Tab | One page, usually Onshape | Sandboxed, context isolated. Each package's page code runs in its own isolated world |
| Host | One process per package that asked for one: the app's own executable run as Node | Only the files, network and programs its manifest asked for, under Node's permission model |

## The profile and the user folder

Chromium's profile (cookies, so the Onshape sign-in, and caches) lives in the operating system's app data folder, under `cadflow`. A run from source uses `cadflow-dev` instead, because it cannot read the cookies an installed cadflow encrypts (see [07_release.md](07_release.md)), and Chromium deletes the cookies of a site whose cookie it cannot read. The profile is apart from the user folder because it is not something the person chose, and two computers sharing a user folder must not share a sign-in. The tabs and the window's place to restore next run are kept in the profile too, for the same reason: they belong to one computer.

## Packages in a tab

The main process reads every package's manifest and code from the user folder, so it can list and check a package without running it. While a package is on, its commands join the one command registry and its code goes to every tab showing an Onshape document, and to no other page.

In each tab, the preload's page runtime starts each package in an isolated world of its own, with a content security policy made from its manifest's `asks` (`world-policy.ts`). It governs the world's fetches, WebSockets, pictures and scripts: the sites it names, by https and wss, Onshape's own site as `'self'` when it asks for `onshape`, and pictures from `data:` and `blob:` addresses. `*` opens every https site, Onshape's included, since a policy cannot leave one site out, and its review line says so. No policy lets a world load scripts. A `<style>` or `<link>` element a world adds, or text it writes into one, stays under the world's policy. A style the package writes in the page otherwise loads under Onshape's policy, not its world's, and Onshape's lets pictures, fonts and stylesheets come from any https site. So the same asks are checked where styles are written (`styleRefusal`): the page runtime checks `screen.css`, and the bootstrap puts each style declaration the package's code reaches behind a proxy and checks style attributes, stylesheets' rules and HTML set as text, and the write throws `not-allowed` when it would load from a site the package did not ask for. A filter in the main process cannot do this instead: it cannot tell a package's load from Onshape's, and Onshape loads from sites it does not list, a SpaceMouse driver on the person's own computer among them. A package's world gets one object, `cadflow`, whose calls go through the runtime: commands, its own settings, notices, the log and the toolkit. The runtime tags every message to the main process with the package it came from, so one package cannot speak as another. The main process checks each message against its schema where it arrives, because a tab runs Onshape's code and every package's.

Nothing can stop code that is already running in an isolated world: its timers and listeners outlive the world's link to cadflow. So a tab that loses a package whose code it was given, because the person turned the package off, its folder went, or the tab left the Onshape documents in place, loads again. A package that is still on but changed or broke, as while a developer rebuilds it, stops or restarts in a new world in place, so the document stays open. Its world keeps track of the timers, animation frames, event listeners and mutation observers its code starts and ends them when it stops; this trusts the package, which is still on, and is why turning one off reloads instead. Code that failed as it started is not run again in that tab until it changes.

A package's command runs in the tab on screen. The main process sends it there and waits for the answer, so a key, the palette and outside control get the same result.

## A package's log and its errors

The page runtime knows what a package handled and called, because every call crosses it, so it records each with its time and sends the records a few at a time. It sends an error's places in the page code, read from the stack in the package's world, where the error still has one. The main process maps them to the developer's source through the source map, because it already holds the package's files, and the tab, which runs Onshape's code, never reads the disk. It reads a map only from inside the package folder, and keeps each package's log in memory only. Failures also go to cadflow's log, which is kept for days.

Code an outside program runs in a package's world goes in as one more script in that world. Its answer comes back through the world's own link to cadflow, since the world's content security policy forbids `eval`, and a script's value is not something to wait on.

## Events and the chain

There is one event system, and it lives in the page runtime, because that is where package code runs. A tab reports which events its packages listen for, and the main process sends only those, so nothing is sent or watched that nobody hears. The toolkit watches Onshape's selection, pointer and model only while a package in that tab listens.

Every command goes through `Commands.run`, whoever asked, and from there through its chain in the tab on screen. The main process sends the tab the event; the tab runs the handlers in the person's order of packages and, when the last one passes it on, asks the main process to run the command, then hands the answer back up the chain. So the command itself always runs in the main process, with the arguments the chain passed on. The commands that manage packages, such as turning one off, skip `command.running`, so a package can never stop the person from turning it off; the tab is still told `command.finished`. An outside program needs the same access to run one that its operation asks. Closing a tab runs that tab's chain the same way. A command that fails says why in one place, the toolbar's notice, whoever in cadflow asked for it: a key, a menu, a button or the palette. A screen that gives a command what it must be given, as the Packages screen gives a package's id, waits for the answer and shows the failure itself instead. An outside program gets the failure in its answer instead, unless the package's own code failed: that notice names the package, whoever ran it.

A package's step of changes to the model goes through `model.changing` in its own tab, before the toolkit sends anything. The main process takes no part: the step runs where the page is.

A tab can fail to finish a chain: it loads again, closes, or its page freezes. The main process then runs what the event was about anyway, once, so a broken package never stops the person from working. Each handler gets five seconds of its own time; the page runtime skips one that takes longer or throws, and the main process names its package once.

Isolated worlds share the page's DOM, which is what lets a package put its interface on Onshape's screen. So a package can read and change the page, and can make the page load an address, as any script on it can. The world's policy does not govern frames, media, links or new tabs, and an inline handler a package sets on the page runs in Onshape's own world under Onshape's policy. So any page code can do anything the person can in Onshape and send what it reads to any site. The world policy, the check of styles and the asks hold for code that keeps to them, not for code that sets out to get round them. Being off by default, and the review saying all this before a person turns one on, is the guard.

## Packages' interfaces

A package draws its interface with React and cadflow's components inside Onshape's page, in its own world. Three things keep one package's interface apart from another's and from cadflow:

- **Its own copy.** The tab's preload carries cadflow's screen library, built by `apps/desktop/screen-build.ts`: React, the components and the code behind `cadflow.screen`, as one script. Each package's world runs its own copy before the bootstrap, so no object is shared between packages. Lucide's icon shapes are kept once in the preload and handed over by name, so they are not copied into every world.
- **A closed shadow root.** The page runtime makes a host element for each thing a package shows, and the package's world gives it a closed shadow root that only that world holds. Another world can see the host element, as it can any of the page, but not what is inside it.
- **The page runtime places.** Where a host goes, what follows a frame of the view, and who holds the keyboard and pointer are decided in the page runtime from what the toolkit reads of Onshape's page; `apps/desktop/src/preload/page-dom.ts` only moves cadflow's own elements and listens. Its listeners go on before Onshape's code runs, so they hear input first, and pass everything on while no package holds it.

A frame per package would keep the DOM apart too, but every panel and label would then be a document of its own, sitting over Onshape's view and talking to cadflow by messages, while worlds already share the page's DOM. The shadow root is the lighter of the two and keeps what matters: one package cannot read or change what another draws.

A component that throws while it draws turns off its package's interface in that tab only: the page runtime takes away everything the package showed and added, gives back input, and the package's code and commands carry on. Nothing the shell shows runs package code: a package's top-row item reaches the shell as data, and the shell draws it.

## Packages calling each other

A call between packages never leaves the tab: both packages' code runs there, so the page runtime takes the call from the caller's world, checks it, and runs the function in the callee's world. The page runtime knows which world a call came from, so it checks the caller against its manifest's `needs`, and the arguments and the answer against the callee's manifest. Errors carry only the codes the manifest lists, so a caller can rely on them. A package's own events go through the same listeners and chain as cadflow's.

A package's needs decide when it runs. Packages that need each other, even optionally, do not run: cadflow refuses to turn on the package that would close such a loop, and the packages in a loop made by hand in `packages.json` wait. So the packages that run always have an order to start in and a dependent to restart. The main process runs a package only while every package it requires runs, and gives it a new revision when a package it needs starts, stops or changes, so its code starts again and sees the packages it needs as they are. In a tab, a package's code starts after the code of the packages it needs.

An outside program reaches a function through the main process, which checks that the person allowed that package, then asks the tab on screen as it does for a command. The toolkit's functions are cadflow's own and need no allowing; a step one makes is the package `outside`'s, a name no package can take. The person's choice is in `packages.json`, and no operation lets an outside program make it. The same choice lets programs hear the package: while a program reads events, the main process tells each tab which packages' events to send it, and takes only events a package declares, from a package still allowed.

What an outside program shows, a question, a pick, a progress note or a label, draws in a world cadflow makes in the tab for outside programs, running only the screen library, as the package `outside`. It looks and holds input as a package's interface does, and no package's code or `cadflow` object is there. The main process gives each note and label an id and keeps which program showed it, so only that program changes it, and unpairing the program takes it away.

## Getting and updating packages

The main process fetches releases with Node's own `fetch`, never through a tab's session, so no request to GitHub carries the person's cookies. For private repositories it borrows the person's token from the GitHub CLI (`gh auth token`) and keeps none on disk. The token goes only to GitHub's API host, not to the hosts a file redirects to, and a test run, on folders of its own or against `CADFLOW_GITHUB`, never asks gh unless `CADFLOW_GH` names the program to use. Every hop of a download, redirects included, must be HTTPS to GitHub's hosts, and the archive must match the SHA-512 in the release's `cadflow-package.json`. Nothing about a release is trusted before that check: the archive is unpacked only after it, and a path that would leave the package folder is refused.

An install records GitHub's numeric id for the repository in `cadflow-release.json`. The latest release and both of its files are read by that id and the files' own (`/repositories/<id>/releases/latest` and `/repositories/<id>/releases/assets/<asset id>`), never by name, so the hash in `cadflow-package.json` comes from the same repository as the archive it checks. Before every update the address is read too, and an update is refused with a notice when it holds a repository with another id. A rename or transfer keeps the id, and GitHub's API redirects the old address to it. A package installed before ids were recorded takes its next check on trust, once, and records the id then.

An install or update finishes whole or changes nothing. A release is unpacked into the user folder's `.staging` and read there as a package, then moved into `packages` by one rename. An update first renames the installed folder aside into `.staging`; if the new one cannot move in, the old one goes back, and a start after a stop in between puts it back too. Every step before the rename only adds to `.staging`, which is emptied at start. These moves happen one at a time, so a check and an install never move the same folder. A set-aside version whose work finished but could not be deleted gets a `.done` mark, so it is never put back; a removed package is never put back.

Installing turns the package on in the same step. What could stop that is checked before anything moves, and a renamed setting carries its value only once the install stands, so taking an install back touches neither `settings.json` nor anything but cadflow's own edit to `packages.json`. What the person agrees to is named by a review value made from where the package comes from and what it holds, so a release or folder that changed after the review is refused.

What a package asks for is made from its manifest by one function, `reachesOf`. An update applies by itself only when it asks for no kind the installed version did not, and each data folder, chosen folder, network host and program is a kind of its own. A folder the person picked is loaded in place and listed in `packages.json`, never copied, so cadflow neither updates nor deletes it.

A setting's value is kept under its id in `settings.json`, so it survives an update without help. A value for a package that is not installed is kept quietly, because removing a package keeps its settings by default.

## Hosts

A package with host code gets a host: a process of its own, started by the main process when something first needs it and stopped when it has been idle a while, when its package stops running or changes, or when what it was granted changes. Host functions and commands in the app place run there. Every call to a host goes through the main process, which checks the caller against its manifest's `needs` and the arguments, answer and error codes against the owner's manifest, as the page runtime does for calls in a tab. So page code, other hosts and outside programs reach a host the same way, and none of them needs a tab to. One host shared by every package would use less memory, but would lose each package's own permissions, a clean stop of one package, and a crash that stays in its package.

A host is where a package gets files, the network and programs, so what limits them is here, in two walls.

The outer wall is the process. A host is the app's own executable run as Node (`ELECTRON_RUN_AS_NODE`), forked with an IPC channel, under Node's permission model. Its flags come from the grant: it may read its own code (the build's `out/main`, or the packaged app's `app.asar`), read and write its data folder, read each chosen folder and write the ones its setting allows, and start programs only when it named one. Addons, worker threads, WASI and the inspector stay off. It gets only the environment variables programs need, and its V8 heap is capped at its memory limit. Electron's utility process ignores the permission model, which is why a host is not one. This depends on Electron's RunAsNode fuse staying on, which `scripts/check-fuses.ts` checks in every packaged build. Node 24 in Electron keeps three doors the permission model does not check. `node:sqlite` opens database files anywhere, so a host runs with it turned off. `process._linkedBinding` reaches Electron's own native code, which can write a shortcut or trash a file anywhere, and `process._debugProcess` starts the inspector in another Node process. The host closes those two before any package code runs (`sealHostProcess`), and `host-process.test.ts` tries all three. A new Electron could add another such door; that test is where it would show. What this wall does not cover:

- **The network.** Node 24 has no flag for it, so the inner wall is the only check on addresses, and on local sockets and named pipes.
- **Signals.** Code that got past the inner wall could stop any process the person owns, cadflow's among them, or change its priority. It could not read anything that way.
- **Which programs.** Node allows any program or none. A host that names a program may start any, so code that got past the inner wall could start one that reads anything. A program grant is trust in the package either way.
- **Links already in a chosen folder.** Node follows them. A host cannot make one, since that is refused, but the person's own links lead where they lead.

The inner wall is the host runtime. It runs the package's code in a `vm` context that holds JavaScript and `cadflow`, nothing of Node or the web, and `cadflow.files`, `cadflow.net` and `cadflow.programs` check each path, address and program against the grant before acting: a path by its real path, so a link cannot lead out; an address at every redirect; a program by its name, found by the main process in the folders the PATH names and never in one the host can write to, and run without a shell. Nothing made outside the context crosses into it, because any such object leads back out through its constructor: the two sides pass strings of JSON through one function the package's code cannot reach. Node answers an `import()` in a context with an error of its own realm, which leads out, so the context makes no code from text and host code that holds an `import()` is refused before it runs. Node says `vm` is not a security mechanism, which is why it is the inner wall and not the only one.

The main process watches what neither wall does: a host that stops answering, or whose process grows past its memory as the host runtime reports it at each ping, is stopped, as one that quits is. A second fault before it went idle leaves it off, so a host that crashes as it works cannot restart forever. A host exits when its IPC channel closes, so it never outlives cadflow.

A chosen folder is checked twice: as a setting's value, and again when the host starts, by its real path. Neither the user folder, whose `control.json` holds outside control's token, nor the profile, which holds the Onshape sign-in, can be inside one.

A file the person picks in a host's dialog (`files.pick`) is reached through the main process, not the host's own process. Node's permission model fixes a process's files when it starts, so giving the host the path would mean restarting it and losing what it was doing. The main process shows the dialog, keeps the path, and gives the host a number that only that host's reads and writes take; the number is forgotten when the host stops. A file picked to open can only be read, and a file picked to save can be written too. A file inside the user folder or the profile is refused, as for a chosen folder.

A host has no tab, so its progress notes (`screen.progress`) go through the main process to every tab. Each page shows them from a world of cadflow's own, with the same screen library a package's world uses, and a note's Cancel comes back the same way. A note keeps its host from stopping as idle, since its code is still at work.
