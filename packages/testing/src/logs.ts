import { logsRead } from '@cadflow/contracts/operations';
import type { ControlClient } from '@cadflow/control/client';
import { noteCheck } from './evidence.ts';

/** The seq of the latest log line, to wait for lines written after it. */
export async function logMark(client: ControlClient): Promise<number> {
  return (await client.call(logsRead, { limit: 1 })).next;
}

/**
 * Waits for a log line containing `text`, written after the line numbered `after`, and answers
 * its source and message. The app holds the read until such a line comes, so nothing here polls.
 */
export async function logLine(client: ControlClient, text: string, after: number): Promise<string> {
  for (;;) {
    const { lines, next } = await client.call(logsRead, { after, grep: text, wait: true });
    if (lines[0]) {
      noteCheck({ what: `the log said "${text}"`, where: '' }, true);
      return `${lines[0].source}: ${lines[0].message}`;
    }
    after = next;
  }
}
