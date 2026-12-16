import type { JsonObject } from '@cadflow/contracts/page';

type Json = JsonObject[string];

type Cell = string | number | boolean | null;

/**
 * How a result reads best: nothing, one value as text, a list of values, a table of rows that are
 * objects of plain values, or else its JSON.
 */
export type ResultShape =
  | { kind: 'nothing' }
  | { kind: 'text'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'table'; columns: string[]; rows: Cell[][] }
  | { kind: 'json'; text: string };

const plain = (value: Json): value is Cell => value === null || typeof value !== 'object';
const text = (value: Cell) => (value === null ? 'null' : String(value));

export function resultShape(value: Json | undefined): ResultShape {
  if (value === undefined) return { kind: 'nothing' };
  if (plain(value)) return { kind: 'text', text: text(value) };
  if (Array.isArray(value)) {
    if (value.every(plain)) return { kind: 'list', items: value.map(text) };
    const rows = value.filter((row): row is Record<string, Json> => typeof row === 'object' && row !== null && !Array.isArray(row));
    if (rows.length === value.length && rows.every((row) => Object.values(row).every(plain))) {
      const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
      return { kind: 'table', columns, rows: rows.map((row) => columns.map((column) => (row[column] ?? null) as Cell)) };
    }
  }
  return { kind: 'json', text: JSON.stringify(value, null, 2) };
}
