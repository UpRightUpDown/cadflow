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
  // GitHub refused the token gh keeps, so it is not used until gh is asked again.
  #refused = false;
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
  async refresh(): Promise<void> {
    this.#token = null;
    this.#refused = false;
    if (!this.#run) return;
    const answer = await this.#run(['auth', 'token', ...host]);
    if (!answer) return this.#set({ cli: 'missing' });
    const token = answer.code === 0 ? answer.out.trim() : '';
    if (!token) return this.#signedOut();
    let refused = false;
    const user = await this.#run(['api', 'user', ...host, '--jq', '.login'], { onError: (text) => (refused ||= /\bHTTP 401\b/.test(text)) });
    this.#refused = refused;
    this.#token = { value: Promise.resolve(token), until: this.#now() + tokenKept };
    if (refused) return this.#signedOut();
    this.#set({ cli: 'signed-in', login: (user?.code === 0 && user.out.trim()) || null });
  }

  /** The person's GitHub token, or null when gh is missing or signed out. */
  token(): Promise<string | null> {
    if (!this.#run || this.#refused) return Promise.resolve(null);
    if (this.#token && this.#token.until > this.#now()) return this.#token.value;
    const value = this.#run(['auth', 'token', ...host]).then((answer) => (answer?.code === 0 && answer.out.trim() ? answer.out.trim() : null));
    this.#token = { value, until: this.#now() + tokenKept };
    return value;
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
    const onError = (text: string) => {
      const code = /\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/.exec(text)?.[1];
      if (code) this.#set({ cli: 'signed-out', code });
      if (code && !opened) {
        opened = true;
        this.#open(devicePage);
      }
    };
    const answer = await run(['auth', 'login', '--web', ...host, '--git-protocol', 'https', '--skip-ssh-key'], { onError, long: true });
    if (!answer) return this.#set({ cli: 'missing' });
    this.#set({ cli: 'signed-out', code: null });
    await this.refresh();
    if (this.#state.cli !== 'signed-in') throw new OperationError('failed', 'Signing in to GitHub did not finish. Try again, and enter the code on the page GitHub opens.');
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

/**
 * A Run that starts the first of `programs` that is installed. A run that hangs, as gh does on a
 * locked keyring, is stopped, so a search waits on it for seconds at most; one that waits on the
 * person gets as long as GitHub's one-time code lasts.
 */
export function runProgram(programs: string[], limits = { short: 10_000, long: 16 * 60_000 }): Run {
  return async (args, options = {}) => {
    for (const program of programs) {
      const answer = await new Promise<{ code: number; out: string } | null>((resolve) => {
        const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: options.long ? limits.long : limits.short });
        let out = '';
        child.stdout.setEncoding('utf8').on('data', (text: string) => (out += text));
        child.stderr.setEncoding('utf8').on('data', (text: string) => options.onError?.(text));
        child.on('error', () => resolve(null));
        child.on('close', (code) => resolve({ code: code ?? 1, out }));
      });
      if (answer) return answer;
    }
    return null;
  };
}
