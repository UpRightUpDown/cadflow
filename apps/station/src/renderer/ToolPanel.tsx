import { useState } from 'react';
import { Button } from '@cadflow/ui/components/button';
import { Empty } from '@cadflow/ui/components/empty';
import { NativeSelect } from '@cadflow/ui/components/native-select';
import { Notice } from '@cadflow/ui/components/notice';
import { NumberField } from '@cadflow/ui/components/number-field';
import { Input } from '@cadflow/ui/components/input';
import { Switch } from '@cadflow/ui/components/switch';
import { Textarea } from '@cadflow/ui/components/textarea';
import type { Json, RunView, StationState, Target, Tool } from '../shared/state.ts';
import { argsOf, fieldsOf, problemsByField, startingEntries, type Entries, type Field } from './args-form.ts';
import { ResultView } from './ResultView.tsx';

const ask = window.station.request;

/** The chosen tool: what it takes, the button that runs it, and how its last run went. */
export function ToolPanel({ state }: { state: StationState }) {
  const tool = state.tools?.find((t) => t.description.id === state.tool);
  if (state.target === null) return <Empty heading="Choose what to inspect" line="The station runs tools only in the target you choose, never in the tab that happens to be on screen." />;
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
      <ArgsForm key={`${description.id}@${state.target}`} tool={tool} target={state.target} run={run} elsewhere={run === null && state.run && going(state.run) ? state.run : null} />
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
  const problems = problemsByField(fields ?? [], run?.error?.fields ?? []);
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
          <Textarea id="args" aria-describedby="args-help" aria-invalid={mistake !== null} className="font-mono" value={text} onChange={(event) => setText(event.target.value)} />
          {mistake && <Notice tone="error">{mistake}</Notice>}
        </div>
      ) : fields.length === 0 ? (
        <p className="text-xs text-muted-foreground">It takes no arguments.</p>
      ) : (
        fields.map((field) => (
          <FieldRow key={field.name} field={field} entry={entries[field.name]} problems={problems.get(field.name)} onChange={(entry) => setEntries((now) => ({ ...now, [field.name]: entry }))} />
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

function FieldRow({ field, entry, problems, onChange }: { field: Field; entry: string | boolean | undefined; problems: string[] | undefined; onChange: (entry: string | boolean) => void }) {
  const id = `arg-${field.name}`;
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const text = typeof entry === 'string' ? entry : '';
  const fallback = field.fallback === undefined ? undefined : String(field.fallback);
  // A switch always says on or off, so only a box can be left empty.
  const empty = field.required || field.kind === 'switch' ? undefined : fallback === undefined ? 'You can leave it out.' : `Left empty, it is ${fallback}.`;
  const help = [field.type.description, field.kind === 'list' ? 'Separate them with commas.' : field.kind === 'json' ? 'Write it as JSON.' : undefined, empty]
    .filter((part): part is string => part !== undefined && part !== '')
    .map((part) => (/[.!?]$/.test(part) ? part : `${part}.`))
    .join(' ');
  const props = {
    id,
    'aria-invalid': problems !== undefined,
    'aria-describedby': [help ? helpId : undefined, problems ? errorId : undefined].filter(Boolean).join(' ') || undefined,
  };
  let box: React.ReactNode;
  switch (field.kind) {
    case 'switch':
      box = <Switch {...props} checked={entry === true} onCheckedChange={onChange} />;
      break;
    case 'choice':
      box = (
        <NativeSelect {...props} value={text} onChange={(event) => onChange(event.target.value)}>
          <option value="">{fallback === undefined ? 'Leave out' : `Default (${fallback})`}</option>
          {field.type.enum?.map((value) => (
            <option key={value} value={String(value)}>
              {value}
            </option>
          ))}
        </NativeSelect>
      );
      break;
    case 'number':
      box = <NumberField {...props} placeholder={fallback} value={text} onChange={(event) => onChange(event.target.value)} />;
      break;
    case 'json':
      box = <Textarea {...props} className="font-mono" placeholder={fallback} value={text} onChange={(event) => onChange(event.target.value)} />;
      break;
    default:
      box = <Input {...props} placeholder={fallback} value={text} onChange={(event) => onChange(event.target.value)} />;
  }
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-foreground">
        {field.name}
        {field.required && <span className="text-muted-foreground"> (needed)</span>}
      </label>
      {box}
      {help && (
        <p id={helpId} className="text-xs text-muted-foreground">
          {help}
        </p>
      )}
      {problems && (
        <p id={errorId} className="text-xs text-destructive">
          {problems.join(' ')}
        </p>
      )}
    </div>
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
          {run.error ? 'The station lost track of this run' : 'Contact with cadflow ended while it ran'}, so it cannot say what the run did. Check the model in cadflow before you run it again.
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
