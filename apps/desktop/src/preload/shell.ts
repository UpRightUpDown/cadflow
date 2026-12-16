// The bridge between the shell's screens and the main process. The shell reaches cadflow only
// through operations, the same ones outside control calls.
import { contextBridge, ipcRenderer } from 'electron';
import { channels } from '@cadflow/contracts/channels';
import type { PreviewBounds, ShellCall, ShellEvent, ShellState, TourAnchor } from '@cadflow/contracts/shell';
import { reportTextFocus } from './editable.ts';

reportTextFocus();

let state: unknown = null;
const stateListeners = new Set<(state: unknown) => void>();
const eventListeners = new Set<(event: unknown) => void>();
ipcRenderer.on(channels.state, (_event, next: unknown) => {
  state = next;
  for (const listener of stateListeners) listener(next);
});
ipcRenderer.on(channels.event, (_event, next: unknown) => {
  for (const listener of eventListeners) listener(next);
});

const bridge = {
  call: (name: string, args: unknown, shows?: boolean): Promise<unknown> => ipcRenderer.invoke(channels.call, { name, args, shows } satisfies ShellCall),
  /** Calls back with every new state, starting with the latest one if it has come. */
  onState(listener: (state: ShellState) => void): () => void {
    const each = listener as (state: unknown) => void;
    stateListeners.add(each);
    if (state !== null) each(state);
    return () => stateListeners.delete(each);
  },
  onEvent(listener: (event: ShellEvent) => void): () => void {
    const each = listener as (event: unknown) => void;
    eventListeners.add(each);
    return () => eventListeners.delete(each);
  },
  setRecording: (recording: boolean) => ipcRenderer.send(channels.recording, recording),
  sayUnshown: (text: string) => ipcRenderer.send(channels.unshown, text),
  setTourAnchor: (anchor: TourAnchor | null) => ipcRenderer.send(channels.tourAnchor, anchor),
  preview: (bounds: PreviewBounds) => ipcRenderer.send(channels.preview, bounds),
};

contextBridge.exposeInMainWorld('cadflow', bridge);
