# Build your first package

This tutorial builds acme, the made-up package every guide and the reference use. Its main command is **Count the features**: you press Alt+Shift+C in a Part Studio, and cadflow shows how many features it has. acme also has a second command, **Turn to the chosen view**, and three settings, which [Add commands and settings](02_commands-and-settings.md) explains.

## Before you begin

- cadflow is running, and you are signed in to Onshape in it.
- You have a Part Studio you may read, open in a cadflow tab.
- You have the `cadflow` command line. It is in the installed app's `resources/bin`, which the Windows installer puts on your PATH, and in a clone of cadflow's repository it runs as `npx cadflow`. These guides write it as `cadflow`. Each command talks to the cadflow that uses your user folder, `~/.cadflow`. To talk to one on another folder, add `--user-folder <folder>`.
- Optional: Node.js, to write the code in TypeScript. Plain JavaScript works too.

## What a package is

An installed package is a folder in the `packages` folder of the user folder. cadflow uses two files in it:

- `manifest.json` says what the package adds: its commands, their keys and its settings. cadflow reads it without running any code.
- The page code, here `page.js`, runs in every Onshape document tab while the package is on. It gets one object, `cadflow`, and hands cadflow the code for each command.

Keep your source in a working folder of your own, and copy only these files, with the source map if you like, into the user folder. cadflow watches the user folder, so files it does not need there, such as `node_modules`, only slow it down.

## Write the manifest

Make a working folder `acme`, and save this as `manifest.json` in it:

```json manifest
{
  "$schema": "./manifest.schema.json",
  "id": "acme",
  "name": "Acme",
  "version": "1.0.0",
  "developer": "Acme",
  "description": "Counts the features in a Part Studio and turns the model to a chosen view.",
  "page": "page.js",
  "commands": [
    { "id": "acme.count", "title": "Count the features", "places": ["partStudio"], "keys": ["Alt+Shift+C"] },
    { "id": "acme.turn", "title": "Turn to the chosen view", "places": ["partStudio", "assembly"], "keys": ["Alt+Shift+V"] }
  ],
  "settings": [
    {
      "id": "acme.view",
      "title": "View to turn to",
      "description": "The standard view that Turn to the chosen view shows.",
      "type": "choice",
      "options": [
        { "value": "isometric", "label": "Isometric" },
        { "value": "top", "label": "Top" },
        { "value": "front", "label": "Front" },
        { "value": "right", "label": "Right" }
      ],
      "default": "isometric"
    },
    { "id": "acme.announce", "title": "Say what was counted", "type": "boolean", "default": true },
    { "id": "acme.prefix", "title": "Notice prefix", "description": "Put before each notice.", "type": "text", "default": "Acme" }
  ]
}
```

Every id in it starts with the package's id, `acme`, and a dot. `places` says where a command works. cadflow offers **Count the features** only in a Part Studio, and its key does nothing anywhere else.

To have your editor check the manifest as you type, save the schema of the cadflow you run next to it:

```sh
cadflow docs manifest.schema.json > manifest.schema.json
```

## Write the page code

Save the types of the cadflow you run in the same folder, so your editor knows every function:

```sh
cadflow docs cadflow.d.ts > cadflow.d.ts
```

Save this as `page.ts`:

```ts
cadflow.commands.handle('acme.count', async () => {
  const features = await cadflow.partStudio.features();
  if (cadflow.settings.get('acme.announce')) {
    cadflow.notify(`This Part Studio has ${features.length} features.`);
  }
  return { features: features.length };
});

cadflow.commands.handle('acme.turn', async () => {
  const view = cadflow.settings.get('acme.view');
  if (view === 'isometric' || view === 'top' || view === 'front' || view === 'right') {
    await cadflow.view.turnTo(view);
  }
  return { view };
});
```

The page code is a script, not a module: it has no `import` or `export`, and `cadflow` is already there. Each handler runs when the person runs its command, in the tab on screen. What it returns is the command's answer to outside control.

## Build it

To build `page.js` with TypeScript, do the following in the working folder:

1. Run `npm init -y`, so the folder has its own `package.json`, then install TypeScript with `npm install --save-dev typescript`.
2. Save this as `tsconfig.json`:

   ```json
   {
     "compilerOptions": { "target": "es2024", "lib": ["es2024", "esnext.typedarrays", "dom"], "strict": true, "types": [], "sourceMap": true },
     "files": ["cadflow.d.ts", "page.ts"]
   }
   ```

3. Run `npx tsc`. It writes `page.js` and `page.js.map` next to `page.ts`.

Any other build tool works if it writes one plain script. To skip the build, write the same code in `page.js` directly.

## Install it

Make the folder `~/.cadflow/packages/acme`, and copy `manifest.json`, `page.js` and `page.js.map` into it. cadflow sees the new folder within a second and lists the package, off.

To run it from your working folder instead, with no copying, use dev mode, which [the loop](05_the-loop.md) explains.

## Turn it on and run it

1. Turn the package on:

   ```sh
   cadflow call packages.turnOn '{"id":"acme"}'
   ```

   You can also open **Open packages** in the palette and turn on its switch. Its page code starts in every Onshape document tab.

2. Show the Part Studio's tab and press Alt+Shift+C. cadflow shows a notice such as "Acme: This Part Studio has 3 features." for a few seconds, with your package's name first.

3. Run the command from outside, as an agent checking its work would:

   ```sh
   cadflow call commands.run '{"id":"acme.count"}'
   ```

   cadflow answers with what the handler returned, such as `{ "result": { "features": 3 } }`.

If something is wrong, `cadflow call packages.list` names the problem with its file and line. [The loop](05_the-loop.md) shows how to change the code and try it again.
