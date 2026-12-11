# Testing

A test checks what a user can observe, at the highest seam that reaches it, not how the code does it. For most of cadflow that seam is outside control: open a page, run a command, read back, take a picture.

## Kinds of test

- **Logic tests** (`name.test.ts`, Vitest) sit beside their source and need no Onshape: key parsing, settings files and their mistakes, the order of the event chain, manifest checks.
- **Scenarios** live in `packages/testing/scenarios/`. Each launches the real app on its own user folder through outside control, acts, reads back and takes pictures. They need a signed-in test account, so they run on a developer's computer and before each release, not in CI. A scenario that works in Onshape starts with `launchOnshape()`, which signs its fresh profile in on the shared test session (below), and works only in a branch of the scratch document of its own, so runs that change the document never meet. The branch is a workspace made from the scratch document's `Scenario start` version through the service Onshape's Versions and history panel uses, and quitting deletes it; a run that dies without quitting leaves its branch, named after its run folder, to delete by hand. `CADFLOW_SCENARIO_DOCUMENT` and `CADFLOW_SCENARIO_ASSEMBLY` name the scratch document's Part Studio and Assembly; a branch has them under the same tab ids. When what scenarios expect to find changes, make a new `Scenario start` version; the newest is used. The example packages it puts in the user folder are in `packages/testing/packages/`.
- **Signing in.** Every live run, a scenario or `npm run live`, starts on an empty profile of its own and is signed in on one shared session of the Onshape test account, so any number run at once with no profile to wait for. Before it opens Onshape, the session's cookies go into its profile through DevTools. They are kept in `~/.cadflow-test-session`, readable only by its owner. Onshape lets many browsers use one session, and each run renews it. Onshape ends it after four idle hours. Then the run starts cadflow on a profile kept beside the cookies, which signs itself back in with its saved login as cadflow does for anyone, and every run takes the new session from it. That profile is kept, not made fresh, because a login one profile saved cannot be read by another. A person signs it in by hand with `npm run sign-in` once per computer, and again only when cadflow stops signing in on its own, after Onshape refuses the login or someone signs out in it; a run says when.
- **Packages from GitHub** are tested against a server on this computer that answers like GitHub's API, so nothing is published. `CADFLOW_GITHUB` points cadflow at it; only a loopback address is taken. The `getting-packages` scenario serves releases made by `cadflow pack` from `packages/testing/src/releases.ts`, and needs no sign-in.
- **Hosts** are tested with no sign-in by the `hosts` scenario, which drives a package's host through its command in the app place and `functions.call`. `CADFLOW_HOST_IDLE=<seconds>` makes hosts stop sooner when idle. In unit tests, `host-fake.ts` runs the real host runtime in the test's own process. `host-process.test.ts` runs Electron's binary as Node with a host's real flags and code that has all of Node, as code that got out of the `vm` context would, to show the permission model refuses what the grant does not give. Point a scenario at a packaged build with `CADFLOW_APP` to check hosts start from `app.asar`.
- **Docs examples** are the examples in the api docs. `npm run check:docs` type-checks each against `packages/api/cadflow.d.ts`, with no Onshape, and the `api-examples` scenario runs each in a Part Studio of the scratch document, except those that wait on the person, such as a pick: outside control sends no keys or clicks to answer them.
- **Lint rule tests** run the real oxlint with the plugin over `lint/oxlint-plugin-cadflow/fixtures`, so a rule is proven wired up, not only its logic.

## Rules

- A test waits on events, never on sleeps, timers or polling. A test that needs a longer timeout to pass is wrong.
- Every run uses its own user folder and its own profile, never the person's.
- A run never covers the person's screen or takes the focus. Launches work off screen unless someone asks to watch (see [04_control.md](04_control.md)).
- Never stand in for Onshape with a fake page. It would test our idea of Onshape, not Onshape.

## What we keep

Every change carries proof that it works. Proof is not the same as a permanent test. Keep a test only if it catches a realistic failure that types, schemas and lint miss, in something people would hit or something costly: security, lost work, protocol correctness, a speed target. "Tests kept: none" is a normal PR line.

A scenario can run in prove mode: it must fail on the old build and pass on the new one, with pictures from both.
