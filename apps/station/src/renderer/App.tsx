import { useEffect, useState } from 'react';
import type { Tab } from '@cadflow/contracts/operations';
import { Button } from '@cadflow/ui/components/button';
import { Empty } from '@cadflow/ui/components/empty';
import { NativeSelect } from '@cadflow/ui/components/native-select';
import { Notice } from '@cadflow/ui/components/notice';
import type { StationState, Target } from '../shared/state.ts';
import { RunStatus, ToolPanel } from './ToolPanel.tsx';

const ask = window.station.request;

function useStation(): StationState | null {
  const [state, setState] = useState<StationState | null>(null);
  useEffect(() => window.station.onState(setState), []);
  return state;
}

export function App() {
  const state = useStation();
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-11 shrink-0 items-center justify-between gap-4 border-b border-border bg-toolbar px-4">
        <h1 className="text-md font-semibold text-foreground">Inspection station</h1>
        {state && <ContactLine state={state} />}
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto">{state ? <Body state={state} /> : null}</main>
    </div>
  );
}

/** Where the station stands with cadflow, beside the title, read out when it changes. */
function ContactLine({ state }: { state: StationState }) {
  const { contact } = state;
  const text =
    contact.kind === 'connected'
      ? `Paired with cadflow, ${contact.access} access`
      : contact.kind === 'asking'
        ? 'Waiting for you in cadflow'
        : contact.kind === 'ready'
          ? 'Not paired'
          : 'cadflow is not running';
  return (
    <p role="status" className="truncate text-xs text-muted-foreground">
      {text}
    </p>
  );
}

function Body({ state }: { state: StationState }) {
  const { contact, note } = state;
  const noteLine = note && (
    <Notice tone="warning" role="status" className="mx-auto mt-2">
      {note}
    </Notice>
  );
  // A run the tool panel cannot show stays in view apart from any tab, until the person runs
  // something else: one whose outcome was lost, and one whose tab closed while it ran.
  const run = state.run;
  const apart =
    run !== null && (run.status === 'unknown' || (typeof run.target === 'number' && state.tabs !== null && !state.tabs.some((tab) => tab.id === run.target)));
  const lostRun = apart && (
    <div className="mt-4 w-full max-w-md text-left">
      <p className="text-sm font-medium text-foreground">{run.title}</p>
      <RunStatus run={run} />
      {/* A run whose tab closed may still be going, and here is the only place to cancel it. */}
      {(run.status === 'starting' || run.status === 'running') && run.id !== undefined && (
        <Button variant="outline" className="mt-2" onClick={() => void ask({ type: 'cancel' })}>
          Cancel run
        </Button>
      )}
    </div>
  );
  if (contact.kind === 'not-running') {
    return (
      <Centered>
        <Empty heading="cadflow is not running" line={`Start cadflow on ${state.folder}. The station sees it as soon as it starts.`} />
        {noteLine}
        {lostRun}
      </Centered>
    );
  }
  if (contact.kind === 'ready' || contact.kind === 'asking') {
    const asking = contact.kind === 'asking';
    return (
      <Centered>
        <Empty
          heading={asking ? 'Approve the station in cadflow' : 'Pair the station with cadflow'}
          line={
            asking
              ? "cadflow's Programs screen asks whether to pair it. The pairing lasts until the station or cadflow closes."
              : 'cadflow asks you to approve it. The pairing lasts until the station or cadflow closes, and you pair it again after that.'
          }
          action={
            <Button disabled={asking} onClick={() => void ask({ type: 'pair' })}>
              {asking ? 'Waiting for approval' : 'Ask to pair'}
            </Button>
          }
        />
        {noteLine}
        {lostRun}
      </Centered>
    );
  }
  return (
    <div className="grid min-h-full grid-cols-1 md:grid-cols-[18rem_1fr]">
      <nav aria-label="Target and tools" className="border-b border-border p-4 md:border-r md:border-b-0">
        <TargetPicker state={state} />
        <ToolList state={state} />
      </nav>
      <section aria-label="Tool" className="min-w-0 p-4">
        {noteLine}
        {lostRun}
        <ToolPanel state={state} />
      </section>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-full flex-col items-center justify-center p-6">{children}</div>;
}

const where = (tab: Tab) => {
  try {
    return new URL(tab.url).host;
  } catch {
    return tab.url;
  }
};

const targetOf = (value: string): Target | null => (value === '' ? null : value === 'cadflow' ? 'cadflow' : Number(value));

/**
 * What to inspect: one of cadflow's tabs, or cadflow itself for the tools that need no tab. The
 * station never picks one: with none chosen, nothing runs.
 */
function TargetPicker({ state }: { state: StationState }) {
  const tabs = state.tabs;
  // The list shows the person's pick at once: held to the main process's answers, it would step back
  // through each earlier pick as its answer came. The main process sets a target only when the person
  // picks one, and clears it when the tab closes or contact ends, so a clear is all the list follows.
  const [picked, setPicked] = useState(String(state.target ?? ''));
  // Each answer counts, so a pick the main process undid clears the list even when the target was
  // already none.
  const [answered, setAnswered] = useState(state.choice);
  if (state.choice !== answered) {
    setAnswered(state.choice);
    if (state.target === null) setPicked('');
  }
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="target" className="text-xs font-medium text-foreground">
        Inspect
      </label>
      {tabs === null ? (
        <div aria-hidden className="h-7 w-full rounded-md bg-hover" />
      ) : (
        <NativeSelect
          id="target"
          className="w-full min-w-0"
          value={picked}
          onChange={(event) => {
            setPicked(event.target.value);
            void ask({ type: 'target', target: targetOf(event.target.value) });
          }}
        >
          <option value="">Choose what to inspect</option>
          <option value="cadflow">cadflow itself, no tab</option>
          {tabs.map((tab) => (
            <option key={tab.id} value={tab.id}>
              {tab.title || where(tab)}
              {tab.active ? ' (on screen)' : ''}
            </option>
          ))}
        </NativeSelect>
      )}
      {tabs?.length === 0 && <p className="text-xs text-muted-foreground">cadflow has no tabs open. Open a document in cadflow to inspect it.</p>}
      {state.targetNote && (
        <Notice tone="warning" role="status">
          {state.targetNote}
        </Notice>
      )}
    </div>
  );
}

function ToolList({ state }: { state: StationState }) {
  if (state.target === null) return null;
  const tools = state.tools;
  return (
    <div className="mt-5">
      <h2 id="tools-heading" className="text-xs font-medium text-foreground">
        Tools
      </h2>
      {tools === null ? (
        <div aria-hidden className="mt-2 flex flex-col gap-1">
          {[0, 1, 2].map((row) => (
            <div key={row} className="h-8 rounded-md bg-hover" />
          ))}
        </div>
      ) : tools.length === 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {state.target === 'cadflow' ? 'No package has a command that runs without a tab.' : 'No package has a command for this tab.'} Turn on a package in
          cadflow to add its tools here.
        </p>
      ) : (
        <ul aria-labelledby="tools-heading" className="mt-1 flex flex-col">
          {tools.map(({ description, available }) => (
            <li key={description.id}>
              <button
                type="button"
                aria-current={state.tool === description.id}
                onClick={() => void ask({ type: 'tool', id: description.id })}
                className="hover-fade flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-md px-2 text-left text-sm text-foreground outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current=true]:bg-pressed"
              >
                <span className="truncate">{description.title}</span>
                {!available && <span className="shrink-0 text-xs text-muted-foreground">Not here now</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
