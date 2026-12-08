// What a package's host process runs: the host runtime, which runs the package's host code (PRD
// "Work outside the page"). cadflow starts one of these per package that needs one, as its own
// binary in Node mode under Node's permission model (packages/runtime/src/host-process.ts).
import type { MainToHost } from '@cadflow/contracts/host';
import { sealHostProcess } from '@cadflow/runtime/host-process';
import { startHost } from '@cadflow/runtime/host-runtime';

sealHostProcess();
// The programs a host runs are not Node: one built on Electron would start as bare Node with this.
delete process.env.ELECTRON_RUN_AS_NODE;
startHost({
  post: (message) => process.send?.(message, undefined, undefined, () => {}),
  onMessage: (listener) => process.on('message', (message) => listener(message as MainToHost)),
  memory: () => process.memoryUsage().rss,
});
// Without cadflow there is no one to answer: a host never outlives it.
process.on('disconnect', () => process.exit(0));
// A promise the package's code let fail is the package's to handle; it does not stop the host.
process.on('unhandledRejection', () => process.send?.({ type: 'log', level: 'error', message: 'A promise in the host code failed and nothing handled it.' }, undefined, undefined, () => {}));
