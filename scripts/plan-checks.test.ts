import { describe, expect, it } from 'vitest';
import { planChecks, type Workspace } from './plan-checks.ts';

const workspaces: Workspace[] = [
  { dir: '.', name: 'root', projects: ['tsconfig.json'], dependsOn: [] },
  { dir: 'apps/desktop', name: '@cadflow/desktop', projects: ['tsconfig.node.json', 'tsconfig.web.json'], dependsOn: ['@cadflow/ui'] },
  { dir: 'packages/ui', name: '@cadflow/ui', projects: [], dependsOn: [] },
  { dir: 'packages/runtime', name: '@cadflow/runtime', projects: ['tsconfig.json'], dependsOn: [] },
];

describe('planChecks', () => {
  it('lints only the changed code files', () => {
    const plan = planChecks(['apps/desktop/src/main/index.ts', 'README.md', 'build/icon.png'], workspaces);
    expect(plan.lint).toEqual(['apps/desktop/src/main/index.ts']);
  });

  it('typechecks the workspace a file belongs to', () => {
    const plan = planChecks(['packages/runtime/src/commands.ts'], workspaces);
    expect(plan.projects).toEqual(['packages/runtime/tsconfig.json']);
  });

  it('typechecks the workspaces that depend on a changed one', () => {
    const plan = planChecks(['packages/ui/src/window.ts'], workspaces);
    expect(plan.projects).toEqual(['apps/desktop/tsconfig.node.json', 'apps/desktop/tsconfig.web.json']);
  });

  it('puts files outside apps and packages under the root project', () => {
    const plan = planChecks(['scripts/check-changed.ts'], workspaces);
    expect(plan.projects).toEqual(['tsconfig.json']);
  });

  it('checks the api docs when one of their sources changes', () => {
    expect(planChecks(['docs/api/guides/01_first-package.md'], workspaces).docs).toBe(true);
    expect(planChecks(['packages/contracts/src/shell.ts'], workspaces).docs).toBe(true);
    expect(planChecks(['packages/api/cadflow.d.ts'], workspaces).docs).toBe(true);
    expect(planChecks(['scripts/api-docs.ts'], workspaces).docs).toBe(true);
    expect(planChecks(['packages/runtime/src/commands.ts', 'docs/user/packages.md'], workspaces).docs).toBe(false);
  });

  it('checks everything when shared config changes', () => {
    const plan = planChecks(['package-lock.json'], workspaces);
    expect(plan.everything).toBe(true);
  });

  it('typechecks a workspace whose TypeScript or package config changed', () => {
    expect(planChecks(['apps/desktop/tsconfig.web.json'], workspaces).projects).toEqual([
      'apps/desktop/tsconfig.node.json',
      'apps/desktop/tsconfig.web.json',
    ]);
    expect(planChecks(['packages/runtime/package.json'], workspaces).projects).toEqual([
      'packages/runtime/tsconfig.json',
    ]);
    expect(planChecks(['tsconfig.json'], workspaces).everything).toBe(true);
  });

  it('typechecks the dependents of a deleted file without linting or testing it', () => {
    const plan = planChecks(['packages/ui/src/window.ts'], workspaces, ['packages/ui/src/window.ts']);
    expect(plan.projects).toEqual(['apps/desktop/tsconfig.node.json', 'apps/desktop/tsconfig.web.json']);
    expect(plan.lint).toEqual([]);
    expect(plan.tests).toEqual([]);
  });

  it('runs the tests related to changed code', () => {
    const plan = planChecks(['apps/desktop/src/main/profile.ts', 'docs/x.md'], workspaces);
    expect(plan.tests).toEqual(['apps/desktop/src/main/profile.ts']);
  });
});
