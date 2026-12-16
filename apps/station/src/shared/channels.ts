// The IPC channels between the station's main process and its window. Kept apart from state.ts so
// the preload carries no schema library.
export const channels = { state: 'station:state', request: 'station:request' } as const;
