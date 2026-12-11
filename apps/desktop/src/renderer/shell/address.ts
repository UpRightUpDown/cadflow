/** The address as the bar shows it while you aren't editing: no `https://`, and no slash after a bare site. */
export function shownAddress(url: string): string {
  if (!url.startsWith('https://')) return url;
  const rest = url.slice('https://'.length);
  const slash = rest.indexOf('/');
  return slash === rest.length - 1 ? rest.slice(0, -1) : rest;
}
