# Contributing

- **One problem per PR,** with every change that fix needs across packages, tests and docs. Cleanups, refactors and a second fix go in their own PRs.
- **Proof that it works.** Scenario output, before-and-after pictures for anything visible, a short recording for motion. "Tests pass" is not proof. Upload it to the PR; never commit it.
- **A decision log.** List each choice made without the maintainer, the options weighed and why this one.
- **Checks.** Run `npm run check:changed` before you push. CI runs `npm run check` on Linux and Windows.

Agents and people follow the same rules, in [AGENTS.md](AGENTS.md).
