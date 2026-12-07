import { useState } from 'react';
import { settingsChooseFolder, settingsReset, settingsSet, type SettingInfo, type ShellState } from '@cadflow/contracts/shell';
import { Button } from '@cadflow/ui/components/button';
import { Input } from '@cadflow/ui/components/input';
import { NativeSelect } from '@cadflow/ui/components/native-select';
import { Switch } from '@cadflow/ui/components/switch';
import { call, CallError } from '../bridge.ts';
import { matches, Screen } from './Screen.tsx';

function shown(setting: SettingInfo, value: SettingInfo['value']): string {
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (setting.type === 'folder' && value === '') return 'no folder';
  return setting.options?.find((option) => option.value === value)?.label ?? value;
}

function TextSetting({ setting, onError }: { setting: SettingInfo; onError: (message: string | null) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = () => {
    if (draft === null || draft === setting.value) return setDraft(null);
    call(settingsSet, { id: setting.id, value: draft }).then(
      () => (setDraft(null), onError(null)),
      (error: unknown) => onError(error instanceof CallError ? error.message : String(error)),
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
// host may read (PRD H4).
function FolderSetting({ setting, onError }: { setting: SettingInfo; onError: (message: string | null) => void }) {
  const path = String(setting.value);
  const choose = () =>
    call(settingsChooseFolder, { id: setting.id }).then(
      () => onError(null),
      (error: unknown) => onError(error instanceof CallError ? error.message : String(error)),
    );
  return (
    <div className="flex items-center gap-2">
      <span className={`max-w-56 truncate text-xs ${path ? 'text-foreground' : 'text-muted-foreground'}`} title={path || undefined}>
        {path || 'No folder chosen'}
      </span>
      <Button id={setting.id} variant="outline" size="sm" onClick={() => void choose()}>
        Choose…
      </Button>
    </div>
  );
}

function SettingRow({ setting }: { setting: SettingInfo }) {
  const [error, setError] = useState<string | null>(null);
  const set = (value: SettingInfo['value']) =>
    call(settingsSet, { id: setting.id, value }).then(
      () => setError(null),
      (failure: unknown) => setError(failure instanceof CallError ? failure.message : String(failure)),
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
            Changed. The default is {shown(setting, setting.default)}.
            <Button variant="quiet" size="sm" className="-my-1" onClick={() =>
                call(settingsReset, { id: setting.id }).then(
                  () => setError(null),
                  (failure: unknown) => setError(failure instanceof CallError ? failure.message : String(failure)),
                )
              }>
              Reset
            </Button>
          </p>
        )}
        {error && (
          <p role="alert" className="mt-1 text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
      <div className="flex h-7 shrink-0 items-center">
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
      </div>
    </div>
  );
}

/** cadflow's settings, grouped, with search (PRD B17 to B19). A change applies at once. */
export function SettingsScreen({ state }: { state: ShellState }) {
  const [search, setSearch] = useState(state.search);
  // A package's settings show while it is on; its values wait in settings.json while it is off.
  const on = new Set(state.packages.filter((p) => p.on).map((p) => p.id));
  const found = state.settings.filter((s) => (!s.package || on.has(s.package)) && matches(search, s.title, s.description, s.group, s.id));
  const groups = [...new Set(found.map((s) => s.group))];
  return (
    <Screen title="Settings" search={search} onSearch={setSearch} problems={state.problems.filter((p) => p.file === 'settings.json')}>
      {groups.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No setting matches "{search}".</p>}
      {groups.map((group) => (
        <section key={group} className="flex flex-col">
          <h2 className="mt-2 text-sm font-semibold text-foreground">{group}</h2>
          <div className="divide-y divide-border">
            {found
              .filter((s) => s.group === group)
              .map((setting) => (
                <SettingRow key={setting.id} setting={setting} />
              ))}
          </div>
        </section>
      ))}
    </Screen>
  );
}
