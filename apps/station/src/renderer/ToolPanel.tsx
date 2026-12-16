import { useState } from 'react';
import { Button } from '@cadflow/ui/components/button';
import { Empty } from '@cadflow/ui/components/empty';
import { Notice } from '@cadflow/ui/components/notice';
import { Textarea } from '@cadflow/ui/components/textarea';
import type { Json, RunView, StationState } from '../shared/state.ts';
import { ResultView } from './ResultView.tsx';

const ask = window.station.request;

/** The chosen tool: what it takes, the button that runs it, and how its last run went. */
export function ToolPanel({ state }: { state: StationState }) {
  const tool = state.tools?.find((t) => t.id === state.tool);
  if (state.target === null) return <Empty heading="Choose a tab to inspect" line="The station runs tools only in the tab you choose, never the one that happens to be on screen." />;
  if (!tool) return <Empty heading="Choose a tool" line="Pick one of the tools for this tab to see what it takes and run it." />;
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold text-foreground">{tool.title}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          From {tool.package} · <span className="font-mono">{tool.id}</span>
        </p>
      </div>
      <ArgsForm key={tool.id} title={tool.title} available={tool.available} run={state.run?.command === tool.id ? state.run : null} />
      {state.run && state.run.command === tool.id && <RunStatus run={state.run} />}
    </div>
  );
}

function ArgsForm({ title, available, run }: { title: string; available: boolean; run: RunView | null }) {
  const [text, setText] = useState('{}');
  const [mistake, setMistake] = useState<string | null>(null);
  const going = run?.status === 'starting' || run?.status === 'running';
  const submit = () => {
    let args: unknown;
    try {
      args = JSON.parse(text);
    } catch {
      return setMistake('The arguments are not JSON. Write them as an object, such as { "under": 2 }.');
    }
    if (typeof args !== 'object' || args === null || Array.isArray(args)) return setMistake('Write the arguments as an object, such as { "under": 2 }.');
    setMistake(null);
    void ask({ type: 'run', args: args as Record<string, Json> });
  };
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor="args" className="text-xs font-medium text-foreground">
          Arguments
        </label>
        <p id="args-help" className="text-xs text-muted-foreground">
          This tool does not describe what it takes, so give its arguments as JSON.
        </p>
        <Textarea id="args" aria-describedby="args-help" aria-invalid={mistake !== null} className="font-mono" value={text} onChange={(event) => setText(event.target.value)} />
        {mistake && <Notice tone="error">{mistake}</Notice>}
      </div>
      <div className="flex gap-2">
        <Button type="submit" disabled={!available || going}>
          Run {title}
        </Button>
        {going && (
          <Button variant="outline" onClick={() => void ask({ type: 'cancel' })}>
            Cancel run
          </Button>
        )}
      </div>
      {!available && <p className="text-xs text-muted-foreground">It cannot run in this tab now.</p>}
    </form>
  );
}

const said: Record<RunView['status'], string> = {
  starting: 'Starting',
  running: 'Running',
  done: 'Done',
  stopped: 'Stopped',
  failed: 'Failed',
  canceled: 'Canceled before it ran',
  'not-run': 'Not run',
  unknown: 'Outcome unknown',
};

function RunStatus({ run }: { run: RunView }) {
  return (
    <section aria-label="Last run" className="flex flex-col gap-2 border-t border-border pt-4">
      <p role="status" className="text-sm font-medium text-foreground">
        {said[run.status]}
        {run.stoppedBy ? `, by ${run.stoppedBy}` : ''}
        {run.cancelRequested && run.status === 'running' ? '. Asked to cancel' : ''}
      </p>
      {run.status === 'unknown' && (
        <Notice tone="warning">Contact with cadflow ended while it ran, so the station cannot say what it did. Check the model in cadflow before you run it again.</Notice>
      )}
      {run.error && (
        <Notice tone="error">
          {run.error.message} <span className="font-mono">({run.error.code})</span>
        </Notice>
      )}
      {(run.status === 'done' || run.status === 'stopped') && <ResultView value={run.result} />}
    </section>
  );
}
