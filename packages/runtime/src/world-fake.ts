// For tests: a package's isolated world as a vm context, with the browser globals the page
// runtime's world code wraps. Each world gets its own copies, since that code patches them.
import { createContext } from 'node:vm';

export function fakeWorld(api: unknown, more: Record<string, unknown> = {}): Record<string, unknown> {
  return createContext({
    __cadflowRaw: api,
    console: Object.fromEntries(['log', 'info', 'debug', 'warn', 'error'].map((level) => [level, () => {}])),
    addEventListener: () => {},
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    // A frame is a timer here, so fake timers move frames too.
    requestAnimationFrame: (fn: (time: number) => void) => setTimeout(() => fn(performance.now()), 16),
    cancelAnimationFrame: clearTimeout,
    EventTarget: class extends EventTarget {},
    Event,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    WeakRef,
    ...more,
  });
}
