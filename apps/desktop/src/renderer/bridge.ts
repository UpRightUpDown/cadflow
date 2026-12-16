import { useEffect, useState } from 'react';
import type { ArgsOf, OperationDefinition, ResultOf } from '@cadflow/contracts/operation';
import { callAnswer, commandsRun, shellEvent, shellState, type PreviewBounds, type ShellEvent, type ShellState, type TourAnchor } from '@cadflow/contracts/shell';
import type { JsonObject } from '@cadflow/contracts/page';

interface Bridge {
  call(name: string, args: unknown): Promise<unknown>;
  onState(listener: (state: unknown) => void): () => void;
  onEvent(listener: (event: unknown) => void): () => void;
  setRecording(recording: boolean): void;
  setTourAnchor(anchor: TourAnchor | null): void;
  preview(bounds: PreviewBounds): void;
}

declare global {
  interface Window {
    cadflow: Bridge;
  }
}

export class CallError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** What to show for a failed call. */
export const failureMessage = (failure: unknown) => (failure instanceof CallError ? failure.message : String(failure));

/** Runs an operation, the same one outside control runs, and answers its checked result. */
export async function call<D extends OperationDefinition>(definition: D, args: ArgsOf<D>): Promise<ResultOf<D>> {
  const answer = callAnswer.parse(await window.cadflow.call(definition.name, args));
  if ('error' in answer) throw new CallError(answer.error.code, answer.error.message);
  return definition.result.parse(answer.result) as ResultOf<D>;
}

/** Runs a command by id, as its key would, and answers whether it ran: not if it failed, which the main process says, or a package stopped it. */
export async function run(id: string, args?: JsonObject): Promise<boolean> {
  return call(commandsRun, args ? { id, args } : { id }).then(
    (answer) => !answer.stoppedBy,
    () => false,
  );
}

/** The latest state from the main process, checked where it enters. */
export function useShellState(): ShellState | null {
  const [state, setState] = useState<ShellState | null>(null);
  useEffect(
    () =>
      window.cadflow.onState((next) => {
        const parsed = shellState.safeParse(next);
        if (parsed.success) setState(parsed.data);
      }),
    [],
  );
  return state;
}

export function useShellEvent(listener: (event: ShellEvent) => void): void {
  useEffect(
    () =>
      window.cadflow.onEvent((next) => {
        const parsed = shellEvent.safeParse(next);
        if (parsed.success) listener(parsed.data);
      }),
    [listener],
  );
}
