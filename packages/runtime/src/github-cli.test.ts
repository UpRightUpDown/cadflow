import { describe, expect, it } from 'vitest';
import { GitHubCli, runProgram, type Run } from './github-cli.ts';

// A GitHub CLI that answers as gh does, signed in as `login` or not at all. `offline` leaves GitHub
// unreachable, so only what gh keeps on this computer answers. `signIn` holds the login until it resolves.
// `revoked` keeps a token GitHub refuses, as gh does after the person revokes it on github.com.
function fakeGh(options: { login?: string; signsInAs?: string; offline?: boolean; revoked?: boolean; signIn?: Promise<void> } = {}) {
  let login = options.login;
  const run: Run = async (args, { onError } = {}) => {
    const command = args.slice(0, 2).join(' ');
    if (command === 'auth token') return login ? { code: 0, out: 'gho_secret\n' } : { code: 1, out: '' };
    if (command === 'api user') {
      if (options.revoked) onError?.('gh: Bad credentials (HTTP 401)\n');
      if (options.offline) onError?.('error connecting to api.github.com\n');
      return login && !options.offline && !options.revoked ? { code: 0, out: `${login}\n` } : { code: 1, out: '' };
    }
    if (command === 'auth login') {
      onError?.('\n! One-time code (4A98-51BF) copied to clipboard\nOpen this URL to continue in your web browser: https://github.com/login/device\n');
      await options.signIn;
      login = options.signsInAs;
      return { code: login ? 0 : 1, out: '' };
    }
    return { code: 1, out: '' };
  };
  return { run };
}

const cli = (run: Run | null, opened: string[] = []) => new GitHubCli({ run, open: (url) => opened.push(url), onChange: () => {} });

describe('the GitHub CLI', () => {
  it('says who is signed in, and gives their token', async () => {
    const gh = cli(fakeGh({ login: 'acme' }).run);
    await gh.refresh();
    expect(gh.state).toEqual({ cli: 'signed-in', login: 'acme' });
    expect(await gh.token()).toBe('gho_secret');
  });

  it('says it is signed in, without a name, when GitHub cannot be reached', async () => {
    const gh = cli(fakeGh({ login: 'acme', offline: true }).run);
    await gh.refresh();
    expect(gh.state).toEqual({ cli: 'signed-in', login: null });
    expect(await gh.token()).toBe('gho_secret');
  });

  it('offers to sign in again when GitHub refuses the token gh keeps, and gives no token', async () => {
    const gh = cli(fakeGh({ login: 'acme', revoked: true }).run);
    await gh.refresh();
    expect(gh.state).toEqual({ cli: 'signed-out', code: null });
    expect(await gh.token()).toBeNull();
  });

  it('keeps a refused token out of use after the minute it is kept, until gh signs in again', async () => {
    let now = 0;
    const gh = new GitHubCli({ run: fakeGh({ login: 'acme', revoked: true }).run, open: () => {}, onChange: () => {}, now: () => now });
    await gh.refresh();
    now += 10 * 60_000;
    expect(await gh.token()).toBeNull();
  });

  it('keeps the one-time code on screen when the screen asks gh again during a sign-in', async () => {
    let finish = () => {};
    const gh = cli(fakeGh({ login: 'acme', revoked: true, signsInAs: 'acme', signIn: new Promise((resolve) => (finish = resolve)) }).run);
    const signingIn = gh.signIn();
    await new Promise((resolve) => setImmediate(resolve));
    await gh.refresh();
    expect(gh.state).toEqual({ cli: 'signed-out', code: '4A98-51BF' });
    finish();
    await signingIn.catch(() => {});
  });

  it('gives no token when nobody is signed in', async () => {
    const gh = cli(fakeGh().run);
    await gh.refresh();
    expect(gh.state).toEqual({ cli: 'signed-out', code: null });
    expect(await gh.token()).toBeNull();
  });

  it('says when the GitHub CLI is not installed, and gives no token', async () => {
    const gh = cli(async () => null);
    await gh.refresh();
    expect(gh.state).toEqual({ cli: 'missing' });
    expect(await gh.token()).toBeNull();
  });

  it('asks the GitHub CLI for nothing when the run has none', async () => {
    const gh = cli(null);
    await gh.refresh();
    expect(gh.state).toEqual({ cli: 'missing' });
    expect(await gh.token()).toBeNull();
  });

  it('signs in through the GitHub CLI: shows its one-time code, opens GitHub, then says who signed in', async () => {
    const opened: string[] = [];
    const seen: unknown[] = [];
    const gh: GitHubCli = new GitHubCli({ run: fakeGh({ signsInAs: 'acme' }).run, open: (url) => opened.push(url), onChange: () => seen.push(gh.state) });
    await gh.signIn();
    expect(seen).toContainEqual({ cli: 'signed-out', code: '4A98-51BF' });
    expect(opened).toEqual(['https://github.com/login/device']);
    expect(gh.state).toEqual({ cli: 'signed-in', login: 'acme' });
    expect(await gh.token()).toBe('gho_secret');
  });

  it('opens GitHub\'s page again when asked to sign in while the code waits', async () => {
    const opened: string[] = [];
    let finish = () => {};
    const gh = cli(fakeGh({ signsInAs: 'acme', signIn: new Promise((resolve) => (finish = resolve)) }).run, opened);
    const first = gh.signIn();
    await new Promise((resolve) => setImmediate(resolve));
    const again = gh.signIn();
    expect(opened).toEqual(['https://github.com/login/device', 'https://github.com/login/device']);
    finish();
    await Promise.all([first, again]);
    expect(gh.state).toEqual({ cli: 'signed-in', login: 'acme' });
  });

  it('says when signing in did not finish, as a failure the palette and Packages screen show', async () => {
    const gh = cli(fakeGh().run);
    await expect(gh.signIn()).rejects.toMatchObject({ code: 'failed', message: expect.stringContaining('did not finish') });
    expect(gh.state).toEqual({ cli: 'signed-out', code: null });
    await expect(cli(null).signIn()).rejects.toMatchObject({ code: 'failed', message: expect.stringContaining('cli.github.com') });
  });

  it('runs a program and finds out when it is not there', async () => {
    expect(await runProgram(['cadflow-no-such-program'])(['--version'])).toBeNull();
    const node = await runProgram([process.execPath])(['-e', 'process.stdout.write("out"); process.stderr.write("err")'], { onError: (text) => expect(text).toBe('err') });
    expect(node).toEqual({ code: 0, out: 'out' });
  });

  it('stops a program that hangs, as gh does on a locked keyring', async () => {
    const hung = await runProgram([process.execPath], { short: 200, long: 200 })(['-e', 'setTimeout(() => {}, 60_000)']);
    expect(hung?.code).not.toBe(0);
  });
});
