# Add commands and settings

A command is a named action the person can run from the palette, with a key, or from outside. A setting is a value the person changes on the **Settings** screen or in `settings.json`. A package declares both in its manifest, so cadflow can list them without running its code, and its page code does the work.

## Add a command

To add a command, do the following:

1. Declare it in the manifest's `commands`, with an id that starts with your package's id, a title, the places it works in and the keys you suggest:

   ```json command
   { "id": "acme.count", "title": "Count the features", "places": ["partStudio"], "keys": ["Alt+Shift+C"] }
   ```

2. Hand cadflow its code in the page code:

   ```ts
   cadflow.commands.handle('acme.count', async () => {
     const features = await cadflow.partStudio.features();
     return { features: features.length };
   });
   ```

The command shows in the palette with its title and key while the package is on. cadflow offers it, and runs its key, only in the places it names: `onshape` is any Onshape document, `partStudio` a Part Studio on screen, `assembly` an Assembly on screen, `variableStudio` a Variable Studio on screen and `drawing` a Drawing on screen. Without `places`, it works in any Onshape document.

## Keys

The keys in the manifest are suggested bindings. Each applies only where the person has no binding with the same keys, and the person can change or remove them on the **Keys** screen or in `keys.json`. Write keys as the **Keys** screen shows them, such as `Alt+Shift+C`.

## What a command answers

The handler gets the command's arguments as an object. An outside program can give some, as in `cadflow call commands.run '{"id":"acme.turn","args":{"view":"top"}}'`, and a package wrapping the command can change them on the way. A key or the palette gives none, so the object is empty.

What the handler returns is the command's answer, as JSON: `cadflow call commands.run '{"id":"acme.count"}'` prints it. A handler may return nothing. If the handler throws, the command fails with the error's message, and outside control gets the error `failed`:

```ts
cadflow.commands.handle('acme.count', async () => {
  const info = await cadflow.document.info();
  if (!info.canEdit) throw new Error(`${info.elementName} is read only.`);
  return { features: (await cadflow.partStudio.features()).length };
});
```

A command runs in the tab on screen. If no tab is on screen, or the tab is not one of the command's places, the command does not run and outside control gets `not-available`.

## Add a setting

Declare each setting in the manifest's `settings`, with an id that starts with your package's id. Its `type` says what the person gives and what your code reads:

- `boolean`, an on/off switch. Your code reads `true` or `false`.
- `choice`, one of a list of `options`. Your code reads the chosen option's `value`.
- `choices`, any number of a list of `options`. Your code reads a list of the chosen values.
- `text`, a line of text. Your code reads the text.
- `number`, a number, between `min` and `max` when you give them, with a `unit` such as `mm` shown after it. Your code reads the number.
- `key`, keys the person presses, for keys your own panel listens for. Your code reads them as the Keys screen writes them, such as `Alt+Shift+I`. A key that runs a command belongs in the command's `keys` instead.
- `colour`, a colour from cadflow's own picker. Your code reads it as `#rrggbb`.
- `list`, texts the person adds one at a time and takes out. Your code reads the list.
- `folder`, a folder the person chooses, which your host code may read. [Run code outside the page](10_hosts.md) says more.

```json setting
{ "id": "acme.prefix", "title": "Notice prefix", "description": "Put before each notice.", "type": "text", "default": "Acme" }
```

The setting shows on the **Settings** screen under your package's name while the package is on. The person's value is kept in `settings.json` in the user folder, and stays there when the package is off.

Give settings that belong together the same `section`, and they sit under that heading. A setting with `when` shows only while another of your settings has a value: `"when": { "setting": "acme.export", "is": true }` shows a format only while exporting is on. For a setting that holds a list, `is` is one of its values. Your code reads a hidden setting's value all the same.

## Read a setting

Read a setting with `cadflow.settings.get`. It answers the person's value, or the manifest's default. Your package sees only its own settings, and never reads or writes the settings files itself.

```ts
cadflow.commands.handle('acme.count', async () => {
  const features = await cadflow.partStudio.features();
  cadflow.notify(`${cadflow.settings.get('acme.prefix')} counted ${features.length} features.`);
  return { features: features.length };
});
```

Read the setting when the command runs, as here, and the person's latest value is always used. To act as soon as the person changes a setting, listen for the `setting.changed` event, which comes once for each setting that changed:

```ts
cadflow.events.on('setting.changed', { id: 'acme.view' }, (event) => {
  cadflow.log(`acme.view is now ${event.value}.`);
});
```

A change on the **Settings** screen or a saved edit to `settings.json` reaches the page code within a second. [Hear and change what happens](06_events.md) has the other events.

## Change a setting

Your code can change its own settings with `cadflow.settings.set`, as for a switch in your own panel that the **Settings** screen also shows. It checks the value as the screen does, saves it to `settings.json`, and answers once it has sent the change to every tab and your host:

```ts
cadflow.commands.handle('acme.quiet', async () => {
  await cadflow.settings.set('acme.announce', false);
});
```

A folder setting gives your host that folder, so only the person chooses one.

## Keep a secret

An API key or a token goes in a setting of type `secret`. The person types it on the **Settings** screen, or your host code sets it with `cadflow.secrets.set`. cadflow keeps it encrypted with the system's key store, never in `settings.json`, and only your host reads it back:

```ts host
const token = await cadflow.secrets.get('acme.token');
```

Read it each time you use it, rather than keeping a copy: no event follows a change to a secret, and the person may have replaced or cleared it since. Page code can only clear a secret, since anything typed in a tab, Onshape's code and every other package's can hear. `cadflow.settings.get` never answers one. A secret belongs to the computer it was saved on: copying the user folder to another computer leaves it behind, and the person sets it there again.

## When the package stops

When the person turns the package off, its commands, bindings and settings go at once, and every tab its code ran in loads again to stop that code. When the package's files change, as after a rebuild, its code stops and starts again in each tab, and the document stays open. cadflow ends the timers, animation frames, event listeners and mutation observers your page code started when it stops, so you need not clean them up.
