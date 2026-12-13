# Drive cadflow from outside

Outside control is how a developer, or their agent, runs and checks a package: open a document, turn the package on, run its command, read the log and take a picture. cadflow serves the same operations three ways while it runs, with the same names, arguments and answers:

- the `cadflow` command line, for people and scripts;
- JSON-RPC 2.0 over a WebSocket, for programs;
- MCP, for AI agents.

Every operation is in the reference, under "Outside control operations".

## How a client finds cadflow

While cadflow runs, it writes `control.json` to the user folder. The file holds the port cadflow listens on, on 127.0.0.1 only, and a token. Every request carries the token as the header `Authorization: Bearer <token>`. cadflow makes a new port and token each time it starts and deletes the file when it closes. Whoever can read the file can do anything the person can, so never copy the token anywhere else.

## The command line

The command line reads `control.json` for you. Each command talks to the cadflow on the user folder you name with `--user-folder`, or on your own user folder without it. To test, start a cadflow on a user folder of its own and name that folder in every command, so a test never touches your own setup. These are the commands a developer uses most:

```sh
cadflow launch --user-folder /tmp/acme-run --url https://cad.onshape.com/documents/<document>/w/<workspace>/e/<tab>
cadflow --user-folder /tmp/acme-run tabs list
cadflow --user-folder /tmp/acme-run call packages.list
cadflow --user-folder /tmp/acme-run call packages.turnOn '{"id":"acme"}'
cadflow --user-folder /tmp/acme-run call commands.run '{"id":"acme.count"}'
cadflow --user-folder /tmp/acme-run logs --grep acme
cadflow --user-folder /tmp/acme-run screenshot --out acme.png
cadflow --user-folder /tmp/acme-run docs
cadflow --user-folder /tmp/acme-run quit
```

`cadflow launch` starts cadflow and waits until it answers. A user folder named without `--profile` gets a fresh browser profile, which is signed out of Onshape. `cadflow call <operation> <json>` runs any operation. Add `--json` to any command to print its answer as JSON. A failed command exits with code 1 and prints why; with `--json`, it also prints the error's code.

`cadflow quit` closes cadflow by its windows, the way a person would. Close it that way rather than ending its process, or it loses its session.

## MCP

cadflow serves MCP over Streamable HTTP at `http://127.0.0.1:<port>/mcp`, with the token in the `Authorization` header. Each operation is one tool with the same name, and each tool's description lists its errors. To add cadflow to Claude Code, for example:

```sh
claude mcp add --transport http cadflow http://127.0.0.1:<port>/mcp --header "Authorization: Bearer <token>"
```

Take the port and the token from `control.json`. They change each time cadflow starts.

## JSON-RPC

Open a WebSocket to `ws://127.0.0.1:<port>/rpc` with the token in the `Authorization` header of the upgrade request. A request names the operation as its method:

```json
{ "jsonrpc": "2.0", "id": 1, "method": "commands.run", "params": { "id": "acme.count" } }
```

An answer carries `result`, or `error` with the operation's own error code in `error.data.error`.

## Follow what happens

`events.read` answers what happened in cadflow since it started: tabs opened, closed, switched and navigated, commands finished, documents opened and closed, packages and settings changed, the place, the model and the selection changed, and the person going idle and coming back. Each event has a `seq`. To follow them, pass the answer's `next` back as `after` with `wait` set, and the call waits until the next event comes. `names` keeps only the events you name. An outside program sees a command or a closing tab after it happens, and cannot stop or change it as a package can.

```sh
cadflow --user-folder /tmp/acme-run events --follow
cadflow --user-folder /tmp/acme-run events --follow --name model.changed,selection.changed
```

A tab watches Onshape's model and selection only while a package listens or a program reads them, so `model.changed` and `selection.changed` come only while you follow them.

## Read the docs of the running cadflow

`docs.read` answers the docs of the cadflow you are talking to, so they always match it: `llms.txt`, which says where each part of the docs is, each file it links to by the same path, the api's types in `cadflow.d.ts` and the manifest's schema in `manifest.schema.json`. From the command line, `cadflow docs` prints `llms.txt`, `cadflow docs guides/03_toolkit.md` prints a guide and `cadflow docs cadflow.d.ts` prints the types.

## Access

A request from a web page is always refused. Every operation needs an access level: read, act or full. The token from `control.json` grants full access. A program the person pairs, with `cadflow pair` or by asking at `/pair`, gets its own token at the level the person gives it.

## Changes the person allows

A paired program at act access changes models only as the person lets it, for every document or for one: read only, ask first, or allow. A new program asks first. While it asks first, each change it makes waits in its tab for the person to allow or refuse it, and a change any package makes while the program's call into package code runs waits too, as does one a package's handler makes on the chain of the program's command or change. A refused change is never sent, and the call answers `refused` with the reason. A program at read access only reads, and one at full access, or holding the file's token, changes freely, as the person does. Reading the model, the view and the selection never waits. Binding or removing keys needs full access, because a key runs its command as the person, without asking.
