// For tests: a host's process, run in the test's own process by the real host runtime.
import { AsyncResource } from 'node:async_hooks';
import type { HostMessage, MainToHost } from '@cadflow/contracts/host';
import { startHost } from './host-runtime.ts';
import type { HostProcess } from './hosts.ts';

let pids = 100;

// A host's process, run in this process by the real host runtime. Killing it drops its messages,
// as a process that ended would. Its messages arrive in the context it was started in, as a real
// process's pipe delivers them.
export class FakeHostProcess implements HostProcess {
  readonly pid = pids++;
  alive = true;
  /** A hung host answers nothing, not even a ping. */
  hung = false;
  /** The memory it says it uses, in bytes. */
  memory = 0;
  #toHost!: (message: MainToHost) => void;
  #listeners: ((message: unknown) => void)[] = [];
  #exits: (() => void)[] = [];
  constructor() {
    const deliver = AsyncResource.bind((message: HostMessage) => this.alive && this.#listeners.forEach((l) => l(message)));
    startHost({
      post: (message: HostMessage) => {
        if (!this.alive || this.hung) return;
        queueMicrotask(() => deliver(message));
      },
      onMessage: (listener) => (this.#toHost = listener),
      memory: () => this.memory,
    });
  }
  /** Hears a message as if the host had sent it, such as one still on its way when something changed. */
  fromHost(message: HostMessage): void {
    this.#listeners.forEach((l) => l(message));
  }
  post(message: MainToHost): void {
    if (this.alive) this.#toHost(message);
  }
  onMessage(listener: (message: unknown) => void): void {
    this.#listeners.push(listener);
  }
  onExit(listener: () => void): void {
    this.#exits.push(listener);
  }
  kill(): void {
    if (!this.alive) return;
    this.alive = false;
    queueMicrotask(() => this.#exits.forEach((l) => l()));
  }
}
