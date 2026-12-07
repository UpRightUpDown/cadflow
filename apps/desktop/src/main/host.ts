// What a package's host process runs: the host runtime, which runs the package's host code (PRD
// "Work outside the page"). Electron starts one of these per package that needs one.
import { startHost } from '@cadflow/runtime/host-runtime';

const port = process.parentPort;
startHost({
  post: (message) => port.postMessage(message),
  onMessage: (listener) => port.on('message', (event) => listener(event.data)),
});
// A promise the package's code let fail is the package's to handle; it does not stop the host.
process.on('unhandledRejection', () => port.postMessage({ type: 'log', level: 'error', message: 'A promise in the host code failed and nothing handled it.' }));
