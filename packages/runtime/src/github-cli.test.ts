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

  it('lets no older refresh undo a sign-in that finished after it started', async () => {
    let token = 'gho_old';
    let answer401 = () => {};
    const held = new Promise<void>((resolve) => (answer401 = resolve));
    const run: Run = async (args, { onError } = {}) => {
      const command = args.slice(0, 2).join(' ');
      if (command === 'auth token') return { code: 0, out: token };
      if (command === 'api user') {
        if (token === 'gho_new') return { code: 0, out: 'acme' };
        await held;
        onError?.('gh: Bad credentials (HTTP 401)\n');
        return { code: 1, out: '' };
      }
      token = 'gho_new';
      return { code: 0, out: '' };
    };
    const gh = cli(run);
    const older = gh.refresh();
    await new Promise((resolve) => setImmediate(resolve));
    await gh.signIn();
    answer401();
    await older;
    expect(gh.state).toEqual({ cli: 'signed-in', login: 'acme' });
    expect(await gh.token()).toBe('gho_new');
  });

  it('finishes a sign-in when a request asks gh for the token while the sign-in reads it', async () => {
    let signedIn = false;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let asked = 0;
    const run: Run = async (args) => {
      const command = args.slice(0, 2).join(' ');
      if (command === 'auth login') {
        signedIn = true;
        return { code: 0, out: '' };
      }
      if (command === 'auth token') {
        if (!signedIn) return { code: 1, out: '' };
        // The sign-in's own look at the token is slow; a request's look in the meantime is not.
        if (++asked === 1) await held;
        return { code: 0, out: 'gho_new' };
      }
      await named;
      return { code: 0, out: 'acme' };
    };
    let name = () => {};
    const named = new Promise<void>((resolve) => (name = resolve));
    const gh = cli(run);
    const signing = gh.signIn();
    await new Promise((resolve) => setImmediate(resolve));
    expect(await gh.token()).toBe('gho_new');
    release();
    await new Promise((resolve) => setImmediate(resolve));
    name();
    await expect(signing).resolves.toBeUndefined();
    expect(gh.state).toEqual({ cli: 'signed-in', login: 'acme' });
  });

  it('keeps a token GitHub refused out of use when GitHub cannot be reached to ask again', async () => {
    let offline = false;
    const run: Run = async (args) => (args[0] === 'auth' ? { code: 0, out: 'gho_secret' } : offline ? { code: 1, out: '' } : { code: 0, out: 'acme' });
    const gh = cli(run);
    await gh.refresh();
    gh.refused('gho_secret');
    offline = true;
    await gh.refresh();
    expect(gh.state).toEqual({ cli: 'signed-out', code: null });
    expect(await gh.token()).toBeNull();
  });

  it('shows signed out once gh has signed out elsewhere', async () => {
    let now = 0;
    let token = 'gho_secret';
    const run: Run = async (args) => (args[0] === 'auth' ? (token ? { code: 0, out: token } : { code: 1, out: '' }) : { code: 0, out: 'acme' });
    const gh = new GitHubCli({ run, open: () => {}, onChange: () => {}, now: () => now });
    await gh.refresh();
    token = '';
    now += 10 * 60_000;
    expect(await gh.token()).toBeNull();
    await new Promise((resolve) => setImmediate(resolve));
    expect(gh.state).toEqual({ cli: 'signed-out', code: null });
  });

  it('keeps the one-time code on screen until gh is done signing in, though a refresh finds a token meanwhile', async () => {
    let finish = () => {};
    const finished = new Promise<void>((resolve) => (finish = resolve));
    // gh already holds a token, as when cadflow offers to sign in before its first look at gh ends.
    const run: Run = async (args, { onError } = {}) => {
      if (args[1] === 'login') {
        onError?.('! One-time code (4A98-51BF) copied to clipboard\n');
        await finished;
        return { code: 0, out: '' };
      }
      return { code: 0, out: args[0] === 'auth' ? 'gho_secret' : 'acme' };
    };
    const gh = cli(run);
    const signing = gh.signIn();
    await gh.refresh();
    expect(gh.state).toEqual({ cli: 'signed-out', code: '4A98-51BF' });
    finish();
    await signing;
    expect(gh.state).toEqual({ cli: 'signed-in', login: 'acme' });
  });

  it('uses a new token gh gives after the person signs in outside cadflow', async () => {
    let now = 0;
    let token = 'gho_old';
    const run: Run = async (args, { onError } = {}) => {
      if (args[0] === 'auth') return { code: 0, out: token };
      if (token === 'gho_old') onError?.('gh: Bad credentials (HTTP 401)\n');
      return token === 'gho_old' ? { code: 1, out: '' } : { code: 0, out: 'acme' };
    };
    const gh = new GitHubCli({ run, open: () => {}, onChange: () => {}, now: () => now });
    await gh.refresh();
    expect(await gh.token()).toBeNull();
    token = 'gho_new';
    now += 10 * 60_000;
    expect(await gh.token()).toBe('gho_new');
  });

  it('signs out when a request finds GitHub refusing the token, but not for an older token', async () => {
    const gh = cli(fakeGh({ login: 'acme' }).run);
    await gh.refresh();
    gh.refused('gho_older');
    expect(gh.state).toEqual({ cli: 'signed-in', login: 'acme' });
    gh.refused('gho_secret');
    expect(gh.state).toEqual({ cli: 'signed-out', code: null });
    expect(await gh.token()).toBeNull();
  });

  it('asks again who is signed in when gh gives another token, as after switching accounts', async () => {
    let now = 0;
    let account = 'acme';
    const run: Run = async (args) => (args[0] === 'auth' ? { code: 0, out: `gho_${account}` } : { code: 0, out: account });
    const gh = new GitHubCli({ run, open: () => {}, onChange: () => {}, now: () => now });
    await gh.refresh();
    account = 'globex';
    now += 10 * 60_000;
    expect(await gh.token()).toBe('gho_globex');
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(gh.state).toEqual({ cli: 'signed-in', login: 'globex' });
  });

  it("finds the one-time code when gh's output arrives in pieces", async () => {
    const opened: string[] = [];
    const run: Run = async (args, { onError } = {}) => {
      if (args[1] !== 'login') return { code: 1, out: '' };
      onError?.('! One-time code (4A98-');
      onError?.('51BF) copied to clipboard\n');
      return { code: 1, out: '' };
    };
    const seen: unknown[] = [];
    const gh: GitHubCli = new GitHubCli({ run, open: (url) => opened.push(url), onChange: () => seen.push(gh.state) });
    await gh.signIn().catch(() => {});
    expect(seen).toContainEqual({ cli: 'signed-out', code: '4A98-51BF' });
    expect(opened).toEqual(['https://github.com/login/device']);
  });

  it('fails a sign-in when the GitHub CLI is gone, and says so', async () => {
    const gh = cli(async () => null);
    await expect(gh.signIn()).rejects.toMatchObject({ code: 'failed', message: expect.stringContaining('cli.github.com') });
    expect(gh.state).toEqual({ cli: 'missing' });
  });

  it("says what gh said when a sign-in fails", async () => {
    const gh = cli(async (args, { onError } = {}) => {
      if (args[1] === 'login') onError?.('error: the device flow was refused\n');
      return { code: 1, out: '' };
    });
    await expect(gh.signIn()).rejects.toMatchObject({ message: expect.stringContaining('the device flow was refused') });
  });

  it.runIf(process.platform !== 'win32')('tells a program that cannot start from one that is not installed', async () => {
    const said: string[] = [];
    const answer = await runProgram([process.cwd()])(['--version'], { onError: (text) => said.push(text) });
    expect(answer).not.toBeNull();
    expect(answer?.code).not.toBe(0);
    expect(said.join('')).toContain('EACCES');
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
