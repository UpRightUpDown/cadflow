<!-- Made by `npm run docs` from the doc comments in packages/api/cadflow.d.ts, the manifest schema in packages/contracts/src/package.ts and the operations in packages/contracts. Edit those, never this file. -->

# cadflow api reference

Everything a package and an outside program can use, for this version of cadflow. The guides beside this file show how the pieces fit.

## Page code

What a package's page code gets as the global `cadflow`. Page code runs in every Onshape document tab while its package is on, each package apart from Onshape's code and every other package's, and reaches cadflow only through this object.

An example that is a whole `cadflow.commands.handle(...)` call goes straight into page code. An example with `await` outside a handler goes inside one, such as `cadflow.commands.handle('acme.count', async () => { ... })`, because page code is a script and `await` cannot stand at its top level.

### cadflow.commands.handle

```ts
handle(id: string, run: () => unknown): void;
```

Gives cadflow the code to run for one of your package's commands. cadflow runs it in the tab on screen when the person presses the command's key or picks it in the palette, or when an outside program runs it. What the code returns, as JSON, is the command's answer to outside control. If it throws, the command fails with the error's message. Handing over the same id again replaces the code. A command that is not in the manifest never runs.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `not-yours`: The id does not start with your package's id.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
cadflow.commands.handle('acme.count', async () => {
  const features = await cadflow.partStudio.features();
  cadflow.notify(`This Part Studio has ${features.length} features.`);
  return { features: features.length };
});
```

### cadflow.settings.get

```ts
get(id: string): SettingValue;
```

Answers a setting's value now: the person's value, or the manifest's default. A package sees only its own settings.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `setting-not-found`: Your manifest declares no setting with that id.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const view = cadflow.settings.get('acme.view');
cadflow.log(`The view to turn to is ${view}.`);
```

### cadflow.settings.onChange

```ts
onChange(listener: (values: Record<string, SettingValue>) => void): void;
```

Calls `listener` with all your package's settings each time the person changes one of them, on the **Settings** screen or in `settings.json`. A change reaches the page within a second.

**Works in:** any Onshape document.

**Errors:** none.

**Example:**

```ts
cadflow.settings.onChange((values) => {
  cadflow.log(`The view to turn to is now ${values['acme.view']}.`);
});
```

### cadflow.document.info

```ts
info(): Promise<DocumentInfo>;
```

Answers which document, workspace and tab are open, and whether the person can change the document.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `not-available`: Onshape has not opened the document yet, or its page has changed and cadflow cannot read it.
- `failed`: Onshape refused the call. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const info = await cadflow.document.info();
cadflow.notify(`${info.elementName} is open${info.canEdit ? '' : ', read only'}.`);
```

### cadflow.partStudio.features

```ts
features(): Promise<Feature[]>;
```

Answers the features of the Part Studio on screen, in the order of its feature list. The default planes and the origin are left out.

**Works in:** a Part Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio.
- `not-available`: Onshape's page has changed and cadflow cannot find the feature list.
- `failed`: Onshape refused the call. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const features = await cadflow.partStudio.features();
const failing = features.filter((feature) => feature.state === 'error');
cadflow.log(`${failing.length} of ${features.length} features failed.`);
```

### cadflow.view.turnTo

```ts
turnTo(view: StandardView): Promise<{ view: StandardView }>;
```

Turns the view to a standard view, as Onshape's view cube does, and answers once Onshape shows it.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: `view` is not one of the standard views.
- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find the 3D view.
- `failed`: Onshape did not show the view in time, as while it still loads the model.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const shown = await cadflow.view.turnTo('top');
cadflow.log(`Turned to ${shown.view}.`);
```

### cadflow.view.fit

```ts
fit(): Promise<Record<string, never>>;
```

Zooms the view so the whole model fits, as Onshape's own zoom to fit does.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find the 3D view.
- `failed`: Onshape refused the call. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
await cadflow.view.fit();
```

### cadflow.notify

```ts
notify(text: string): void;
```

Shows the person a short notice in cadflow's shell, after your package's name. Text past 300 characters is cut.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
cadflow.notify('Acme is ready.');
```

### cadflow.log

```ts
log(...parts: unknown[]): void;
```

Writes a line to cadflow's log under your package's id, with the parts joined by spaces. The person never sees it. A developer reads it through outside control, with `cadflow logs`.

**Works in:** any Onshape document.

**Errors:** none.

**Example:**

```ts
cadflow.log('acme counted', 12, 'features');
```

## Types

The types the functions take and answer. Page code seldom names them: TypeScript works them out from the functions of `cadflow`.

### Place

A place a function or command works in. `onshape` is any Onshape document. `partStudio` and `assembly` are the kind of tab the document shows.

```ts
export type Place = 'onshape' | 'partStudio' | 'assembly';
```

### SettingValue

A setting's value: `true` or `false` for an on/off setting, and text for the rest.

```ts
export type SettingValue = boolean | string;
```

### FeatureState

A feature's state in the feature list. `info`, `warning` and `error` match Onshape's marks.

```ts
export type FeatureState = 'ok' | 'info' | 'warning' | 'error' | 'suppressed';
```

### StandardView

A standard view of the model. `top`, `front` and `right` look along the model's Z, Y and X axes.

```ts
export type StandardView = 'isometric' | 'dimetric' | 'trimetric' | 'top' | 'front' | 'right';
```

### CadflowError

The error every `cadflow` function throws. `code` says what went wrong, as listed with each function, and `message` says it in words a person can read.

| Field | Type | Meaning |
|---|---|---|
| `code` | `string` | Such as `wrong-place` or `not-available`. |

### DocumentInfo

The document open in the tab, and the tab of it on screen.

| Field | Type | Meaning |
|---|---|---|
| `documentId` | `string` | The document's id, as in its address after `/documents/`. |
| `workspaceId` | `string` | The workspace's id, as in the address after `/w/`. |
| `elementId` | `string` | The id of the tab of the document on screen, as in the address after `/e/`. |
| `elementName` | `string` | The name of that tab, such as `Part Studio 1`. |
| `place` | `Place` | The kind of tab on screen. |
| `canEdit` | `boolean` | Whether the person can change this document. |

### Feature

One feature in a Part Studio's feature list.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | The feature's id, which stays the same when it is renamed. |
| `name` | `string` | The name shown in the feature list, such as `Extrude 1`. |
| `type` | `string` | The kind of feature, such as `extrude` or `newSketch`. |
| `state` | `FeatureState` | Whether it built, built with a warning, failed or is suppressed. |

## The manifest

A package's `manifest.json` says everything the package adds, so cadflow can list the package without running its code. It is JSON with comments. cadflow checks it when it reads the folder. A manifest with a mistake makes the package unusable, and the **Packages** screen and `packages.list` name the file, the line and the field. `manifest.schema.json` holds the rules for each field, so an editor flags a mistake in one as you type. cadflow also checks what the schema cannot: that the package's id does not start with a word cadflow keeps for itself, such as `settings` or `tabs`; that every command and setting id starts with the package's id; that no command id appears twice among the commands, and no setting id twice among the settings; and that a choice's default is one of its options.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `$schema` | `string` | no | Where your editor finds this file's schema, such as ./manifest.schema.json. cadflow ignores it. |
| `id` | `string` | yes | The package's id: lowercase words joined by dots, such as acme. Every command and setting id starts with it. |
| `name` | `string` | yes | The name the person sees, such as Acme. |
| `version` | `string` | yes | Such as 1.0.0. |
| `developer` | `string` | yes | Who made it, as the Packages screen shows. |
| `description` | `string` | no | What it does, in a sentence or two, for the Packages screen. Without it: `""`. |
| `page` | `string` | no | The page code: a JavaScript file in the package folder that runs in each Onshape document tab while the package is on. |
| `commands` | `object[]` | no | The commands it adds. Each entry is described below. Without it: `[]`. |
| `settings` | `object[]` | no | The settings it adds, in the order the Settings screen shows them. Each entry is described below. Without it: `[]`. |

### Commands

A command your page code handles with cadflow.commands.handle.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `commands[].id` | `string` | yes | The command's id: your package's id, a dot, then a name of its own, such as acme.count. |
| `commands[].title` | `string` | yes | What the palette and the Keys screen show, such as Count the features. |
| `commands[].places` | `("onshape" \| "partStudio" \| "assembly")[]` | no | Where it works. cadflow offers it and runs its keys only there. Without it: `["onshape"]`. |
| `commands[].keys` | `string[]` | no | Suggested keys. They apply only where the person has not chosen otherwise, and the person can change them. |

### Settings

Each setting has these fields, and the fields of its type below.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `settings[].id` | `string` | yes | The setting's id: your package's id, a dot, then a name of its own, such as acme.view. |
| `settings[].title` | `string` | yes | What the Settings screen shows, such as View to turn to. |
| `settings[].description` | `string` | no | One or two sentences under the title on the Settings screen. Without it: `""`. |

#### boolean

An on/off setting. Your code reads true or false.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `settings[].type` | `"boolean"` | yes | An on/off switch. |
| `settings[].default` | `boolean` | yes | On or off until the person changes it. |

```json
{
  "id": "acme.announce",
  "title": "Say what was counted",
  "type": "boolean",
  "default": true
}
```

#### choice

A choice from a list. Your code reads the chosen option's value.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `settings[].type` | `"choice"` | yes | One of a list. |
| `settings[].options` | `object[]` | yes | The choices, in the order shown. Each entry is described below. |
| `settings[].default` | `string` | yes | The value chosen until the person changes it. It must be one of the options. |

```json
{
  "id": "acme.view",
  "title": "View to turn to",
  "type": "choice",
  "options": [
    {
      "value": "isometric",
      "label": "Isometric"
    },
    {
      "value": "top",
      "label": "Top"
    }
  ],
  "default": "isometric"
}
```

#### text

A line of text. Your code reads the text.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `settings[].type` | `"text"` | yes | A line of text. |
| `settings[].default` | `string` | yes | The text until the person changes it. |

```json
{
  "id": "acme.prefix",
  "title": "Notice prefix",
  "type": "text",
  "default": "Acme"
}
```

### A whole manifest

The manifest of acme, the made-up package every example uses:

```json
{
  "$schema": "./manifest.schema.json",
  "id": "acme",
  "name": "Acme",
  "version": "1.0.0",
  "developer": "Acme",
  "description": "Counts the features in a Part Studio and turns the model to a chosen view.",
  "page": "page.js",
  "commands": [
    {
      "id": "acme.count",
      "title": "Count the features",
      "places": [
        "partStudio"
      ],
      "keys": [
        "Alt+Shift+C"
      ]
    },
    {
      "id": "acme.turn",
      "title": "Turn to the chosen view",
      "places": [
        "partStudio",
        "assembly"
      ],
      "keys": [
        "Alt+Shift+V"
      ]
    }
  ],
  "settings": [
    {
      "id": "acme.view",
      "title": "View to turn to",
      "description": "The standard view that Turn to the chosen view shows.",
      "type": "choice",
      "options": [
        {
          "value": "isometric",
          "label": "Isometric"
        },
        {
          "value": "top",
          "label": "Top"
        },
        {
          "value": "front",
          "label": "Front"
        },
        {
          "value": "right",
          "label": "Right"
        }
      ],
      "default": "isometric"
    },
    {
      "id": "acme.announce",
      "title": "Say what was counted",
      "type": "boolean",
      "default": true
    },
    {
      "id": "acme.prefix",
      "title": "Notice prefix",
      "description": "Put before each notice.",
      "type": "text",
      "default": "Acme"
    }
  ]
}
```

## Outside control operations

Every operation runs the same way from the command line (`cadflow call <name> <json>`), over JSON-RPC (the method is the name) and over MCP (the tool is the name). Access is the level a client needs: read, act or full. Besides the errors listed, any call can end with `unknown-operation`, `invalid-args`, `not-allowed` or `internal`.

### app.quit

Close cadflow by its windows, the way a person would. Answers before it closes. Access: act.

Arguments: none.

Answers: `{}`

### docs.read

Read the developer docs of the cadflow that answers, so they match it exactly. llms.txt holds every guide and the whole api reference; cadflow.d.ts holds the api's types for a package's code; manifest.schema.json is the JSON Schema of a package's manifest.json. Access: read.

Arguments:

- `file` (optional): `"llms.txt" | "cadflow.d.ts" | "manifest.schema.json"`. Which file to read. Without it: `"llms.txt"`.

Answers: `{ version: string; file: "llms.txt" | "cadflow.d.ts" | "manifest.schema.json"; text: string }`

### logs.read

Read the log lines written since cadflow started. Earlier runs' logs stay in the user folder's logs folder. Access: read.

Arguments:

- `after` (optional): `number`. Only lines after this seq. Without it, the latest lines.
- `grep` (optional): `string`. Only lines containing this text, ignoring case.
- `limit` (optional): `number`. Without it: `200`.
- `wait` (optional): `boolean`. If no line matches yet, wait for one, for up to 25 seconds. Without it: `false`.

Answers: `{ lines: ({ seq: number; time: string; level: "info" | "warn" | "error"; source: string; message: string })[]; next: number }`

### tabs.close

Close a tab. Access: act.

Arguments:

- `id`: `number`. The tab's id, from tabs.list.

Answers: `{}`

Errors:

- `tab-not-found`: No open tab has that id.

### tabs.list

List the open tabs, in order. Access: read.

Arguments: none.

Answers: `{ tabs: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string }[] }`

### tabs.move

Move a tab to a place in the tab strip, counted from 0. Access: act.

Arguments:

- `id`: `number`. The tab's id, from tabs.list.
- `index`: `number`. Past the end means last.

Answers: `{ tabs: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string }[] }`

Errors:

- `tab-not-found`: No open tab has that id.

### tabs.navigate

Go to what was typed in the address bar: an address, or words to search for. Without an id, the tab on screen. Access: act.

Arguments:

- `id` (optional): `number`. The tab's id, from tabs.list.
- `to`: `string`.

Answers: `{ tab: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string } }`

Errors:

- `tab-not-found`: No open tab has that id.
- `no-tab`: No tab is open.

### tabs.open

Open a page in a new tab and show it. Access: act.

Arguments:

- `url`: `string`. An http or https address.

Answers: `{ tab: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string } }`

### tabs.reopen

Open the tab closed last again, at its address. Access: act.

Arguments: none.

Answers: `{ tab: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string } }`

Errors:

- `nothing-closed`: No tab has been closed since cadflow started.

### tabs.screenshot

Take a picture of a tab as it is on screen. Without an id, the tab on screen. Access: read.

Arguments:

- `id` (optional): `number`. The tab's id, from tabs.list.

Answers: `{ png: string; width: number; height: number }`

Errors:

- `tab-not-found`: No open tab has that id.
- `no-tab`: No tab is open.
- `not-on-screen`: The tab is not on screen: switch to it, or show the window.

### tabs.switch

Show a tab. Access: act.

Arguments:

- `id`: `number`. The tab's id, from tabs.list.

Answers: `{ tab: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string } }`

Errors:

- `tab-not-found`: No open tab has that id.

### commands.list

List every command, with its keys and whether it can run now. Access: read.

Arguments: none.

Answers: `{ commands: { id: string; title: string; keys: string[]; available: boolean; package?: string }[] }`

### commands.run

Run a command, as its key or the palette would, and answer what it gave back. A package's command runs in the tab on screen. Access: act.

Arguments:

- `id`: `string`.

Answers: `{ result?: JSON }`

Errors:

- `command-not-found`: There is no command with that id.
- `not-available`: The command cannot run now, or not in the place on screen.
- `failed`: The command ran and failed. The message says why.

### keys.add

Bind keys to a command. The binding is saved to keys.json. Access: act.

Arguments:

- `keys`: `string`. Such as Ctrl+Shift+T, or Ctrl+K Ctrl+S.
- `command`: `string`.
- `inText` (optional): `boolean`. Run it while typing in a text box too.

Answers: `{}`

Errors:

- `not-saved`: keys.json could not be written.
- `command-not-found`: There is no command with that id.
- `invalid-keys`: cadflow cannot read those keys.

### keys.change

Give a binding new keys, in one save. Your own binding keeps whether it runs in text boxes. Access: act.

Arguments:

- `command`: `string`.
- `from`: `string`. The keys it has now.
- `to`: `string`. The new keys.
- `source`: `"cadflow" | "you"`. Which binding: yours, or the one cadflow suggests.
- `row` (optional): `{ entry: number; inText: boolean }`. For one of yours, which one, as keys.list showed it. Refused if keys.json has changed since.

Answers: `{}`

Errors:

- `not-saved`: keys.json could not be written.
- `invalid-keys`: cadflow cannot read the new keys.
- `binding-not-found`: No binding has those keys and that command.

### keys.list

List every binding with its command, keys, place and source, and any mistakes in keys.json. Access: read.

Arguments: none.

Answers: `{ bindings: ({ keys: string; command: string; place: "app"; source: "cadflow" | "you"; inText: boolean; runs: boolean; runsInText: boolean; clashesWith: string[]; entry?: number; package?: string })[]; problems: { file: string; line?: number; message: string }[] }`

### keys.remove

Take a binding away, the person's own or one cadflow suggested. Access: act.

Arguments:

- `keys`: `string`.
- `command`: `string`.
- `source` (optional): `"cadflow" | "you"`. Which binding, when yours and cadflow's have the same keys. Without it, yours.
- `row` (optional): `{ entry: number; inText: boolean }`. For one of yours, which one, as keys.list showed it. Refused if keys.json has changed since.

Answers: `{}`

Errors:

- `not-saved`: keys.json could not be written.
- `binding-not-found`: No binding has those keys and that command.

### settings.list

List cadflow's settings with their values and defaults, and any mistakes in settings.json. Access: read.

Arguments: none.

Answers: `{ settings: ({ id: string; title: string; description: string; group: string; type: "boolean" | "choice" | "text"; options?: { value: string; label: string }[]; default: boolean | string; value: boolean | string; changed: boolean; package?: string })[]; problems: { file: string; line?: number; message: string }[] }`

### settings.reset

Put a setting back to its default. Access: act.

Arguments:

- `id`: `string`.

Answers: `{ setting: { id: string; title: string; description: string; group: string; type: "boolean" | "choice" | "text"; options?: { value: string; label: string }[]; default: boolean | string; value: boolean | string; changed: boolean; package?: string } }`

Errors:

- `setting-not-found`: There is no setting with that id.
- `not-saved`: settings.json could not be written.

### settings.set

Change a setting. It applies at once and is saved to settings.json. Access: act.

Arguments:

- `id`: `string`.
- `value`: `boolean | string`.

Answers: `{ setting: { id: string; title: string; description: string; group: string; type: "boolean" | "choice" | "text"; options?: { value: string; label: string }[]; default: boolean | string; value: boolean | string; changed: boolean; package?: string } }`

Errors:

- `setting-not-found`: There is no setting with that id.
- `not-saved`: settings.json could not be written.
- `invalid-value`: The value does not fit the setting.

### shell.show

Show the palette, or the keys, settings or packages screen, or close the one open with null. Access: act.

Arguments:

- `screen`: `"palette" | "keys" | "settings" | "packages" | null`.
- `search` (optional): `string`. Text to put in the screen's search box, such as a package's name.

Answers: `{}`

### window.screenshot

Take a picture of the window as it is on screen: the shell and the tab on screen. Access: read.

Arguments: none.

Answers: `{ png: string; width: number; height: number }`

Errors:

- `not-on-screen`: The window is not drawn: it is covered, minimised or on a locked screen.

### packages.list

List the packages in the user folder's packages folder, with what each adds and whether it is on. Access: read.

Arguments: none.

Answers: `{ packages: ({ id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("onshape" | "partStudio" | "assembly")[]; keys: string[] })[]; settings: { id: string; title: string }[]; reaches: string[] })[]; problems: { file: string; line?: number; message: string }[] }`

### packages.reload

Read a package again from its folder and restart its code in every tab, as after a rebuild. Access: full.

Arguments:

- `id`: `string`.

Answers: `{ package: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("onshape" | "partStudio" | "assembly")[]; keys: string[] })[]; settings: { id: string; title: string }[]; reaches: string[] } }`

Errors:

- `package-not-found`: No package in the user folder has that id.

### packages.turnOff

Turn a package off: its commands, keys and settings go at once, and every tab its code ran in loads again, which is the only way to stop that code. Saved to packages.json. Access: act.

Arguments:

- `id`: `string`.

Answers: `{ package: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("onshape" | "partStudio" | "assembly")[]; keys: string[] })[]; settings: { id: string; title: string }[]; reaches: string[] } }`

Errors:

- `package-not-found`: No package in the user folder has that id.
- `not-saved`: packages.json could not be written.

### packages.turnOn

Turn a package on: its code runs in every Onshape tab and its commands, keys and settings appear. Saved to packages.json. Access: full.

Arguments:

- `id`: `string`.

Answers: `{ package: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("onshape" | "partStudio" | "assembly")[]; keys: string[] })[]; settings: { id: string; title: string }[]; reaches: string[] } }`

Errors:

- `package-not-found`: No package in the user folder has that id.
- `not-saved`: packages.json could not be written.
- `invalid`: The package cannot be used: its manifest has a mistake.

### toolkit.checks

What the toolkit found in a tab's Onshape page at its last self-test, and the place on screen. A piece that failed turns off only the functions that need it. Without an id, the tab on screen. Access: read.

Arguments:

- `id` (optional): `number`. The tab's id, from tabs.list.

Answers: `{ place: "none" | "onshape" | "partStudio" | "assembly"; tested: boolean; checks: { piece: string; ok: boolean; message?: string }[] }`

Errors:

- `tab-not-found`: No open tab has that id.
- `no-tab`: No tab is open.
