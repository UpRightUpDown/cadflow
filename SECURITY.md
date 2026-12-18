# Security

To report a vulnerability, use [GitHub's private report form](https://github.com/UpRightUpDown/cadflow/security/advisories/new), not an issue. We answer there, and the fix goes into the next release. Older releases get no fixes.

## What counts

A problem counts when it gets past a boundary that the docs on [processes and pages](https://cadflow.dev/contribute/internals/architecture/#processes), [outside control](https://cadflow.dev/contribute/internals/control/#the-trust-boundary), [packages in a tab](https://cadflow.dev/contribute/internals/architecture/packages/#packages-in-a-tab), [hosts](https://cadflow.dev/contribute/internals/architecture/hosts/#hosts) or [releases](https://cadflow.dev/contribute/internals/release/) promise. For example:

- A program drives cadflow without a token, pairs itself, does more than its [access level](https://cadflow.dev/contribute/internals/control/#access-levels) allows, or gets a change past the person's choice for it.
- A web page in any browser makes cadflow act.
- A web page in a tab reaches a package's world or its `cadflow`, or gets a permission beyond full screen, clipboard writes and pointer lock.
- A package tab reaches the network or another package's files, or speaks as another package.
- A page calls an operation through the shell's bridge, or gets more from the main process than its kind of page may.
- A host reaches a file, address or program that its manifest did not ask for or the person did not grant, or gets out of the `vm` context that checks them. What such code could then do, which Hosts lists under the outer wall, is part of the same report.
- A package install or update takes an archive that does not match its release's hash or comes from another repository, or unpacks outside its folder.
- An update of cadflow itself skips its hash check, or something reads the Onshape sign-in from an installed cadflow.

These are not vulnerabilities on their own:

- Page code doing what the person turned it on for. A package's page code can do anything the person can do in Onshape and send what it reads to any site. [Packages in a tab](https://cadflow.dev/contribute/internals/architecture/packages/#packages-in-a-tab) says why its world policy cannot stop that.
- A program that holds the control token or is paired at full access changing anything, or a program at act access changing the model where the person chose allow.
- A program a host was granted doing what that program does.
- An attack that already needs the control token, the person's user folder or their browser profile.
- A choice that [Releases and updates](https://cadflow.dev/contribute/internals/release/) makes on purpose: unsigned builds, Electron running as Node for hosts and the command line, and cookies in plain text on a run from source.
- A problem in Onshape itself. Report those to Onshape.
