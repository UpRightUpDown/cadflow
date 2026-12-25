import { describe, expect, it } from 'vitest';
import { importProblem as check, workspaceOf } from './layers.ts';

const importProblem = (file: string, source: string) => check(file, source, '/repo');

const file = (workspace: string) => `/repo/${workspace}/src/thing.ts`;

describe('importProblem', () => {
  it('lets a layer call the one below it and the shared packages', () => {
    expect(importProblem(file('packages/runtime'), '@cadflow/toolkit/selection')).toBeNull();
    expect(importProblem(file('packages/runtime'), '@cadflow/contracts/messages')).toBeNull();
    expect(importProblem(file('packages/toolkit'), '@cadflow/ui/window')).toBeNull();
    expect(importProblem(file('apps/desktop'), '@cadflow/runtime/commands')).toBeNull();
    expect(importProblem(file('apps/desktop'), '@cadflow/control/server')).toBeNull();
    expect(importProblem(file('packages/control'), '@cadflow/runtime/commands')).toBeNull();
    expect(importProblem(file('packages/control'), '@cadflow/featurescript/check')).toBeNull();
    expect(importProblem(file('packages/testing'), '@cadflow/control/client')).toBeNull();
    expect(importProblem(file('packages/testing'), '@cadflow/api/acme.ts')).toBeNull();
  });

  it('stops a layer reaching up', () => {
    expect(importProblem(file('packages/toolkit'), '@cadflow/runtime/commands')).toMatch(/toolkit may not import from runtime/);
    expect(importProblem(file('packages/runtime'), '@cadflow/control/server')).toMatch(/runtime may not/);
  });

  it("lets testing read Onshape's addresses from the toolkit, and nothing else there", () => {
    expect(importProblem(file('packages/testing'), '@cadflow/toolkit/onshape-address')).toBeNull();
    expect(importProblem(file('packages/testing'), '@cadflow/toolkit/selection')).toMatch(/testing may not import from toolkit/);
    expect(importProblem(file('packages/control'), '@cadflow/toolkit/onshape-address')).toMatch(/control may not/);
  });

  it("keeps a paired program's client and the station out of cadflow's insides", () => {
    expect(importProblem(file('apps/station'), '@cadflow/client/client')).toBeNull();
    expect(importProblem(file('apps/station'), '@cadflow/ui/components/button')).toBeNull();
    expect(importProblem(file('packages/client'), '@cadflow/contracts/control')).toBeNull();
    expect(importProblem(file('apps/station'), '@cadflow/runtime/commands')).toMatch(/station may not/);
    expect(importProblem(file('apps/station'), '@cadflow/control/client')).toMatch(/station may not/);
    expect(importProblem(file('apps/station'), '@cadflow/desktop/src/main/tabs')).toMatch(/station may not/);
    expect(importProblem(file('packages/client'), '@cadflow/runtime/operations')).toMatch(/client may not/);
    expect(importProblem(file('packages/client'), '@cadflow/control/control-file')).toMatch(/client may not/);
    expect(importProblem(file('packages/agent'), '@cadflow/client/client')).toBeNull();
    expect(importProblem(file('packages/agent'), '@cadflow/control/control-file')).toMatch(/agent may not/);
  });

  it('stops a layer reaching past its neighbor', () => {
    expect(importProblem(file('apps/desktop'), '@cadflow/toolkit/selection')).toMatch(/desktop may not/);
    expect(importProblem(file('packages/control'), '@cadflow/toolkit/selection')).toMatch(/control may not/);
  });

  it('keeps the shared packages free of the layers', () => {
    expect(importProblem(file('packages/contracts'), '@cadflow/ui/window')).toMatch(/contracts may not/);
    expect(importProblem(file('packages/ui'), '@cadflow/runtime/commands')).toMatch(/ui may not/);
    expect(importProblem(file('packages/api'), '@cadflow/contracts/package')).toMatch(/api may not/);
    expect(importProblem(file('packages/featurescript'), '@cadflow/control/client')).toMatch(/featurescript may not/);
  });

  it('stops a relative path into another package', () => {
    expect(importProblem(file('packages/runtime'), '../../toolkit/src/selection.ts')).toMatch(/by its package name/);
    expect(importProblem(file('packages/runtime'), '../../control')).toMatch(/by its package name/);
  });

  it('keeps the app out of the api and the docs site, which only the build scripts and scenarios read', () => {
    expect(importProblem(file('apps/desktop'), '@cadflow/api/cadflow.d.ts?raw')).toMatch(/desktop may not import from api/);
    expect(importProblem(file('apps/desktop'), '../../docs/src/plain-markdown')).toMatch(/by its package name/);
    expect(importProblem(file('apps/desktop'), '@cadflow/docs/plain-markdown')).toMatch(/desktop may not import from docs/);
    expect(importProblem(file('apps/docs'), '@cadflow/ui/tokens.css?raw')).toBeNull();
  });

  it('reads the workspace from the repo root, not from a nested folder', () => {
    expect(importProblem('/repo/packages/toolkit/src/packages/host/x.ts', '@cadflow/runtime/commands')).toMatch(/toolkit may not/);
    expect(workspaceOf('/repo/packages/runtime/src/packages/toolkit/a.ts', '/repo')).toBe('runtime');
  });

  it('ignores other imports and files outside the packages', () => {
    expect(importProblem(file('packages/runtime'), 'zod')).toBeNull();
    expect(importProblem(file('packages/runtime'), './other.ts')).toBeNull();
    expect(importProblem('/repo/scripts/check.ts', '@cadflow/toolkit/selection')).toBeNull();
  });
});
