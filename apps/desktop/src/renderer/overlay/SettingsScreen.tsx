import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { KeyboardLayout } from '@cadflow/runtime/keys';
import { settingLimits } from '@cadflow/contracts/package';
import { settingsChooseFolder, settingsReset, settingsSet, type SettingInfo, type ShellState } from '@cadflow/contracts/shell';
import { Kbd } from '@cadflow/ui/components/kbd';
import { Button } from '@cadflow/ui/components/button';
import { Checkbox } from '@cadflow/ui/components/checkbox';
import { ColorField } from '@cadflow/ui/components/color-field';
import { Input } from '@cadflow/ui/components/input';
import { ListField } from '@cadflow/ui/components/list-field';
import { NativeSelect } from '@cadflow/ui/components/native-select';
import { Notice } from '@cadflow/ui/components/notice';
import { NumberField } from '@cadflow/ui/components/number-field';
import { Switch } from '@cadflow/ui/components/switch';
import { Tooltip } from '@cadflow/ui/components/tooltip';
import { call, failureMessage, run } from '../bridge.ts';
import { updateText } from '../update-text.ts';
import { KeyRecorder } from './KeyRecorder.tsx';
import { matches, NoMatch, Screen } from './Screen.tsx';

type OnError = (message: string | null) => void;

function shown(setting: SettingInfo, value: SettingInfo['value']): string {
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (typeof value === 'number') return setting.unit ? `${value} ${setting.unit}` : String(value);
  if (Array.isArray(value)) return value.length === 0 ? 'none' : value.map((v) => setting.options?.find((option) => option.value === v)?.label ?? v).join(', ');
  if (setting.type === 'folder' && value === '') return 'no folder';
  if (setting.type === 'key' && value === '') return 'no keys';
  return setting.options?.find((option) => option.value === value)?.label ?? value;
}

// Whether a setting shows: one that waits on another shows while that one shows and has the value,
// or holds it. A loop of settings waiting on each other never shows.
function showing(setting: SettingInfo, all: readonly SettingInfo[], seen: ReadonlySet<string> = new Set()): boolean {
  if (!setting.when) return true;
  const target = all.find((s) => s.id === setting.when!.setting);
  if (!target || seen.has(setting.id)) return false;
  const value = target.value;
  const has = Array.isArray(value) ? typeof setting.when.is === 'string' && value.includes(setting.when.is) : value === setting.when.is;
  return has && showing(target, all, new Set([...seen, setting.id]));
}

function TextSetting({ setting, onError }: { setting: SettingInfo; onError: OnError }) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = () => {
    if (draft === null || draft === setting.value) return setDraft(null);
    call(settingsSet, { id: setting.id, value: draft }).then(
      () => (setDraft(null), onError(null)),
      (error: unknown) => onError(failureMessage(error)),
    );
  };
  return (
    <Input
      id={setting.id}
      className="w-72"
      value={draft ?? String(setting.value)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === 'Enter') save();
        if (event.key === 'Escape' && draft !== null) {
          // Esc first puts the value back; a second Esc closes the screen.
          event.preventDefault();
          setDraft(null);
        }
      }}
    />
  );
}

// A folder is chosen in the system's dialog, never typed: what the person picks is what a package's
// host may read.
function FolderSetting({ setting, onError }: { setting: SettingInfo; onError: OnError }) {
  const path = String(setting.value);
  const choose = () =>
    call(settingsChooseFolder, { id: setting.id }).then(
      () => onError(null),
      (error: unknown) => onError(failureMessage(error)),
    );
  return (
    <div className="flex items-center gap-2">
      <Tooltip label={path} hidden={!path}>
        <span className={`max-w-56 truncate text-xs ${path ? 'text-foreground' : 'text-muted-foreground'}`}>{path || 'No folder chosen'}</span>
      </Tooltip>
      <Button id={setting.id} variant="outline" size="sm" onClick={() => void choose()}>
        Choose…
      </Button>
    </div>
  );
}

// A secret is typed but never shown again: the screen gets no value back, only whether one is kept.
function SecretSetting({ setting, onError }: { setting: SettingInfo; onError: OnError }) {
  const [draft, setDraft] = useState('');
  const save = () => {
    if (draft === '') return;
    const sent = draft;
    call(settingsSet, { id: setting.id, value: sent }).then(
      // What was typed while it saved stays, to save in its turn.
      () => (setDraft((now) => (now === sent ? '' : now)), onError(null)),
      (error: unknown) => onError(failureMessage(error)),
    );
  };
  return (
    <Input
      id={setting.id}
      type="password"
      maxLength={settingLimits.secret}
      autoComplete="off"
      spellCheck={false}
      className="w-72"
      placeholder={setting.changed ? 'Saved. Type a new one to replace it' : 'Not set'}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === 'Enter') save();
        if (event.key === 'Escape' && draft !== '') {
          event.preventDefault();
          setDraft('');
        }
      }}
    />
  );
}

// A number is typed and kept on Enter or leaving the box, like text; the unit sits after it.
function NumberSetting({ setting, onError }: { setting: SettingInfo; onError: OnError }) {
  const [draft, setDraft] = useState<string | null>(null);
  // A new value, as after Reset, replaces what was typed.
  const [shownValue, setShownValue] = useState(setting.value);
  if (shownValue !== setting.value) {
    setShownValue(setting.value);
    setDraft(null);
  }
  const save = () => {
    if (draft === null || draft === String(setting.value)) return setDraft(null);
    const value = Number(draft);
    if (draft.trim() === '' || !Number.isFinite(value)) return onError(`${setting.title} takes a number.`);
    call(settingsSet, { id: setting.id, value }).then(
      () => (setDraft(null), onError(null)),
      (error: unknown) => onError(failureMessage(error)),
    );
  };
  return (
    <NumberField
      id={setting.id}
      unit={setting.unit}
      value={draft ?? String(setting.value)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === 'Enter') save();
        if (event.key === 'Escape' && draft !== null) {
          event.preventDefault();
          setDraft(null);
          onError(null);
        }
        // The arrows move it by its step, held between its least and greatest; Enter or leaving keeps it.
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          const from = Number(draft ?? setting.value);
          if (!Number.isFinite(from)) return;
          event.preventDefault();
          const step = (setting.step ?? 1) * (event.key === 'ArrowUp' ? 1 : -1);
          // Fifteen figures drop the float noise, so 0.2 + 0.05 shows 0.25, and keep the value's own decimals.
          const sum = Number((from + step).toPrecision(15));
          setDraft(String(Math.min(setting.max ?? Infinity, Math.max(setting.min ?? -Infinity, sum))));
        }
      }}
    />
  );
}

// Several choices, each a check box, kept in the options' order.
function ChoicesSetting({ setting, set }: { setting: SettingInfo; set: (value: string[]) => void }) {
  const chosen = Array.isArray(setting.value) ? setting.value : [];
  return (
    <div id={setting.id} role="group" aria-label={setting.title} className="flex max-w-72 flex-wrap justify-end gap-x-4 gap-y-1">
      {setting.options?.map((option) => (
        <label key={option.value} className="flex h-7 items-center gap-1.5 text-sm text-foreground">
          <Checkbox
            checked={chosen.includes(option.value)}
            onCheckedChange={(checked) => {
              const next = checked === true ? [...chosen, option.value] : chosen.filter((v) => v !== option.value);
              set((setting.options ?? []).map((o) => o.value).filter((v) => next.includes(v)));
            }}
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}

// Keys are pressed, never typed, as on the Keys screen.
function KeySetting({ setting, platform, layout, onError }: { setting: SettingInfo; platform: string; layout: KeyboardLayout; onError: OnError }) {
  const [recording, setRecording] = useState(false);
  const keys = String(setting.value);
  if (recording)
    return (
      <div className="w-72">
        <KeyRecorder
          platform={platform}
          layout={layout}
          onDone={() => setRecording(false)}
          keep={async (text) => {
            await call(settingsSet, { id: setting.id, value: text });
            onError(null);
          }}
        />
      </div>
    );
  return (
    <div className="flex items-center gap-2">
      {keys ? <Kbd keys={keys} /> : <span className="text-xs text-muted-foreground">No keys</span>}
      <Button id={setting.id} variant="outline" size="sm" onClick={() => setRecording(true)}>
        {keys ? 'Change keys' : 'Record keys'}
      </Button>
      {keys && (
        <Button
          variant="quiet"
          size="sm"
          onClick={() =>
            call(settingsSet, { id: setting.id, value: '' }).then(
              // The button goes once there are no keys, so focus moves to the one that records them.
              () => (onError(null), document.getElementById(setting.id)?.focus()),
              (error: unknown) => onError(failureMessage(error)),
            )
          }
        >
          Clear keys
        </Button>
      )}
    </div>
  );
}

// cadflow's own color picker, the same on every system. It reports a color once it is chosen.
function ColorSetting({ setting, onError }: { setting: SettingInfo; onError: OnError }) {
  // A refused color draws the field afresh from the setting, so it shows what is kept.
  const [refused, setRefused] = useState(0);
  const set = (value: string) =>
    call(settingsSet, { id: setting.id, value }).then(
      () => onError(null),
      (error: unknown) => (onError(failureMessage(error)), setRefused((n) => n + 1)),
    );
  // The fresh field takes back the focus the old one dropped, so Esc still reaches the screen.
  useEffect(() => {
    if (refused > 0 && document.activeElement === document.body) document.getElementById(setting.id)?.focus();
  }, [refused, setting.id]);
  return <ColorField key={refused} id={setting.id} aria-label={setting.title} value={String(setting.value)} onValueChange={(value) => void set(value)} />;
}

// Each new message mounts afresh and scrolls into view, so a box at the window's edge still shows it.
const inView = (node: HTMLElement | null) => node?.scrollIntoView({ block: 'nearest' });

// A list the person builds up: each text a chip that can be taken out, and a box that adds one.
// Its row's message shows under the box, not under the title: a long list makes the row taller than the window.
function ListSetting({ setting, set, error, onError }: { setting: SettingInfo; set: (value: string[]) => void; error: string | null; onError: OnError }) {
  // A text too long, or one past a full list, is refused before ListField adds it, so it stays in the box.
  // Said here in words: the runtime's refusal would print the whole list.
  const tooLong = (event: KeyboardEvent<HTMLDivElement>) => {
    const box = event.target;
    if (!(box instanceof HTMLInputElement) || event.nativeEvent.isComposing) return;
    // Esc empties the box, and any Enter that gets through is about new text, so the message goes.
    if (event.key === 'Escape') return onError(null);
    if (event.key !== 'Enter') return;
    const items = Array.isArray(setting.value) ? setting.value : [];
    const text = box.value.trim();
    const { listText, listTexts } = settingLimits;
    if (text.length <= listText && (text === '' || items.includes(text) || items.length < listTexts)) return onError(null);
    event.preventDefault();
    event.stopPropagation();
    onError(text.length > listText ? `An item can be at most ${listText} characters.` : `A list can hold at most ${listTexts} items.`);
  };
  return (
    <div className="flex max-w-80 flex-col items-end gap-1" onKeyDownCapture={tooLong}>
      <ListField id={setting.id} className="justify-end" items={Array.isArray(setting.value) ? setting.value : []} onItemsChange={(items) => set([...items])} />
      {error && (
        <Notice key={error} ref={inView} tone="error">
          {error}
        </Notice>
      )}
    </div>
  );
}

function SettingRow({ setting, platform, layout }: { setting: SettingInfo; platform: string; layout: KeyboardLayout }) {
  const [error, setError] = useState<string | null>(null);
  const set = (value: SettingInfo['value']) =>
    call(settingsSet, { id: setting.id, value }).then(
      () => setError(null),
      (failure: unknown) => setError(failureMessage(failure)),
    );
  return (
    <div className="flex items-start gap-6 py-3">
      <div className="min-w-0 flex-1">
        <label htmlFor={setting.id} className="text-sm font-medium text-foreground">
          {setting.title}
        </label>
        <p className="mt-0.5 max-w-[60ch] text-xs text-muted-foreground">{setting.description}</p>
        {setting.changed && (
          <p className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
            {setting.type === 'secret' ? "Kept encrypted by your system's key store." : `Changed. The default is ${shown(setting, setting.default)}.`}
            <Button
              variant="quiet"
              size="sm"
              className="-my-1"
              onClick={() =>
                call(settingsReset, { id: setting.id }).then(
                  () => setError(null),
                  (failure: unknown) => setError(failureMessage(failure)),
                )
              }
            >
              {setting.type === 'secret' ? 'Clear' : 'Reset'}
            </Button>
          </p>
        )}
        {error && setting.type !== 'list' && (
          <Notice tone="error" className="mt-1">
            {error}
          </Notice>
        )}
      </div>
      <div className="flex min-h-7 shrink-0 items-center">
        {setting.type === 'boolean' && <Switch id={setting.id} checked={setting.value === true} onCheckedChange={(checked) => void set(checked)} />}
        {setting.type === 'choice' && (
          <NativeSelect id={setting.id} value={String(setting.value)} onChange={(event) => void set(event.target.value)}>
            {setting.options?.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </NativeSelect>
        )}
        {setting.type === 'text' && <TextSetting setting={setting} onError={setError} />}
        {setting.type === 'folder' && <FolderSetting setting={setting} onError={setError} />}
        {setting.type === 'number' && <NumberSetting setting={setting} onError={setError} />}
        {setting.type === 'choices' && <ChoicesSetting setting={setting} set={(value) => void set(value)} />}
        {setting.type === 'key' && <KeySetting setting={setting} platform={platform} layout={layout} onError={setError} />}
        {setting.type === 'color' && <ColorSetting setting={setting} onError={setError} />}
        {setting.type === 'secret' && <SecretSetting setting={setting} onError={setError} />}
        {setting.type === 'list' && <ListSetting setting={setting} set={(value) => void set(value)} error={error} onError={setError} />}
      </div>
    </div>
  );
}

// A row whose control does something once rather than keeping a value. `told` has a screen reader say its line as it changes.
function ActionRow({ title, line, told = false, children }: { title: string; line: string; told?: boolean; children: ReactNode }) {
  return (
    <div className="flex items-start gap-6 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p aria-live={told ? 'polite' : 'off'} className="mt-0.5 max-w-[60ch] text-xs text-muted-foreground">
          {line}
        </p>
      </div>
      <div className="flex min-h-7 shrink-0 items-center">{children}</div>
    </div>
  );
}

// The version that runs, how its update stands, and the one thing to do about it.
function UpdateRow({ state }: { state: ShellState }) {
  const text = updateText(state.update);
  const busy = state.update.state === 'checking' || state.update.state === 'downloading';
  const { label, command } = text?.action ?? { label: 'Check for updates', command: 'updates.check' };
  return (
    <ActionRow title={`cadflow ${state.version}`} line={text?.says ?? 'The version you are running.'} told={state.update.state !== 'downloading'}>
      {/* Never disabled while it is busy, so it keeps the focus. */}
      <Button variant="outline" size="sm" aria-disabled={busy} className="aria-disabled:opacity-40" onClick={() => !busy && run(command)}>
        {label}
      </Button>
    </ActionRow>
  );
}

function TourRow({ state }: { state: ShellState }) {
  return (
    <ActionRow title="Tour" line="Four quick steps through the tabs, the palette, and the Keys and Packages screens.">
      <Button variant="outline" size="sm" disabled={state.tour !== null} onClick={() => run('tour.start')}>
        Take the tour
      </Button>
    </ActionRow>
  );
}

// What sits among cadflow's own settings without being one: its group, and the words search finds it by.
const ownRows = [
  { group: 'Updates', words: 'cadflow version check for updates', Row: UpdateRow },
  { group: 'Help', words: 'take the tour', Row: TourRow },
];

/** cadflow's settings, grouped, with search. A change applies at once. */
export function SettingsScreen({ state }: { state: ShellState }) {
  const [search, setSearch] = useState(state.search);
  // A package's settings show while it is on; its values wait in settings.json while it is off.
  const on = new Set(state.packages.filter((p) => p.on).map((p) => p.id));
  const found = state.settings.filter(
    (s) => (!s.package || on.has(s.package)) && showing(s, state.settings) && matches(search, s.title, s.description, s.group, s.section ?? '', s.id),
  );
  const ownFound = ownRows.filter((row) => matches(search, row.group, row.words, row.group === 'Updates' ? state.version : ''));
  // cadflow's own groups first, then the packages'.
  const groups = [...new Set([...found.filter((s) => !s.package).map((s) => s.group), ...ownFound.map((row) => row.group), ...found.map((s) => s.group)])];
  return (
    <Screen title="Settings" search={search} onSearch={setSearch} problems={state.problems.filter((p) => p.screen === 'settings')}>
      {groups.length === 0 && <NoMatch what="setting" search={search} looksAt="each setting's name, description and group" onClear={() => setSearch('')} />}
      {groups.map((group) => {
        const inGroup = found.filter((s) => s.group === group);
        const ownHere = ownFound.filter((row) => row.group === group);
        // Settings without a section come first, then each section in the order it first appears.
        const sections = [undefined, ...new Set(inGroup.flatMap((s) => s.section ?? []))];
        return (
          <section key={group} className="flex flex-col">
            <h2 className="mt-2 text-md font-semibold text-foreground">{group}</h2>
            {sections.map((section) => {
              const rows = inGroup.filter((s) => s.section === section);
              const own = section === undefined ? ownHere : [];
              if (rows.length + own.length === 0) return null;
              return (
                <div key={section ?? ''} className="flex flex-col">
                  {section && <h3 className="mt-4 text-sm font-semibold text-muted-foreground">{section}</h3>}
                  <div className="divide-y divide-border">
                    {own.map(({ words, Row }) => (
                      <Row key={words} state={state} />
                    ))}
                    {rows.map((setting) => (
                      <SettingRow key={setting.id} setting={setting} platform={state.platform} layout={state.keyboardLayout} />
                    ))}
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}
    </Screen>
  );
}
