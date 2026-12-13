import { CircleAlert, FolderOpen, Star } from 'lucide-react';
import { useState } from 'react';
import type { PackageInfo } from '@cadflow/contracts/package';
import { packagesAgree, packagesChooseFolder, packagesDecline, packagesInstall, packagesSearch, type GitHubSignIn } from '@cadflow/contracts/package-install';
import { commandsRun } from '@cadflow/contracts/shell';
import { Button } from '@cadflow/ui/components/button';
import { Input } from '@cadflow/ui/components/input';
import { Kbd } from '@cadflow/ui/components/kbd';
import { Tooltip } from '@cadflow/ui/components/tooltip';
import { call, failureMessage } from '../bridge.ts';

type Found = Awaited<ReturnType<typeof search>>[number];
const search = async (words: string) => (await call(packagesSearch, { words })).results;

// A GitHub address or owner/repo is installed; any other words are searched for.
const address = /^\s*((https?:\/\/)?(www\.)?github\.com\/\S+|[\w.-]+\/[\w.-]+)\s*$/i;

/** Where a package comes from, in a few words. */
export function sourceText(item: PackageInfo): string | null {
  if (item.source.type === 'github') return `From ${item.source.repo}, release ${item.source.tag}`;
  if (item.source.type === 'folder') return `Loaded in place from ${item.source.path}. cadflow never updates it.`;
  return null;
}

/** What a package adds: its commands with their first keys, then how many settings. */
export function Adds({ item, limit = 6, className = 'mt-1.5' }: { item: PackageInfo; limit?: number; className?: string }) {
  const shown = item.commands.slice(0, limit);
  if (shown.length === 0 && item.settings.length === 0) return null;
  return (
    <ul aria-label={`What ${item.name} adds`} className={`${className} flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground`}>
      {shown.map((command) => (
        <li key={command.id} className="flex items-center gap-1.5">
          {command.title}
          {command.keys[0] && <Kbd keys={command.keys[0]} />}
        </li>
      ))}
      {item.commands.length > shown.length && <li className="text-muted-foreground">and {item.commands.length - shown.length} more</li>}
      {item.settings.length > 0 && <li className="text-muted-foreground">{item.settings.length === 1 ? '1 setting' : `${item.settings.length} settings`}</li>}
    </ul>
  );
}

export function Alert({ text }: { text: string }) {
  return (
    <p role="alert" className="mt-1 flex max-w-[60ch] items-start gap-1.5 text-xs text-warning">
      <CircleAlert aria-hidden className="mt-px size-3.5 shrink-0" strokeWidth={1.75} />
      <span>{text}</span>
    </p>
  );
}

/**
 * A package waiting to be installed: everything the person needs to decide whether to trust it,
 * before any of it is installed or runs.
 */
function Review({ item }: { item: PackageInfo }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const agree = () => {
    setBusy(true);
    call(packagesAgree, { id: item.id, ...(item.review ? { review: item.review } : {}) }).then(
      () => setError(null),
      (failure: unknown) => {
        setBusy(false);
        setError(failureMessage(failure));
      },
    );
  };
  const decline = () => void call(packagesDecline, { id: item.id }).catch((failure: unknown) => setError(failureMessage(failure)));
  const from = sourceText(item);
  return (
    <section aria-label={`Install ${item.name}?`} className="rounded-md border border-border bg-surface px-4 py-3">
      <div className="flex items-baseline gap-2">
        <h3 className="text-sm font-semibold text-foreground">{item.name}</h3>
        <span className="text-xs text-muted-foreground tabular-nums">{item.version}</span>
        <span className="text-xs text-muted-foreground">by {item.developer}</span>
      </div>
      {from && <p className="mt-0.5 text-xs text-muted-foreground">{from}</p>}
      {item.description && <p className="mt-1.5 max-w-[60ch] text-xs text-foreground">{item.description}</p>}
      <dl className="mt-2 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-xs">
        <dt className="text-muted-foreground">Adds</dt>
        <dd>{item.commands.length === 0 && item.settings.length === 0 ? <span className="text-foreground">Nothing you can see</span> : <Adds item={item} limit={12} className="" />}</dd>
        <dt className="text-muted-foreground">Asks for</dt>
        <dd className="max-w-[60ch] text-foreground">{item.reaches.length === 0 ? 'Nothing: it does not run in your tabs.' : item.reaches.join(' ')}</dd>
        {item.needs.some((need) => !need.optional) && (
          <>
            <dt className="text-muted-foreground">Needs</dt>
            <dd className="text-foreground">{item.needs.filter((need) => !need.optional).map((need) => need.id).join(', ')}</dd>
          </>
        )}
      </dl>
      {error && <Alert text={error} />}
      <div className="mt-3 flex gap-2">
        <Button disabled={busy} onClick={agree}>
          Install and turn on
        </Button>
        <Button variant="ghost" disabled={busy} onClick={decline}>
          Cancel
        </Button>
      </div>
    </section>
  );
}

// The shape of a review while the package downloads. It does not move: nothing repaints while waiting.
function ReviewShape() {
  return (
    <div aria-label="Getting the package" aria-busy className="rounded-md border border-border bg-surface px-4 py-3">
      <div className="h-4 w-40 rounded-sm bg-muted" />
      <div className="mt-2 h-3 w-64 rounded-sm bg-muted" />
      <div className="mt-3 h-3 w-full max-w-[420px] rounded-sm bg-muted" />
      <div className="mt-1.5 h-3 w-full max-w-[360px] rounded-sm bg-muted" />
      <div className="mt-3 h-7 w-36 rounded-md bg-muted" />
    </div>
  );
}

/** How private packages are reached: through the GitHub CLI's sign-in, which the person can start from here. */
function PrivatePackages({ github }: { github: GitHubSignIn }) {
  const [error, setError] = useState<string | null>(null);
  const signIn = () => {
    setError(null);
    call(commandsRun, { id: 'packages.signInToGitHub' }).catch((failure: unknown) => setError(failureMessage(failure)));
  };
  return (
    <div aria-label="Private packages" className="text-xs text-muted-foreground">
      {github.cli === 'signed-in' && (
        <p>
          Private repositories you can read show too: the GitHub CLI is signed in
          {github.login && (
            <>
              {' '}
              as <span className="text-foreground">{github.login}</span>
            </>
          )}
          .
        </p>
      )}
      {github.cli === 'signed-out' && github.code !== null && (
        <p className="flex items-center gap-2">
          <span>
            Enter <span className="font-semibold tracking-wide text-foreground select-all">{github.code}</span> on GitHub's sign-in page.
          </span>
          <Button size="sm" variant="ghost" onClick={signIn}>
            Open the page again
          </Button>
        </p>
      )}
      {github.cli === 'signed-out' && github.code === null && (
        <p className="flex items-center gap-2">
          To get packages from private repositories, sign in to GitHub.
          <Button size="sm" variant="ghost" onClick={signIn}>
            Sign in to GitHub
          </Button>
        </p>
      )}
      {github.cli === 'missing' && <p>To get packages from private repositories, install the GitHub CLI from cli.github.com, then sign in.</p>}
      {error && <Alert text={error} />}
    </div>
  );
}

/**
 * Getting packages: paste a GitHub address or search GitHub, or pick a folder. What
 * comes back waits below for review.
 */
export function GetPackages({ installs, github }: { installs: PackageInfo[]; github: GitHubSignIn }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<'install' | 'search' | null>(null);
  const [found, setFound] = useState<Found[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const install = (from: string) => {
    setBusy('install');
    setError(null);
    call(packagesInstall, { from }).then(
      () => {
        setBusy(null);
        // The review below takes the results' place, so none is left saying it can be installed.
        setFound(null);
        if (from === text) setText('');
      },
      (failure: unknown) => {
        setBusy(null);
        setError(failureMessage(failure));
      },
    );
  };
  const submit = () => {
    if (address.test(text)) return install(text.trim());
    setBusy('search');
    setError(null);
    search(text).then(
      (results) => {
        setBusy(null);
        setFound(results);
      },
      (failure: unknown) => {
        setBusy(null);
        setError(failureMessage(failure));
      },
    );
  };
  const folder = () => {
    setError(null);
    call(packagesChooseFolder, {}).catch((failure: unknown) => setError(failureMessage(failure)));
  };

  return (
    <section aria-labelledby="get-packages" className="flex flex-col gap-2">
      <h2 id="get-packages" className="text-md font-semibold text-foreground">
        Get a package
      </h2>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim()) submit();
        }}
      >
        <Input
          aria-label="GitHub address or words to search for"
          placeholder="Paste a GitHub address, or search GitHub"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            // Esc leaves the field empty first, then closes the screen.
            if (event.key === 'Escape' && text) {
              event.preventDefault();
              setText('');
            }
          }}
        />
        <Button type="submit" variant="outline" disabled={!text.trim() || busy !== null}>
          {address.test(text) ? 'Get' : 'Search'}
        </Button>
        <Tooltip label="Load a package from a folder on this computer, where it is">
          <Button variant="ghost" onClick={folder}>
            <FolderOpen className="size-4" strokeWidth={1.75} />
            Add a folder
          </Button>
        </Tooltip>
      </form>
      <PrivatePackages github={github} />
      {error && <Alert text={error} />}
      {busy === 'search' && <p className="text-xs text-muted-foreground">Searching GitHub…</p>}
      {found && busy !== 'search' && (
        <ul aria-label="Found on GitHub" className="divide-y divide-border">
          {found.length === 0 && <li className="py-2 text-xs text-muted-foreground">No GitHub repository with the cadflow-package topic matches "{text}".</li>}
          {found.map((result) => (
            <li key={result.repo} className="flex items-center gap-4 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="text-sm text-foreground">{result.repo}</span>
                  <span className="flex items-center gap-0.5 text-xs text-muted-foreground tabular-nums">
                    <Star aria-label="stars" className="size-3" strokeWidth={1.75} />
                    {result.stars}
                  </span>
                </div>
                {result.description && <p className="truncate text-xs text-muted-foreground">{result.description}</p>}
              </div>
              {result.installed ? (
                <span className="text-xs text-muted-foreground">Installed</span>
              ) : (
                <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => install(result.repo)}>
                  Review
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {busy === 'install' && <ReviewShape />}
      {installs.map((item) => (
        <Review key={`${item.id}:${item.version}:${item.folder}`} item={item} />
      ))}
    </section>
  );
}
