// The window's only way to the station: it reads the state the main process shows and asks for
// one of the requests in shared/state.ts, which the main process checks.
import { contextBridge, ipcRenderer } from 'electron';
import { channels } from '../shared/channels.ts';
import type { StationRequest, StationState } from '../shared/state.ts';

const bridge = {
  /** Calls back with the station's state now and each time it changes. */
  onState(listener: (state: StationState) => void): () => void {
    const each = (_event: unknown, state: StationState) => listener(state);
    ipcRenderer.on(channels.state, each);
    void ipcRenderer.invoke(channels.state).then((state: StationState | null) => state && listener(state));
    return () => ipcRenderer.off(channels.state, each);
  },
  request: (request: StationRequest): Promise<void> => ipcRenderer.invoke(channels.request, request),
};

export type StationBridge = typeof bridge;

contextBridge.exposeInMainWorld('station', bridge);
