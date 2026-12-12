# cadflow api

Everything a developer, or their agent, needs to build a package for cadflow.

- [Build your first package](guides/01_first-package.md): a tutorial, from an empty folder to a command with a key
- [Add commands and settings](guides/02_commands-and-settings.md)
- [Use the toolkit](guides/03_toolkit.md): read the model and control the 3D view
- [Drive cadflow from outside](guides/04_outside-control.md): the command line, JSON-RPC and MCP
- [Change and check a package](guides/05_the-loop.md): the loop an agent runs
- [Hear and change what happens](guides/06_events.md): events, and wrapping another package's command
- [Call another package](guides/07_calling.md): functions, a package's own events, and the packages it needs
- [Release a package](guides/09_releasing.md): a GitHub release people install, and the updates that follow
- [Work outside the page](guides/10_hosts.md): host code, with files, the network and programs
- [Show an interface](guides/11_screen.md): panels, labels in the model, a pick, input over the view and ready-made messages
- [Build a whole tool](guides/12_a-whole-tool.md): a worked example that asks for a pick and changes the model
- [The reference](reference.md): every function, type, manifest field and operation
- [`llms.txt`](llms.txt): where each part of these docs is, for an agent to read first
- [Api changes](changes.md): what changed in each release, and what a package must do

The running cadflow serves the same docs for its own version: `cadflow docs`, or the `docs.read` operation over JSON-RPC and MCP.

`reference.md` and `llms.txt` are made by `npm run docs` from the doc comments in `packages/api/cadflow.d.ts`, the manifest's schema in `packages/contracts/src/package.ts`, the operations, and the guides. Edit those, never the made files. `npm run check:docs` fails when an api item has no doc comment or example, when an example does not type-check, or when the made files are out of date. In a guide, mark a JSON block that is a manifest, a command or a setting as ```` ```json manifest ````, `command` or `setting`, and the check validates it as one. Mark a block of host code ```` ```ts host ````, and the scenario runs it in a host. The `api-examples` scenario runs every example on the scratch document, except those that wait on the person, such as a pick. The `worked-example` scenario runs the whole tool in [Build a whole tool](guides/12_a-whole-tool.md), and answers its pick as a person would.
