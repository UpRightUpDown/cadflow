import { CircleAlert, Plus } from 'lucide-react';
import { useCallback, useState } from 'react';
import { keysAdd, keysChange, keysRemove, type Binding, type CommandInfo, type ShellState } from '@cadflow/contracts/shell';
import { Button } from '@cadflow/ui/components/button';
import { Kbd } from '@cadflow/ui/components/kbd';
import { Tooltip } from '@cadflow/ui/components/tooltip';
import { call, failureMessage } from '../bridge.ts';
import { KeyRecorder } from './KeyRecorder.tsx';
import { matches, Screen } from './Screen.tsx';

const placeNames = { app: 'Anywhere', onshape: 'Onshape documents', partStudio: 'Part Studios', assembly: 'Assemblies', drawing: 'Drawings' } as const;

// Where a binding's command runs and whose binding it is. Most run anywhere and come from cadflow,
// so those cells stay blank and the rows that differ stand out.
function placesOf(state: ShellState, command: string): string {
  const places = state.packages.flatMap((p) => p.commands).find((c) => c.id === command)?.places;
  return places && places.some((place) => place !== 'app') ? places.map((place) => placeNames[place]).join(', ') : '';
}

function sourceOf(state: ShellState, binding: Binding): string {
  return binding.source === 'you' ? 'You' : (state.packages.find((p) => p.id === binding.package)?.name ?? '');
}

// A binding by what it is, not by the object holding it: every new state brings new objects.
const idOf = (binding: Binding) => `${binding.command} ${binding.keys} ${binding.source} ${binding.entry ?? ''}`;

// Listens for the keys of a new binding; a key that is already some command's says so.
function Recorder({
  state,
  command,
  onDone,
  replacing,
}: {
  state: ShellState;
  command: CommandInfo;
  replacing: Binding | null;
  onDone: () => void;
}) {
  const titleOf = (id: string) => state.commands.find((c) => c.id === id)?.title ?? id;
  return (
    <KeyRecorder
      platform={state.platform}
      onDone={onDone}
      keep={async (text) => {
        if (replacing) await call(keysChange, { command: replacing.command, from: replacing.keys, to: text, source: replacing.source, row: rowOf(replacing) });
        else await call(keysAdd, { keys: text, command: command.id });
      }}
      renderWarning={(text) => {
        const taken = state.bindings.filter((b) => b.keys === text && (!replacing || idOf(b) !== idOf(replacing)) && b.command !== command.id);
        if (taken.length === 0) return null;
        return (
          <p className="flex items-center gap-1.5 text-xs text-warning">
            <CircleAlert aria-hidden className="size-3.5" strokeWidth={1.75} />
            {text} is also {taken.map((b) => titleOf(b.command)).join(', ')}. Once kept, the list shows which one runs.
          </p>
        );
      }}
    />
  );
}

function Clash({ binding, state }: { binding: Binding; state: ShellState }) {
  if (binding.clashesWith.length === 0) return null;
  const titles = binding.clashesWith.map((id) => state.commands.find((c) => c.id === id)?.title ?? id).join(', ');
  // Whether it runs, outside and inside text boxes, comes from dispatching its keys in the runtime.
  const message =
    binding.runs && binding.runsInText
      ? `Clashes with ${titles}. This one runs.`
      : binding.runs
        ? `Clashes with ${titles}. This one runs, except in text boxes.`
        : binding.runsInText
          ? `Clashes with ${titles}. In text boxes this one runs; elsewhere another does.`
          : `Clashes with ${titles}. This binding does not run.`;
  return (
    <p className="flex items-center gap-1.5 text-xs text-warning">
      <CircleAlert aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
      {message}
    </p>
  );
}

// The binding being changed is kept as it was when Change was clicked, so a refresh of keys.json in
// the meantime cannot make the save act on another entry; keys.change refuses if it no longer matches.
type Editing = { command: string; replacing: Binding | null } | null;

const rowOf = (binding: Binding) => (binding.entry === undefined ? undefined : { entry: binding.entry, inText: binding.inText });

/**
 * Every binding with its command, keys, place and source, where any of them can
 * be changed, added or removed.
 */
export function KeysScreen({ state }: { state: ShellState }) {
  const [search, setSearch] = useState(state.search);
  const [editing, setEditing] = useState<Editing>(null);
  // A removal that could not be saved, shown beside its binding, or under its command if that row has gone.
  const [refused, setRefused] = useState<{ id: string; command: string; message: string } | null>(null);
  const remove = (binding: Binding) => {
    setRefused(null);
    call(keysRemove, { keys: binding.keys, command: binding.command, source: binding.source, row: rowOf(binding) }).catch((failure: unknown) =>
      setRefused({ id: idOf(binding), command: binding.command, message: failureMessage(failure) }),
    );
  };
  const done = useCallback(() => setEditing(null), []);
  const commands = state.commands.filter((c) =>
    matches(search, c.title, c.id, ...state.bindings.filter((b) => b.command === c.id).map((b) => b.keys)),
  );

  return (
    <Screen title="Keys" search={search} onSearch={setSearch} problems={state.problems.filter((p) => p.file === 'keys.json')}>
      {refused && !commands.some((c) => c.id === refused.command) && (
        <p role="alert" className="text-xs text-destructive">
          {refused.message}
        </p>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_88px_72px] gap-x-4 text-xs text-muted-foreground">
        <span>Command</span>
        <span>Keys</span>
        <span>Where</span>
        <span>From</span>
      </div>
      <div className="-mt-2 divide-y divide-border">
        {commands.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No command or key matches "{search}".</p>}
        {commands.map((command) => {
          const bindings = state.bindings.filter((b) => b.command === command.id);
          const adding = editing?.command === command.id && editing.replacing === null;
          return (
            <div key={command.id} className="group grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_88px_72px] items-start gap-x-4 py-0.5">
              <Tooltip label={command.id} side="top">
                <span className="justify-self-start pt-1 text-sm text-foreground">{command.title}</span>
              </Tooltip>
              <div className="col-span-3 flex flex-col gap-0.5">
                {bindings.map((binding, index) => (
                  <div key={idOf(binding)} className="grid grid-cols-[minmax(0,1.4fr)_88px_72px] items-start gap-x-4">
                    {editing?.replacing && idOf(editing.replacing) === idOf(binding) ? (
                      <Recorder state={state} command={command} replacing={editing.replacing} onDone={done} />
                    ) : (
                      // A clash or refusal line under the keys keeps clear of the next row's divider.
                      <div className="flex flex-col gap-1 has-[p]:pb-1">
                        <div className="flex h-7 items-center gap-1">
                          <Kbd keys={binding.keys} className={binding.runs || binding.runsInText ? '' : 'line-through opacity-60'} />
                          {binding.inText && <span className="whitespace-nowrap text-xs text-muted-foreground">also in text boxes</span>}
                          <span className="ml-auto flex gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
                            <Button variant="ghost" size="sm" onClick={() => setEditing({ command: command.id, replacing: binding })}>
                              Change
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => remove(binding)}>
                              Remove
                            </Button>
                            {index === bindings.length - 1 && (
                              <Button variant="ghost" size="sm" onClick={() => setEditing({ command: command.id, replacing: null })}>
                                Add keys
                              </Button>
                            )}
                          </span>
                        </div>
                        <Clash binding={binding} state={state} />
                        {refused?.id === idOf(binding) && (
                          <p role="alert" className="text-xs text-destructive">
                            {refused.message}
                          </p>
                        )}
                      </div>
                    )}
                    <span className="pt-1 text-sm text-muted-foreground">{placesOf(state, binding.command)}</span>
                    <span className="pt-1 text-sm text-muted-foreground">{sourceOf(state, binding)}</span>
                  </div>
                ))}
                {refused?.command === command.id && !bindings.some((b) => idOf(b) === refused.id) && (
                  <p role="alert" className="pb-1 text-xs text-destructive">
                    {refused.message}
                  </p>
                )}
                {adding && (
                  <div className="grid grid-cols-[minmax(0,1.4fr)_88px_72px] gap-x-4">
                    <Recorder state={state} command={command} replacing={null} onDone={done} />
                  </div>
                )}
                {bindings.length === 0 && !adding && (
                  // On the same 28 px line as a binding's key caps, so every row is 32 px.
                  <div className="flex h-7 items-center">
                    <Button variant="quiet" size="sm" onClick={() => setEditing({ command: command.id, replacing: null })}>
                      <Plus className="size-3.5" strokeWidth={1.75} />
                      Add keys
                    </Button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">Onshape's own keys are not listed here yet. They keep working unless a binding here takes the same keys.</p>
    </Screen>
  );
}
