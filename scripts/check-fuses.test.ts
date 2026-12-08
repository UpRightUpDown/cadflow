import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkFuses } from './check-fuses.ts';

// A stand-in for an Electron binary: Electron's fuse sentinel, the wire's version and length, then
// one character per fuse. The first fuse is RunAsNode, the second EnableCookieEncryption.
function fakeElectron(path: string, wire: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const sentinel = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
  writeFileSync(path, Buffer.concat([Buffer.from('code before'), Buffer.from(sentinel), Buffer.from([1, wire.length]), Buffer.from(wire), Buffer.from('code after')]));
}

const macFramework = 'cadflow.app/Contents/Frameworks/Electron Framework.framework/Electron Framework';

describe('checkFuses', () => {
  it('passes when every packaged app has cookie encryption and running as Node on', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cadflow-fuses-'));
    fakeElectron(join(dist, 'win-unpacked/cadflow.exe'), '11000000');
    fakeElectron(join(dist, 'linux-unpacked/cadflow'), '11000000');
    fakeElectron(join(dist, 'mac-arm64', macFramework), '11000000');
    await expect(checkFuses(dist)).resolves.toHaveLength(3);
  });

  it('fails, naming the app, when a packaged app has cookie encryption off', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cadflow-fuses-'));
    fakeElectron(join(dist, 'win-unpacked/cadflow.exe'), '11000000');
    fakeElectron(join(dist, 'mac', macFramework), '10000000');
    await expect(checkFuses(dist)).rejects.toThrow(/cookie encryption is off in .*cadflow\.app/i);
  });

  it('fails, naming the app, when a packaged app cannot run as Node, which package hosts need', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cadflow-fuses-'));
    fakeElectron(join(dist, 'win-unpacked/cadflow.exe'), '01000000');
    await expect(checkFuses(dist)).rejects.toThrow(/running as node is off in .*cadflow\.exe.*runAsNode/i);
  });

  it('fails when the folder holds no packaged app, so a wrong path never passes', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cadflow-fuses-'));
    writeFileSync(join(dist, 'builder-debug.yml'), '');
    await expect(checkFuses(dist)).rejects.toThrow(/no packaged cadflow/i);
  });
});
