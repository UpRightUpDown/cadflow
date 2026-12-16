// The `cadflow` a package's own tab gets: its settings, functions it may call, its own commands, a notice and the log,
// each answered by the main process as the package whose address the tab shows.
import { contextBridge, ipcRenderer } from 'electron';
import { channels } from '@cadflow/contracts/channels';
import type { PackageTabAnswer, PackageTabCall } from '@cadflow/contracts/package-tab';
import { reportTextFocus } from './editable.ts';

reportTextFocus();

// Answers cross into the page as they came. The page's side makes an error of one, so its code
// can read `code` as page code does: an error thrown across worlds keeps only its message.
const raw = {
  ask: (call: PackageTabCall): Promise<PackageTabAnswer> => ipcRenderer.invoke(channels.packageTab, call),
  setting: (id: string): PackageTabAnswer => ipcRenderer.sendSync(channels.packageTabSetting, id) as PackageTabAnswer,
};

contextBridge.executeInMainWorld({
  // Everything this function uses is inside it: it is sent to the page's world as text.
  func: (bridge: typeof raw) => {
    const thrown = (answer: PackageTabAnswer) => {
      if (!('error' in answer)) return answer.value;
      const error = new Error(answer.error.message) as Error & { code: string };
      error.code = answer.error.code;
      throw error;
    };
    const words = (parts: unknown[]) =>
      parts
        .map((part) => {
          if (typeof part === 'string') return part;
          try {
            return JSON.stringify(part) ?? String(part);
          } catch {
            return String(part);
          }
        })
        .join(' ');
    const api = {
      settings: Object.freeze({ get: (id: string) => thrown(bridge.setting(String(id))) }),
      functions: Object.freeze({ call: async (id: string, args: object = {}) => thrown(await bridge.ask({ type: 'call', function: String(id), args: args as Record<string, never> })) }),
      commands: Object.freeze({
        run: async (id: string, args: object = {}, options: { tab?: number } = {}) =>
          thrown(await bridge.ask({ type: 'command', id: String(id), args: args as Record<string, never>, ...(options?.tab === undefined ? {} : { tab: options.tab }) })),
      }),
      notify: (text: string) => void bridge.ask({ type: 'notify', text: String(text) }),
      log: (...parts: unknown[]) => void bridge.ask({ type: 'log', level: 'info', text: words(parts) }),
    };
    Object.defineProperty(window, 'cadflow', { value: Object.freeze(api), enumerable: true });
  },
  args: [raw],
});
