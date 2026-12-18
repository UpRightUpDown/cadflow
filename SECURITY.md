# Security

To report a vulnerability, use [GitHub's private report form](https://github.com/UpRightUpDown/cadflow/security/advisories/new), not an issue. We answer there, and the fix goes into the next release. Older releases get no fixes.

## What counts

A report counts when it gets past a boundary that the docs on [processes](https://cadflow.dev/contribute/internals/architecture/#processes), [outside control](https://cadflow.dev/contribute/internals/control/#the-trust-boundary), [packages in a tab](https://cadflow.dev/contribute/internals/architecture/packages/#packages-in-a-tab) or [hosts](https://cadflow.dev/contribute/internals/architecture/hosts/#hosts) promise. For example:

- A program drives cadflow without a token, or a paired program does more than its [access level](https://cadflow.dev/contribute/internals/control/#access-levels) allows or gets a change past the person's approval.
- A web page in any browser makes cadflow act.
- A host reaches a file, address or program that its manifest did not ask for or the person did not grant, or gets out of the `vm` context that checks them.
- A package tab reaches the network, or a page or a package tab reaches cadflow's own screens or the main process.
- A package install or update takes an archive that does not match its release's hash, or a release from another repository than the one installed.

These are not vulnerabilities on their own:

- Page code doing what the person turned it on for. A package's page code can do anything the person can do in Onshape and send what it reads to any site. [Packages in a tab](https://cadflow.dev/contribute/internals/architecture/packages/#packages-in-a-tab) says why its world policy cannot stop that.
- An attack that already needs the control token, the person's user folder or their browser profile.
- A choice that [Releases and updates](https://cadflow.dev/contribute/internals/release/) makes on purpose: unsigned builds, Electron running as Node for hosts and the command line, and cookies in plain text on a run from source.
- A problem in Onshape itself. Report those to Onshape.
