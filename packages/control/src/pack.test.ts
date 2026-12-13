import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pack } from './pack.ts';

// A package with only a tab, whose page sits where the archive leaves it out or keeps it.
function withTab(page: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'cadflow-pack-'));
  const manifest = { id: 'acme', name: 'Acme', version: '1.0.0', developer: 'Acme', tabs: [{ id: 'acme.parts', title: 'Parts', page }] };
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify(manifest));
  mkdirSync(join(folder, page, '..'), { recursive: true });
  writeFileSync(join(folder, page), '<title>Parts</title>');
  return folder;
}

describe('pack', () => {
  it("refuses a tab's page the archive would leave out, and packs one it keeps", () => {
    expect(() => pack(withTab('node_modules/ui/parts.html'), mkdtempSync(join(tmpdir(), 'cadflow-out-')))).toThrow(/acme\.parts tab's page/);
    expect(pack(withTab('tabs/parts.html'), mkdtempSync(join(tmpdir(), 'cadflow-out-'))).archive).toMatch(/acme-1\.0\.0\.zip$/);
  });
});
