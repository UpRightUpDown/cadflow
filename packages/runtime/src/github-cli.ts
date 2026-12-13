import { spawn } from 'node:child_process';
import { z } from 'zod';
import { OperationError } from './operations.ts';

/** Whether the GitHub CLI is there, and who it is signed in to GitHub as. `code` is the one-time code while signing in. */
export type GitHubSignIn = { cli: 'missing' } | { cli: 'signed-out'; code: string | null } | { cli: 'signed-in'; login: string };

/** Runs the GitHub CLI with these arguments: its exit code and what it wrote, or null when it is not installed. */
export type Run = (args: string[], onError?: (text: string) => void) => Promise<{ code: number; out: string } | null>;

const host = ['--hostname', 'github.com'];
const statusAnswer = z.object({
  hosts: z.record(z.string(), z.array(z.object({ state: z.string(), active: z.boolean(), login: z.string() }))),
});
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

  constructor(options: { run: Run | null; open: (url: string) => void; onChange: () => void }) {
    this.#run = options.run;
    this.#open = options.open;
    this.#onChange = options.onChange;
    this.#state = options.run ? { cli: 'signed-out', code: null } : { cli: 'missing' };
  }

  get state(): GitHubSignIn {
    return this.#state;
  }

  /** Asks gh again who is signed in, as after the person signs in or out of it elsewhere. */
  async refresh(): Promise<void> {
    this.#token = null;
    if (!this.#run) return;
    const answer = await this.#run(['auth', 'status', '--active', ...host, '--json', 'hosts']);
    if (!answer) return this.#set({ cli: 'missing' });
    let parsed: z.infer<typeof statusAnswer> | null = null;
    try {
      parsed = statusAnswer.parse(JSON.parse(answer.out));
    } catch {
      // An answer gh's version does not give is read as signed out.
    }
    const account = parsed?.hosts['github.com']?.find((a) => a.active && a.state === 'success');
    this.#set(account ? { cli: 'signed-in', login: account.login } : { cli: 'signed-out', code: this.#signingIn && this.#state.cli === 'signed-out' ? this.#state.code : null });
  }

  /** The person's GitHub token, or null when gh is missing or signed out. */
  token(): Promise<string | null> {
    if (!this.#run) return Promise.resolve(null);
    if (this.#token && this.#token.until > Date.now()) return this.#token.value;
    const value = this.#run(['auth', 'token', ...host]).then((answer) => (answer?.code === 0 && answer.out.trim() ? answer.out.trim() : null));
    this.#token = { value, until: Date.now() + tokenKept };
    return value;
  }

  /**
   * Signs in through gh's browser sign-in: shows the one-time code gh gives, opens GitHub's page to
   * enter it, and ends once gh says who signed in.
   */
  signIn(): Promise<void> {
    if (!this.#run) return Promise.reject(new OperationError('no-github-cli', 'Install the GitHub CLI from cli.github.com, then sign in.'));
    this.#signingIn ??= this.#signIn(this.#run).finally(() => (this.#signingIn = null));
    return this.#signingIn;
  }

  async #signIn(run: Run): Promise<void> {
    let opened = false;
    const answer = await run(['auth', 'login', '--web', ...host, '--git-protocol', 'https', '--skip-ssh-key'], (text) => {
      const code = /\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/.exec(text)?.[1];
      if (code) this.#set({ cli: 'signed-out', code });
      if (code && !opened) {
        opened = true;
        this.#open('https://github.com/login/device');
      }
    });
    if (!answer) return this.#set({ cli: 'missing' });
    this.#set({ cli: 'signed-out', code: null });
    await this.refresh();
    if (this.#state.cli !== 'signed-in') throw new OperationError('not-signed-in', 'Signing in to GitHub did not finish. Try again, and enter the code on the page GitHub opens.');
  }

  #set(state: GitHubSignIn): void {
    this.#state = state;
    this.#onChange();
  }
}

/**
 * A Run that starts the first of `programs` that is installed. An app opened from the macOS Finder
 * does not get the shell's PATH, so the places Homebrew puts gh are named as well.
 */
export function runProgram(programs: string[]): Run {
  return async (args, onError) => {
    for (const program of programs) {
      const answer = await new Promise<{ code: number; out: string } | null>((resolve) => {
        const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        let out = '';
        child.stdout.setEncoding('utf8').on('data', (text: string) => (out += text));
        child.stderr.setEncoding('utf8').on('data', (text: string) => onError?.(text));
        child.on('error', () => resolve(null));
        child.on('close', (code) => resolve({ code: code ?? 1, out }));
      });
      if (answer) return answer;
    }
    return null;
  };
}
