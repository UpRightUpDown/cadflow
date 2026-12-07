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
```

## Why the layers are drawn this way

- **The browser knows nothing about CAD.** It shows pages, tabs and cadflow's own screens. The shell's screens call the runtime directly, the same way a package would.
- **Outside control enters at the runtime.** An outside program sees the same commands and functions a package sees, so every capability is built once. Control never reaches the toolkit directly, or it would bypass the checks the runtime makes on every call.
- **The runtime knows what a command, an event and a package are,** and nothing about what any of them do.
- **The toolkit hides Onshape's page** behind plain, typed functions. Only this layer may name Onshape's internals, which the `onshape-only-in-toolkit` lint rule enforces.
- **contracts** holds every message that crosses a process boundary, as a Zod schema. A message defined anywhere else cannot be checked at the edge.
- **ui** holds the design tokens and the shared components, so a fix to a component reaches the shell and every package at once.

The `layer-imports` lint rule fails any import that reaches up a layer or past its neighbour, and any relative import into another package.

## Processes

| Process | Runs | Trust |
|---|---|---|
| Main | Electron's main process: windows, the user folder, outside control, hosts | Full |
| Shell | cadflow's own screens: the window's page and the overlay above the tabs. They reach cadflow only through operations | Sandboxed, context isolated |
| Tab | One page, usually Onshape | Sandboxed, context isolated. Each package's page code runs in its own isolated world |
| Host | One utility process per package that asked for one | Only the files, network and programs its manifest asked for |

## The profile and the user folder

Chromium's profile (cookies, so the Onshape sign-in, and caches) lives in the operating system's app data folder, under `cadflow-desktop`. It is apart from the user folder because it is not something the person chose, and two computers sharing a user folder must not share a sign-in. The tabs and the window's place to restore next run are kept in the profile too, for the same reason: they belong to one computer. The earlier cadflow app used `cadflow` there and `~/.cadflow` for its user folder. This app must never read or write either.
