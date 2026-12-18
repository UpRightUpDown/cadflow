import type { JsonObject } from '@cadflow/contracts/page';
import { resultShape } from '../result-shape.ts';

/** What a command gave back, as text, a list, a table or JSON, whichever its shape reads best as. */
export function ResultView({ value }: { value: JsonObject[string] | undefined }) {
  const shape = resultShape(value);
  switch (shape.kind) {
    case 'nothing':
      return <p className="text-sm text-muted-foreground">It gave nothing back.</p>;
    case 'text':
      return <p className="text-sm break-words text-foreground tabular-nums">{shape.text}</p>;
    case 'list':
      if (shape.items.length === 0) return <p className="text-sm text-muted-foreground">It gave back an empty list.</p>;
      return (
        <ul aria-label="Result" className="max-h-80 list-disc overflow-y-auto pl-5 text-sm text-foreground tabular-nums">
          {shape.items.map((item, index) => (
            <li key={index} className="break-words">
              {item}
            </li>
          ))}
        </ul>
      );
    case 'table':
      return (
        <div className="max-h-96 overflow-auto rounded-md border border-border">
          <table className="w-full text-left text-sm tabular-nums">
            <caption className="sr-only">Result</caption>
            <thead className="sticky top-0 bg-toolbar">
              <tr>
                {shape.columns.map((column) => (
                  <th key={column} scope="col" className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {shape.rows.map((row, index) => (
                <tr key={index}>
                  {row.map((cell, column) => (
                    <td key={column} className="max-w-[24rem] px-2 py-1.5 break-words text-foreground">
                      {cell === null ? '' : String(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'json':
      return (
        <pre className="max-h-96 overflow-auto rounded-md border border-border bg-surface p-2 font-mono text-xs whitespace-pre-wrap break-words text-foreground">
          {shape.text}
        </pre>
      );
  }
}
