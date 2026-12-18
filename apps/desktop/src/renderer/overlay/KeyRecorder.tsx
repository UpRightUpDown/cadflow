import { useEffect, useState, type ReactNode } from 'react';
import type { Binding, ShellState } from '@cadflow/contracts/shell';
import { chordFromInput, formatKeys, type Chord, type KeyboardLayout } from '@cadflow/runtime/keys';
import { Kbd } from '@cadflow/ui/components/kbd';
import { Notice } from '@cadflow/ui/components/notice';
import { failureMessage } from '../bridge.ts';
import { recorderHold } from './recorder-hold.ts';

/** Says which other commands the keys already run, before they are kept. */
export function KeysTaken({ state, keys, other }: { state: ShellState; keys: string; other: (binding: Binding) => boolean }) {
  const taken = state.bindings.filter((binding) => binding.keys === keys && other(binding));
  if (taken.length === 0) return null;
  const titles = taken.map((binding) => state.commands.find((c) => c.id === binding.command)?.title ?? binding.command);
  return (
    <Notice tone="warning">
      {keys} is also {titles.join(', ')}. Once kept, the Keys screen shows which one runs.
    </Notice>
  );
}

// A binding, or a key setting, is at most this many presses long.
const longest = 3;

/**
 * Listens for keys: each press adds to the sequence, Enter keeps it, Esc gives up and Backspace
 * takes the last press back. While it listens, keys run nothing.
 */
export function KeyRecorder({
  platform,
  layout,
  keep,
  onDone,
  renderWarning,
}: {
  platform: string;
  /** What each key types, so a key pressed with Shift or Alt gets the name it gets when it runs. */
  layout: KeyboardLayout;
  /** Saves the keys; a failure shows under the recorder and keeps it listening. */
  keep: (text: string) => Promise<void>;
  onDone: () => void;
  /** A line about the keys pressed so far, such as which command already has them. */
  renderWarning?: (text: string) => ReactNode;
}) {
  const [chords, setChords] = useState<Chord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const text = formatKeys(chords, platform);
  const [hold] = useState(recorderHold);

  useEffect(() => {
    window.cadflow.setRecording(true);
    return () => window.cadflow.setRecording(false);
  }, []);

  useEffect(() => {
    // Done, it gives the keyboard back to the page and to cadflow's keys at once, not when it unmounts.
    const finish = () => {
      if (!hold.finish()) return;
      window.cadflow.setRecording(false);
      onDone();
    };
    const save = async () => {
      if (chords.length === 0) return finish();
      try {
        await keep(text);
        finish();
      } catch (failure) {
        setError(failureMessage(failure));
      }
    };
    const press = (event: KeyboardEvent) => {
      if (!hold.take(event)) return;
      if (event.key === 'Enter' && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) return void save();
      if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) return finish();
      if (event.key === 'Backspace' && chords.length > 0 && !event.ctrlKey && !event.altKey && !event.metaKey) {
        return setChords(chords.slice(0, -1));
      }
      const chord = chordFromInput(
        { code: event.code, key: event.key, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey, meta: event.metaKey },
        layout,
      );
      if (chord && chords.length < longest) setChords([...chords, chord]);
    };
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, [chords, hold, keep, layout, onDone, text]);

  return (
    <div className="flex flex-col gap-1 has-[p]:pb-1" role="status" aria-live="polite">
      <div className="flex h-7 items-center gap-2 rounded-md border border-ring bg-surface px-2 ring-1 ring-ring">
        {chords.length === 0 ? <span className="text-sm text-muted-foreground">Press the keys</span> : <Kbd keys={text} />}
        <span className="ml-auto text-xs text-muted-foreground">Enter to keep, Esc to cancel</span>
      </div>
      {chords.length > 0 && renderWarning?.(text)}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
