// Fails the run in CI when one test file takes too long. Files run side by side, so the slowest one
// sets how long everyone waits, and many quick tests that each pass their own limit can add up to
// minutes. Not used on a developer's computer, where other work slows tests down.
import type { Reporter, TestModule } from 'vitest/node';

// In CI the slowest file that waits only for real work takes about 10 s. The rest is room for a
// slow runner.
const budgetSeconds = 40;

/** @public Vitest loads it by the path in vitest.config.ts. */
export default class SlowTests implements Reporter {
  onTestModuleEnd(module: TestModule): void {
    const seconds = module.diagnostic().duration / 1000;
    if (seconds <= budgetSeconds) return;
    console.error(
      `${module.moduleId} took ${Math.round(seconds)} s, over the ${budgetSeconds} s one test file may take. Use vi.useFakeTimers() instead of waiting in real time.`,
    );
    process.exitCode = 1;
  }
}
