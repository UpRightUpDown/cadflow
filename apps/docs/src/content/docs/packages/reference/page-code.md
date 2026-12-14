---
title: "Page code"
description: "Every function of the cadflow object, where it works, what it throws and an example."
editUrl: false
sidebar:
  order: 1
---

<!-- Made by `npm run docs` from the doc comments in packages/api/cadflow.d.ts, the manifest schema in packages/contracts/src/package.ts and the operations in packages/contracts. Edit those, never this file. -->

What a package's code gets as the global `cadflow`. Page code runs in every Onshape document tab while its package is on, each package apart from Onshape's code and every other package's. Host code runs in the package's host, a process of its own, with files, the network and programs as far as its manifest asks. Each reaches cadflow only through this object, and a function that does not work where it is called throws `not-available`. A package's own tab, which its manifest's `tabs` declares, gets only `settings.get`, `functions.call`, `commands.run` for its own commands, `notify` and `log`.

An example that is a whole `cadflow.commands.handle(...)` call goes straight into page code. An example with `await` outside a handler goes inside one, such as `cadflow.commands.handle('acme.count', async () => { ... })`, because page code is a script and `await` cannot stand at its top level.

## `cadflow.commands.handle`

```ts
handle(id: string, run: (args: { [key: string]: Json }) => unknown): void;
```

Gives cadflow the code to run for one of your package's commands. cadflow runs it in the tab on screen when the person presses the command's key or picks it in the palette, or when an outside program runs it. The code gets the command's arguments: those an outside program gave, as changed by any package on the way, or an empty object. What the code returns, as JSON, is the command's answer to outside control. If it throws, the command fails with the error's message. Handing over the same id again replaces the code. A command that is not in the manifest never runs.

**Works in:** any Onshape document, host code.

**Errors:** each is a `CadflowError` with this `code`.

- `not-yours`: The id does not start with your package's id.
- `invalid-args`: The id is a panel's show or close command, which cadflow runs itself: draw the panel with `screen.panel`.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
cadflow.commands.handle('acme.count', async () => {
  const features = await cadflow.partStudio.features();
  cadflow.notify(`This Part Studio has ${features.length} features.`);
  return { features: features.length };
});

cadflow.commands.handle('acme.turn', async (args) => {
  const view = typeof args.view === 'string' ? args.view : cadflow.settings.get('acme.view');
  await cadflow.view.turnTo(view === 'top' ? 'top' : 'isometric');
  return { view };
});
```

## `cadflow.commands.run`

```ts
run(id: string, args?: { [key: string]: Json }): Promise<Json | undefined>;
```

Runs one of your package's own commands from your own tab's page, as the palette would, and answers what it answered. Those are the commands your manifest declares, and the show and close commands cadflow makes for your panels and tabs.

**Works in:** your package's own tab.

**Errors:** each is a `CadflowError` with this `code`.

- `command-not-found`: Your package declares no command with that id.
- `stopped`: A package stopped the command before it ran.
- `not-available`: You called it outside your package's own tab, or the command does not work where it would run.
- `package-off`: Your package stopped while the tab was open.
- `failed`: The command's code failed. The message says why.

**Example:**

```ts
const answer = await cadflow.commands.run('acme.count');
cadflow.log('acme.count answered', answer);
```

## `cadflow.settings.get`

```ts
get(id: string): SettingValue;
```

Answers a setting's value now: the person's value, or the manifest's default. A package sees only its own settings.

**Works in:** any Onshape document, host code, your package's own tab.

**Errors:** each is a `CadflowError` with this `code`.

- `setting-not-found`: Your manifest declares no setting with that id.
- `package-off`: From your own tab: your package stopped while the tab was open.
- `not-available`: The setting is a secret, which only `cadflow.secrets.get` reads, in host code.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const view = cadflow.settings.get('acme.view');
cadflow.log(`The view to turn to is ${view}.`);
```

## `cadflow.settings.set`

```ts
set(id: string, value: SettingValue): Promise<SettingValue>;
```

Changes one of your settings, as the person would on the **Settings** screen, and answers the value saved. It is saved to `settings.json` and the **Settings** screen shows it. The change is sent to every tab and your host before this answers, so the code that asked reads the new value with `settings.get` as soon as this answers, and every tab hears `setting.changed`. A folder setting gives your host that folder, so only the person chooses one. A secret is set with `cadflow.secrets.set`.

**Works in:** any Onshape document, host code.

**Errors:** each is a `CadflowError` with this `code`.

- `setting-not-found`: Your manifest declares no setting with that id.
- `invalid-value`: The value is not one the setting takes.
- `not-allowed`: The setting is a folder setting or a secret.
- `not-saved`: `settings.json` could not be written. The message says why.
- `invalid-args`: The value is not true or false, a number, a text or a list of texts.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const on = await cadflow.settings.set('acme.announce', !cadflow.settings.get('acme.announce'));
cadflow.notify(on ? 'Acme announces again.' : 'Acme stays quiet.');
```

## `cadflow.secrets.get`

```ts
get(id: string): Promise<string | null>;
```

Answers your secret, or null while none is saved.

**Works in:** host code.

**Errors:** each is a `CadflowError` with this `code`.

- `setting-not-found`: Your manifest declares no secret with that id.
- `not-available`: Page code called it: only your host reads a secret.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const token = await cadflow.secrets.get('acme.token');
if (!token) cadflow.notify('Acme needs its token: add it on the Settings screen.');
```

## `cadflow.secrets.set`

```ts
set(id: string, value: string | null): Promise<null>;
```

Saves your secret, as host code does with a token it gets from signing in, or clears it with null. Page code can only clear one, say from a "Sign out" button in your panel: anything typed in a tab, Onshape's code and every other package's can hear, so the person types a secret on the **Settings** screen instead.

**Works in:** any Onshape document, host code.

**Errors:** each is a `CadflowError` with this `code`.

- `setting-not-found`: Your manifest declares no secret with that id.
- `not-allowed`: Page code gave a value rather than null.
- `invalid-args`: The value is not a text of at most 4000 characters, or null.
- `not-saved`: The system has no key store, or it would not save the secret. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
await cadflow.secrets.set('acme.token', null);
cadflow.notify('Acme forgot its token.');
```

## `cadflow.tabs.open`

```ts
open(url: string): Promise<number>;
```

Opens an http or https address in a new tab, shows it, and answers the tab's id, as `tab.closing` names it. An Onshape document's address opens the document, with your package's code in it.

**Works in:** any Onshape document, host code.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: The address cannot be read, or is not http or https.
- `not-allowed`: Ten tabs your package opened are still open. Code that opens a document as your package starts runs again in that document's tab, so it would open another, and another.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const tab = await cadflow.tabs.open('https://example.com/quote');
cadflow.log(`The quote opened in tab ${tab}.`);
```

## `cadflow.events.on`

```ts
on<N extends EventName>(name: N, ...filterAndHandler: [handler: Handler<N>] | [filter: Filter<N>, handler: Handler<N>]): () => void;
```

Calls `handler` each time the event happens, while your package is on, and answers a function that stops it. Give a `filter` before the handler to run it only for the events that match. Your page code runs in every Onshape document tab, so each tab's code hears what happens in that tab, and every tab hears what happens to cadflow, such as a setting changing.

Handlers of a before-event run one after another, in the order of the packages on the **Packages** screen and then the order your code added them. A handler can act and then call `next`, call it and act on what it answers, pass on a changed event, or not call it, which stops the event. A handler that throws, or takes more than five seconds of its own time, is skipped as if it had passed the event on unchanged, and the person sees one message naming your package. Waiting on `next` does not count toward the five seconds.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `unknown-event`: cadflow has no event with that name.
- `invalid-args`: The filter is not an object of plain values, or the handler is not a function.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
cadflow.events.on('place.changed', (event) => {
  cadflow.log(`Moved from ${event.previous} to ${event.place}.`);
});

cadflow.events.on('command.running', { command: 'acme.turn' }, async (event, next) => {
  cadflow.log(`${event.command} is about to run, asked for by ${event.source}.`);
  const answer = await next({ ...event, args: { ...event.args, view: 'top' } });
  cadflow.log(`It answered ${JSON.stringify(answer)}.`);
  return answer;
});

const stop = cadflow.events.on('setting.changed', (event) => {
  cadflow.log(`${event.id} is now ${event.value}.`);
});
stop();
```

## `cadflow.events.emit`

```ts
emit<N extends string>(name: N, data: N extends keyof EventMap ? EventMap[N] : JsonObject, final?: (event: N extends keyof EventMap ? EventMap[N] : JsonObject) => unknown): Promise<Emitted>;
```

Sends one of your package's own events, which its manifest declares, to the packages that listen for it in this tab, with the same filters and the same chain as cadflow's events. `data` must fit the event's manifest. For an after-event, every handler is told, and it answers `{}`. For a before-event, give `final`, the code that does what the event is about: the chain runs first, and `final` runs with the event as the last handler passed it on, unless a handler stopped it. It answers what the chain answered, and which package stopped it, if one did.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `not-yours`: The event is one of cadflow's, which only cadflow sends.
- `unknown-event`: Your manifest declares no event with that name.
- `invalid-args`: `data` does not fit the event's manifest, or a before-event has no `final`.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
cadflow.commands.handle('acme.turn', async (args) => {
  const view = args.view === 'top' ? 'top' : 'isometric';
  await cadflow.view.turnTo(view);
  await cadflow.events.emit('acme.turned', { view });
  return { view };
});
```

## `cadflow.functions.handle`

```ts
handle(id: string, run: (args: JsonObject, info: CallInfo) => unknown): void;
```

Gives cadflow the code for one of the functions your manifest declares. The code gets the arguments, already checked against the manifest, and who called. What it returns, as JSON, is the answer, and must fit the manifest. To fail on purpose, throw an error whose `code` is one of the function's errors in the manifest: the caller gets that code. Any other error reaches the caller as `failed`. Handing over the same id again replaces the code.

**Works in:** any Onshape document, host code.

**Errors:** each is a `CadflowError` with this `code`.

- `not-yours`: The id does not start with your package's id.
- `function-not-found`: Your manifest declares no function with that id.
- `invalid-args`: `run` is not a function.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
cadflow.functions.handle('acme.features', async (args, info) => {
  const features = await cadflow.partStudio.features();
  const counted = args.failing ? features.filter((feature) => feature.state === 'error') : features;
  cadflow.log(`${info.caller} asked how many features there are.`);
  return { features: counted.length };
});
```

## `cadflow.functions.call`

```ts
call<F extends string>(id: F, ...args: {} extends ArgsOf<F> ? [args?: ArgsOf<F>] : [args: ArgsOf<F>]): Promise<F extends keyof FunctionMap ? FunctionMap[F]['result'] : Json>;
```

Calls a function by id, and answers what it answered. A function of `cadflow` is the toolkit's, such as `cadflow.view.fit`. Any other belongs to a package, which your manifest must list in `needs`. cadflow checks the arguments against that package's manifest before its code runs. The function runs in this tab, in that package's code. From your own tab's page, a package's function in page code runs in the Onshape document on screen in cadflow's main window, and a function of `cadflow` is not available.

**Works in:** any Onshape document, host code, your package's own tab.

**Errors:** each is a `CadflowError` with this `code`.

- `package-off`: The package is off, missing or broken, or has not started in the tab on screen.
- `not-needed`: The calling package's manifest does not list the package in `needs`.
- `function-not-found`: The package, or cadflow, offers no function with that id.
- `invalid-args`: The arguments do not fit the function's manifest. The message names the field.
- `no-handler`: The package runs, but its code has not handed cadflow the function.
- `failed`: The function failed, answered something its manifest does not allow, or did not finish in time.
- `host-stopped`: The package's host stopped before it answered: it stopped by itself, stopped answering, or used too much memory. The next call starts it again.
- `host-off`: The package's host stopped twice, or its code failed as it started, so cadflow left it off until the package changes or is turned off and on.
- `not-available`: The tab on screen is not an Onshape document or not ready, the part of Onshape's page the function needs is off, or host code or a package's own tab called one of `cadflow`'s, which run only in page code.
- `off`: The calling package was turned off or stopped while its code still ran.

**Example:**

```ts
const { features } = await cadflow.functions.call('acme.features', { failing: true });
cadflow.log(`${features} features failed.`);

const info = await cadflow.functions.call('cadflow.document.info');
cadflow.notify(`${info.elementName} is open.`);
```

## `cadflow.document.info`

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

## `cadflow.document.name`

```ts
name(): Promise<string>;
```

Answers the open document's name, as Onshape's top bar shows it.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `not-available`: Onshape has not finished opening the document, or its page has changed and cadflow cannot read the name.
- `failed`: Onshape refused the call. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const name = await cadflow.document.name();
cadflow.notify(`${name} is open.`);
```

## `cadflow.document.tabs`

```ts
tabs(): Promise<DocumentTab[]>;
```

Answers the tabs of the open workspace, in the order of the tab bar.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `not-available`: Onshape has not opened the document yet, or its page has changed and cadflow cannot read its tabs.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const studios = (await cadflow.document.tabs()).filter((tab) => tab.type === 'partStudio');
cadflow.log(`Part Studios: ${studios.map((tab) => tab.name).join(', ')}.`);
```

## `cadflow.document.workspaces`

```ts
workspaces(): Promise<DocumentWorkspace[]>;
```

Answers the open document's workspaces, as Onshape's Versions and history panel lists them.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `not-allowed`: The person cannot read this document's workspaces.
- `busy`: Onshape says the person's account has asked too much for now. Try again in a while.
- `rejected`: Onshape refused the call. The message says why.
- `failed`: Onshape did not answer in time.
- `not-available`: Onshape has not opened the document yet, or its page has changed and cadflow cannot read workspaces.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const workspaces = await cadflow.document.workspaces();
cadflow.log(`Workspaces: ${workspaces.map((workspace) => workspace.name).join(', ')}.`);
```

## `cadflow.document.units`

```ts
units(): Promise<Units>;
```

Answers the units of the open workspace: the ones its parts and features show, and an expression without a unit takes.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `not-available`: Onshape has not opened the document yet, or its page has changed and cadflow cannot find its units.
- `failed`: Onshape refused the call. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const units = await cadflow.document.units();
cadflow.log(`Lengths are in ${units.length}.`);
```

## `cadflow.document.setUnits`

```ts
setUnits(units: Partial<Units>): Promise<Units>;
```

Sets the units of the open workspace, as Onshape's Workspace units dialog does, and answers them once Onshape shows them. Units left out stay as they are. Onshape works out the units of area and volume from the length. The change is not a step: it has no entry in Onshape's undo list, so set the units back to take it back.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: A unit is not one Onshape offers, or a kind is not length, angle or mass. The message lists what fits.
- `cannot-edit`: The person can only view this document.
- `wrong-place`: No workspace was open when you asked, or another workspace opened in the tab before the units were sent. Nothing was changed.
- `failed`: Onshape did not show the new units in time, another workspace opened in the tab before they were shown, or Onshape refused the call. The message says why.
- `not-available`: Onshape has not opened the document yet, or its page has changed and cadflow cannot find its units.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const before = await cadflow.document.units();
await cadflow.document.setUnits({ length: 'millimeter' });
await cadflow.document.setUnits({ length: before.length });
```

## `cadflow.document.switchWorkspace`

```ts
switchWorkspace(workspace: string): Promise<{ workspaceId: string }>;
```

Opens another workspace of the open document in this tab, by its name or id, as Onshape's Versions and history panel does, and answers once Onshape shows one of its tabs. Onshape also makes it the workspace the document opens in next time.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: `workspace` is not text, or is empty.
- `not-found`: The document has no workspace by that name or id, or several have that name. The message lists the workspaces, or the ids of those that share the name. Nothing is opened.
- `not-allowed`: The person cannot read this document's workspaces.
- `busy`: Onshape says the person's account has asked too much for now. Try again in a while.
- `rejected`: Onshape refused to list the workspaces. The message says why.
- `failed`: Onshape opened another workspace, which the message names, or did not list or open the workspaces in time.
- `wrong-place`: Another document opened in the tab after you asked, or the workspace you asked from was deleted. Nothing is opened.
- `not-available`: Onshape has not opened the document yet, or its page has changed and cadflow cannot open workspaces.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const { workspaceId } = await cadflow.document.info();
await cadflow.document.switchWorkspace('Main');
await cadflow.document.switchWorkspace(workspaceId);
```

## `cadflow.document.addVariableStudio`

```ts
addVariableStudio(): Promise<{ elementId: string; name: string }>;
```

Adds a Variable Studio to the document, as the tab bar's Variable Studio button does, keeping the tab on screen, and answers its id and name. Adding a tab has no entry in Onshape's undo list.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `cannot-edit`: The person can only view this document.
- `wrong-place`: No workspace was open when you asked, or another workspace opened in the tab before the Variable Studio was made. Nothing was made.
- `rejected`: Onshape refused the call or made no Variable Studio.
- `failed`: Onshape did not answer or show the new tab in time. The message says why.
- `not-available`: Onshape's page has changed and cadflow cannot add tabs.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const studio = await cadflow.document.addVariableStudio();
cadflow.log(`Made ${studio.name}.`);
```

## `cadflow.document.featureStudios`

```ts
featureStudios(): Promise<FeatureStudio[]>;
```

Answers the text of every Feature Studio in the workspace, open or not, from any tab of the document, through Onshape's search across Feature Studios. It reads what Onshape's server holds, so typing in a Feature Studio's editor shows once the editor has sent it. It changes nothing.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `rejected`: Onshape refused the search. The message says why.
- `failed`: Onshape did not answer in time, did not search every Feature Studio, or answered only part of a text.
- `not-available`: Onshape has not opened the document yet, or its page has changed and cadflow cannot search Feature Studios.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const studios = await cadflow.document.featureStudios();
cadflow.log(studios.map((s) => `${s.name}: ${s.text.split('\n').length} lines`).join(', ') || 'No Feature Studios.');
```

## `cadflow.document.import`

```ts
import(file: FileToImport, options?: ImportOptions): Promise<ImportResult>;
```

Imports a file into the open workspace, as Onshape's Import dialog does: a STEP, Parasolid, IGES, SOLIDWORKS or other CAD file, a mesh such as STL or OBJ, an image, a PDF or any other file. Onshape keeps the file in a tab of its own, and translates a model into new Part Studios and, for an assembly, an Assembly; an assembly of one instance comes in as a Part Studio alone. The tab on screen stays, and Onshape's own notification shows the import. It answers once Onshape has made the tabs, naming them, so your next step can insert or mate what it made. The file can come from your host, or from a file the person dropped on the page, which your page code hears and reads. Adding tabs has no entry in Onshape's undo list. Imports run one at a time, so each answers only the tabs its own file made; a tab someone else adds while one runs is counted with them. After an import that did not finish in time, the next waits for Onshape to finish it, up to 10 minutes more; tabs it adds after that are counted with the import running then. An outside program's call is one message of at most 1 MB, so it can send a file of about 750 KB; a larger file comes through a package.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: The file has no name or its data is not base64, a choice is not one this function takes, units were given for a file that is not a mesh, or `composite` or `joinSurfaces` came with `singlePartStudio`.
- `too-large`: The file is larger than 50 MB.
- `cannot-edit`: The person can only view this document.
- `wrong-place`: No workspace was open when you asked, or another workspace opened in the tab before the file was sent. Nothing was imported.
- `rejected`: Onshape refused the file or could not translate it. The message is Onshape's own. A file it could not translate keeps its tab, as Onshape leaves it.
- `failed`: Onshape did not finish in time, its new tabs did not reach the page in time, or it took longer than 60 seconds and you called from an outside program, a command or your host code, which stop waiting then. Onshape may still finish: its notifications say when.
- `not-available`: Onshape's page has changed and cadflow cannot import. Onshape's own Import may still work.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const step = await cadflow.partStudio.export({ format: 'step' });
const made = await cadflow.document.import({ name: step.name, data: step.data ?? '' });
cadflow.log(`${made.file.name} made ${made.tabs.map((tab) => tab.name).join(', ')}.`);
```

## `cadflow.documents.find`

```ts
find(options?: { search?: string; limit?: number }): Promise<OtherDocument[]>;
```

Answers documents the person can open that have something to insert, as the Insert dialog's list shows them: the most recently changed first, or those matching `search` by name. The document open in the tab is among them.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: `search` is not text, or `limit` is not a whole number from 1 to 100.
- `busy`: Onshape says the person's account has asked too much for now. Try again in a while.
- `rejected`: Onshape refused the call. The message says why.
- `failed`: Onshape did not answer in time.
- `not-available`: Onshape's page has changed and cadflow cannot list documents.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const found = await cadflow.documents.find({ search: 'bracket', limit: 5 });
cadflow.log(found.map((d) => d.name).join(', '));
```

## `cadflow.documents.versions`

```ts
versions(document: string): Promise<DocumentVersion[]>;
```

Answers a document's versions, oldest first. Only a version of another document can be read or inserted, so a document with none answers `[]`.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: `document` is not a document id, 24 letters and digits as in its address after `/documents/`.
- `not-allowed`: The person cannot open that document, or it does not exist.
- `busy`: Onshape says the person's account has asked too much for now. Try again in a while.
- `rejected`: Onshape refused the call. The message says why.
- `failed`: Onshape did not answer in time.
- `not-available`: Onshape's page has changed and cadflow cannot read versions.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const [first] = await cadflow.documents.find();
const versions = await cadflow.documents.versions(first.id);
cadflow.log(`${first.name} has ${versions.length} versions.`);
```

## `cadflow.documents.contents`

```ts
contents(document: string, version: string): Promise<VersionTab[]>;
```

Answers the Part Studios and Assemblies in a version of a document, with each Part Studio's parts. A configured Part Studio's parts are those of its default configuration. Each configured Part Studio takes two more calls to Onshape.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: `document` or `version` is not an id, 24 letters and digits.
- `not-allowed`: The person cannot open that document or version, or it does not exist.
- `busy`: Onshape says the person's account has asked too much for now. Try again in a while.
- `rejected`: Onshape refused the call. The message says why.
- `failed`: Onshape did not answer in time.
- `not-available`: Onshape's page has changed and cadflow cannot read other documents.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const [first] = await cadflow.documents.find();
if (first.latestVersion) {
  const tabs = await cadflow.documents.contents(first.id, first.latestVersion.id);
  for (const tab of tabs) cadflow.log(`${tab.name}: ${tab.type === 'partStudio' ? tab.parts.length : 0} parts`);
}
```

## `cadflow.partStudio.features`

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

## `cadflow.partStudio.feature`

```ts
feature(feature: string): Promise<FeatureDetails>;
```

Answers a feature of the Part Studio on screen, Onshape's own or a custom one, with its parameters, by the values a change sets them to. Name the feature by the name the feature list shows or its id.

**Works in:** a Part Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `not-found`: The Part Studio has no feature by that name or id, or several by that name. The message lists them.
- `wrong-place`: The tab on screen is not a Part Studio.
- `not-available`: Onshape's page has changed and cadflow cannot find the feature list.
- `failed`: Onshape refused the call. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const extrude = (await cadflow.partStudio.features()).find((feature) => feature.type === 'extrude');
if (extrude) {
  const { parameters } = await cadflow.partStudio.feature(extrude.name);
  cadflow.log(`${extrude.name} is ${parameters.depth} deep.`);
}
```

## `cadflow.partStudio.sketch`

```ts
sketch(sketch: string): Promise<SketchRead>;
```

Answers a sketch of the Part Studio on screen: its lines, circles, arcs and points where Onshape solved them to, and its constraints and dimensions.

**Works in:** a Part Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `not-found`: The Part Studio has no feature by that name or id, or several by that name. The message lists them.
- `invalid-args`: The feature is not a sketch.
- `wrong-place`: The tab on screen is not a Part Studio.
- `not-available`: Onshape's page has changed and cadflow cannot find the feature list or where the 3D view draws sketches.
- `failed`: Onshape has not built the sketch, as when it is suppressed or below the rollback bar, so cadflow cannot say where its entities are.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const first = (await cadflow.partStudio.features()).find((feature) => feature.type === 'newSketch');
if (first) {
  const sketch = await cadflow.partStudio.sketch(first.id);
  const dimensions = sketch.constraints.filter((c) => c.value !== undefined);
  cadflow.log(`${sketch.name} has ${sketch.entities.length} entities and ${dimensions.length} dimensions.`);
}
```

## `cadflow.partStudio.parts`

```ts
parts(): Promise<Part[]>;
```

Answers the parts of the Part Studio on screen, hidden ones too, with each one's name, material, colour, opacity and whether it is hidden, in the order of its parts list.

**Works in:** a Part Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio.
- `not-available`: Onshape's page has changed and cadflow cannot find the parts list.
- `failed`: Onshape refused the call. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const parts = await cadflow.partStudio.parts();
const bare = parts.filter((part) => part.material === null);
cadflow.log(`${bare.length} of ${parts.length} parts have no material.`);
```

## `cadflow.partStudio.geometry`

```ts
geometry(ids: string[]): Promise<(Item | null)[]>;
```

Answers what each face, edge and vertex is, by Onshape's id for it, in the order of `ids`: a face's surface, position, normal or axis and radius, whether a cylinder is a hole and where it starts and stops, a straight edge's ends and length, a circle's centre, axis and radius, and a vertex's point. An id that is not a face, edge or vertex of a part of the Part Studio on screen, such as a default plane's, answers null. cadflow reads them as the 3D view drew them, and waits for the view to show the model as it is now.

**Works in:** a Part Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: `ids` is not a list of text.
- `wrong-place`: The tab on screen is not a Part Studio.
- `not-available`: Onshape's page has changed and cadflow cannot find the 3D view's geometry.
- `failed`: The 3D view did not catch up with the model in time. The message says so.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
cadflow.events.on('selection.changed', async ({ ids }) => {
  for (const item of await cadflow.partStudio.geometry(ids)) {
    if (item?.kind === 'face' && item.hole && item.radius !== undefined && item.ends) {
      const [top, bottom] = item.ends;
      const depth = Math.hypot(top[0] - bottom[0], top[1] - bottom[1], top[2] - bottom[2]);
      cadflow.log(`A hole ${item.radius * 2} mm across and ${depth} mm deep, along ${item.axis?.join(', ')}.`);
    }
  }
});
```

## `cadflow.partStudio.partGeometry`

```ts
partGeometry(part: string): Promise<PartGeometry>;
```

Answers every face, edge and vertex of a part of the Part Studio on screen, by the name the parts list shows or the id `parts` gives, as `geometry` answers each, with how they meet: the faces each edge bounds, and each face's loops of edges in order. A flat face's outline comes first. cadflow works out how they meet from the points the 3D view drew them with, and waits for the view to show the model as it is now.

**Works in:** a Part Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `not-found`: The Part Studio on screen does not draw a part by that name or id, or draws several by that name.
- `invalid-args`: `part` is not text.
- `wrong-place`: The tab on screen is not a Part Studio.
- `not-available`: Onshape's page has changed and cadflow cannot find the 3D view's geometry.
- `failed`: The 3D view did not catch up with the model in time, or Onshape has not drawn the part yet. The message says so.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
// A sketch on the top of the part named Part 1: its highest face that faces straight up.
const { faces } = await cadflow.partStudio.partGeometry('Part 1');
const [top] = faces.filter((face) => face.surface === 'plane' && face.normal?.[2] === 1).sort((a, b) => (b.origin?.[2] ?? 0) - (a.origin?.[2] ?? 0));
if (top) await cadflow.partStudio.change([{ sketch: { on: { id: top.id }, entities: [{ circle: 'pin', center: [0, 0], radius: 2 }] } }]);
```

## `cadflow.partStudio.alongLine`

```ts
alongLine(line: Line): Promise<{ hits: LineHit[]; unread: string[] }>;
```

Answers where a line through the model crosses the faces of the parts of the Part Studio on screen, or with a `radius`, where the rod around it passes through them, in order along the line. Hidden parts count; sketches do not. `unread` lists the parts Onshape has not drawn yet, which the line may cross too. cadflow works it out from the 3D view's drawing of each face, true to within what Onshape draws, and waits for the view to show the model as it is now.

**Works in:** a Part Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: `line` has no point or direction, its direction is zero, or its radius is less than 0.
- `wrong-place`: The tab on screen is not a Part Studio.
- `not-available`: Onshape's page has changed and cadflow cannot find the 3D view's geometry.
- `failed`: The 3D view did not catch up with the model in time. The message says so.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
// Straight down through the model at x 10 mm, y 10 mm: the faces in order, the top first.
const { hits } = await cadflow.partStudio.alongLine({ through: [10, 10, 1000], direction: [0, 0, -1] });
for (const hit of hits) cadflow.log(`Face ${hit.face} of part ${hit.part}, at a height of ${1000 - hit.from} mm.`);
```

## `cadflow.partStudio.folders`

```ts
folders(): Promise<Folder[]>;
```

Answers the folders of the feature list of the Part Studio on screen, in its order, with what each holds.

**Works in:** a Part Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio.
- `not-available`: Onshape's page has changed and cadflow cannot find the feature list.
- `failed`: Onshape refused the call. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const folders = await cadflow.partStudio.folders();
cadflow.log(folders.map((folder) => `${folder.name}: ${folder.holds.length}`).join(', '));
```

## `cadflow.partStudio.variables`

```ts
variables(): Promise<Variable[]>;
```

Answers the variables the Variable features of the Part Studio on screen set with an expression, in the order of the feature list. A Variable feature that measures or reads a table is left out.

**Works in:** a Part Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio.
- `not-available`: Onshape's page has changed and cadflow cannot find the feature list.
- `failed`: Onshape refused the call. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const variables = await cadflow.partStudio.variables();
cadflow.log(variables.map((v) => `#${v.name} = ${v.expression}`).join(', ') || 'No variables.');
```

## `cadflow.partStudio.configuration`

```ts
configuration(): Promise<Configuration>;
```

Answers the configuration inputs of the Part Studio on screen, and the value each is set to in the configuration it shows. A Part Studio with no inputs answers none.

**Works in:** a Part Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio.
- `not-available`: Onshape's page has changed and cadflow cannot find its configurations.
- `failed`: Onshape refused the call. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const { inputs, values } = await cadflow.partStudio.configuration();
for (const input of inputs) cadflow.log(`${input.name}: ${values[input.id] ?? input.type}`);
```

## `cadflow.partStudio.featureTypes`

```ts
featureTypes(): Promise<FeatureType[]>;
```

Answers the kinds of feature the Part Studio on screen offers, with each one's parameters and the kind of value each takes in a change. Besides Onshape's own, it lists the custom features the Part Studio knows: those on your custom features toolbar, those in this document's Feature Studios, and those it already uses, after Onshape's own. Given no `from`, `change` adds the first of a type, unless the type is only custom and more than one Feature Studio has it: then it needs the `from` of the one you mean. A custom feature it does not know cannot be added: add it to your toolbar in Onshape first.

**Works in:** a Part Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio.
- `not-available`: Onshape's page has changed and cadflow cannot find what the Part Studio offers.
- `failed`: Onshape is still loading what the Part Studio offers, or refused the call. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const types = await cadflow.partStudio.featureTypes();
const fillet = types.find((t) => t.type === 'fillet');
cadflow.log(fillet ? fillet.parameters.map((p) => `${p.id} (${p.kind})`).join(', ') : 'No fillet here.');
```

## `cadflow.partStudio.measure`

```ts
measure(ids: string[]): Promise<Measurement[]>;
```

Measures faces, edges and points of the Part Studio on screen, by Onshape's ids for them, as Onshape's Measure tool does for what is selected, and answers each of its measurements.

**Works in:** a Part Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio.
- `invalid-args`: `ids` is not a list of at least one id.
- `rejected`: An id is of a whole part, or Onshape measured nothing. Onshape leaves out an id it cannot find and measures the rest.
- `not-available`: Onshape's page has changed and cadflow cannot measure.
- `failed`: Onshape did not answer in time, or refused the call. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const first = await cadflow.screen.pick({ kind: 'face', prompt: 'Pick a face' });
const second = await cadflow.screen.pick({ kind: 'face', prompt: 'Pick another face' });
if (first !== null && second !== null) {
  const gap = (await cadflow.partStudio.measure([first.id, second.id])).find((m) => m.type === 'minDistance');
  if (gap) cadflow.notify(`The faces are ${gap.value} mm apart.`);
}
```

## `cadflow.partStudio.massProperties`

```ts
massProperties(parts?: string[]): Promise<MassProperties>;
```

Answers the mass properties of parts of the Part Studio on screen together, by their names or ids as `parts` gives them, or of every part when you give none, as Onshape's Mass properties tool works them out.

**Works in:** a Part Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio.
- `not-found`: A part is not in it by that name or id, or several have that name.
- `rejected`: Onshape could not work them out.
- `not-available`: Onshape's page has changed and cadflow cannot read mass properties.
- `failed`: Onshape did not answer in time, or refused the call. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const { mass, volume, withoutMaterial } = await cadflow.partStudio.massProperties();
cadflow.log(mass === null ? `${withoutMaterial.length} parts have no material; the volume is ${volume} mm³.` : `The parts weigh ${mass} kg.`);
```

## `cadflow.partStudio.change`

```ts
change(changes: Change[] | ((step: Step<Change>) => Promise<void>), options?: StepOptions): Promise<ChangeResult>;
```

Changes the Part Studio on screen with one step: the changes, in order. One Ctrl+Z takes the whole step back and one Ctrl+Y puts it back, while nothing else was changed since. Each change goes through Onshape's page, as its own dialogs send it, so others in the document see it and it is in the document's history. Before anything is sent, the step goes through the `model.changing` chain, and every change is checked against Onshape's own description of the feature, so a misspelt parameter fails with nothing sent.

If Onshape refuses a change, or the step leaves a feature failing that did not fail before, cadflow takes back what the step made, and the call fails with Onshape's own message. It takes back only the step's own entries in Onshape's undo list: if you edited the model meanwhile, it takes back nothing and says so. A change the model already shows, such as a rename to the same name, sends nothing. The step goes to the Part Studio on screen when you call, and to no other.

With `tab`, the step goes to that Part Studio, from any tab of the document. If it is not on screen, Onshape shows it for the step and then goes back to the tab you were on, unless you went to another meanwhile. Onshape's address and the window's title follow it for that moment; packages get no `place.changed`. Ctrl+Z in each tab takes back that tab's own steps.

Given a function in place of the changes, the step comes in parts, so your code can read the model between them: the function sends each part with `step.change`, and every part stays one step that one Ctrl+Z takes back. If Onshape refuses a part or the function throws, cadflow takes back every part, and the call fails, with your error's code and message when the function threw. Each part goes through `model.changing` on its own, and the step holds the tab while it runs, so each next part must come within a minute of the last one's answer. The answer is what every part added.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: A change is not in a shape this function takes, a feature type or parameter does not exist, a custom feature's type is known from more than one Feature Studio and `from` does not say which, a value does not fit its parameter, or a sketch's font is not one Onshape offers. The message names it.
- `not-found`: A feature, folder, part, material, variable, configuration input or option, choice parameter's option, Variable Studio or tab is not there by the name or id given, or more than one has that name. The message lists what is there.
- `cancelled`: A package's `model.changing` handler stopped the step, or the person ran Stop what is running, which stops it before its next change and takes back what it made. The message says which, and how far the step got.
- `busy`: A feature or sketch is open for editing in Onshape, or Onshape is still loading the Part Studio or busy with an earlier change, or Onshape is limiting how often your account reads material libraries. With `tab`, a feature, sketch or mate dialog is open in the Part Studio or Assembly on screen. Close it, or try again in a moment. In a step's function, you called `change` again: send those changes with `step.change`.
- `cannot-edit`: The person can only view this document.
- `rejected`: Onshape refused a change, or the step left a feature failing. Nothing of the step is left. The message is Onshape's own.
- `wrong-place`: Without `tab`, the tab on screen is not a Part Studio. No workspace was open when you asked, or the tab on screen changed during the step and nothing of it is left.
- `not-available`: Onshape's page has changed and cadflow cannot find what changing needs. Reading still works.
- `failed`: Onshape did not answer or open the tab in time, or cadflow could not take back a failed step or tell whether a change was made, such as when the tab on screen changed after a change was sent. A step's function sent no next part, nor ended, within a minute of the last part's answer. The message says what to undo.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const { refs } = await cadflow.partStudio.change([
  { sketch: { on: { plane: 'top' }, ref: 'sketch', entities: [{ rectangle: 'r', from: [0, 0], to: [40, 20] }], constraints: [{ length: 'r.bottom', value: '40 mm' }, { length: 'r.left', value: '20 mm' }] } },
  { add: { type: 'extrude', ref: 'block', name: 'Block', parameters: { entities: [{ sketchRegions: 'sketch' }], depth: '25 mm' } } },
]);
await cadflow.partStudio.change([{ edit: refs.block, parameters: { depth: '50 mm' } }, { rename: refs.block, name: 'Tall block' }]);
cadflow.log(`Added ${refs.sketch} and ${refs.block}.`);
await cadflow.partStudio.change([{ delete: refs.block }, { delete: refs.sketch }]);
```

## `cadflow.partStudio.export`

```ts
export(options: PartStudioExportOptions): Promise<ExportedFile>;
```

Exports the Part Studio on screen, or some of its parts, to a file, as Onshape's Export dialog does, in the configuration it shows. By default it answers the file in base64, so your code can read it or hand it to your host. With `save`, Onshape downloads it as its dialog does, the person chooses where in the system's Save dialog, and the answer is only the file's name. A STEP, Parasolid or IGES file is made by Onshape's translation, which can take a while.

**Works in:** a Part Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio.
- `invalid-args`: A format, part id, unit or resolution is not one this function takes, or units or a resolution were given for a format other than STL.
- `rejected`: Onshape refused the export or could not make the file, such as for a part that is not there. The message is Onshape's own.
- `too-large`: The file is larger than 50 MB.
- `not-available`: Onshape's page has changed and cadflow cannot export. Onshape's own Export dialog may still work.
- `failed`: Onshape did not make the file in time, or the file took longer than 60 seconds and you called from an outside program, a command or your host code, which stop waiting then. A file Onshape makes later is in its notifications, to download there.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const { name, data } = await cadflow.partStudio.export({ format: 'stl', units: 'millimeter' });
cadflow.log(`${name}: ${data?.length ?? 0} characters of base64`);
```

## `cadflow.assembly.tree`

```ts
tree(): Promise<AssemblyTree>;
```

Answers what is in the Assembly on screen: its instances, with where each comes from, where it is and which way it is turned, whether it is fixed or hidden and the folder it is in, and for an instance of an Assembly the instances inside it; its mates, with the instances each joins; its mate connectors; its mate relations; and the folders of its instance and mate lists.

**Works in:** an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot read the Assembly.
- `failed`: Onshape refused the call. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const tree = await cadflow.assembly.tree();
const failing = tree.mates.filter((mate) => mate.state === 'error');
cadflow.log(`${tree.instances.length} instances, ${failing.length} failing mates.`);

// Two gears mesh only if their axles are parallel and their centres sit in one plane across them.
const all = [...(await cadflow.assembly.tree()).instances];
for (let n = 0; n < all.length; n++) all.push(...(all[n]?.instances ?? []));
const [a, b] = all.filter((instance) => instance.name.startsWith('Gear'));
if (a && b) {
  const turn = a.axes.z.reduce((sum, n, k) => sum + n * b.axes.z[k], 0);
  const offset = b.position.reduce((sum, n, k) => sum + (n - a.position[k]) * a.axes.z[k], 0);
  cadflow.log(Math.abs(Math.abs(turn) - 1) < 1e-6 && Math.abs(offset) < 0.01 ? 'The gears are coplanar.' : 'The gears are not coplanar.');
}
```

## `cadflow.assembly.configuration`

```ts
configuration(instance: string): Promise<Configuration>;
```

Answers the configuration an instance at the top of the Assembly on screen uses: the configuration inputs of the tab it comes from, and the value each is set to. Name the instance as `AssemblyChange` does, such as `Bolt <1>`.

**Works in:** an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `not-found`: The Assembly has no instance at its top by that name or id, or several by that name.
- `invalid-args`: What `instance` names is not an instance.
- `wrong-place`: The tab on screen is not an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot read the Assembly.
- `rejected`: Onshape refused the call. The message says why.
- `failed`: Onshape did not answer in time.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const tree = await cadflow.assembly.tree();
for (const instance of tree.instances) {
  const { values } = await cadflow.assembly.configuration(instance.id);
  cadflow.log(`${instance.name}: ${JSON.stringify(values)}`);
}
```

## `cadflow.assembly.mate`

```ts
mate(mate: string): Promise<MateDetails>;
```

Answers where a mate in the Assembly on screen attaches and its settings, in the shapes `assembly.change` takes them, so a package can read what it set. A side or face Onshape names by a face, edge or vertex reads back without its id, as `ConnectorRead` and `EntityRead` say, so sending it back to `assembly.change` takes the id again. Name the mate by its name or id.

**Works in:** an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `not-found`: The Assembly has no mate by that name or id, or several by that name.
- `invalid-args`: What `mate` names is not a mate.
- `wrong-place`: The tab on screen is not an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot read the Assembly.
- `rejected`: Onshape refused the call. The message says why.
- `failed`: Onshape did not answer in time.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const [first] = (await cadflow.assembly.tree()).mates;
if (first) {
  const mate = await cadflow.assembly.mate(first.id);
  if ('limits' in mate) cadflow.log(`${mate.name}: limits ${JSON.stringify(mate.limits)}`);
}
```

## `cadflow.assembly.connector`

```ts
connector(connector: string): Promise<ConnectorDetails>;
```

Answers where a mate connector made in the Assembly on screen sits and its settings, in the shapes `assembly.change` takes them. A place or face Onshape names by a face, edge or vertex reads back without its id, as `ConnectorRead` and `EntityRead` say, so sending it back to `assembly.change` takes the id again. Name the connector by its name or id.

**Works in:** an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `not-found`: The Assembly has no mate connector made in it by that name or id, or several by that name.
- `invalid-args`: What `connector` names is not a mate connector.
- `wrong-place`: The tab on screen is not an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot read the Assembly.
- `rejected`: Onshape refused the call. The message says why.
- `failed`: Onshape did not answer in time.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const [first] = (await cadflow.assembly.tree()).connectors;
if (first) cadflow.log(JSON.stringify((await cadflow.assembly.connector(first.id)).on));
```

## `cadflow.assembly.mateValues`

```ts
mateValues(mate: string): Promise<MateValues>;
```

Answers where a mate at the top of the Assembly on screen holds its instances: the value of each move it allows, as Onshape shows them on the mate in the 3D view. An angle reads between -180 and 180 degrees. A fastened or ball mate answers no values. Name the mate by its name or id.

**Works in:** an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `not-found`: The Assembly has no mate by that name or id, or several by that name.
- `invalid-args`: What `mate` names is not a mate.
- `wrong-place`: The tab on screen is not an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot read mates.
- `rejected`: The mate fails to solve or is suppressed, or Onshape refused the call. The message says why.
- `failed`: Onshape did not answer in time.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const tree = await cadflow.assembly.tree();
for (const mate of tree.mates.filter((m) => m.type === 'revolute' && m.state === 'ok')) {
  const { angle } = await cadflow.assembly.mateValues(mate.id);
  cadflow.log(`${mate.name} is turned ${angle} degrees.`);
}
```

## `cadflow.assembly.billOfMaterials`

```ts
billOfMaterials(): Promise<BillOfMaterialsRow[]>;
```

Answers the rows of the Assembly's Bill of Materials, as its pane lists them: each part in each configuration it is used in, with its part number.

**Works in:** an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot read the Bill of Materials.
- `failed`: Onshape did not send the Bill of Materials in time, or refused the call. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const rows = await cadflow.assembly.billOfMaterials();
cadflow.log(rows.map((row) => `${row.name}: ${row.partNumber || 'no number'}`).join(', '));
```

## `cadflow.assembly.setPartNumber`

```ts
setPartNumber(row: string, partNumber: string): Promise<BillOfMaterialsRow>;
```

Sets the part number of one row of the Bill of Materials, which is that part's number in that row's configuration, as typing in the pane does, and answers the row once Onshape shows it. It is not a step: it has no entry in Onshape's undo list, so set the number back to take it back.

**Works in:** an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: The number is not text of at most 200 characters.
- `not-found`: The Bill of Materials has no row with that id.
- `cannot-edit`: The person can only view this document.
- `rejected`: Onshape did not set the part number.
- `wrong-place`: The tab on screen is not an Assembly, no workspace was open when you asked, or another tab or workspace opened before the number was sent. Nothing was changed.
- `failed`: Onshape did not show the new number in time, or another tab or workspace opened before it was shown. The message says why.
- `not-available`: Onshape's page has changed and cadflow cannot reach the Bill of Materials.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const [row] = await cadflow.assembly.billOfMaterials();
if (row) await cadflow.assembly.setPartNumber(row.id, row.partNumber);
```

## `cadflow.assembly.measure`

```ts
measure(entities: InstanceEntity[]): Promise<Measurement[]>;
```

Measures faces, edges and points of instances in the Assembly on screen, those inside sub-assemblies too, each by its instance, as `InstanceEntity` names it, and Onshape's id for it on the instance's part, as Onshape's Measure tool does for what is selected, and answers each of its measurements.

**Works in:** an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not an Assembly.
- `invalid-args`: `entities` is not a list of at least one `InstanceEntity`.
- `not-found`: An instance, or the first of a path, is not at the Assembly's top by that name or id, or several have that name.
- `rejected`: An id is of a whole part, or Onshape measured nothing. Onshape leaves out an id it cannot find on its instance and measures the rest.
- `not-available`: Onshape's page has changed and cadflow cannot measure.
- `failed`: Onshape did not answer in time, or refused the call. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
// How far apart the tops of the first two instances of parts are: each one's highest face that faces up.
const instances = (await cadflow.assembly.tree()).instances.filter((instance) => instance.source.partId !== '' && !instance.suppressed).slice(0, 2);
const [a, b] = await Promise.all(
  instances.map(async (instance) => {
    const { faces } = await cadflow.assembly.partGeometry({ path: instance.path });
    return faces.filter((face) => face.surface === 'plane' && face.normal?.[2] === 1).sort((x, y) => (y.origin?.[2] ?? 0) - (x.origin?.[2] ?? 0))[0];
  }),
);
if (a && b) {
  const measured = await cadflow.assembly.measure([a, b]);
  cadflow.log(measured.map((m) => `${m.type}: ${m.value}`).join(', '));
}
```

## `cadflow.assembly.geometry`

```ts
geometry(items: InstanceEntity[]): Promise<(Item | null)[]>;
```

Answers what each face, edge and vertex is, as `partStudio.geometry` does, on any instance of a part in the Assembly on screen, those inside sub-assemblies too, in the order of `items`. Positions and directions are the Assembly's, where the instance puts them, and each item has the `part` it is on and its `path`. An id that is not a face, edge or vertex of that instance's part answers null. cadflow reads them as the 3D view drew them, and waits for the view to show the model as it is now.

**Works in:** an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: `items` is not a list of `InstanceEntity`, or an instance is of an Assembly.
- `not-found`: An instance is not in the Assembly, or is suppressed.
- `wrong-place`: The tab on screen is not an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find the 3D view's geometry.
- `failed`: The 3D view did not catch up with the model in time, or Onshape has not drawn an instance's part yet. The message names the instances.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const edges = (await cadflow.selection.items()).filter((item) => item.kind === 'edge');
for (const edge of await cadflow.assembly.geometry(edges)) {
  if (edge?.kind === 'edge' && edge.curve === 'circle') cadflow.log(`A circle ${(edge.radius ?? 0) * 2} mm across, centred at ${edge.center?.join(', ')}.`);
}
```

## `cadflow.assembly.partGeometry`

```ts
partGeometry(instance: { instance: string } | { path: string[] }): Promise<PartGeometry>;
```

Answers every face, edge and vertex of an instance's part, as `partStudio.partGeometry` does, on any instance of a part in the Assembly on screen, by its name or id, `{ instance }`, or by its path from the top, `{ path }`, as `tree` gives it. Positions and directions are the Assembly's, where the instance puts them, and each item has the `part` it is on and the instance's `path`, so `geometry` takes it back.

**Works in:** an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: The instance is of an Assembly.
- `not-found`: The instance is not in the Assembly, or is suppressed.
- `wrong-place`: The tab on screen is not an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find the 3D view's geometry.
- `failed`: The 3D view did not catch up with the model in time, or Onshape has not drawn the instance's part yet. The message names the instance.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const { instances } = await cadflow.assembly.tree();
const plate = instances.find((instance) => instance.source.partId !== '' && !instance.suppressed);
if (plate) {
  const { faces, vertices } = await cadflow.assembly.partGeometry({ path: plate.path });
  // The flat face with the most loops, and the corners of its outline in order around it.
  const [face] = faces.filter((f) => f.surface === 'plane').sort((a, b) => b.loops.length - a.loops.length);
  const at = new Map(vertices.map((vertex) => [vertex.id, vertex.point]));
  if (face?.loops[0]) cadflow.log(`Corners: ${face.loops[0].vertices.map((id) => at.get(id)?.join(', ')).join(' / ')}. Holes: ${face.loops.length - 1}.`);
}
```

## `cadflow.assembly.alongLine`

```ts
alongLine(line: Line): Promise<{ hits: (LineHit & { path: string[] })[]; unread: string[][] }>;
```

Answers where a line through the Assembly on screen crosses the faces of every instance of a part, those inside sub-assemblies too, or with a `radius`, where the rod around it passes through them, in order along the line, as `partStudio.alongLine` does. Each hit has the instance's `path`. Hidden instances count; suppressed ones do not. `unread` lists the paths of the instances Onshape has not drawn yet, which the line may cross too.

**Works in:** an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: `line` has no point or direction, its direction is zero, or its radius is less than 0.
- `wrong-place`: The tab on screen is not an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find the 3D view's geometry.
- `failed`: The 3D view did not catch up with the model in time. The message says so.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
// Along a hex shaft drawn on its own z axis: a rod wider than the shaft across its flats meets
// the bore of each bearing and spacer on it, and the gaps between them are bare shaft.
const { instances } = await cadflow.assembly.tree();
const shaft = instances.find((instance) => instance.name.startsWith('Hex shaft'));
if (shaft) {
  const { hits } = await cadflow.assembly.alongLine({ through: shaft.position, direction: shaft.axes.z, radius: 7 });
  const spans = new Map();
  for (const hit of hits) {
    const on = hit.path.join(' > ');
    if (on === shaft.path.join(' > ')) continue;
    const span = spans.get(on) ?? { from: hit.from, to: hit.to };
    spans.set(on, { from: Math.min(span.from, hit.from), to: Math.max(span.to, hit.to) });
  }
  let end = null;
  for (const [on, span] of [...spans].sort((a, b) => a[1].from - b[1].from)) {
    cadflow.log(`${on} from ${span.from} to ${span.to} mm${end === null ? '' : `, ${span.from - end} mm after the last`}.`);
    end = Math.max(end ?? span.to, span.to);
  }
}
```

## `cadflow.assembly.massProperties`

```ts
massProperties(instances?: string[]): Promise<MassProperties>;
```

Answers the mass properties of instances at the top of the Assembly on screen together, by their names or ids as `tree` gives them, or of the whole Assembly when you give none, as Onshape's Mass properties tool works them out. Suppressed instances count for nothing.

**Works in:** an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not an Assembly.
- `not-found`: An instance is not at its top by that name or id, or several have that name.
- `rejected`: Onshape could not work them out.
- `not-available`: Onshape's page has changed and cadflow cannot read mass properties.
- `failed`: Onshape did not answer in time, or refused the call. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const { mass, centroid } = await cadflow.assembly.massProperties();
if (mass !== null) cadflow.log(`The Assembly weighs ${mass} kg, centred at ${centroid.join(', ')} mm.`);
```

## `cadflow.assembly.change`

```ts
change(changes: AssemblyChange[] | ((step: Step<AssemblyChange>) => Promise<void>), options?: StepOptions): Promise<ChangeResult>;
```

Changes the Assembly on screen with one step: the changes, in order. It works as `partStudio.change` does: one Ctrl+Z takes the whole step back and one Ctrl+Y puts it back, each change goes through Onshape's page as its own tools send it, the step goes through the `model.changing` chain first, and a step Onshape refuses, or one that leaves a mate failing that did not fail before, is taken back whole. Parts and Assemblies come from this document. With `tab`, the step goes to that Assembly from any tab of the document, and given a function the step comes in parts, as `partStudio.change` does: read where an inserted part landed, then mate it.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: A change is not in a shape this function takes, a parameter does not exist or a value does not fit it, or a thing named is of the wrong kind, such as a mate where an instance goes. The message names it.
- `not-found`: A tab, part, configuration input or option, choice parameter's option, instance, mate, connector or folder is not there by the name or id given, or more than one has that name. The message lists what is there.
- `cancelled`: A package's `model.changing` handler stopped the step, or the person ran Stop what is running, which stops it before its next change and takes back what it made. The message says which, and how far the step got.
- `busy`: A mate or other feature is open for editing in Onshape, Onshape is still busy with an earlier change, Onshape has not yet checked an instance's versions, or Onshape asks this account to wait before it reads more standard content. With `tab`, a feature, sketch or mate dialog is open in the Part Studio or Assembly on screen. Close it, or try again in a moment. In a step's function, you called `change` again: send those changes with `step.change`.
- `cannot-edit`: The person can only view this document.
- `rejected`: Onshape refused a change, such as a move that mates hold or a mate value it cannot reach, or the step left a mate or relation failing, or a drive named a suppressed mate. Nothing of the step is left. The message says why.
- `wrong-place`: Without `tab`, the tab on screen is not an Assembly. No workspace was open when you asked, or the tab on screen changed during the step and nothing of it is left.
- `not-available`: Onshape's page has changed and cadflow cannot find what changing needs. Reading still works.
- `failed`: Onshape did not answer or open the tab in time, or cadflow could not take back a failed step or tell whether a change was made, such as when the tab on screen changed after a change was sent. A step's function sent no next part, nor ended, within a minute of the last part's answer. The message says what to undo.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const { refs } = await cadflow.assembly.change([
  { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'base' } },
  { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'lid', at: [0, 0, 60] } },
  { mate: { type: 'fastened', between: [{ origin: 'lid' }, { origin: 'base' }], ref: 'joint' } },
]);
await cadflow.assembly.change([{ edit: refs.joint, settings: { offset: [0, 0, 25] } }]);
cadflow.log(`Fastened ${refs.lid} to ${refs.base}.`);
await cadflow.assembly.change([{ delete: refs.joint }, { delete: refs.lid }, { delete: refs.base }]);
```

## `cadflow.assembly.export`

```ts
export(options: ExportOptions): Promise<ExportedFile>;
```

Exports the Assembly on screen to a file, as `partStudio.export` exports a Part Studio. An Assembly is exported whole, leaving out hidden instances, as Onshape's dialog does.

**Works in:** an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not an Assembly.
- `invalid-args`: A format, unit or resolution is not one this function takes, units or a resolution were given for a format other than STL, or parts were given: an Assembly is exported whole.
- `rejected`: Onshape refused the export or could not make the file, such as for an Assembly with nothing visible in it. The message is Onshape's own.
- `too-large`: The file is larger than 50 MB.
- `not-available`: Onshape's page has changed and cadflow cannot export. Onshape's own Export dialog may still work.
- `failed`: Onshape did not make the file in time, or the file took longer than 60 seconds and you called from an outside program, a command or your host code, which stop waiting then. A file Onshape makes later is in its notifications, to download there.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const { name } = await cadflow.assembly.export({ format: 'step' });
cadflow.log(`Exported ${name}.`);
```

## `cadflow.variableStudio.variables`

```ts
variables(): Promise<Variable[]>;
```

Answers the variables of the Variable Studio on screen, as its table lists them.

**Works in:** a Variable Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Variable Studio.
- `failed`: Onshape did not send the variables in time, or refused the call. The message says why.
- `not-available`: Onshape's page has changed and cadflow cannot read the variable table.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const variables = await cadflow.variableStudio.variables();
cadflow.log(variables.map((v) => `#${v.name} = ${v.expression}`).join(', ') || 'No variables.');
```

## `cadflow.variableStudio.setVariable`

```ts
setVariable(name: string, expression: string): Promise<Variable>;
```

Sets a variable of the Variable Studio on screen to an expression, as typing in its table does, and answers it once Onshape shows it and its Variable feature is built with it. It is one entry in Onshape's undo list, named by Onshape, so the person's Ctrl+Z takes it back. An expression Onshape cannot build is set back and refused, which leaves two entries.

**Works in:** a Variable Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: The expression is empty.
- `not-found`: The Variable Studio has no variable by that name.
- `cannot-edit`: The person can only view this document.
- `rejected`: Onshape refused the expression, could not build with it and it was set back, or the variable holds it already and it cannot be built. The message says which.
- `wrong-place`: The tab on screen is not a Variable Studio, or another tab or workspace opened before the expression was sent. Nothing was changed.
- `failed`: Onshape did not answer or show the new expression in time, or another tab or workspace opened after it was sent. The message says why.
- `not-available`: Onshape's page has changed and cadflow cannot reach the variable table.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const [first] = await cadflow.variableStudio.variables();
if (first) await cadflow.variableStudio.setVariable(first.name, first.expression);
```

## `cadflow.variableStudio.addVariable`

```ts
addVariable(name: string, expression: string, type?: VariableType): Promise<Variable>;
```

Adds a variable to the Variable Studio on screen, as typing a name in the last row of its table does, then gives it its type and expression, and answers it once its Variable feature is built with them. Each is an entry in Onshape's undo list: the new row, its type unless it is a length, and its expression. A variable whose type or expression Onshape refuses or cannot build is taken out again and refused.

**Works in:** a Variable Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: It has a variable by that name already, the name is not one, the expression is empty or the type is not one of `length`, `angle`, `number` or `any`.
- `cannot-edit`: The person can only view this document.
- `rejected`: Onshape refused the variable, or refused or could not build its type or expression and it was taken out again. The message says which.
- `wrong-place`: The tab on screen is not a Variable Studio, or another tab or workspace opened before the variable was sent. Nothing was changed.
- `failed`: Onshape did not answer or show the variable in time, or another tab or workspace opened after it was sent. The message says why.
- `not-available`: Onshape's page has changed and cadflow cannot reach the variable table.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const depth = await cadflow.variableStudio.addVariable('depth', '12 mm');
cadflow.log(`#${depth.name} = ${depth.expression}`);
```

## `cadflow.variableStudio.deleteVariable`

```ts
deleteVariable(name: string): Promise<void>;
```

Deletes a variable of the Variable Studio on screen, as Delete on its row of the table does, and answers once the table no longer shows it. It is one entry in Onshape's undo list, named by Onshape, so the person's Ctrl+Z takes it back.

**Works in:** a Variable Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `not-found`: The Variable Studio has no variable by that name.
- `cannot-edit`: The person can only view this document.
- `rejected`: Onshape refused to delete it.
- `wrong-place`: The tab on screen is not a Variable Studio, or another tab or workspace opened before the delete was sent. Nothing was changed.
- `failed`: Onshape did not answer or take the row away in time, or another tab or workspace opened after the delete was sent. The message says why.
- `not-available`: Onshape's page has changed and cadflow cannot reach the variable table.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const spare = await cadflow.variableStudio.addVariable('spare', '1 mm');
await cadflow.variableStudio.deleteVariable(spare.name);
```

## `cadflow.view.turnTo`

```ts
turnTo(view: StandardView): Promise<void>;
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
await cadflow.view.turnTo('top');
```

## `cadflow.view.fit`

```ts
fit(): Promise<void>;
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

## `cadflow.view.camera`

```ts
camera(): Promise<Camera>;
```

Answers where the view looks from.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find the 3D view.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const camera = await cadflow.view.camera();
cadflow.log(`Looking from ${camera.eye.join(', ')} mm.`);
```

## `cadflow.view.setCamera`

```ts
setCamera(camera: Partial<Pick<Camera, 'perspective' | 'height'>> & Pick<Camera, 'eye' | 'direction' | 'up'>): Promise<Camera>;
```

Turns the view to look from a camera, as a named view does, and answers the camera once Onshape shows it. `up` need not be square to `direction`: the view keeps as much of it as it can. Left out, `perspective` and `height` stay as the view has them. A view that is not in perspective looks the same from anywhere along its direction, and Onshape may move its eye there: the answer says where it is.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: A direction is `[0, 0, 0]`, `up` is along `direction`, or a field is not a camera's.
- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find the 3D view.
- `failed`: Onshape did not show the view in time, as while it still loads the model.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const before = await cadflow.view.camera();
await cadflow.view.setCamera({ eye: [0, -300, 0], direction: [0, 1, 0], up: [0, 0, 1], height: 150 });
await cadflow.view.setCamera(before);
```

## `cadflow.view.namedViews`

```ts
namedViews(): Promise<string[]>;
```

Answers the names of the tab's named views, as Onshape's Named views dialog lists them.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find its named views.
- `failed`: Onshape did not answer in time.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const names = await cadflow.view.namedViews();
cadflow.log(`This tab has ${names.length} named views.`);
```

## `cadflow.view.showNamedView`

```ts
showNamedView(name: string): Promise<void>;
```

Turns the view to one of the tab's named views, with its section planes, as Onshape's Named views dialog does, and answers once Onshape shows it.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: `name` is not text.
- `not-found`: The tab has no named view by that name.
- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find its named views.
- `failed`: Onshape did not answer, or show the view, in time.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const [first] = await cadflow.view.namedViews();
if (first !== undefined) await cadflow.view.showNamedView(first);
```

## `cadflow.view.renderMode`

```ts
renderMode(): Promise<RenderMode | 'analysis'>;
```

Answers how Onshape draws the model now. `analysis` means one of its analyses, such as zebra stripes, has the view.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find the 3D view.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const mode = await cadflow.view.renderMode();
cadflow.log(`The view is ${mode}.`);
```

## `cadflow.view.setRenderMode`

```ts
setRenderMode(mode: RenderMode): Promise<RenderMode>;
```

Draws the model in a render mode, as Onshape's view menu does, without changing the mode the person set as their default, and answers the mode the view is drawn in.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: `mode` is not one of the render modes.
- `rejected`: Onshape kept its mode, as it does while an analysis such as interference detection is on.
- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find its render modes.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
await cadflow.view.setRenderMode('wireframe');
await cadflow.view.setRenderMode('shaded');
```

## `cadflow.view.section`

```ts
section(): Promise<SectionPlane[]>;
```

Answers the planes that cut the view, none when it is not cut.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find its section view.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const planes = await cadflow.view.section();
cadflow.log(planes.length === 0 ? 'The view is not cut.' : `${planes.length} planes cut the view.`);
```

## `cadflow.view.setSection`

```ts
setSection(planes: SectionPlane[]): Promise<SectionPlane[]>;
```

Cuts the view with planes, as Onshape's section view does, in place of any before, and answers the planes that cut it then, as `section` does. With none, the view is whole again. Onshape cuts with at most three.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: There are more planes than Onshape takes, or a normal is `[0, 0, 0]`.
- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find its section view.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
await cadflow.view.setSection([{ point: [0, 0, 10], normal: [0, 0, -1] }]);
await cadflow.view.setSection([]);
```

## `cadflow.view.graphics`

```ts
graphics(): Promise<Graphics>;
```

Answers the graphics values the view is drawn with.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find its graphics values.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const graphics = await cadflow.view.graphics();
cadflow.log(`Edges are ${graphics.lineWidth} px wide.`);
```

## `cadflow.view.setGraphics`

```ts
setGraphics(graphics: Partial<Graphics> | null): Promise<Graphics>;
```

Draws the view with some of Onshape's Graphics preferences changed, in this tab alone, and answers the values it is drawn with. The person's own preferences stay as they are, and come back when you give `null` or your package turns off. What you set again replaces what you set before; where two packages set the same value, the latest wins.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: A value is outside its range, or not one of the graphics values.
- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find its graphics values.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
await cadflow.view.setGraphics({ lineWidth: 2, shininess: 40 });
await cadflow.view.setGraphics(null);
```

## `cadflow.view.setPartLook`

```ts
setPartLook(part: string, look: PartLook | null): Promise<void>;
```

Changes how a part of the Part Studio on screen, by its name or id, looks in the view alone: nothing is sent to Onshape, the model and the parts list stay as they are, and nobody else sees it. The look is held for this tab in this workspace, and stays through rebuilds until you give `null` or your package turns off. To hide a part for everyone, use the `hidden` of a `part` change in `partStudio.change`.

In an Assembly, `part` is an instance, a mate or a mate connector, by its name or id as `assembly.tree` lists them, or `'origin'`, and the look only hides it: give `{ hidden: true }`. The item still shows while Onshape highlights it, as Onshape's own hidden items do. To hide one for everyone, use `hide` in `assembly.change`.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: The look has none of color, opacity and hidden, or one of them is not right; in an Assembly, the look is not `{ hidden: true }`, or the item is one the view does not draw, such as a mate relation.
- `not-found`: The Part Studio on screen has no part by that name or id, or the Assembly no such item, or several have that name.
- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find how it draws parts. Giving `null` in an Assembly still takes yours back.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const [part] = await cadflow.partStudio.parts();
if (part !== undefined) {
  await cadflow.view.setPartLook(part.id, { color: '#e63c3c', opacity: 0.4 });
  await cadflow.view.setPartLook(part.id, null);
}

const { origin } = await cadflow.assembly.tree();
if (!origin.hidden) {
  await cadflow.view.setPartLook('origin', { hidden: true });
  await cadflow.view.setPartLook('origin', null);
}
```

## `cadflow.view.highlight`

```ts
highlight(items: ViewItem[] | HighlightGroup[], options?: HighlightOptions): Promise<void>;
```

Highlights items in the 3D view in Onshape's own highlight: the blue Onshape uses for a comment's items, or the `color` you give. To show items in several looks at once, give a list of groups instead, each with its own `color` and `outline`, and no `options`. Each call takes the place of your package's last highlight, every colour of it, and an empty list clears it. The person's selection draws over it, and while the pointer is on an item of yours in a colour, Onshape's hover shows there instead. Each package's highlight shows beside the others'.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: An item is not one Onshape shows in this tab, or is not in a shape this function takes, a list mixes items and groups, or `color` is not `#rrggbb`. Nothing of the call shows.
- `not-found`: Several parts or instances have the name given. The message gives their ids.
- `busy`: The tab already shows five colours of highlight and yours is not one of them. Nothing of the call shows.
- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find its highlights.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const [part] = await cadflow.partStudio.parts();
await cadflow.view.highlight([part.id], { outline: true });
cadflow.log(`Outlined ${part.name}.`);
const parts = await cadflow.partStudio.parts();
await cadflow.view.highlight(parts.map((p, i) => ({ items: [p.id], color: i % 2 ? '#9b6fe6' : '#e6a23c', outline: i % 2 === 1 })));
await cadflow.view.highlight([]);
```

## `cadflow.view.isolate`

```ts
isolate(items: ViewItem[], options?: IsolateOptions): Promise<void>;
```

Isolates items with Onshape's own Isolate: they show as they are, and the rest of the model fades, with Onshape's Isolate panel open. Give parts in a Part Studio and instances in an Assembly. Each call replaces your last isolate, and an empty list ends it. The person can change the panel's controls or close it, which ends your isolate. What you set of the panel's controls lasts only while your isolate shows and is never saved to the person's account.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: An item is not one Onshape shows in this tab, or an option is not in the shape this function takes.
- `not-found`: Several parts or instances have the name given. The message gives their ids.
- `busy`: The person, or another package, is isolating something in this tab.
- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find its isolate.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const [part] = await cadflow.partStudio.parts();
await cadflow.view.isolate([part.id], { opacity: 0.3 });
cadflow.log(`Isolated ${part.name}.`);
await cadflow.view.isolate([]);
```

## `cadflow.view.picture`

```ts
picture(options?: PictureOptions): Promise<Picture>;
```

Takes a picture of the model as the view draws it, from a camera of its own and with only some parts or instances, and leaves the view as it is: the person never sees the picture's camera or the parts it leaves out. It shows the view's render mode, section, looks and highlights, and leaves out Onshape's view cube. Nothing is sent to Onshape.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: A camera, item or option is not in the shape this function takes, or an item is not one Onshape shows in this tab.
- `not-found`: Several parts or instances have the name given. The message gives their ids.
- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find how its view draws a picture.
- `failed`: The view has not drawn the model yet, as while the tab loads, or Onshape could not draw the picture.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const above = await cadflow.view.picture({ camera: { direction: [0, 0, -1], up: [0, 1, 0] } });
cadflow.log(`A ${above.width} by ${above.height} picture from above.`);
```

## `cadflow.view.addShapes`

```ts
addShapes(shapes: Shape | Shape[], options?: { frame?: Frame }): Promise<{ id: string }>;
```

Draws shapes in the 3D view and answers their group's id, to change, move or take them away. Onshape draws them with the model, in its camera and depth, so the model hides what is behind them. They are in this tab's view alone: never part of the model, nothing is sent to Onshape, and clicks pass through them to the model. Use them to show what a change will make before it is made, such as a bolt following the pointer before it is placed. Each package's shapes show beside the others'.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: A shape is not in a shape this function takes, a point is not three numbers, the shapes hold more than a million points, or a frame's `z` is `[0, 0, 0]` or along its `x`. Nothing of the call shows.
- `not-found`: A copy names a part or instance the tab on screen does not show.
- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot draw in the view, or cannot draw copies of parts.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
// A bolt along z, its head at the origin, drawn once and placed by its frame.
const bolt = [
  { cylinder: { from: [0, 0, 0], to: [0, 0, -20], radius: 3 }, opacity: 0.6 },
  { cylinder: { from: [0, 0, 0], to: [0, 0, 4], radius: 5.5, sides: 6 }, opacity: 0.6 },
];
const { id } = await cadflow.view.addShapes(bolt, { frame: { origin: [0, 0, 20] } });
await cadflow.view.moveShapes(id, { origin: [10, 0, 20], z: [0, 0, 1] });
await cadflow.view.updateShapes(id, bolt.map((shape) => ({ ...shape, color: '#3cb371' })));
await cadflow.view.removeShapes(id);
```

## `cadflow.view.updateShapes`

```ts
updateShapes(id: string, shapes: Shape | Shape[], options?: { frame?: Frame }): Promise<void>;
```

Draws other shapes in place of a group's. With `frame` the group moves there too; without one it stays where it is.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `not-found`: The group has ended: it was removed, your package stopped or another tab showed.
- `invalid-args`: A shape or the frame is not as `addShapes` takes them; the group stays as it was.
- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot draw in the view, or cannot draw copies of parts.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const { id } = await cadflow.view.addShapes({ sphere: { center: [0, 0, 0], radius: 2 } });
await cadflow.view.updateShapes(id, { sphere: { center: [0, 0, 0], radius: 4 }, color: '#3cb371' });
await cadflow.view.removeShapes(id);
```

## `cadflow.view.moveShapes`

```ts
moveShapes(id: string, frame: Frame): Promise<void>;
```

Puts a group in another frame, without drawing its shapes again: cheap enough to follow the pointer.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `not-found`: The group has ended: it was removed, your package stopped or another tab showed.
- `invalid-args`: The frame is not as `addShapes` takes it.
- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const { id } = await cadflow.view.addShapes({ arrow: { from: [0, 0, 0], to: [0, 0, 10] } });
await cadflow.view.moveShapes(id, { origin: [5, 0, 0], z: [1, 0, 0] });
await cadflow.view.removeShapes(id);
```

## `cadflow.view.removeShapes`

```ts
removeShapes(id: string): Promise<void>;
```

Takes a group out of the view. Taking it away twice does nothing.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const { id } = await cadflow.view.addShapes({ box: { from: [0, 0, 0], to: [10, 10, 10] } });
await cadflow.view.removeShapes(id);
```

## `cadflow.selection.items`

```ts
items(): Promise<Selected[]>;
```

Answers what is selected, in the order it was selected, each by its kind.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find the selection.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const items = await cadflow.selection.items();
const faces = items.filter((item) => item.kind === 'face');
cadflow.log(`${items.length} selected, ${faces.length} of them faces.`);
```

## `cadflow.selection.pointer`

```ts
pointer(): Promise<{ item: Selected | null; at: Point | null }>;
```

Answers what is under the pointer in the 3D view, or null, and `at`, the point in the model under the pointer, or null over empty space and before the pointer has moved over the page. `selection.changed` says when the selection changes, and `pointer.moved` when the pointer moves onto another item; `at` changes as it moves over one item, so read again to follow it.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.
- `not-available`: Onshape's page has changed and cadflow cannot find what is under the pointer.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const { item, at } = await cadflow.selection.pointer();
if (item && at) cadflow.log(`Over a ${item.kind} at ${at.map((n) => n.toFixed(1)).join(', ')} mm.`);
```

## `cadflow.selection.set`

```ts
set(ids: string[], options?: { add?: boolean }): Promise<Selected[]>;
```

Selects faces, edges, vertices and parts by Onshape's ids for them, such as `selection.items` and `partStudio.parts` give, in place of what was selected, as clicking each would. With `add`, adds them to what is selected. No ids clears the selection. Answers what is selected then. A selection fills the box of an open dialog that takes one, as a click would, and an item the box does not take is left out of it and of the answer.

**Works in:** a Part Studio.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: An id is not one this Part Studio has drawn, or `ids` is not a list of ids. Nothing was selected.
- `wrong-place`: The tab on screen is not a Part Studio.
- `not-available`: Onshape's page has changed and cadflow cannot find the selection.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const [part] = await cadflow.partStudio.parts();
if (part) {
  const selected = await cadflow.selection.set([part.id]);
  cadflow.log(`Selected ${selected.length} item.`);
  await cadflow.selection.set([]);
}
```

## `cadflow.drawing.selection`

```ts
selection(): Promise<string[]>;
```

Answers the handles of what is selected in the Drawing on screen.

**Works in:** a Drawing.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Drawing.
- `not-available`: The Drawing has not loaded yet, or it has changed and cadflow cannot find its selection.
- `failed`: The Drawing answered in a shape cadflow does not expect.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const selected = await cadflow.drawing.selection();
cadflow.log(`${selected.length} selected`);
```

## `cadflow.drawing.entities`

```ts
entities(): Promise<DrawingEntity[]>;
```

Answers what is on the sheet the Drawing shows, once it has loaded: its views, lines, notes and the title block's own entities.

**Works in:** a Drawing.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Drawing.
- `not-available`: The Drawing has not loaded yet, or it has changed and cadflow cannot find its entities.
- `failed`: The Drawing did not finish loading its sheet in time, or answered in a shape cadflow does not expect.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const views = (await cadflow.drawing.entities()).filter((entity) => entity.type === 'OnshapeViewObject');
cadflow.log(`${views.length} views on this sheet`);
```

## `cadflow.onshape.commands`

```ts
commands(): Promise<OnshapeCommand[]>;
```

Lists the commands Onshape's tool search offers in the tab on screen: a Part Studio's features, an Assembly's tools, or a sketch's tools while one is open. In a Drawing, it lists the Drawing's own commands as its command line knows them, such as `OSCREATEHATCH` or `OSNOTE`, each labelled with its id, since the Drawing names them no other way. Onshape's own start with `OS`.

**Works in:** a Part Studio, an Assembly, a Drawing.

**Errors:** each is a `CadflowError` with this `code`.

- `wrong-place`: The tab on screen is not a Part Studio, an Assembly or a Drawing.
- `busy`: Onshape is still loading the tab.
- `not-available`: Onshape's page has changed and cadflow cannot find its commands, or the Drawing's editor has not loaded yet.
- `failed`: Onshape refused the call, or the Drawing did not list its commands in time. The message says why.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const commands = await cadflow.onshape.commands();
cadflow.log(commands.map((command) => command.label).join(', '));
```

## `cadflow.onshape.run`

```ts
run(id: string, values?: { [id: string]: string | boolean }): Promise<{ dialog: boolean }>;
```

Runs one of Onshape's commands by its id, as its toolbar button does, and answers once its dialog shows, or says that it opened none, as a mode does. Give `values` to fill the dialog in, by parameter id: text as the person would type it, such as `'25 mm'` or `'THROUGH_ALL'`, or `true` or `false` for a check box. The dialog stays open for the person to pick geometry and finish. Their selection, if they have one, is already in it, as Onshape's own button does. A dialog still open when its tab closes or loads again is kept as it stands, as Onshape does for a person, so close one your package will not leave to the person. In a Drawing, it runs one of the Drawing's commands and answers once the Drawing has started it, with `dialog` true while it stays open for a dialog or a pick on the sheet. A Drawing's commands take no `values`.

**Works in:** a Part Studio, an Assembly, a Drawing.

**Errors:** each is a `CadflowError` with this `code`.

- `not-found`: Onshape offers no command with that id in the tab on screen.
- `invalid-args`: A Drawing's command was given values, or a value is geometry or not text or true or false, the dialog has no parameter with that id, or the command opens no dialog that takes values. cadflow closes the dialog it opened, and the message says so. For a parameter the dialog does not have, the message lists the ids it has.
- `rejected`: Onshape has the command turned off here, did not open its dialog, or refused a value. The message is Onshape's own, and says whether cadflow closed the dialog.
- `busy`: A dialog is open in Onshape, which running another command would commit, or a command is open in the Drawing: close it first. Inside an open sketch, only the sketch's own tools run. Also while Onshape still loads the tab or answers an earlier call, or when another dialog took the place of the one the command opened, which cadflow then leaves as it is.
- `cannot-edit`: The person can only view this document.
- `wrong-place`: The tab on screen is not a Part Studio, an Assembly or a Drawing, or it changed while Onshape loaded or opened the dialog. cadflow leaves the other tab as it is.
- `not-available`: Onshape's page has changed and cadflow cannot find its commands, or the Drawing's editor has not loaded yet.
- `failed`: Onshape did not finish opening the dialog or checking the values in time, or failed as a value went in, or the Drawing did not start the command in time. The message says whether cadflow closed the dialog.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const { dialog } = await cadflow.onshape.run('extrude', { depth: '25 mm', oppositeDirection: true });
// The person picks what to extrude and presses OK. To take the dialog back instead:
if (dialog) await cadflow.onshape.closeDialog();
```

## `cadflow.onshape.closeDialog`

```ts
closeDialog(): Promise<{ closed: boolean }>;
```

Closes the dialog open in Onshape without its changes, as its own Cancel does: a feature's, a sketch's or an operation's. It never changes the model. It closes the dialog open when it was asked for, and leaves alone one opened after, and answers whether it closed one. In a Drawing, it cancels the command open there, as Escape does.

**Works in:** a Part Studio, an Assembly, a Drawing.

**Errors:** each is a `CadflowError` with this `code`.

- `busy`: Onshape is still answering an earlier call, or the open dialog changed while it waited. Nothing was closed.
- `wrong-place`: The tab on screen is not a Part Studio, an Assembly or a Drawing, or it changed while Onshape answered. Nothing was closed.
- `not-available`: Onshape's page has changed and cadflow cannot find its dialogs, or the Drawing's editor has not loaded yet.
- `failed`: cadflow sent Onshape the cancel, but Onshape did not answer it, or take out the feature the dialog started, in time, or the Drawing has not closed its command in time. The message says what to check.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const { closed } = await cadflow.onshape.closeDialog();
if (closed) cadflow.notify('Closed the open dialog.');
```

## `cadflow.onshape.undo`

```ts
undo(): Promise<{ entries: string[] }>;
```

Undoes as Onshape's Ctrl+Z does, in the tab on screen when it was asked for: the newest entry in Onshape's undo list, or the whole step a package's `change` made when that step is on top, whoever made it. Answers the entries it took back, newest first, as the undo list shows them.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `rejected`: There is nothing to undo.
- `busy`: A feature, sketch or mate is open for editing in Onshape, or Onshape is still busy with an earlier change. Nothing was undone.
- `cannot-edit`: The person can only view this document.
- `wrong-place`: The tab on screen is not a Part Studio or an Assembly, or it changed before the undo was sent. Nothing was undone.
- `not-available`: Onshape's page has changed and cadflow cannot find what undoing needs.
- `failed`: Onshape did not show the undo in time. The message says what to check.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const { entries } = await cadflow.onshape.undo();
cadflow.notify(`Undid ${entries.join(', ')}.`);
```

## `cadflow.onshape.redo`

```ts
redo(): Promise<{ entries: string[] }>;
```

Redoes as Onshape's Ctrl+Y does: the newest entry in Onshape's redo list, or a whole step that one undo took back. Answers the entries it put back, newest first, as the undo list shows them.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `rejected`: There is nothing to redo.
- `busy`: A feature, sketch or mate is open for editing in Onshape, or Onshape is still busy with an earlier change. Nothing was redone.
- `cannot-edit`: The person can only view this document.
- `wrong-place`: The tab on screen is not a Part Studio or an Assembly, or it changed before the redo was sent. Nothing was redone.
- `not-available`: Onshape's page has changed and cadflow cannot find what redoing needs.
- `failed`: Onshape did not show the redo in time. The message says what to check.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
await cadflow.onshape.undo();
await cadflow.onshape.redo();
```

## `cadflow.screen.show`

```ts
show(where: Where, node: ScreenNode): Shown;
```

Shows `node` as a label in a place on screen and answers a handle to draw it again, move it or close it. What you show goes when your package is turned off, and when its tab loads again.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: The place is not one of these, as for a side or float panel, which your manifest declares, or a point is not three numbers.
- `screen-off`: Your interface was turned off in this tab after one of its components threw.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const label = cadflow.screen.show({ place: 'point', at: [0, 0, 0] }, 'Origin');
label.move([10, 0, 0]);
label.render('Moved');
label.close();
```

## `cadflow.screen.panel`

```ts
panel(id: string, draw: () => ScreenNode, options?: { onClose?: () => void }): Panel;
```

Gives a panel your manifest declares what it draws, and answers the panel. cadflow draws its title and close button; a `side` panel stacks in the column beside the document, which makes room for it, and a `float` panel sits over a corner of the 3D view. Its show command, such as acme.panel.show, calls `draw` and shows what it answers; its close command and close button take it away and call `onClose`. It goes when your package is turned off, and when its tab loads again.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: Your manifest declares no panel with that id, or `draw` or `onClose` is not a function.
- `screen-off`: Your interface was turned off in this tab after one of its components threw.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
// manifest.json: "panels": [{ "id": "acme.panel", "title": "Acme", "place": "side" }]
const { React, ui } = cadflow.screen;
const h = React.createElement;
let done = false;
const panel = cadflow.screen.panel('acme.panel', () => h('div', { className: 'flex flex-col gap-2' }, h('p', null, done ? 'Done.' : 'Ready.'), h(ui.Button, { onClick: () => panel.close() }, 'Close Acme')), {
  onClose: () => cadflow.log('Acme closed.'),
});
panel.show();
done = true;
panel.render();
```

## `cadflow.screen.progress`

```ts
progress(text: string, options?: { onCancel?: () => void }): ProgressNote;
```

Shows a progress note at the bottom of the 3D view, with a Cancel button when you give `onCancel`, and answers the note. Cancel takes the note away and calls `onCancel`, where your code stops its task. In host code, the note shows at the bottom of every tab, after your package's name, and your host keeps running until you end it; the person can also cancel the newest such note with the command Stop what is running, when no change of the model is running in the tab on screen.

**Works in:** any Onshape document, host code.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: `text` is not text, or `onCancel` is not a function.
- `screen-off`: Your interface was turned off in this tab after one of its components threw.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
let stopped = false;
const note = cadflow.screen.progress('Checking 3 parts', { onCancel: () => (stopped = true) });
for (let part = 1; part <= 3 && !stopped; part++) {
  note.update(`Checking part ${part} of 3`, part / 3);
  await cadflow.document.info();
}
note.end();
```

## `cadflow.screen.ask`

```ts
ask(question: string, choices: string[]): Promise<string | null>;
```

Asks the person a question with one to four choices, each a label that names its action, and answers the one they picked, or null when they press Esc. The first choice is the main one. While the question shows, your package holds the keyboard and pointer over the view.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: There is no question, or not one to four different choices.
- `busy`: Another package holds the keyboard and pointer.
- `screen-off`: Your interface was turned off in this tab after one of its components threw.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const choice = await cadflow.screen.ask('Replace the 3 bolts?', ['Replace bolts', 'Keep them']);
cadflow.log(choice === null ? 'The person pressed Esc.' : `The person chose ${choice}.`);
```

## `cadflow.screen.pick`

```ts
pick<K extends PickKind, C extends PickCount | undefined = undefined>(options: { kind: K | K[]; prompt: string; filter?: (item: ItemOf<K>) => boolean | Promise<boolean>; count?: C }): Promise<(C extends PickCount ? (ItemOf<K> & { at: Point | null })[] : ItemOf<K> & { at: Point | null }) | null>;
```

Asks the person to pick an item in the 3D view, and answers it, typed, with `at`, the point in the model they clicked. `kind` is one kind or a list of them. The prompt shows at the top of the view; as the pointer moves, a label by it says what a click would pick. Give `filter` to allow only some items: it gets each item under the pointer and answers whether it can be picked. In an Assembly, positions and directions are the assembly's, where the instance is.

Give `count` to ask for several items and answer them as a list, in the order picked: a number for exactly that many, or `{ min, max }`, each 1 or more. Each item picked shows its number where it was clicked, and clicking it again takes it off. The pick answers once `max` are picked, or when the person presses Enter with at least `min`. While picking, your package holds the keyboard and pointer over the view. It answers null when the person presses Esc or moves to another place, as `ask` does.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: A kind is not face, edge or vertex, there is no prompt, `filter` is not a function, or `count` is not a whole number or `{ min, max }` with 1 <= min <= max.
- `busy`: Another package holds the keyboard and pointer.
- `wrong-place`: There is no 3D view on screen.
- `screen-off`: Your interface was turned off in this tab, before or during the pick, after one of its components threw.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
// A face cadflow could not read fully has no radius: the filter leaves it out.
const face = await cadflow.screen.pick({ kind: 'face', prompt: 'Pick a round face', filter: (item) => item.surface === 'cylinder' && item.radius !== undefined });
if (face?.radius !== undefined) cadflow.notify(`That face is ${(face.radius * 2).toFixed(1)} mm across.`);
const ends = await cadflow.screen.pick({ kind: ['edge', 'vertex'], prompt: 'Pick 2 to 4 edges or vertices', count: { min: 2, max: 4 } });
if (ends !== null) cadflow.notify(`You picked ${ends.length}.`);
```

## `cadflow.screen.takeInput`

```ts
takeInput(handlers: { key?: (press: KeyPress) => void; pointer?: (event: PointerInput) => void; end?: () => void }): () => void;
```

Takes the keyboard, and presses, drags and clicks of the left button over the 3D view, for your package, and answers the function that gives them back. Onshape gets none of them meanwhile; the other buttons still turn and move the view, and keys typed into your own interface still reach it. One package holds input at a time. Esc always gives it back, and so does moving to another place; then `end` runs.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: A handler is not a function.
- `busy`: Another package, or yours, already holds the keyboard and pointer.
- `wrong-place`: There is no 3D view on screen.
- `screen-off`: Your interface was turned off in this tab after one of its components threw.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
await new Promise((done) => {
  const release = cadflow.screen.takeInput({
    key: (press) => {
      if (press.key === 'Enter') release();
      cadflow.log(`The person pressed ${press.key}.`);
    },
    pointer: (event) => {
      if (event.type === 'click') cadflow.log(`Clicked ${event.over ?? 'empty space'}.`);
    },
    end: () => done(undefined),
  });
});
```

## `cadflow.screen.topRow`

```ts
topRow(item: TopRowItem | null): void;
```

Puts a button or readout in the shell's top row, beside the address bar, while this tab is on screen, in place of the one you put there before. Give null to take it away.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: The text is empty or longer than 40 characters, the icon is not one of Lucide's, or the command is not yours.
- `screen-off`: Your interface was turned off in this tab after one of its components threw.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const features = await cadflow.partStudio.features();
cadflow.screen.topRow({ text: `${features.length} features`, icon: 'list', command: 'acme.count', title: 'Count the features' });
cadflow.screen.topRow(null);
```

## `cadflow.screen.toolbar`

```ts
toolbar(entries: OnshapeEntry[]): void;
```

Adds a section of your commands to Onshape's toolbar, in place of the one you added before. Each entry shows its icon in Onshape's own look, with the command's title as its tooltip, and a click runs it. Give an empty list to take the section away; it also goes when your package is turned off. At most eight entries. If Onshape's page has changed and cadflow cannot find its toolbar, the entries do not show and the person is told once that part of cadflow is off.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: An entry's command is not yours, its icon is not one of Lucide's or is missing, or there are more than eight.
- `screen-off`: Your interface was turned off in this tab after one of its components threw.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
cadflow.screen.toolbar([{ command: 'acme.count', icon: 'list' }, { command: 'acme.turn', icon: 'rotate-3d' }]);
cadflow.screen.toolbar([]);
```

## `cadflow.screen.menu`

```ts
menu(entries: OnshapeEntry[]): void;
```

Adds your commands to the 3D view's right-click menu, in place of those you added before, named by their titles; a click runs one. Give an empty list to take them away; they also go when your package is turned off. At most eight entries.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: An entry's command is not yours, its icon is not one of Lucide's, or there are more than eight.
- `screen-off`: Your interface was turned off in this tab after one of its components threw.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
cadflow.screen.menu([{ command: 'acme.count' }]);
cadflow.screen.menu([]);
```

## `cadflow.screen.css`

```ts
css(text: string): void;
```

Puts your stylesheet in Onshape's page, in place of the one you put there before, to restyle Onshape's own dialogs and controls. Give empty text to take it away; it also goes when your package is turned off. At most 100,000 characters.

Name a feature dialog's parts with cadflow's names, which cadflow puts as Onshape names them and checks on each dialog that opens: `:--dialog` for any feature dialog, `:--dialog(extrude)` for one kind, `:--dialog-title` for its title, `:--row` and `:--row(depth)` for its rows, and `:--label` for their labels. If a dialog is not as cadflow expects, a stylesheet that uses these names comes out of the page and the person is told once that part of cadflow is off. Anything else your CSS names is Onshape's own, which cadflow does not check and Onshape changes without notice: a rule that no longer matches does nothing, and one that matches something else restyles that instead. Keep each rule narrow, and never hide what the person needs to work, such as a dialog's buttons.

An address the CSS loads, such as a picture in `url()`, must be on a site your manifest's `asks` names, as for your page code's own pictures.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: The CSS is not text, is longer than 100,000 characters, or uses a name that is not one of cadflow's.
- `not-allowed`: The CSS loads an address from a site your manifest does not ask for. The message names it.
- `screen-off`: Your interface was turned off in this tab after one of its components threw.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
cadflow.screen.css(':--dialog(extrude) :--dialog-title { font-style: italic; } :--dialog(extrude) :--row(depth) :--label { font-weight: 600; }');
cadflow.screen.css('');
```

## `cadflow.screen.dialogRow`

```ts
dialogRow(options: { feature?: string | string[]; after?: string }, draw: (dialog: OpenDialog) => ScreenNode): DialogRow;
```

Puts a row of yours in each of Onshape's feature dialogs of the kind `feature` that opens, such as `extrude`, or of any kind in a list, or in every feature dialog without it. The row goes after the row of the parameter `after`, or after the dialog's last row when it has no such row, below rows of other packages put there before. `draw` gets the dialog and answers what the row shows, drawn with cadflow's components in Onshape's light or dark theme; it runs as each dialog's rows show. A row also shows in a dialog open as you ask for it.

Onshape keeps nothing of yours in its feature: keep what the person chooses in the row yourself, by the feature's id, and show it again when the dialog opens for that feature. The row goes with its dialog, when you call `remove`, and when your package is turned off. At most eight rows. cadflow checks each dialog that opens: if one is not as it expects, rows stop showing and the person is told once that part of cadflow is off.

**Works in:** a Part Studio, an Assembly.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: `feature` is not a feature's kind or a list of 1 to 50 of them, `after` is not a parameter's id, `draw` is not a function, or your package has eight rows already.
- `screen-off`: Your interface was turned off in this tab after one of its components threw.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const { React, ui } = cadflow.screen;
const h = React.createElement;
const suppliers = new Map();
const row = cadflow.screen.dialogRow({ feature: 'extrude', after: 'depth' }, (dialog) =>
  h('label', { className: 'flex items-center justify-between gap-2 text-xs' }, 'Supplier',
    h(ui.NativeSelect, {
      value: suppliers.get(dialog.featureId) ?? 'Misumi',
      onChange: (event) => {
        suppliers.set(dialog.featureId, event.target.value);
        row.render();
      },
    }, h('option', { value: 'Misumi' }, 'Misumi'), h('option', { value: 'McMaster' }, 'McMaster'))),
);
```

## `cadflow.files.dataFolder`

```ts
dataFolder(): string | null;
```

Answers the full path of your data folder, `data/<your id>` in the user folder, or null when your manifest does not ask for `data`. The folder stays when your package updates.

**Works in:** host code.

**Errors:** each is a `CadflowError` with this `code`.

- `not-available`: Page code called it: files exist only in host code.

**Example:**

```ts
cadflow.log(`Acme keeps its files in ${cadflow.files.dataFolder()}.`);
```

## `cadflow.files.pick`

```ts
pick(options?: FilePickOptions): Promise<PickedFile | null>;
```

Asks the person to pick a file in a dialog, titled with your package's name, and answers it, or null when they cancel. A file picked to open you may only read; one picked to save you may write and read. Files in cadflow's own user folder and browser profile are refused.

**Works in:** host code.

**Errors:** each is a `CadflowError` with this `code`.

- `not-allowed`: The person picked a file in cadflow's own folders. The message says which.
- `busy`: A dialog of your package already shows.
- `invalid-args`: A filter is not `{ name, extensions }`.
- `not-available`: Page code called it: files exist only in host code.

**Example:**

```ts
const file = await cadflow.files.pick({ title: 'Choose a parts list', filters: [{ name: 'Lists', extensions: ['csv'] }] });
if (file) cadflow.log(`${file.name} has ${(await cadflow.files.read(file)).split('\n').length} lines.`);
```

## `cadflow.files.read`

```ts
read(path: string | PickedFile, options?: { as?: 'text' | 'base64' }): Promise<string>;
```

Reads a file, by path or as the person picked it, and answers its text, or its bytes as base64 when you give `{ as: 'base64' }`.

**Works in:** host code.

**Errors:** each is a `CadflowError` with this `code`.

- `not-allowed`: The file is outside your data folder and the folders the person chose.
- `file-not-found`: There is no such file, or it was picked before your host last stopped.
- `too-large`: The file is larger than 50 MB.
- `invalid-args`: The path is not text, or `as` is not `text` or `base64`.
- `not-available`: Page code called it: files exist only in host code.

**Example:**

```ts
const folder = cadflow.settings.get('acme.folder');
if (folder) {
  const text = await cadflow.files.read(`${folder}/parts.csv`);
  cadflow.log(`parts.csv has ${text.split('\n').length} lines.`);
}
```

## `cadflow.files.write`

```ts
write(path: string | PickedFile, text: string, options?: { as?: 'text' | 'base64' }): Promise<void>;
```

Writes a file, by path or as the person picked it to save, replacing one that is there and making the folders a path needs. Give `{ as: 'base64' }` to write bytes, such as a .glb or .stl, from base64.

**Works in:** host code.

**Errors:** each is a `CadflowError` with this `code`.

- `not-allowed`: The file is outside your data folder and the folders the person chose, or in a folder you may only read, or the person picked it to open.
- `file-not-found`: It was picked before your host last stopped.
- `too-large`: The file would be larger than 50 MB.
- `invalid-args`: The path is not text, `as` is not `text` or `base64`, or the text is not base64 when you said it is.
- `not-available`: Page code called it: files exist only in host code.

**Example:**

```ts
await cadflow.files.write('counts/today.json', JSON.stringify({ parts: 12 }));
```

## `cadflow.files.list`

```ts
list(path?: string): Promise<FileEntry[]>;
```

Lists the files and folders in a folder: your data folder, without a path.

**Works in:** host code.

**Errors:** each is a `CadflowError` with this `code`.

- `not-allowed`: The folder is outside your data folder and the folders the person chose.
- `file-not-found`: There is no such folder.
- `invalid-args`: The path is not text.
- `not-available`: Page code called it: files exist only in host code.

**Example:**

```ts
const entries = await cadflow.files.list();
cadflow.log(`The data folder holds ${entries.filter((entry) => !entry.folder).length} files.`);
```

## `cadflow.files.remove`

```ts
remove(path: string): Promise<void>;
```

Removes a file, or a folder and everything in it. The folders you were given cannot themselves be removed.

**Works in:** host code.

**Errors:** each is a `CadflowError` with this `code`.

- `not-allowed`: The file is outside your data folder and the folders the person chose, or in a folder you may only read.
- `file-not-found`: There is no such file.
- `invalid-args`: The path is not text.
- `not-available`: Page code called it: files exist only in host code.

**Example:**

```ts
await cadflow.files.write('old.txt', 'Made to be removed.');
await cadflow.files.remove('old.txt');
```

## `cadflow.net.fetch`

```ts
fetch(url: string, options: FetchOptions & { as: 'base64' }): Promise<FetchBytes>;
fetch(url: string, options?: FetchOptions & { as?: 'text' }): Promise<FetchAnswer>;
fetch(url: string, options?: FetchOptions): Promise<FetchAnswer | FetchBytes>;
```

Sends a request over http or https to a host your manifest names, and answers what came back. A redirect is followed only to a host your manifest names. It carries no cookies: the person's Onshape session never leaves their tabs.

**Works in:** host code.

**Errors:** each is a `CadflowError` with this `code`.

- `not-allowed`: Your manifest does not name the address's host, or the address is not http or https.
- `invalid-args`: The address cannot be read.
- `too-large`: The answer is larger than 50 MB.
- `failed`: The request could not be sent, or got no answer within a minute.
- `not-available`: Page code called it: page code uses the web's own `fetch`, for the sites your manifest names.

**Example:**

```ts
const answer = await cadflow.net.fetch('https://example.com/');
cadflow.log(`example.com answered ${answer.status} with ${answer.text.length} characters.`);
const picture = await cadflow.net.fetch('https://example.com/bolt.png', { as: 'base64' });
cadflow.log(`The picture is ${picture.data.length} characters of base64.`);
```

## `cadflow.programs.run`

```ts
run(name: string, args?: string[], options?: { input?: string }): Promise<ProgramAnswer>;
```

Runs a program on the person's computer by its name, as their command line finds it, with the arguments as given and no shell, and answers once it ends. It runs in your data folder, or the person's home folder. A program that runs for ten minutes is stopped.

**Works in:** host code.

**Errors:** each is a `CadflowError` with this `code`.

- `not-allowed`: Your manifest does not name the program.
- `program-not-found`: The program is not installed, or not in a folder the PATH names.
- `invalid-args`: The arguments are not a list of texts.
- `failed`: The program could not start.
- `not-available`: Page code called it: programs exist only in host code.

**Example:**

```ts
const git = await cadflow.programs.run('git', ['--version']);
cadflow.log(git.code === 0 ? git.stdout.trim() : `git failed: ${git.stderr}`);
```

## `cadflow.clipboard.writeText`

```ts
writeText(text: string): Promise<void>;
```

Puts text on the system's clipboard in place of what was there, as the person's own copy does, so they can paste it in any program.

**Works in:** any Onshape document.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: `text` is not text, or is longer than a million characters.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
const info = await cadflow.document.info();
await cadflow.clipboard.writeText(JSON.stringify(info, null, 2));
cadflow.log('Copied the document info.');
```

## `cadflow.notify`

```ts
notify(text: string, options?: NoticeOptions): void;
```

Shows the person a short notice in cadflow's shell, after your package's name. Text past 300 characters is cut. With `system`, it also reaches the person while cadflow is not in front, as the computer's own notification; with `sound`, a sound from your folder plays with it. Your own tab shows only the text, in cadflow's shell.

**Works in:** any Onshape document, host code, your package's own tab.

**Errors:** each is a `CadflowError` with this `code`.

- `invalid-args`: The options are not `system` and `sound` as `NoticeOptions` says.
- `off`: Your package was turned off or stopped while its code still ran.

**Example:**

```ts
cadflow.notify('Acme is ready.');
cadflow.notify('Time for a break.', { system: true, sound: 'sounds/chime.wav' });
```

## `cadflow.log`

```ts
log(...parts: unknown[]): void;
```

Writes a line to cadflow's log under your package's id, with the parts joined by spaces. The person never sees it. A developer reads it through outside control, with `cadflow logs`.

**Works in:** any Onshape document, host code, your package's own tab.

**Errors:** none.

**Example:**

```ts
cadflow.log('acme counted', 12, 'features');
```
