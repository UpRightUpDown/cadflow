import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkFuses } from './check-fuses.ts';

// A stand-in for an Electron binary: Electron's fuse sentinel, the wire's version and length, then
// one character per fuse, in Electron's order: RunAsNode, EnableCookieEncryption,
// EnableNodeOptionsEnvironmentVariable, EnableNodeCliInspectArguments,
// EnableEmbeddedAsarIntegrityValidation, OnlyLoadAppFromAsar, LoadBrowserProcessSpecificV8Snapshot,
// GrantFileProtocolExtraPrivileges, WasmTrapHandlers.
function fakeElectron(path: string, wire: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const sentinel = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
  writeFileSync(path, Buffer.concat([Buffer.from('code before'), Buffer.from(sentinel), Buffer.from([1, wire.length]), Buffer.from(wire), Buffer.from('code after')]));
}

const macFramework = 'cadflow.app/Contents/Frameworks/Electron Framework.framework/Electron Framework';
// What cadflow's packaging asks for.
const wanted = '110011001';

describe('checkFuses', () => {
  it('passes when every packaged app has every fuse as cadflow wants it', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cadflow-fuses-'));
    fakeElectron(join(dist, 'win-unpacked/cadflow.exe'), wanted);
    fakeElectron(join(dist, 'linux-unpacked/cadflow'), wanted);
    fakeElectron(join(dist, 'mac-arm64', macFramework), wanted);
    await expect(checkFuses(dist)).resolves.toHaveLength(3);
  });

  it('fails when NODE_OPTIONS and the --inspect flags still work, as they do with only cookie encryption turned on', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cadflow-fuses-'));
    fakeElectron(join(dist, 'win-unpacked/cadflow.exe'), '111100011');
    const check = checkFuses(dist);
    await expect(check).rejects.toThrow(/NODE_OPTIONS .*is on in .*cadflow\.exe.*enableNodeOptionsEnvironmentVariable: false/i);
    await expect(check).rejects.toThrow(/--inspect .*is on in .*enableNodeCliInspectArguments: false/i);
    await expect(check).rejects.toThrow(/integrity .*is off in .*enableEmbeddedAsarIntegrityValidation: true/i);
    await expect(check).rejects.toThrow(/only from app\.asar is off in .*onlyLoadAppFromAsar: true/i);
  });

  it('fails, naming the app, when a packaged app has cookie encryption off', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cadflow-fuses-'));
    fakeElectron(join(dist, 'win-unpacked/cadflow.exe'), wanted);
    fakeElectron(join(dist, 'mac', macFramework), '100011011');
    await expect(checkFuses(dist)).rejects.toThrow(/cookie encryption is off in .*cadflow\.app/i);
  });

  it('fails when file:// pages keep their extra privileges', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cadflow-fuses-'));
    fakeElectron(join(dist, 'win-unpacked/cadflow.exe'), '110011011');
    await expect(checkFuses(dist)).rejects.toThrow(/file:\/\/ pages extra privileges is on in .*grantFileProtocolExtraPrivileges: false/i);
  });

  it('fails, naming the app, when a packaged app cannot run as Node, which package hosts need', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cadflow-fuses-'));
    fakeElectron(join(dist, 'win-unpacked/cadflow.exe'), '010011011');
    await expect(checkFuses(dist)).rejects.toThrow(/running as node is off in .*cadflow\.exe.*runAsNode: true/i);
  });

  it('fails when Electron has a fuse the check does not know, so an upgrade decides it', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cadflow-fuses-'));
    fakeElectron(join(dist, 'win-unpacked/cadflow.exe'), `${wanted}1`);
    await expect(checkFuses(dist)).rejects.toThrow(/fuse 9, .*not known/i);
  });

  it('fails when Electron has fewer fuses than the check knows', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cadflow-fuses-'));
    fakeElectron(join(dist, 'win-unpacked/cadflow.exe'), wanted.slice(0, 8));
    await expect(checkFuses(dist)).rejects.toThrow(/WebAssembly .*missing/i);
  });

  it('fails when the folder holds no packaged app, so a wrong path never passes', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cadflow-fuses-'));
    writeFileSync(join(dist, 'builder-debug.yml'), '');
    await expect(checkFuses(dist)).rejects.toThrow(/no packaged cadflow/i);
  });
});
