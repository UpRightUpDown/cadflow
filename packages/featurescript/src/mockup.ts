// Draws a dialog as one HTML file that works on its own: no network, and nothing outside the file.
import { createHash } from 'node:crypto';
import tokens from '@cadflow/ui/tokens.css?raw';
import type { Dialog } from './dialog.ts';
import pageStyle from './mockup-page.css?raw';
import pageScript from './mockup-page.js?raw';

// Run from source, Node loads `?raw` imports only after packages/control's build.ts has taught it to.
// A browser reads every line end in a page as \n, so a hash must be of that text.
const lines = (text: string) => text.replaceAll('\r\n', '\n');
const script = lines(pageScript);
const style = lines(tokens + pageStyle);

const hash = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

/**
 * A page that shows a dialog in cadflow's own look, light or dark as the system is. Fields appear and go
 * as in Onshape, choices switch and arrays take rows.
 *
 * The dialog's text comes from FeatureScript that anyone may have written, so all of it stays in a block of
 * JSON in which no tag can start, and the page's script shows it as text. The page's policy
 * lets only that script and style run, by their hashes, and lets nothing load or be sent.
 */
export function mockup(dialog: Dialog): string {
  const policy = [
    "default-src 'none'",
    `script-src ${hash(script)}`,
    `style-src ${hash(style)}`,
    "base-uri 'none'",
    "form-action 'none'",
    "require-trusted-types-for 'script'",
    "trusted-types 'none'",
  ].join('; ');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width">
<title>Dialog mockup</title>
<style>${style}</style>
</head>
<body>
<main><noscript>This mockup needs JavaScript, which is off here. Open the file in a browser.</noscript></main>
<script type="application/json" id="dialog">${JSON.stringify(dialog).replaceAll('<', String.raw`\u003c`)}</script>
<script type="module">${script}</script>
</body>
</html>
`;
}
