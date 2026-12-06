// The slice of oxlint's ESLint-compatible plugin api these rules use.
export interface RuleContext {
  filename: string;
  report(problem: { node: object; message: string }): void;
}

export interface Rule {
  meta: { type: 'problem' | 'suggestion'; docs: { description: string } };
  // Handlers are keyed by AST node type; each rule types the node fields it reads.
  create(context: RuleContext): Record<string, (node: never) => void>;
}
