import { z } from 'zod';
import { defineOperation } from './operation.ts';
import { packageInfo, packageNotFound } from './package.ts';

// Getting, updating and removing packages.

export const githubSignIn = z
  .discriminatedUnion('cli', [
    z.object({ cli: z.literal('missing') }),
    z.object({ cli: z.literal('signed-out'), code: z.string().nullable().describe('The one-time code to enter on GitHub, while signing in') }),
    z.object({ cli: z.literal('signed-in'), login: z.string().nullable().describe('The GitHub account, or null when GitHub could not be asked') }),
  ])
  .describe("The person's GitHub sign-in, borrowed from the GitHub CLI, which lets cadflow get and update packages from private repositories");
export type GitHubSignIn = z.infer<typeof githubSignIn>;

const fetchErrors = {
  'bad-address': 'The address names no GitHub repository and no folder on this computer.',
  'no-release': "GitHub has no release of the repository, or the repository is private and the GitHub CLI is not signed in to an account that can read it.",
  'no-archive': 'The latest release has no cadflow-package.json, or it does not name an archive attached to the release.',
  'hash-mismatch': "The archive does not match the SHA-512 in the release's cadflow-package.json, so cadflow refused it.",
  'too-large': 'The archive is larger than cadflow takes.',
  'github-failed': 'GitHub could not be reached, refused the request, or sent something cadflow could not read. The message says which.',
  invalid: 'The archive or folder holds no package cadflow can use. The message names the file and line.',
  installed: 'A package with that id, or one that starts the same way, is already installed. Remove it first.',
  waiting: 'A package with that id already waits for review. Install it or cancel it first.',
};

export const packagesInstall = defineOperation({
  name: 'packages.install',
  description:
    "Get a package ready to install, from a GitHub repository's latest release or from a folder on this computer, and show it on the Packages screen for the person to review. A release's archive is downloaded and checked against the SHA-512 in its cadflow-package.json. Nothing is installed until packages.agree: until then the packages folder and packages.json are unchanged.",
  access: 'full',
  args: z.object({
    from: z
      .string()
      .min(1)
      .describe("A GitHub repository, as owner/repo or its address such as https://github.com/acme/notes, or a folder's full path"),
  }),
  result: z.object({ package: packageInfo.describe('The package as it will be installed: what it adds and what it asks for') }),
  errors: fetchErrors,
});

export const packagesAgree = defineOperation({
  name: 'packages.agree',
  description:
    'Install a package that waits for review and turn it on, or apply an update that waits because it asks for more. Installing and turning on are one step: if the package cannot be turned on, nothing is installed and it still waits. The install or update finishes whole or changes nothing. It runs the command of the same name.',
  access: 'full',
  args: z.object({
    id: z.string().describe("The waiting package's id"),
    review: z.string().optional().describe("The review value of what the person saw: the package's review, or its update's. If something else waits now, nothing is installed"),
  }),
  result: z.object({ package: packageInfo }),
  errors: {
    'nothing-waiting': 'No install or update of that package waits for review.',
    changed: 'What waits is not what was reviewed: another release, or a picked folder that changed since. Review it again.',
    needs: 'It cannot be turned on: a package it requires is missing or cannot be used. The message names it. Nothing was installed.',
    invalid: 'It cannot be turned on: its manifest has a mistake. Nothing was installed.',
    installed: 'A package with that id was installed meanwhile. Remove it first.',
    'not-saved': 'The packages folder or packages.json could not be written. Nothing changed.',
    'other-repository': "An update's address now holds another repository than the one the package was installed from. The update is dropped, and the package's refused says so.",
    'no-release': "GitHub has no repository at an update's address. Nothing changed, and the update still waits.",
    'github-failed': fetchErrors['github-failed'],
  },
});

export const packagesDecline = defineOperation({
  name: 'packages.decline',
  description: 'Drop an install or an update that waits for review. Nothing is installed. A declined update is offered again when the next check finds it.',
  access: 'full',
  args: z.object({ id: z.string() }),
  result: z.object({}),
  errors: { 'nothing-waiting': 'No install or update of that package waits for review.' },
});

export const packagesRemove = defineOperation({
  name: 'packages.remove',
  description:
    "Remove a package: turn it off and delete its folder from the packages folder. A package loaded from a folder the person picked is only forgotten; its folder stays. The person's values for its settings stay in settings.json, ready for when it comes back, unless settings is true. Its secrets are cleared either way.",
  access: 'full',
  args: z.object({
    id: z.string(),
    settings: z.boolean().default(false).describe("Also remove the person's values for its settings from settings.json"),
  }),
  result: z.object({}),
  errors: { ...packageNotFound, 'not-saved': 'The package, its secrets, its settings or packages.json could not be changed. The message says whether the package is still installed, and whether its secrets are cleared.' },
});

export const packagesSearch = defineOperation({
  name: 'packages.search',
  description:
    "Search GitHub for repositories marked with the cadflow-package topic: public ones, and, for a caller with full access, the private ones the person's GitHub account can read when the GitHub CLI is signed in. Install one with packages.install.",
  access: 'read',
  args: z.object({ words: z.string().max(200).default('').describe('Words to search for. Empty lists every package repository') }),
  result: z.object({
    results: z.array(
      z.object({
        repo: z.string().describe('Such as acme/notes'),
        description: z.string(),
        stars: z.number().int(),
        installed: z.boolean().describe('Whether a package from this repository is installed'),
      }),
    ),
  }),
  errors: { 'github-failed': 'GitHub could not be reached or refused the search. The message says why, such as its limit on requests.' },
});

export const packagesCheckUpdates = defineOperation({
  name: 'packages.checkUpdates',
  description:
    "Look for a newer release of each package installed from GitHub. One that asks for nothing more than the installed version is installed at once, whole or not at all, and keeps the person's settings. One that asks for more waits for packages.agree. cadflow also checks by itself, on the schedule of its own updates.",
  access: 'full',
  args: z.object({}),
  result: z.object({
    updated: z.array(z.string()).describe('The packages updated, by id'),
    waiting: z.array(z.string()).describe('The packages whose update waits for the person'),
    failed: z.array(z.object({ id: z.string(), message: z.string() })).describe('The packages whose check failed, each left as it was'),
  }),
  errors: {},
});

export const packagesDev = defineOperation({
  name: 'packages.dev',
  description:
    "Load a package from a folder on this computer where it is, and run it: a developer's one call after each build, as `cadflow dev` makes. A package loaded from that folder is read again and restarted in every tab, or turned on if it is off. Otherwise it is installed from the folder and turned on at once, with no review, since the program asking holds full access. It runs the packages.reload, packages.turnOn or packages.agree command.",
  access: 'full',
  args: z.object({ folder: z.string().min(1).describe("The package folder's full path") }),
  result: z.object({
    package: packageInfo,
    logAfter: z.number().int().min(-1).describe("Where the package's log stood before it started: pass it to packages.log as after to read what its start logged"),
  }),
  errors: {
    ...fetchErrors,
    ...packageNotFound,
    needs: 'It cannot be turned on: a package it requires is missing or cannot be used. The message names it.',
    changed: 'The folder changed while it was read. Run it again.',
    'not-saved': 'The packages folder or packages.json could not be written. Nothing changed.',
  },
});

export const packagesChooseFolder = defineOperation({
  name: 'packages.chooseFolder',
  description:
    'Ask the person to pick a package folder in a dialog, then get it ready to install as packages.install does, on the Packages screen. It runs the packages.addFolder command, so a package listening for command.running hears it. Answers no package when the person cancels.',
  access: 'full',
  args: z.object({}),
  result: z.object({
    package: packageInfo.optional(),
    stoppedBy: z.string().optional().describe('The package that stopped it before the dialog opened, if one did'),
  }),
  errors: fetchErrors,
});
