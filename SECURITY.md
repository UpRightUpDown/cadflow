# Security

To report a vulnerability, use [GitHub's private report form](https://github.com/UpRightUpDown/cadflow/security/advisories/new), not an issue. We answer there, and the fix goes into the next release. Older releases get no fixes.

## What counts

A problem counts when it gets past a boundary that the docs on [processes and pages](https://cadflow.dev/contribute/internals/architecture/), [outside control](https://cadflow.dev/contribute/internals/control/), [packages in a tab](https://cadflow.dev/contribute/internals/architecture/packages/), [hosts](https://cadflow.dev/contribute/internals/architecture/hosts/) or [releases](https://cadflow.dev/contribute/internals/release/) promise. For example:

- A program drives cadflow without a token, pairs itself, does more than its access level allows, or gets a change it asked for past the person's choice for it.
- A web page in any browser makes cadflow act.
- A web page in a tab reaches a package's world or its `cadflow`, or gets a permission beyond full screen, clipboard writes and pointer lock.
- A package, in an Onshape tab or a tab of its own, speaks as another package, calls one it does not need, or reads what another draws.
- A package tab reaches the network or another package's files.
- A page other than cadflow's shell calls an operation through the shell's bridge, or gets more from the main process than its kind of page may.
- A host reaches a file, address or program that its manifest did not ask for or the person did not grant, reaches the user folder or the profile through a folder or file the person chose, or gets out of the `vm` context that checks it. What such code could then do, which Hosts lists under the outer wall, is part of the same report.
- A package install or update takes an archive that does not match its release's hash or comes from another repository, or unpacks outside its folder.
- An update that asks for more, or a package that changed after the person's review, applies without the person agreeing.
- An update of cadflow itself skips its hash check.
- Starting an installed cadflow with `NODE_OPTIONS`, `--inspect` or `--remote-debugging-port` reaches the Onshape session or runs code in it.

These are not vulnerabilities on their own:

- Page code doing what the person turned it on for. A package's page code can do anything the person can do in Onshape and send what it reads to any site. [Packages in a tab](https://cadflow.dev/contribute/internals/architecture/packages/) says why its world policy cannot stop that.
- A program that holds the control token or is paired at full access changing anything, or a program at act access changing the model where the person chose allow.
- What a package does after a program's call into it answers, and a change already allowed when the person's choice changes. [Outside control](https://cadflow.dev/contribute/internals/control/) says which changes count as the program's.
- A program a host was granted doing what that program does.
- An attack that already needs the control token, the person's user folder or their browser profile, or runs as the person on their computer.
- A choice that [Releases and updates](https://cadflow.dev/contribute/internals/release/) makes on purpose: unsigned builds, Electron running as Node for hosts and the command line, cookies in plain text on a run from source or under a fixed key on Linux without a secret store, and no check of `app.asar` on Linux.
- A problem in Onshape itself. Report those to Onshape.
