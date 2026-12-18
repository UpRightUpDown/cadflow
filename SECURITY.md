# Security

To report a vulnerability, use [GitHub's private report form](https://github.com/UpRightUpDown/cadflow/security/advisories/new), not an issue. We answer there, and the fix goes into the next release. Older releases get no fixes.

## What counts

A problem counts when it gets past a boundary that [Architecture](https://cadflow.dev/contribute/internals/architecture/), [Outside control](https://cadflow.dev/contribute/internals/control/), [How packages run](https://cadflow.dev/contribute/internals/architecture/packages/), [Getting packages and running hosts](https://cadflow.dev/contribute/internals/architecture/hosts/) or [Releases and updates](https://cadflow.dev/contribute/internals/release/) promises. For example:

**Outside programs**

- Another computer reaches outside control, or a web page in any browser makes cadflow act.
- A program drives cadflow without a token, or pairs itself.
- Another account without administrator rights reads the control token, on macOS or Linux.
- A paired program does more than its access level allows, reaches another program's runs, starts a command or gets a change to the model through after it is unpaired or lowered, or uses a one-connection pairing beyond that connection.
- A change that Outside control counts as a program's goes through without the person's choice for it.
- A program calls a package's function or hears its events when the person has not let programs reach that package, or makes that choice itself.

**Pages and packages**

- The toolkit or a package's page code starts in a page that is not an Onshape document.
- A web page in a tab reaches a package's world or its `cadflow`, or gets a permission beyond full screen, clipboard writes and pointer lock.
- A package, in an Onshape tab, a tab of its own or its host, speaks as another package, calls one it does not need, or reads what another draws.
- A package runs one of cadflow's own commands or one only the person runs, such as the answer to a change that waits.
- A package tab reaches the network or another package's files, or gets any permission.
- A page other than cadflow's shell calls an operation through the shell's bridge, or gets more from the main process than its kind of page may.
- A package stops the person from turning it off, removing it, closing its tab or quitting.

**Hosts**

- A host reaches a file, address or program that its manifest did not ask for or the person did not grant, or gets out of the `vm` context that checks it. What such code could then do, which the hosts page lists under the outer wall, is part of the same report.
- A host gets a chosen folder that holds the user folder or the profile, or a picked file inside either.

**Installs and updates**

- A package install or update takes an archive that does not match its release's hash or comes from another repository, or unpacks outside its folder.
- An update that asks for more, or a package that changed after the person's review, applies without the person agreeing.
- An update of cadflow itself skips its hash check.
- Starting an installed cadflow with `NODE_OPTIONS`, `--inspect` or `--remote-debugging-port` reaches the Onshape session or runs code in it.

## What does not count

These are not vulnerabilities on their own:

- Page code doing what the person turned it on for. A package's page code can do anything the person can do in Onshape and send what it reads to any site. How packages run says why its world policy cannot stop that.
- A program that holds the control token or is paired at full access changing the model or running what its access allows, or a program at act access changing the model where the person chose allow.
- What a package does after a program's call into it answers or in answer to something a program changed, and a change already allowed when the person's choice or the program's pairing changes. Outside control says which changes count as the program's.
- A program a host was granted doing what that program does.
- An attack that already needs the control token, the person's own access to their user folder or browser profile, or code of its own running as the person, unless it then gets past one of the boundaries above.
- A choice that Releases and updates makes on purpose: unsigned builds, Electron running as Node for hosts and the command line, cookies in plain text on a run from source or under a fixed key on Linux without a secret store, and no check of `app.asar` on Linux.
- A problem in Onshape itself. Report those to Onshape.
