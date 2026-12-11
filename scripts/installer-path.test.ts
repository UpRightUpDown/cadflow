import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// The installer's PATH edit (build/cadflow-path.ps1), run against a scratch key under
// HKEY_CURRENT_USER, never the real Environment key. A PATH cut short or re-typed would break the
// person's other programs, so the test holds the rest of the value to the byte.
const script = join(import.meta.dirname, '../build/cadflow-path.ps1');
const key = `Software\\cadflow-test-${process.pid}`;
const folder = 'C:\\Users\\me\\AppData\\Local\\Programs\\cadflow\\resources\\bin';

function edit(action: 'add' | 'remove'): void {
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, action, folder, key]);
}

function set(type: 'REG_SZ' | 'REG_EXPAND_SZ', value: string): void {
  execFileSync('reg', ['add', `HKCU\\${key}`, '/v', 'Path', '/t', type, '/d', value, '/f']);
}

/** The value as stored, unexpanded, with its type; null when there is none. */
function stored(): { type: string; value: string } | null {
  try {
    const out = execFileSync('reg', ['query', `HKCU\\${key}`, '/v', 'Path'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const [, type, value] = /Path\s+(REG_\w+)\s+(.*)\r?\n/.exec(out) ?? [];
    return type ? { type, value: value ?? '' } : null;
  } catch {
    return null;
  }
}

// Each edit starts powershell.exe as the installer does, which takes a second or more on a busy
// machine, so a test with three edits needs more than vitest's 5 s.
describe.runIf(process.platform === 'win32')('the installer PATH edit', { timeout: 30_000 }, () => {
  afterEach(() => {
    execFileSync('reg', ['delete', `HKCU\\${key}`, '/f'], { stdio: 'ignore' });
  });

  it('adds the folder once and takes only it away, keeping the rest of a long PATH as it was', () => {
    const before = `%USERPROFILE%\\bin;${Array.from({ length: 60 }, (_, i) => `C:\\Tools\\tool-number-${i}\\bin`).join(';')}`;
    expect(before.length).toBeGreaterThan(1024);
    set('REG_EXPAND_SZ', before);
    edit('add');
    edit('add');
    expect(stored()).toEqual({ type: 'REG_EXPAND_SZ', value: `${before};${folder}` });
    edit('remove');
    expect(stored()).toEqual({ type: 'REG_EXPAND_SZ', value: before });
  });

  it('keeps a PATH that ends in a separator as it was', () => {
    set('REG_SZ', 'C:\\Tools;');
    edit('add');
    edit('remove');
    expect(stored()).toEqual({ type: 'REG_SZ', value: 'C:\\Tools;' });
  });

  it('makes a PATH when there is none, and removes it again', () => {
    set('REG_SZ', '');
    execFileSync('reg', ['delete', `HKCU\\${key}`, '/v', 'Path', '/f'], { stdio: 'ignore' });
    edit('add');
    expect(stored()).toEqual({ type: 'REG_EXPAND_SZ', value: folder });
    edit('remove');
    expect(stored()).toBe(null);
  });
});
