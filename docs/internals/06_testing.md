# Testing

A test checks what a user can observe, at the highest seam that reaches it, not how the code does it. For most of cadflow that seam is outside control: open a page, run a command, read back, take a picture.

## Kinds of test

- **Logic tests** (`name.test.ts`, Vitest) sit beside their source and need no Onshape: key parsing, settings files and their mistakes, the order of the event chain, manifest checks.
- **Scenarios** live in `packages/testing/scenarios/`. Each launches the real app on its own user folder through outside control, acts, reads back and takes pictures. They need a signed-in test account, so they run on a developer's computer and before each release, not in CI. A scenario that works in Onshape copies the profile named by `CADFLOW_SCENARIO_PROFILE` for its run, after the first run in a process has opened Onshape on that profile to keep it signed in. With `CADFLOW_SCENARIO_PROFILE_IN_PLACE=1` it uses that profile directly instead, which keeps Onshape's renewals of the session; run one such scenario at a time (sign that profile in with a run from source: a run from source cannot read the cookies an installed cadflow encrypts), and works only in the scratch document named by `CADFLOW_SCENARIO_DOCUMENT`, and its Assembly, named by `CADFLOW_SCENARIO_ASSEMBLY`. The example packages it puts in the user folder are in `packages/testing/packages/`.
- **Signing in.** Test profiles sign in to the Onshape test account kept in Windows Credential Manager, never one a person types in. `node packages/testing/src/onshape-sign-in.ts <profile>...` opens Onshape on each profile, which renews its session, and signs in again only when the page really is Onshape's sign-in page, typing with real input through DevTools. `launchApp()` does the same on the profile it is given. Onshape's sign-in runs a bot check, so after one refusal the helper leaves a note in the profile and stops trying there until someone has signed in by hand and deleted it. Run it on a schedule every two hours, because Onshape ends a session after four idle hours.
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
