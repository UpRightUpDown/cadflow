import { logsRead } from '@cadflow/contracts/operations';
import type { ControlClient } from '@cadflow/control/client';

/** The seq of the latest log line, to wait for lines written after it. */
export async function logMark(client: ControlClient): Promise<number> {
  return (await client.call(logsRead, { limit: 1 })).next;
}

/**
 * Waits for a log line containing `text`, written after the line numbered `after`, and answers
 * its source and message. The app holds each read until such a line comes, so nothing here polls.
 * It gives up after about `within` ms, so a line that never comes fails the run and names the line.
 */
export async function logLine(client: ControlClient, text: string, after: number, within = 120_000): Promise<string> {
  for (const end = Date.now() + within; Date.now() < end; ) {
    const { lines, next } = await client.call(logsRead, { after, grep: text, wait: true });
    if (lines[0]) return `${lines[0].source}: ${lines[0].message}`;
    after = next;
  }
  throw new Error(`Gave up waiting for the log to say "${text}".`);
}
