# cadflow

cadflow is a desktop browser for Onshape that people build their own CAD workflow on. The base is small and plain; packages decide what it does, and outside programs can drive all of it.

The principles that settle arguments, highest first:

- **Onshape keeps working.** If part of cadflow fails, that part turns itself off and Onshape carries on as it would in a browser.
- **The base is a blank slate.** cadflow adds no CAD command, no key that acts on a model and nothing drawn over Onshape.
- **Through the page's own channels.** cadflow acts through Onshape's own page code and WebSocket. Nothing fakes a click or calls Onshape's REST API.
- **Every action has a name.** Anything a person can do is a command that the palette, a key, a package and outside control can all run.

The full requirements are in the [product requirements](https://claude.ai/artifact/Ajjsp234StyDCYjcFv1hMB), and the repository's shape is in [cadflow repository](https://claude.ai/artifact/RFX7pAeBJBk95d1pJazjKn). Read them with a Claude Docs connector, not a web fetch. When a change and the PRD disagree, the PRD wins until someone changes it.

## Taste

Build the smallest model that makes the right behaviour unsurprising. Do not keep complexity because it exists, and do not add machinery because it looks impressive.

## Words

Use one word for one thing, from [docs/internals/00_glossary.md](docs/internals/00_glossary.md). In docs and interface text, "you" is the person using cadflow. "The developer" builds packages. "We" is whoever maintains cadflow.

## The ways to hurt yourself

- Never touch the real user folder or the real Onshape sign-in. Every test run gets its own folder (see Running and checking).
- Live checks against Onshape use the scratch document only.
- Close the app by its window, never by killing the process, or the session is lost.
- Never stash, check out or reset in a shared checkout. Work in your own worktree.
- Never send a message that wedges an Onshape element (see [docs/internals/02_onshape.md](docs/internals/02_onshape.md)).

## Hit every surface

Before you call a change done, check:

- Is the action reachable from the palette, a key and outside control?
- Does it work in every place it should, and fail clearly where it should not?
- Is there a way back: turning the package off, undoing, closing?
- Does it follow the design standards in light and dark?
- Are the docs still accurate?

## Running and checking

- `npm install` once per checkout. It also fetches Electron's binary.
- `npm run dev` starts the app with hot reload. `npm run build` builds it.
- To try the app, `npx cadflow launch --user-folder <empty folder>` runs it on its own user folder and profile; `npx cadflow --help` drives it. See the `test-cadflow` skill.
- `npm run scenario [-- <name>]` builds the app and runs the scenarios.
- `npm run check:changed` runs lint, types and tests for what your branch changed. Run it before every commit.
- `npm run check` runs everything, as CI does.

## Pull requests

Use the template in `.github/pull_request_template.md`. One problem per PR, with every change that fix needs across packages, tests and docs.

- Titles are conventional commits in plain words: `fix(toolkit): mates no longer land in error on big assemblies`.
- Proof is what someone can see: scenario output, before-and-after pictures, a short recording for motion. "Tests pass" is not proof.
- Upload evidence to the PR. Never commit it.
- The decision log lists every choice made without the user, with what was weighed.
- A PR that grows this file or `docs/api/llms.txt` fails CI until a maintainer adds the `accepted-context-increase` label.

## Documentation rules

- Write only what the code cannot say. If reading the code answers the question, leave it out.
- Write nothing that can drift: no file lists, field lists, constants or timeouts.
- When a decision changes, rewrite the text that states it. A doc never tells the story of how it got here.
- A local reason goes in a comment next to the code, one to four lines. A doc is for reasons that cross modules.
- No plans, research notes or scratch files in the repo. A merged PR is the record.
- `docs/api/` is generated from the doc comments on the types. Edit the comments, never the output.

## Where code lives

- `apps/desktop`: the Electron main process, preload and the shell's screens.
- `packages/contracts`: every message that crosses a process, as Zod schemas with types taken from them.
- `packages/runtime`: commands, events and the chain, packages, settings and hosts.
- `packages/toolkit`: the only code that names anything inside Onshape.
- `packages/ui`: design tokens and the shared components, for the shell and for packages.
- `packages/control`: outside control, meaning the JSON-RPC socket, the MCP server and the `cadflow` command line.
- `packages/testing`: the scenario launcher and its helpers.
- `lint/oxlint-plugin-cadflow`: cadflow's own lint rules, each with a test.
- `scripts`: build, release and check scripts, in TypeScript.

A package imports only from the layer below it and from `contracts` and `ui`. The `layer-imports` lint rule enforces the order.

## Read first

| Before changing | Read |
|---|---|
| How the layers and processes fit | [docs/internals/01_architecture.md](docs/internals/01_architecture.md) |
| `packages/toolkit` | [docs/internals/02_onshape.md](docs/internals/02_onshape.md) |
| Anything on screen, `packages/ui` | [docs/internals/05_screen.md](docs/internals/05_screen.md) |
| Tests, scenarios, `packages/control` | [06_testing.md](docs/internals/06_testing.md), [04_control.md](docs/internals/04_control.md) |
| Releases and updates | [docs/internals/07_release.md](docs/internals/07_release.md) |

## Code

- Tests sit next to the code they test, as `name.test.ts`.
- No barrel files. Import from the file that defines the thing.
- Data that enters cadflow from outside its own code is checked with a Zod schema where it enters.
- A file over about 500 lines probably holds two things.
- A rule that has to be remembered gets forgotten. When the same mistake happens twice, make it a lint rule or a check and delete the sentence that described it.
