# Work outside the page

Page code runs inside Onshape's page, beside the person's session, so it has no files and no programs, and reaches only the sites your manifest names. Work that needs them goes in host code: reading a parts list from disk, asking a supplier's site for a price, running a program the person has installed. Host code runs in your package's host, a process of its own that cadflow starts for your package alone. It gets only what your manifest asks for, and the person sees each thing before they turn your package on.

## Ask for what the host needs

Name the host code in `host`, and what it may reach in `asks`:

```json manifest
{
  "id": "acme",
  "name": "Acme",
  "version": "1.0.0",
  "developer": "Acme",
  "page": "page.js",
  "host": "host.js",
  "asks": { "data": true, "network": ["example.com"], "programs": ["git"] },
  "commands": [{ "id": "acme.tally", "title": "Tally the parts list", "places": ["app"] }],
  "settings": [{ "id": "acme.folder", "title": "Parts folder", "description": "The folder that holds parts.csv.", "type": "folder" }],
  "functions": [
    {
      "id": "acme.parts",
      "description": "Answers the lines of parts.csv, in the parts folder.",
      "host": true,
      "result": { "type": "array", "items": { "type": "string" } },
      "errors": { "no-folder": "No parts folder is chosen." }
    }
  ]
}
```

- `data` gives your host a folder of its own, `data/acme` in the user folder. It stays when your package updates.
- A `folder` setting lets the person choose a folder on the **Settings** screen. Your host may read the files in it, and change them when the setting has `"write": true`.
- `network` names each site your code may reach, exactly: `example.com` does not let it reach `www.example.com`. Host code sends requests there with `cadflow.net.fetch`. Page code fetches from it, opens WebSockets to it and shows its pictures, by https, with the web's own tools; the site must allow requests from Onshape's pages, as for any page on the web. A style your page code writes, inline, in a stylesheet or through `cadflow.screen.css`, may load from it too, as may one that loads from Onshape's site when you ask for `onshape`; a style that loads from anywhere else throws `not-allowed`, saying which site to ask for. A stylesheet a style imports from a site you ask for is that site's, so what it loads in turn is not checked: Google Fonts' stylesheet, from `fonts.googleapis.com`, loads its fonts from `fonts.gstatic.com`, so ask for both. `*` is any site, Onshape's own included.
- `onshape` lets your page code send Onshape's site requests of its own, such as `fetch('/api/users/sessioninfo')`, which carry the person's session. It reaches every document they can open, and the review says so. It needs page code, not a host.
- `programs` names each program your code may run, by name.

`data` and `programs` need host code; `network` and `onshape` do not. Ask for nothing you do not use. Each is a line on the review, and an update that asks for one more waits for the person to agree.

## Write host code

Host code is written the way page code is: a script that hands cadflow its code. A command in the `app` place runs in the host, so it works with no document open:

```ts host
cadflow.commands.handle('acme.tally', async () => {
  const folder = cadflow.settings.get('acme.folder');
  if (!folder) return { parts: 0 };
  const lines = (await cadflow.files.read(`${folder}/parts.csv`)).split('\n').filter(Boolean);
  await cadflow.files.write('last-tally.json', JSON.stringify({ parts: lines.length }));
  cadflow.notify(`The parts list has ${lines.length} parts.`);
  return { parts: lines.length };
});
```

A host function is handed over with `cadflow.functions.handle`, as in page code:

```ts host
cadflow.functions.handle('acme.parts', async () => {
  const folder = cadflow.settings.get('acme.folder');
  if (!folder) throw Object.assign(new Error('Choose a parts folder in Settings.'), { code: 'no-folder' });
  return (await cadflow.files.read(`${folder}/parts.csv`)).split('\n').filter(Boolean);
});
```

Your page code calls it the way it calls any function, and needs no entry in `needs` for its own package. Another package lists yours in `needs`, as for any of your functions:

```ts
try {
  const parts = await cadflow.functions.call('acme.parts');
  cadflow.notify(`${parts.length} parts.`);
} catch (error) {
  cadflow.notify(`No parts list: ${(error instanceof Error && error.message) || error}`);
}
```

A picture, or any other answer that is not text, comes through as base64 in `data` when host code asks for `as: 'base64'`:

```ts host
cadflow.functions.handle('acme.picture', async () => (await cadflow.net.fetch('https://example.com/bolt.png', { as: 'base64' })).data);
```

Page code then shows it as a `data:` address, here in the package's `acme.bolt` panel:

```ts
const picture = await cadflow.functions.call('acme.picture');
const { React } = cadflow.screen;
cadflow.screen.panel('acme.bolt', () => React.createElement('img', { src: `data:image/png;base64,${picture}`, alt: 'Bolt' })).show();
```

Bytes go the other way with the same option. With `as: 'base64'`, a request's body is base64 too, and so is its answer. `files.read` and `files.write` take `{ as: 'base64' }`, so host code can keep a picture or upload a mesh:

```ts host
const picture = await cadflow.net.fetch('https://example.com/bolt.png', { as: 'base64' });
await cadflow.files.write('bolt.png', picture.data, { as: 'base64' });
const kept = await cadflow.files.read('bolt.png', { as: 'base64' });
await cadflow.net.fetch('https://example.com/upload', { method: 'POST', headers: { 'content-type': 'image/png' }, body: kept, as: 'base64' });
```

Host code turns bytes into text and back as page code does: `Uint8Array.fromBase64` and `toBase64` for base64, and `TextEncoder` and `TextDecoder` for UTF-8. So an upload whose answer is JSON reads it like this:

```ts host
const mesh = new TextEncoder().encode('solid bolt\nendsolid bolt\n');
const answer = await cadflow.net.fetch('https://example.com/quote', { method: 'POST', body: mesh.toBase64(), as: 'base64' });
const text = new TextDecoder().decode(Uint8Array.fromBase64(answer.data));
if (answer.ok) cadflow.log(`Quoted: ${JSON.stringify(JSON.parse(text))}`);
else cadflow.log(`No quote: example.com answered ${answer.status}.`);
```

In host code, `TextEncoder` and `TextDecoder` know UTF-8 only: `new TextDecoder('utf-16le')` throws a `RangeError`, and `decode` takes all of its bytes at once, with no `stream`.

In host code, `cadflow` has `files`, `net` and `programs`, and the parts that need no page: commands, functions, settings, `notify` and `log`. The toolkit and events work only in page code, and throw `not-available` in the host; files, the network and programs throw it in page code. Host code calls its own page functions, and those of the packages it needs, in the tab on screen.

Host code is plain JavaScript with nothing else in scope: no `require`, `process` or `fetch`. It cannot make code from text with `eval` or `new Function`, and cadflow refuses host code that holds an `import()`, even in a string. Bundle what it uses into the one file, and use `cadflow` for anything outside its own memory. A path, an address or a program outside what your manifest asks for is refused with `not-allowed`.

The process your host runs in is held to the same grant by Node's permission model: it can read and write only its data folder and the folders the person chose, and cannot load addons or start workers. It can start programs only when your manifest names one.

## How a host lives

- It starts the first time something needs it: a command in the app place, or a call to a host function.
- It stops after five minutes with nothing to do, when your package is turned off or changes, and when the person chooses another folder. In dev mode, a rebuild of your host file is a change: the next call runs the new code. Keep what must last in your data folder, not in memory.
- It may use 512 MB of memory, and must answer cadflow within 30 seconds. Long work that waits on the network or a program is fine; a loop that holds the process for that long is not.
- If it stops for any other reason, the calls it was answering fail with `host-stopped`, the person sees one notice naming your package, and the next call starts it again. If it stops a second time before it went idle, cadflow leaves it off, and calls fail with `host-off` until the package changes or the person turns it off and on.

The `functions.call` operation reaches a host function with no tab open, once the person lets outside programs call your package. `packages.list` gives your host's `state` and process id, and `cadflow logs --grep acme` shows when it started and stopped.

Your package's log holds your host as it holds your page code: its start, named `host`, each host function it answered and command it ran, each function it called, and each failure. A failure names the place in your own source when the host file has a source map: cadflow reads the map named by the host file's last `sourceMappingURL` comment, written into the file or a file inside the package folder. Without a map, it names the place in the host file:

```sh
cadflow call packages.log '{"id":"acme.parts"}'
```
