import type { StationBridge } from '../preload/index.ts';

declare global {
  interface Window {
    /** The preload's bridge to the station's main process. */
    station: StationBridge;
  }
}
