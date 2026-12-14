# Outside control

Outside control is one server in the main process with three clients: JSON-RPC over a WebSocket for programs, MCP for agents, and the `cadflow` command line, which is a thin client of the JSON-RPC. All three call the runtime's one list of operations. A call from outside is checked by the same code as a call from the shell, so an operation is built once and has one set of rules.

## The trust boundary

The server listens on 127.0.0.1 only, so another computer cannot reach it. Any program on this computer can reach the port, so a token is what stands between cadflow and other local programs.

- Every request carries a token as `Authorization: Bearer <token>`: the WebSocket upgrade at `/rpc` and every MCP request at `/mcp`. The token is the control file's or a paired program's. The server compares it in constant time and refuses a missing or wrong token before it reads anything else. Only `/pair` takes no token.
- The token never goes in an address or a log line. Addresses end up in logs and histories.
- A request with an `Origin` header is refused. Browsers send one on every WebSocket and every POST, so a web page open in any browser on this computer can never act, even with a guessed token.
- Every call's arguments are checked against the operation's Zod schema before its handler runs, and its answer is checked before it leaves. An error the operation does not document reaches the caller as `internal`, with no detail, because the detail may name files or internals; the detail goes to the log.

## Events

Outside control reads events rather than subscribing to them. The main process keeps the latest events in memory, numbered, and `events.read` answers those after a number, waiting for the next when asked, as `logs.read` does for the log. So the three clients share one operation with one access level, a program that reconnects carries on from its number, and nothing is kept for a client between calls. The numbers start again when cadflow does, so a number past the latest reads from the start.

Packages' events live in the page runtime, and a tab watches Onshape's model and selection only while someone hears them, as the main process looks for the person going idle. A program that read one of those events in the last half minute, counted from its answer, counts: the main process asks every tab to watch for the model and selection, and each tab sends them back. A follower asks again well inside that time, so the watching goes on while it follows and stops soon after it goes.

## The token

Each start makes a new random token and writes it, with the port, to `control.json` in the user folder. The file is written whole, by rename, and removed when cadflow closes. After a crash the stale file stays until the next start replaces it.

Whoever can read the file is treated as the person, so the token grants full access. On macOS and Linux the file is readable by its owner only. On Windows it takes its folder's permissions, which in the home folder are the owner's, the system's and administrators'. A user folder kept in a shared place shares the token with everyone who can read that place.

## Access levels

Each operation declares the level it needs: read, act or full. The runtime checks the caller's level on every call. `commands.run` also checks the level a command declares, which for a command that does what an operation does is that operation's, so a program cannot run through it what the operation would refuse. The control file's token is full. A paired program holds the level the person gave it, and MCP lists it only the tools it may run.

## Pairing

A paired program has its own token, its own level and a way for the person to take it back. A program that can read control.json can always take full access instead. Pairing does not stop that. It gives a program the person hands a token to, such as an agent told to use one, less than everything, and lets the person see and unpair it.

- A program opens a WebSocket at `/pair` without a token, says its name and the level it asks for, and waits. The request opens the Programs screen, where the person pairs it, at that level or lower, or turns it away. The program gets one answer, with its token if paired, and the connection closes. `cadflow pair` does this from the command line.
- Only the shell approves. A program, paired at full or holding the file's token, can list, turn away and unpair, but never pair another, or a program could pair itself.
- One request waits at a time, and after the person turns one away no request is taken for a few seconds. A program cannot keep a request on screen.
- `programs.json` in the user folder keeps each program's name, level, and when it was paired and last acted. It keeps a SHA-256 of the token, never the token. Unpairing closes the program's open connections at once. A broken file pairs nothing, so every paired token fails closed.

Reaching cadflow from another computer is not built. The server listens on 127.0.0.1 only.

## Changes the person allows

A program at act access changes models as the person chose for it, for every document or for one: read only, ask first, or allow. A program at read access only reads. One at full access, or holding the file's token, changes freely, because it could install or run code that does, so a gate on it would only look like one.

The gate is where the toolkit writes, in the tab, after the `model.changing` chain, so the person decides on the change as it will be sent. The main process runs each paired program's call on its behalf (`on-behalf.ts`) and names the programs on the work it sends a tab. The tab counts as theirs a change the program asks the toolkit for, and any package's change while the program's call into package code runs, or while a chain its call set off runs: the handlers of its command, or of its own step's `model.changing`. Nothing tells those apart from the person's own. Host code is another process, so a host's calls into a tab while a program's call to it runs, a host function or a command in the app place, whether the program called it or page code its call runs did, are counted the same way, as is a package's command its page code runs from its own entry in Onshape's toolbar or menus; the rest of a host's work is the person's, even in a host a program's call started. A call or chain counts until its code in the tab answers or the tab loads again, even once the program stopped waiting for it, so a slow package's later changes still wait for the person. It counts on even if its package stops, since code it called in other packages may still be at work, and code that never answers keeps every package change in the tab asking, or refused while a program at work there may only read the document, until the tab loads again. A handler that starts while a program's work runs counts the same way until it answers, even once its chain skipped it for its time. The main process stops waiting long before that, so the tab names the programs whose work it still runs when a package calls its host or clicks its own entry. What a package goes on doing after its call answers is not followed, nor what it does in answer to something a program changed, such as a setting: the package is code the person installed and let outside programs call. Each part of a step in parts is counted for whoever works in the tab as it is sent, since a step the person opened can take parts from a function a program calls; while a part waits for the person, the toolkit's minute for it stops, and a part whose step ends meanwhile is taken back from the person. A change is decided once, as it is asked for: one already allowed that waits its turn behind other toolkit work goes ahead even if the person's choice changes meanwhile, as one already sent would, because deciding again at its turn would hold the person's own work in that tab while they answer. While a change waits for the person, the program's calls into tabs and every handler in that tab's chains do not run out their time. The commands that answer the person run without packages' handlers, so a handler that hangs meanwhile cannot hold their answer. A handler in another tab, waiting on a host whose call into this tab asks, is not held: it is skipped after its own time as any slow handler is, and the change it waited on is still asked.

A key runs its command as the person, without asking, so binding or removing keys needs full access, and no program binds a key to the commands that answer for the person. A program at full access can still take one of the person's keys away, as it can do anything the person can.

Every toolkit function asks unless it is listed as one that leaves the model alone, or changes only the view or the selection, so a write added later asks until someone lists it otherwise. A tab asks the main process, which answers at once for read only and allow, and holds the rest in order for the person. The tab's calls wait as long as that takes, outside the 60-second limit on a call.

Anything that ends the wait but the person's allowing refuses the change: refusing it, five minutes passing, the tab closing or loading again, the program unpaired or set to read only. A program can never answer: the answers are commands only a key, the palette or the shell's own buttons run, outside control cannot bind a key to them, and it cannot choose for a program. While a change waits, a bar under the address bar shows it, even with the tabs and address bar hidden, so it never waits out of sight.

## Launching

`cadflow launch` and the scenario launcher start the app with its user folder and profile named in its environment, and wait for `control.json` to appear through the operating system's file-change notices, never by polling. A user folder given without a profile gets its own profile in the system's temp folder, because a profile holds the sign-in and must not travel with a user folder that is copied or shared.

A launched app keeps drawing while its window is covered or the screen is locked. Windows otherwise stops drawing a covered window, and a tab that is not drawn cannot be pictured, which would break screenshots in unattended runs. A person's own start keeps the saving.

A run from source, which is how agents and maintainers test, works off screen (checked on Windows): its window is shown, never activated, left of every screen and off the taskbar. It is shown rather than hidden because a hidden page stops drawing, so Onshape's canvas would picture black and Onshape would see the page as away. `cadflow launch --show` and `CADFLOW_SHOW_WINDOW=1` for scenarios put it on screen. An installed cadflow (`CADFLOW_APP`) is one a person started, and always shows.

## The installed command line

The installed app carries the command line as `out/main/cli.js`, built with the app, and a launcher for it in `resources/bin`: `cadflow.cmd` on Windows, a shell script on macOS and Linux. The launcher runs the app's own executable as Node (`ELECTRON_RUN_AS_NODE`) and sets `CADFLOW_APP` to it, so `cadflow launch` starts the app it came with. Turning off Electron's `RunAsNode` fuse would break it, and package hosts too, so `scripts/check-fuses.ts` fails a packaged build that has it off. A Windows app cannot print to the terminal that started it unless that terminal waits for it, which a `.cmd` makes it do. The Windows installer puts `resources/bin` on the person's PATH, and the uninstaller takes it off.
