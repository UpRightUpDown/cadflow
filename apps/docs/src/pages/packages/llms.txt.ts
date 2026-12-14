// The packages section's llms.txt, the same file the app serves. Its links are relative, so on
// the site they lead to each page's plain Markdown beside it.
import type { APIRoute } from 'astro';
import llms from '../../../../../packages/api/llms.txt?raw';

export const GET: APIRoute = () => new Response(llms, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
