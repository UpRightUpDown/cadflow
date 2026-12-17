// For tests: a package's isolated world as a vm context, with the browser globals the page
// runtime's world code wraps. Each world gets its own copies, since that code patches them.
import { createContext } from 'node:vm';

export function fakeWorld(api: unknown, more: Record<string, unknown> = {}): Record<string, unknown> {
  return createContext({
    __cadflowRaw: api,
    console: Object.fromEntries(['log', 'info', 'debug', 'warn', 'error'].map((level) => [level, () => {}])),
    addEventListener: () => {},
    // Looked up at each call, so fake timers turned on after the world was made still move it.
    setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args),
    clearTimeout: (id: Parameters<typeof clearTimeout>[0]) => clearTimeout(id),
    setInterval: (...args: Parameters<typeof setInterval>) => setInterval(...args),
    clearInterval: (id: Parameters<typeof clearInterval>[0]) => clearInterval(id),
    // A frame is a timer here.
    requestAnimationFrame: (fn: (time: number) => void) => setTimeout(() => fn(performance.now()), 16),
    cancelAnimationFrame: (id: Parameters<typeof clearTimeout>[0]) => clearTimeout(id),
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
