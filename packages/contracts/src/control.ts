import { z } from 'zod';
import { fieldProblems } from './value-type.ts';

// The messages of outside control: the control file a running cadflow leaves in its user folder,
// and JSON-RPC 2.0 over the WebSocket. apps/docs/src/content/docs/contribute/internals/control.mdoc explains the trust boundary.

/** Written to `<user folder>/control.json` while cadflow runs, readable only by its owner. */
export const controlFile = z.object({
  port: z.number().int().min(1).max(65535),
  token: z.string().min(32),
});
export type ControlFile = z.infer<typeof controlFile>;

export const controlFileName = 'control.json';

/**
 * Written to `<user folder>/port.json` beside the control file, for as long as it is: the port
 * alone, so a paired program finds cadflow without reading a token that grants everything.
 */
export const portFile = controlFile.pick({ port: true });
export type PortFile = z.infer<typeof portFile>;

export const portFileName = 'port.json';

const id = z.union([z.string(), z.number()]);

export const rpcRequest = z.object({
  jsonrpc: z.literal('2.0'),
  id,
  method: z.string(),
  // Checked against the operation's own arguments, so a wrong shape still gets an answer to its id.
  params: z.unknown().optional(),
});

const rpcError = z.object({
  code: z.number().int(),
  message: z.string(),
  data: z.object({ error: z.string(), fields: fieldProblems.optional() }).optional(),
});

export const rpcResponse = z.union([
  z.object({ jsonrpc: z.literal('2.0'), id, result: z.unknown() }),
  z.object({ jsonrpc: z.literal('2.0'), id: id.nullable(), error: rpcError }),
]);
export type RpcResponse = z.infer<typeof rpcResponse>;

/**
 * JSON-RPC error codes. An operation's own documented errors all use `failed`, with the
 * operation's error code (such as `tab-not-found`) in `data.error`.
 */
export const rpcCodes = {
  parseError: -32700,
  invalidRequest: -32600,
  unknownOperation: -32601,
  invalidArgs: -32602,
  internal: -32603,
  failed: -32000,
  notAllowed: -32001,
} as const;
