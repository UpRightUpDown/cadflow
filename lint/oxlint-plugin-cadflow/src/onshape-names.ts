// Names that belong to Onshape's page (PRD S1). Only packages/toolkit may say them.
const pattern = /(?<![\w$])(webpackChunkNewton|btTs|G?BT[A-Z][A-Za-z0-9]+|bt\.model\.main)(?![\w$])/;

export function onshapeNameIn(text: string): string | null {
  return pattern.exec(text)?.[1] ?? null;
}

export function isToolkitFile(file: string): boolean {
  return /[\\/]packages[\\/]toolkit[\\/]/.test(file);
}
