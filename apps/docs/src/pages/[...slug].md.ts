// Each page as plain Markdown, at its address with .md, as src/markdown.ts makes it.
import type { APIRoute, GetStaticPaths } from 'astro';
import { markdownPages } from '../markdown.ts';

export const getStaticPaths = (() => [...markdownPages.keys()].map((id) => ({ params: { slug: id } }))) satisfies GetStaticPaths;

export const GET: APIRoute = ({ params }) =>
  new Response(markdownPages.get(params.slug ?? ''), { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });
