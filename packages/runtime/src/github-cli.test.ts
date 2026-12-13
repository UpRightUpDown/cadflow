import { describe, expect, it } from 'vitest';
import { GitHubCli, runProgram, type Run } from './github-cli.ts';

// A GitHub CLI that answers as gh does, signed in as `login` or not at all.
function fakeGh(options: { login?: string; signsInAs?: string } = {}) {
  const asked: string[][] = [];
  let login = options.login;
  const run: Run = async (args, onError) => {
    asked.push(args);
    const command = args.slice(0, 2).join(' ');
    if (command === 'auth status') {
      const hosts = login ? { 'github.com': [{ state: 'success', active: true, host: 'github.com', login }] } : {};
      return { code: 0, out: JSON.stringify({ hosts }) };
    }
    if (command === 'auth token') return login ? { code: 0, out: 'gho_secret\n' } : { code: 1, out: '' };
    if (command === 'auth login') {
      onError?.('\n! One-time code (4A98-51BF) copied to clipboard\nOpen this URL to continue in your web browser: https://github.com/login/device\n');
      login = options.signsInAs;
      return { code: login ? 0 : 1, out: '' };
    }
    return { code: 1, out: '' };
  };
  return { run, asked };
}

const cli = (run: Run | null, opened: string[] = []) => new GitHubCli({ run, open: (url) => opened.push(url), onChange: () => {} });

describe('the GitHub CLI', () => {
  it('says who is signed in, and gives their token', async () => {
    const gh = cli(fakeGh({ login: 'acme' }).run);
    await gh.refresh();
    expect(gh.state).toEqual({ cli: 'signed-in', login: 'acme' });
    expect(await gh.token()).toBe('gho_secret');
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

  it('says when signing in did not finish', async () => {
    const gh = cli(fakeGh().run);
    await expect(gh.signIn()).rejects.toMatchObject({ code: 'not-signed-in' });
    expect(gh.state).toEqual({ cli: 'signed-out', code: null });
  });

  it('runs a program and finds out when it is not there', async () => {
    expect(await runProgram(['cadflow-no-such-program'])(['--version'])).toBeNull();
    const node = await runProgram([process.execPath])(['-e', 'process.stdout.write("out"); process.stderr.write("err")'], (text) => expect(text).toBe('err'));
    expect(node).toEqual({ code: 0, out: 'out' });
  });
});
