# Security

To report a vulnerability, use [GitHub's private report form](https://github.com/UpRightUpDown/cadflow/security/advisories/new), not an issue. We answer there, and the fix goes into the next release. Older releases get no fixes.

## What counts

A report counts when it crosses one of the boundaries in [the process table](https://cadflow.dev/contribute/internals/architecture/#processes) or [outside control](https://cadflow.dev/contribute/internals/control/#the-trust-boundary). For example:

- A program on the computer drives cadflow without a token or a pairing the person allowed.
- A package reaches a file, address or program that its manifest did not ask for or the person did not grant.
- A page or a package tab reaches cadflow's own screens or the main process.

These are not vulnerabilities on their own:

- A package does what the person turned it on for. A package can see and change the Onshape page it runs in.
- An attack that already needs the control token or the person's user folder.
- A limit that [Hosts](https://cadflow.dev/contribute/internals/architecture/hosts/#hosts) lists as one the walls do not cover.
- A problem in Onshape itself. Report those to Onshape.
