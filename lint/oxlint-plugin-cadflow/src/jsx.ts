// The JSX shapes the screen rules read.
export interface JsxAttribute {
  type: 'JSXAttribute' | 'JSXSpreadAttribute';
  name?: { type: string; name?: string };
  value?: { type: string; value?: unknown; expression?: { type: string; value?: unknown } } | null;
}

export interface JsxOpeningElement {
  name: { type: string; name?: string };
  attributes: JsxAttribute[];
}

export interface ImportNode {
  source: { value: unknown };
  specifiers: { local: { name: string } }[];
}

// The local names a file imports from modules whose path passes the test.
export function importedNames(test: (source: string) => boolean) {
  const names = new Set<string>();
  const collect = (node: ImportNode) => {
    if (typeof node.source.value === 'string' && test(node.source.value)) {
      for (const specifier of node.specifiers) names.add(specifier.local.name);
    }
  };
  return { names, collect };
}

export const elementName = (node: JsxOpeningElement) => (node.name.type === 'JSXIdentifier' ? node.name.name : undefined);

export const attribute = (node: JsxOpeningElement, name: string) =>
  node.attributes.find((each) => each.type === 'JSXAttribute' && each.name?.name === name);
