import { spawn } from 'node:child_process';
import type { GitHubSignIn } from '@cadflow/contracts/package-install';
import { OperationError } from './operations.ts';

/**
 * Runs the GitHub CLI with these arguments: its exit code and what it wrote, or null when it is not
 * installed. `long` is for a run that waits on the person, as signing in does.
 */
export type Run = (args: string[], options?: { onError?: (text: string) => void; long?: boolean }) => Promise<{ code: number; out: string } | null>;

const host = ['--hostname', 'github.com'];
const devicePage = 'https://github.com/login/device';
// How long a token gh gave is used before gh is asked again, so a search or install asks it once.
const tokenKept = 60_000;

/**
 * The person's GitHub sign-in, borrowed from the GitHub CLI as T3 Code and other tools do: cadflow
 * keeps no token of its own on disk. It asks gh for the token when it talks to GitHub, and signs in
 * through gh's own browser sign-in.
 */
export class GitHubCli {
  #state: GitHubSignIn;
  readonly #run: Run | null;
  readonly #open: (url: string) => void;
  readonly #onChange: () => void;
  #token: { value: Promise<string | null>; until: number } | null = null;
  #signingIn: Promise<void> | null = null;
  // The token GitHub refused. gh keeps giving it until the person signs in again, and a new one is used.
  #refused: string | null = null;
  // Counts refreshes, so one that finishes after a newer one leaves the newer answer standing.
  #generation = 0;
  #refreshing: Promise<void> = Promise.resolve();
  // The token the shown sign-in was read with. gh giving another, as after switching accounts, is read again.
  #seen: string | null = null;
  readonly #now: () => number;

  constructor(options: { run: Run | null; open: (url: string) => void; onChange: () => void; now?: () => number }) {
    this.#run = options.run;
    this.#now = options.now ?? Date.now;
    this.#open = options.open;
    this.#onChange = options.onChange;
    this.#state = options.run ? { cli: 'signed-out', code: null } : { cli: 'missing' };
  }

  get state(): GitHubSignIn {
    return this.#state;
  }

  /**
   * Asks gh again who is signed in, as after the person signs in or out of it elsewhere. Signed in
   * means gh gives a token, which gh 2.17 and later can say without the network; the name is
   * asked of GitHub, and left out when it cannot answer. A token GitHub refuses, revoked or expired,
   * is signed out, so the person can sign in again.
   */
  refresh(): Promise<void> {
    this.#refreshing = this.#refresh();
    return this.#refreshing;
  }

  async #refresh(): Promise<void> {
    const generation = ++this.#generation;
    const stale = () => generation !== this.#generation;
    this.#token = null;
    if (!this.#run) return;
    const answer = await this.#run(['auth', 'token', ...host]);
    if (stale()) return;
    if (!answer) return this.#set({ cli: 'missing' });
    const token = answer.code === 0 ? answer.out.trim() : '';
    this.#seen = token || null;
    if (!token) return this.#signedOut();
    let refused = false;
    const user = await this.#run(['api', 'user', ...host, '--jq', '.login'], { onError: (text) => (refused ||= /\bHTTP 401\b/.test(text)) });
    if (stale()) return;
    // A refused token stays refused until GitHub takes it again, not merely when GitHub cannot be asked.
    this.#refused = refused || (token === this.#refused && user?.code !== 0) ? token : null;
    this.#token = { value: Promise.resolve(token), until: this.#now() + tokenKept };
    if (this.#refused) return this.#signedOut();
    // A code on screen stays until gh's sign-in ends, which reads who signed in itself.
    if (this.#state.cli === 'signed-out' && this.#state.code) return;
    this.#set({ cli: 'signed-in', login: (user?.code === 0 && user.out.trim()) || null });
  }

  /** The person's GitHub token, or null when gh is missing or signed out. */
  token(): Promise<string | null> {
    if (!this.#run) return Promise.resolve(null);
    if (!this.#token || this.#token.until <= this.#now()) {
      const value = this.#run(['auth', 'token', ...host]).then((answer) => (answer?.code === 0 && answer.out.trim() ? answer.out.trim() : null));
      this.#token = { value, until: this.#now() + tokenKept };
    }
    return this.#token.value.then((token) => {
      if (token !== this.#seen) void this.refresh();
      return token === this.#refused ? null : token;
    });
  }

  /** GitHub refused `token` for a request: the sign-in shows signed out, unless gh has a newer token by now. */
  refused(token: string): void {
    if (token !== this.#seen) return;
    this.#refused = token;
    this.#token = null;
    this.#signedOut();
  }

  /**
   * Signs in through gh's browser sign-in: shows the one-time code gh gives, opens GitHub's page to
   * enter it, and ends once gh says who signed in. Asked again while it waits, it opens the page again.
   */
  signIn(): Promise<void> {
    if (!this.#run) return Promise.reject(new OperationError('failed', 'Install the GitHub CLI from cli.github.com, then sign in.'));
    if (this.#signingIn) {
      if (this.#state.cli === 'signed-out' && this.#state.code) this.#open(devicePage);
      return this.#signingIn;
    }
    this.#signingIn = this.#signIn(this.#run).finally(() => (this.#signingIn = null));
    return this.#signingIn;
  }

  async #signIn(run: Run): Promise<void> {
    let opened = false;
    // gh's output can arrive in pieces, so the code is looked for in all of it.
    let said = '';
    const onError = (text: string) => {
      said += text;
      const code = codeIn(said);
      if (code) this.#set({ cli: 'signed-out', code });
      if (code && !opened) {
        opened = true;
        this.#open(devicePage);
      }
    };
    const answer = await run(['auth', 'login', '--web', ...host, '--git-protocol', 'https', '--skip-ssh-key'], { onError, long: true });
    if (!answer) {
      this.#set({ cli: 'missing' });
      throw new OperationError('failed', 'The GitHub CLI is not installed. Install it from cli.github.com, then sign in.');
    }
    this.#set({ cli: 'signed-out', code: null });
    // A newer refresh, started by a request meanwhile, has the last word on who signed in.
    let latest = this.refresh();
    await latest;
    while (this.#refreshing !== latest) await (latest = this.#refreshing);
    if (this.#state.cli === 'signed-in') return;
    // gh's last word, past the code and the page it prints, says why, such as the code running out.
    const why = said
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !codeIn(line) && !line.includes(devicePage))
      .at(-1);
    throw new OperationError('failed', `Signing in to GitHub did not finish${why ? `: ${why}` : ''}. Try again, and enter the code on the page GitHub opens.`);
  }

  // Signed out, keeping the one-time code on screen while a sign-in waits for the person.
  #signedOut(): void {
    this.#set({ cli: 'signed-out', code: this.#signingIn && this.#state.cli === 'signed-out' ? this.#state.code : null });
  }

  #set(state: GitHubSignIn): void {
    this.#state = state;
    this.#onChange();
  }
}

const codeIn = (text: string) => /\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/.exec(text)?.[1];

/**
 * A Run that starts the first of `programs` that is installed. Only a program that is not there
 * counts as not installed; one that cannot start fails, with the reason in what it wrote. A run
 * that hangs, as gh does on a locked keyring, is stopped, so a search waits on it for seconds at
 * most; one that waits on the person gets as long as GitHub's one-time code lasts.
 */
export function runProgram(programs: string[], limits = { short: 10_000, long: 16 * 60_000 }): Run {
  return async (args, options = {}) => {
    for (const program of programs) {
      const answer = await new Promise<{ code: number; out: string } | null>((resolve) => {
        const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: options.long ? limits.long : limits.short });
        let out = '';
        child.stdout.setEncoding('utf8').on('data', (text: string) => (out += text));
        child.stderr.setEncoding('utf8').on('data', (text: string) => options.onError?.(text));
        child.on('error', (error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return resolve(null);
          options.onError?.(`${program} could not start: ${error.message}\n`);
          resolve({ code: 1, out: '' });
        });
        child.on('close', (code) => resolve({ code: code ?? 1, out }));
      });
      if (answer) return answer;
    }
    return null;
  };
}
