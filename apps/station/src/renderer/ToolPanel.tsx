import { useState } from 'react';
import { Button } from '@cadflow/ui/components/button';
import { Empty } from '@cadflow/ui/components/empty';
import { argsOf, fieldsOf, givenProblems, problemsByField, startingEntries, type Entries } from '@cadflow/ui/args-form';
import { ArgField } from '@cadflow/ui/components/arg-field';
import { Notice } from '@cadflow/ui/components/notice';
import { ResultView } from '@cadflow/ui/components/result-view';
import { Textarea } from '@cadflow/ui/components/textarea';
import type { Json, RunView, StationState, Target, Tool } from '../shared/state.ts';

const ask = window.station.request;

/** The chosen tool: what it takes, the button that runs it, and how its last run went. */
export function ToolPanel({ state }: { state: StationState }) {
  const tool = state.tools?.find((t) => t.description.id === state.tool);
  if (state.target === null)
    return (
      <Empty heading="Choose what to inspect" line="The station runs tools only in the target you choose, never in the tab that happens to be on screen." />
    );
  if (!tool) return <Empty heading="Choose a tool" line="Pick one of the tools to see what it takes and run it." />;
  const { description } = tool;
  // A run lost with contact shows apart from the tools, so it is never taken for this tool's run here.
  const run = state.run?.command === description.id && state.run.target === state.target && state.run.status !== 'unknown' ? state.run : null;
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold text-foreground">{description.title}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {description.package ? `From ${description.package.name} ${description.package.version} · ` : ''}
          <span className="font-mono">{description.id}</span>
        </p>
      </div>
      <ArgsForm
        key={`${description.id}@${state.target}`}
        tool={tool}
        target={state.target}
        run={run}
        elsewhere={run === null && state.run && going(state.run) ? state.run : null}
      />
      {run && <RunStatus run={run} />}
    </div>
  );
}

const going = (run: RunView) => run.status === 'starting' || run.status === 'running';

function ArgsForm({ tool, target, run, elsewhere }: { tool: Tool; target: Target; run: RunView | null; elsewhere: RunView | null }) {
  const { description } = tool;
  const fields = fieldsOf(description);
  const [entries, setEntries] = useState<Entries>(() => (fields ? startingEntries(fields) : {}));
  const [text, setText] = useState('{}');
  const [mistake, setMistake] = useState<string | null>(null);
  const running = run !== null && going(run);
  const problems = problemsByField(fields ?? [], run?.error ? givenProblems(run.error) : []);
  const submit = () => {
    const send = (args: Record<string, Json>) => void ask({ type: 'run', tool: description.id, target, args });
    if (fields) return send(argsOf(fields, entries));
    let args: unknown;
    try {
      args = JSON.parse(text);
    } catch {
      return setMistake('The arguments are not JSON. Write them as an object, such as { "under": 2 }.');
    }
    if (typeof args !== 'object' || args === null || Array.isArray(args)) return setMistake('Write the arguments as an object, such as { "under": 2 }.');
    setMistake(null);
    send(args as Record<string, Json>);
  };
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {fields === null ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="args" className="text-xs font-medium text-foreground">
            Arguments
          </label>
          <p id="args-help" className="text-xs text-muted-foreground">
            This tool does not describe what it takes, so give its arguments as JSON.
          </p>
          <Textarea
            id="args"
            aria-describedby="args-help"
            aria-invalid={mistake !== null}
            className="font-mono"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          {mistake && <Notice tone="error">{mistake}</Notice>}
        </div>
      ) : fields.length === 0 ? (
        <p className="text-xs text-muted-foreground">It takes no arguments.</p>
      ) : (
        fields.map((field) => (
          <ArgField
            key={field.name}
            field={field}
            entry={entries[field.name]}
            problems={problems.get(field.name)}
            onChange={(entry) => setEntries((now) => ({ ...now, [field.name]: entry }))}
          />
        ))
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={description.person || running || elsewhere !== null}>
          Run {description.title}
        </Button>
        {/* cadflow can cancel a run once it has said which run it is. */}
        {running && run.id !== undefined && (
          <Button variant="outline" onClick={() => void ask({ type: 'cancel' })}>
            Cancel run
          </Button>
        )}
      </div>
      {elsewhere && <p className="text-xs text-muted-foreground">{elsewhere.title} is still running. The station runs one tool at a time.</p>}
      {description.person ? (
        <p className="text-xs text-muted-foreground">Only you run this, from its key or the palette in cadflow.</p>
      ) : (
        !tool.available && <p className="text-xs text-muted-foreground">cadflow says it cannot run here now. Run it to see why.</p>
      )}
    </form>
  );
}

const said: Record<RunView['status'], string> = {
  // cadflow says starting until a package's command.running handlers let it go, which can take its
  // code's whole run, so the person sees one word for both.
  starting: 'Running',
  running: 'Running',
  done: 'Done',
  stopped: 'Stopped',
  failed: 'Failed',
  canceled: 'Canceled before its command ran',
  'not-run': 'cadflow did not run it',
  unknown: 'Outcome unknown',
};

export function RunStatus({ run }: { run: RunView }) {
  return (
    <section aria-label="Last run" className="flex flex-col gap-2 border-t border-border pt-4">
      <p role="status" className="text-sm font-medium text-foreground">
        {said[run.status]}
        {run.stoppedBy ? `, by ${run.stoppedBy}` : ''}
        {run.cancelRequested && run.status === 'running' ? '. Asked to cancel' : ''}
      </p>
      {run.status === 'unknown' && (
        <Notice tone="warning">
          {run.error ? 'The station lost track of this run' : 'Contact with cadflow ended while it ran'}, so it cannot say what the run did. Check the model in
          cadflow before you run it again.
        </Notice>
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
