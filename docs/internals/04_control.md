# Outside control

Outside control is one server in the main process with three clients: JSON-RPC over a WebSocket for programs, MCP for agents, and the `cadflow` command line, which is a thin client of the JSON-RPC. All three call the runtime's one list of operations. A call from outside is checked by the same code as a call from the shell, so an operation is built once and has one set of rules.

## The trust boundary

The server listens on 127.0.0.1 only, so another computer cannot reach it. Any program on this computer can reach the port, so the token is what stands between cadflow and other local programs.

- Every request carries the token as `Authorization: Bearer <token>`: the WebSocket upgrade at `/rpc` and every MCP request at `/mcp`. The server compares it in constant time and refuses a missing or wrong token before it reads anything else.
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

Each operation declares the level it needs: read, act or full. The runtime checks the caller's level on every call. Today every caller holds the file's token, so every caller is full. The levels exist now so that each operation is written with its level from the start.

## Left for pairing

These need the shell's screens and come with them:

- Pairing a client with the person's approval, at a level they choose, with its own token.
- The quiet mark while a program acts, and the list of paired clients with when each last acted and a way to revoke it.
- Reaching cadflow from another computer. It is off, and there is no switch for it yet.

## Launching

`cadflow launch` and the scenario launcher start the app with its user folder and profile named in its environment, and wait for `control.json` to appear through the operating system's file-change notices, never by polling. A user folder given without a profile gets its own profile in the system's temp folder, because a profile holds the sign-in and must not travel with a user folder that is copied or shared.

A launched app keeps drawing while its window is covered or the screen is locked. Windows otherwise stops drawing a covered window, and a tab that is not drawn cannot be pictured, which would break screenshots in unattended runs. A person's own start keeps the saving.

A run from source, which is how agents and maintainers test, works off screen (checked on Windows): its window is shown, never activated, left of every screen and off the taskbar. It is shown rather than hidden because a hidden page stops drawing, so Onshape's canvas would picture black and Onshape would see the page as away. `cadflow launch --show` and `CADFLOW_SHOW_WINDOW=1` for scenarios put it on screen. An installed cadflow (`CADFLOW_APP`) is one a person started, and always shows.

## The installed command line

The installed app carries the command line as `out/main/cli.js`, built with the app, and a launcher for it in `resources/bin`: `cadflow.cmd` on Windows, a shell script on macOS and Linux. The launcher runs the app's own executable as Node (`ELECTRON_RUN_AS_NODE`) and sets `CADFLOW_APP` to it, so `cadflow launch` starts the app it came with. Turning off Electron's `RunAsNode` fuse would break it, and package hosts too, so `scripts/check-fuses.ts` fails a packaged build that has it off. A Windows app cannot print to the terminal that started it unless that terminal waits for it, which a `.cmd` makes it do. The Windows installer puts `resources/bin` on the person's PATH, and the uninstaller takes it off.
