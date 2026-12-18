import { useCallback, useEffect, useRef, useState } from 'react';
import { placeNames } from '@cadflow/contracts/package';
import type { JsonObject } from '@cadflow/contracts/page';
import { commandsDescribe, commandsRun, keysAdd, type CommandDescription, type CommandInfo, type ShellState } from '@cadflow/contracts/shell';
import { filledArgs, typeScriptOf, type FieldProblem } from '@cadflow/contracts/value-type';
import { argsOf, exampleCall, fieldsOf, givenProblems, problemsByField, startingEntries, type Entries } from '@cadflow/ui/args-form';
import { ArgField } from '@cadflow/ui/components/arg-field';
import { Button } from '@cadflow/ui/components/button';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@cadflow/ui/components/command';
import { Kbd } from '@cadflow/ui/components/kbd';
import { Notice } from '@cadflow/ui/components/notice';
import { ResultView } from '@cadflow/ui/components/result-view';
import { call, CallError, failureMessage, run } from '../bridge.ts';
import { KeyRecorder, KeysTaken } from './KeyRecorder.tsx';

const close = () => run('screen.close');

// The commands the tour's steps name, which it rings in the palette.
const tourCommands: Record<string, string> = { 'keys.open': 'keys', 'packages.open': 'packages' };

/** A command's page: what it takes, a form for it, what it answered, and how a program runs it. */
interface Opened {
  command: CommandDescription;
  /** Its run, started as it opened, for a command that takes nothing it must be given and answers something. */
  running?: Promise<Outcome>;
}

/**
 * Every command that can run now, from cadflow and every package that is on, in one search box.
 * It opens from a key, so it appears at once. A command that needs arguments, or answers something,
 * opens its page in the palette; Tab opens any command's page.
 */
export function Palette({ state }: { state: ShellState }) {
  // cadflow's own commands that must be given something, such as which package to turn off, have no
  // form; a package's describe their arguments, so the palette asks for them.
  const available = state.commands.filter(
    (command) => command.available && (!command.takes || command.package) && command.id !== 'palette.open' && command.id !== 'screen.close',
  );
  const [query, setQuery] = useState(state.search);
  // The command the tour rings starts selected, so the list scrolls to it and Enter runs it.
  const ringed = Object.keys(tourCommands).find((id) => tourCommands[id] === state.tour);
  const [selected, setSelected] = useState(ringed ?? available[0]?.id ?? '');
  const [opened, setOpened] = useState<Opened | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // Whether the palette is still open, so a run is not started for a page that can no longer show it.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => void (mounted.current = false);
  }, []);

  // Only the newest Enter or Tab acts once its command is described or the palette has closed, so a
  // slower answer never replaces a page opened since, and going back, Esc or a click outside runs
  // nothing. While a close that runs a command is pending, another Enter waits for it.
  const asked = useRef(0);
  // The ticket of the close pending now, if any.
  const closing = useRef<number | null>(null);
  const newest = (ticket: number) => mounted.current && ticket === asked.current;
  const cancel = () => void asked.current++;
  const dismiss = () => {
    cancel();
    void close();
  };
  // The palette closes first, so a command that opens a screen or focuses a page keeps it. If a
  // package stops the close, the palette stays and nothing runs behind it. Answers whether it closed.
  // `ticket` is the one taken when the person asked, before anything was awaited.
  const closeThenRun = async (id: string, args?: JsonObject, ticket = asked.current): Promise<boolean> => {
    if (ticket !== asked.current) return false;
    closing.current = ticket;
    const closed = await close().finally(() => closing.current === ticket && (closing.current = null));
    if (closed && ticket === asked.current) void run(id, args);
    return closed;
  };

  const open = async (id: string) => {
    const ticket = ++asked.current;
    setFailure(null);
    try {
      const { command } = await call(commandsDescribe, { id });
      if (newest(ticket)) setOpened({ command });
    } catch (failed) {
      if (newest(ticket)) setFailure(failureMessage(failed));
    }
  };
  const choose = async (command: CommandInfo) => {
    // A close cancelled by Back, Esc or a click outside holds nothing up.
    if (closing.current !== null && closing.current === asked.current) return;
    const ticket = ++asked.current;
    setFailure(null);
    if (command.package) {
      // A package's command may need arguments or answer something, which only its description says.
      const described = await call(commandsDescribe, { id: command.id }).then(
        (answer) => answer.command,
        () => null,
      );
      if (!newest(ticket)) return;
      if (described?.takes || described?.result) return setOpened({ command: described, ...(described.takes ? {} : { running: runOf(described.id, {}) }) });
    }
    void closeThenRun(command.id);
  };

  return (
    <div
      // Below the shell's rows, so they stay readable.
      className="h-full overflow-hidden bg-scrim pt-[88px]"
      data-tour-step={state.tour ?? undefined}
      onPointerDown={(event) => event.target === event.currentTarget && dismiss()}
    >
      <div className="mx-auto w-[min(560px,calc(100vw-32px))] overflow-hidden rounded-lg raised">
        {opened ? (
          <CommandPage
            key={opened.command.id}
            state={state}
            opened={opened}
            ticket={() => asked.current}
            closeThenRun={closeThenRun}
            onBack={() => (cancel(), setOpened(null))}
          />
        ) : (
          <div
            // It takes the focus a click on its empty part lets go of, so Esc and Tab still reach it.
            tabIndex={-1}
            className="outline-none"
            onKeyDown={(event) => {
              if (event.key === 'Escape') dismiss();
              if (event.key === 'Tab' && !event.shiftKey && selected && event.target instanceof HTMLInputElement) {
                event.preventDefault();
                void open(selected);
              }
            }}
          >
            <Command label="Commands" value={selected} onValueChange={setSelected} loop>
              <CommandInput autoFocus placeholder="Type a command" value={query} onValueChange={(text) => (setQuery(text), setFailure(null))} />
              <CommandList>
                <CommandEmpty>No command matches. Try fewer letters.</CommandEmpty>
                {available.map((command) => (
                  <CommandItem
                    key={command.id}
                    value={command.id}
                    keywords={[command.title]}
                    data-tour={tourCommands[command.id]}
                    onSelect={() => void choose(command)}
                  >
                    <span className="flex-1 truncate">{command.title}</span>
                    {command.keys[0] && <Kbd keys={command.keys[0]} />}
                  </CommandItem>
                ))}
              </CommandList>
              {failure && (
                <Notice tone="error" className="px-3 pb-2">
                  {failure}
                </Notice>
              )}
            </Command>
            {/* Outside the list, so Enter on it opens the page rather than running the command. */}
            <div className="flex h-9 items-center justify-end gap-1 border-t border-border px-2 text-xs text-muted-foreground">
              <Button variant="ghost" size="sm" disabled={!selected} onClick={() => void open(selected)}>
                Details <Kbd keys="Tab" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

type Outcome =
  | { kind: 'answer'; value: JsonObject[string] | undefined; stoppedBy?: string }
  | { kind: 'error'; code: string; message: string; fields: readonly FieldProblem[] };

const outcomeOf = (failure: unknown): Outcome =>
  failure instanceof CallError
    ? { kind: 'error', code: failure.code, message: failure.message, fields: failure.fields }
    : { kind: 'error', code: 'failed', message: String(failure), fields: [] };

/** Runs a command as the person, from the palette, and answers what it gave back or why it did not run. */
const runOf = (id: string, args: JsonObject): Promise<Outcome> =>
  call(commandsRun, { id, ...(Object.keys(args).length > 0 ? { args } : {}) }, true).then(
    (done): Outcome => ({ kind: 'answer', value: done.result, ...(done.stoppedBy ? { stoppedBy: done.stoppedBy } : {}) }),
    outcomeOf,
  );

const placeable = (outcome: Outcome | null) => (outcome?.kind === 'error' ? givenProblems(outcome) : []);

function CommandPage({
  state,
  opened,
  ticket,
  closeThenRun,
  onBack,
}: {
  state: ShellState;
  opened: Opened;
  ticket: () => number;
  closeThenRun: (id: string, args?: JsonObject, ticket?: number) => Promise<boolean>;
  onBack: () => void;
}) {
  const { command } = opened;
  // The person runs it, so the selection gives the edges it picks.
  const fields = fieldsOf(command, true);
  const [entries, setEntries] = useState<Entries>(() => (fields ? startingEntries(fields) : {}));
  const [running, setRunning] = useState(opened.running !== undefined);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [recording, setRecording] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const first = useRef<HTMLDivElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const shown = placeable(outcome);
  const problems = problemsByField(fields ?? [], shown);
  const args = () => (fields ? argsOf(fields, entries) : {});
  // A refusal whose every problem shows beside its box is not said again in full, only where to look.
  const placed = shown.length > 0 && shown.every((problem) => problems.has(problem.path.split('.')[0]!));
  const titleId = `palette-page-${command.id}`;
  const nameOf = (pkg: string) => state.packages.find((p) => p.id === pkg)?.name ?? pkg;

  // Whether the page is still open. A run from it said cadflow need not show its failure, so one that
  // fails after the page went is said here instead, where it would have been.
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => void (live.current = false);
  }, []);
  const settle = useCallback((answer: Outcome) => {
    if (!live.current) return void (answer.kind === 'error' && window.cadflow.sayUnshown(answer.message));
    setOutcome(answer);
    setRunning(false);
  }, []);

  const submit = async () => {
    const given = args();
    const mine = ticket();
    // Set first, so a second Enter while it is described or runs waits for this one.
    setRunning(true);
    if (!command.result) {
      // It answers nothing, so the palette closes as it runs, as from the list, and the command keeps
      // the page or screen it opens. It is described again first, so a package that went off or
      // changed since the page opened, or a value that does not fit, is said here.
      const now = await call(commandsDescribe, { id: command.id }).then((answer) => answer.command, outcomeOf);
      // Gone back to the list, or closed, while it was described: it does not run, and nothing is said.
      // A package may have stopped that close, so a page still open can be run again.
      if (!live.current) return;
      if (mine !== ticket()) return setRunning(false);
      if ('kind' in now) return settle(now);
      if (now.unavailable) return settle({ kind: 'error', code: now.unavailable.code, message: now.unavailable.message, fields: [] });
      const checked = now.args ? filledArgs(now.title, now.args, now.defaults, given) : null;
      if (checked && 'error' in checked) return settle({ kind: 'error', ...checked.error });
      // If a package stops the close, the page stays and nothing ran.
      void closeThenRun(command.id, given, mine).then((closed) => closed || setRunning(false));
      return;
    }
    void runOf(command.id, given).then(settle);
  };

  useEffect(() => {
    void opened.running?.then(settle);
  }, [opened.running, settle]);

  useEffect(() => {
    // Esc goes back to the list wherever the focus is, even on nothing after a click on the page.
    // The key recorder takes its own Esc before this hears it.
    const back = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      onBack();
    };
    window.addEventListener('keydown', back);
    return () => window.removeEventListener('keydown', back);
  }, [onBack]);

  useEffect(() => {
    // Focus starts in the first box to fill, or on Run when there is none.
    first.current?.querySelector<HTMLElement>('input, select, textarea, button[role="switch"], button[type="submit"]')?.focus();
  }, []);

  const example = exampleCall(command, state.platform);
  const fromPackage = command.package ? `From ${command.package.name} ${command.package.version}` : 'One of cadflow’s own';
  // Where it works, when that is not everywhere.
  const where = command.places && command.places.some((place) => place !== 'app') ? ` · ${command.places.map((place) => placeNames[place]).join(', ')}` : '';
  return (
    <div ref={first} className="flex max-h-[min(560px,calc(100vh-120px))] flex-col gap-3 overflow-y-auto p-4">
      <div>
        <h2 id={titleId} className="text-md font-semibold text-foreground">
          {command.title}
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {fromPackage}
          {where} · <span className="font-mono">{command.id}</span>
        </p>
      </div>
      {command.unavailable && <Notice tone="warning">{command.unavailable.message}</Notice>}
      <form
        aria-labelledby={titleId}
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!running) void submit();
        }}
        // A held Enter runs it once.
        onKeyDown={(event) => event.key === 'Enter' && event.repeat && event.preventDefault()}
      >
        {fields === null ? (
          <p className="text-xs text-muted-foreground">
            {command.package ? 'It does not describe its arguments, so the palette runs it with none.' : 'It runs as its key does.'}
          </p>
        ) : fields.length === 0 ? (
          <p className="text-xs text-muted-foreground">{command.picks ? 'It runs on the selected edges.' : 'It takes no arguments.'}</p>
        ) : (
          fields.map((field) => (
            <ArgField
              key={field.name}
              idPrefix="palette-arg"
              field={field}
              entry={Object.hasOwn(entries, field.name) ? entries[field.name] : undefined}
              problems={problems.get(field.name)}
              onChange={(entry) => (setEntries((now) => ({ ...now, [field.name]: entry })), setSaved(null))}
            />
          ))
        )}
        <div className="flex items-center gap-2">
          {/* Not disabled while it runs, which would drop the focus; a second press waits for the first. */}
          <Button type="submit" aria-disabled={running} className="aria-disabled:opacity-40">
            {running ? 'Running' : `Run ${command.title}`}
          </Button>
          {/* A key gives a package's command the values filled in here, its preset. */}
          {command.package && fields && fields.length > 0 && !recording && (
            <Button ref={saveButton} variant="outline" onClick={() => (setRecording(true), setSaved(null))}>
              Save as a key
            </Button>
          )}
          <Button variant="ghost" className="ml-auto" onClick={onBack}>
            Back <Kbd keys="Esc" />
          </Button>
        </div>
      </form>
      {recording && (
        <KeyRecorder
          platform={state.platform}
          layout={state.keyboardLayout}
          // The Save button goes while keys are recorded, taking the focus with it; it takes the focus
          // back after, so Esc still reaches the page.
          onDone={() => (setRecording(false), requestAnimationFrame(() => document.activeElement === document.body && saveButton.current?.focus()))}
          keep={async (keys) => {
            const given = args();
            try {
              await call(keysAdd, { keys, command: command.id, ...(Object.keys(given).length > 0 ? { args: given } : {}) });
              setOutcome(null);
              setSaved(Object.keys(given).length > 0 ? `${keys} now runs it with these values.` : `${keys} now runs it with its defaults.`);
            } catch (failure) {
              const refused = outcomeOf(failure);
              const marked = placeable(refused)[0];
              // Anything else, such as keys it cannot have, shows under the recorder, which keeps listening.
              if (!marked) throw failure;
              // A value that does not fit shows beside its box, as for a run, and the recorder lets go
              // of the keyboard so that box can be fixed.
              setOutcome(refused);
              requestAnimationFrame(() => document.getElementById(`palette-arg-${marked.path.split('.')[0]}`)?.focus());
            }
          }}
          // Your own line for this command with other values counts too: the later line wins.
          renderWarning={(keys) => <KeysTaken state={state} keys={keys} other={(binding) => binding.command !== command.id || binding.source === 'you'} />}
        />
      )}
      {saved && (
        <p role="status" className="text-xs text-muted-foreground">
          {saved}
        </p>
      )}
      <section aria-label="Answer" aria-live="polite" className="flex flex-col gap-2">
        {outcome?.kind === 'answer' && outcome.stoppedBy !== undefined && (
          <p className="text-xs text-muted-foreground">
            {outcome.value === undefined ? `${nameOf(outcome.stoppedBy)} stopped it, so it did not run.` : `${nameOf(outcome.stoppedBy)} answered for it.`}
          </p>
        )}
        {outcome?.kind === 'answer' && (outcome.stoppedBy === undefined || outcome.value !== undefined) && <ResultView value={outcome.value} />}
        {outcome?.kind === 'error' && (
          <Notice tone="error">{placed ? `Fix ${problems.size === 1 ? 'the value' : `the ${problems.size} values`} marked above.` : outcome.message}</Notice>
        )}
      </section>
      <details className="group text-xs text-muted-foreground">
        <summary className="w-fit cursor-default rounded-sm py-1 font-medium text-foreground outline-none select-none focus-visible:ring-2 focus-visible:ring-ring">
          For outside programs
        </summary>
        <div className="mt-2 flex flex-col gap-2">
          {command.result && (
            <p>
              It answers <code className="font-mono text-foreground">{typeScriptOf(command.result)}</code>.
            </p>
          )}
          {example ? (
            <>
              <p>
                A program with {command.access} access runs it with{state.platform === 'win32' ? ', in PowerShell' : ''}:
              </p>
              <pre className="overflow-x-auto rounded-md border border-border bg-surface p-2 font-mono text-xs whitespace-pre-wrap break-all text-foreground select-text">
                {example}
              </pre>
            </>
          ) : (
            <p>Only you run it, from a key or the palette.</p>
          )}
        </div>
      </details>
    </div>
  );
}
