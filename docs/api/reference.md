<!-- Made by `npm run docs` from the doc comments in packages/api/cadflow.d.ts, the manifest schema in packages/contracts/src/package.ts and the operations in packages/contracts. Edit those, never this file. -->

# cadflow api reference

Everything a package and an outside program can use, for this version of cadflow. The guides beside this file show how the pieces fit.

## Page code

What a package's code gets as the global `cadflow`. Page code runs in every Onshape document tab while its package is on, each package apart from Onshape's code and every other package's. Host code runs in the package's host, a process of its own, with files, the network and programs as far as its manifest asks. Each reaches cadflow only through this object, and a function that does not work where it is called throws `not-available`. A package's own tab, which its manifest's `tabs` declares, gets only `settings.get`, `functions.call`, `commands.run` for its own commands, `notify` and `log`.

An example that is a whole `cadflow.commands.handle(...)` call goes straight into page code. An example with `await` outside a handler goes inside one, such as `cadflow.commands.handle('acme.count', async () => { ... })`, because page code is a script and `await` cannot stand at its top level.

### cadflow.commands.handle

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

### cadflow.commands.run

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

### cadflow.settings.get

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

### cadflow.settings.set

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

### cadflow.secrets.get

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

### cadflow.secrets.set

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

### cadflow.tabs.open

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

### cadflow.events.on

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

### cadflow.events.emit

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

### cadflow.functions.handle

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

### cadflow.functions.call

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

### cadflow.document.name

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

### cadflow.document.tabs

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

### cadflow.document.workspaces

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

### cadflow.document.units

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

### cadflow.document.setUnits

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

### cadflow.document.switchWorkspace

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

### cadflow.document.addVariableStudio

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

### cadflow.document.featureStudios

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

### cadflow.document.import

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

### cadflow.documents.find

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

### cadflow.documents.versions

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

### cadflow.documents.contents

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

### cadflow.partStudio.feature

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

### cadflow.partStudio.sketch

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

### cadflow.partStudio.parts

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

### cadflow.partStudio.geometry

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

### cadflow.partStudio.partGeometry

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

### cadflow.partStudio.alongLine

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

### cadflow.partStudio.folders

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

### cadflow.partStudio.variables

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

### cadflow.partStudio.configuration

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

### cadflow.partStudio.featureTypes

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

### cadflow.partStudio.measure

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

### cadflow.partStudio.massProperties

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

### cadflow.partStudio.change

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

### cadflow.partStudio.export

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

### cadflow.assembly.tree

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

### cadflow.assembly.configuration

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

### cadflow.assembly.mate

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

### cadflow.assembly.connector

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

### cadflow.assembly.mateValues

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

### cadflow.assembly.billOfMaterials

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

### cadflow.assembly.setPartNumber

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

### cadflow.assembly.measure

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

### cadflow.assembly.geometry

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

### cadflow.assembly.partGeometry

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

### cadflow.assembly.alongLine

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

### cadflow.assembly.massProperties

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

### cadflow.assembly.change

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

### cadflow.assembly.export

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

### cadflow.variableStudio.variables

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

### cadflow.variableStudio.setVariable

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

### cadflow.variableStudio.addVariable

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

### cadflow.variableStudio.deleteVariable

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

### cadflow.view.turnTo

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

### cadflow.view.fit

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

### cadflow.view.camera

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

### cadflow.view.setCamera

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

### cadflow.view.namedViews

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

### cadflow.view.showNamedView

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

### cadflow.view.renderMode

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

### cadflow.view.setRenderMode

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

### cadflow.view.section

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

### cadflow.view.setSection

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

### cadflow.view.graphics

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

### cadflow.view.setGraphics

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

### cadflow.view.setPartLook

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

### cadflow.view.highlight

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

### cadflow.view.isolate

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

### cadflow.view.picture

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

### cadflow.view.addShapes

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

### cadflow.view.updateShapes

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

### cadflow.view.moveShapes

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

### cadflow.view.removeShapes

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

### cadflow.selection.items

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

### cadflow.selection.pointer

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

### cadflow.selection.set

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

### cadflow.drawing.selection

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

### cadflow.drawing.entities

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

### cadflow.onshape.commands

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

### cadflow.onshape.run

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

### cadflow.onshape.closeDialog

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

### cadflow.onshape.undo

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

### cadflow.onshape.redo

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

### cadflow.screen.show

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

### cadflow.screen.panel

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

### cadflow.screen.progress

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

### cadflow.screen.ask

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

### cadflow.screen.pick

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

### cadflow.screen.takeInput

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

### cadflow.screen.topRow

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

### cadflow.screen.toolbar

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

### cadflow.screen.menu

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

### cadflow.screen.css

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

### cadflow.screen.dialogRow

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

### cadflow.files.dataFolder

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

### cadflow.files.pick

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

### cadflow.files.read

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

### cadflow.files.write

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

### cadflow.files.list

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

### cadflow.files.remove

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

### cadflow.net.fetch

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

### cadflow.programs.run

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

### cadflow.clipboard.writeText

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

### cadflow.notify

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

### cadflow.log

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

## Types

The types the functions take and answer. Page code seldom names them: TypeScript works them out from the functions of `cadflow`.

### Place

A place a function or command works in. `onshape` is any Onshape document. `partStudio`, `assembly`, `variableStudio` and `drawing` are the kind of tab the document shows. `app` is your host code, which runs in your package's host with or without a document open: a command in the app place runs there. `tab` is a page of your package's own tab, which the manifest's `tabs` declares; a command never runs there, so a manifest does not name it.

```ts
export type Place = 'app' | 'onshape' | 'partStudio' | 'assembly' | 'variableStudio' | 'drawing' | 'tab';
```

### SettingValue

A setting's value: `true` or `false` for an on/off setting, a number for a number, a list of texts for several choices and a list, and text for the rest.

```ts
export type SettingValue = boolean | string | number | string[];
```

### Json

A value that travels as JSON, as a command's arguments and answer do.

```ts
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
```

### CommandSource

Who asked for a command: a key, cadflow's shell (the palette, or one of its buttons), or an outside program.

```ts
export type CommandSource = 'key' | 'shell' | 'outside';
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

### RenderMode

How Onshape draws the model, as its view menu's render modes do. `wireframe` draws every edge and no faces; Onshape's menu does not offer it, but its renderer has it.

```ts
export type RenderMode = 'shaded' | 'shadedWithoutEdges' | 'shadedWithHiddenEdges' | 'hiddenEdgesRemoved' | 'hiddenEdgesVisible' | 'wireframe' | 'translucent';
```

### Camera

Where the 3D view looks from, in the model's coordinates, in millimetres.

| Field | Type | Meaning |
|---|---|---|
| `eye` | `Point` | The point it looks from. |
| `direction` | `[number, number, number]` | The direction it looks in. |
| `up` | `[number, number, number]` | The direction that is up on screen. |
| `perspective` | `boolean` | Whether the view is in perspective. |
| `height` | `number \| null` | How much of the model it shows top to bottom, or null in perspective, which shows more the further away. |

### PictureOptions

What `view.picture` draws. Left out, the picture is the view as the person sees it.

| Field | Type | Meaning |
|---|---|---|
| `camera` | `{ eye?: Point; direction: [number, number, number]; up: [number, number, number]; height?: number }` | Where the picture looks from, as `view.setCamera` takes a camera. Without `eye`, the picture looks along `direction` from wherever it shows what it shows, as `fit` does. Left out, the view's own camera. |
| `items` | `ViewItem[]` | The only parts, in a Part Studio, or instances, in an Assembly, the picture shows, as `view.highlight` takes items. A face or edge of an instance shows the whole instance. Left out, everything the view shows. |
| `fit` | `boolean` | Moves the camera, keeping its direction and up, to show what the picture shows, as Onshape's Fit does. |

### Picture

A picture of the 3D view.

| Field | Type | Meaning |
|---|---|---|
| `format` | `'png'` | The file type of `data`. |
| `data` | `string` | The picture as a PNG file, in base64. Where nothing is drawn it is see-through. |
| `width` | `number` | Its width in pixels, the view's own. |
| `height` | `number` | Its height in pixels, the view's own. |

### SectionPlane

A plane that cuts the 3D view, as Onshape's section view does, keeping what is on the side its normal points away from.

| Field | Type | Meaning |
|---|---|---|
| `point` | `Point` | A point on the plane, in millimetres. |
| `normal` | `[number, number, number]` | The direction square to the plane. |

### Graphics

The values of Onshape's Graphics preferences, as its dialog shows them.

| Field | Type | Meaning |
|---|---|---|
| `ambientOcclusion` | `number` | How strong the shading in corners is, from 0 to 100 percent. |
| `shininess` | `number` | How shiny shaded faces are, from 1 to 100 percent. |
| `specular` | `string` | The colour of the light's shine, as `#rrggbb`. |
| `fieldOfView` | `number` | How wide a perspective view sees, from 1 to 90 degrees. |
| `lineWidth` | `number` | How wide edges are drawn, from 0.1 to 3 pixels. |

### PartLook

How a part looks in the 3D view. What is left out stays as Onshape draws it.

| Field | Type | Meaning |
|---|---|---|
| `color` | `string` | Its colour, as `#rrggbb`. |
| `opacity` | `number` | How opaque it is, from 0, clear, to 1. |
| `hidden` | `boolean` | Whether it is hidden. |

### CadflowError

The error every `cadflow` function throws. `code` says what went wrong, as listed with each function, and `message` says it in words a person can read.

| Field | Type | Meaning |
|---|---|---|
| `code` | `string` | Such as `wrong-place` or `not-available`. |

### PickedFile

A file the person picked in a dialog, as `files.pick` answers it. Give it to `files.read` or `files.write` in place of a path. It reaches only that file, and only until your host stops.

| Field | Type | Meaning |
|---|---|---|
| `picked` | `number` | cadflow's number for it, in your host. |
| `name` | `string` | The file's name, without its folder, such as `parts.csv`. |

### FilePickOptions

What `files.pick` asks for.

| Field | Type | Meaning |
|---|---|---|
| `save` | `boolean` | Ask where to save a file, which you may then write and read, in place of which file to open, which you may only read. |
| `title` | `string` | The dialog's title, after your package's name. |
| `filters` | `{ name: string; extensions: string[] }[]` | The kinds of file it offers, such as `{ name: 'Lists', extensions: ['csv'] }`; `*` is any. |

### FileEntry

A file or folder inside a folder, as `files.list` answers it.

| Field | Type | Meaning |
|---|---|---|
| `name` | `string` | Its name, such as `parts.csv`. |
| `folder` | `boolean` | Whether it is a folder. |

### FetchAnswer

What a request answered, as `net.fetch` gives it.

| Field | Type | Meaning |
|---|---|---|
| `status` | `number` | The status, such as 200. |
| `ok` | `boolean` | Whether the status is from 200 to 299. |
| `headers` | `{ [name: string]: string }` | The headers, by lowercase name. |
| `text` | `string` | The body, read as UTF-8 text. |

### FetchBytes

What a request answered when you asked for `as: 'base64'`.

| Field | Type | Meaning |
|---|---|---|
| `status` | `number` | The status, such as 200. |
| `ok` | `boolean` | Whether the status is from 200 to 299. |
| `headers` | `{ [name: string]: string }` | The headers, by lowercase name. |
| `data` | `string` | The body's bytes, as base64. Page code can show a picture as `data:image/png;base64,` and this; `new TextDecoder().decode(Uint8Array.fromBase64(data))` reads text from it. |

### FetchOptions

What a request sends, beside its address.

| Field | Type | Meaning |
|---|---|---|
| `method` | `string` | Such as `POST`. Without it, `GET`. |
| `headers` | `{ [name: string]: string }` | The headers to send, by name. |
| `body` | `string` | The body, as text, or as base64 with `as: 'base64'`. Send JSON with `JSON.stringify`. |
| `as` | `'text' \| 'base64'` | `text`, the default, or `base64` for bytes such as a picture or an STL file: `body` is then base64, and the answer comes as base64 in `data`. |

### ProgramAnswer

What a program did, as `programs.run` answers it.

| Field | Type | Meaning |
|---|---|---|
| `code` | `number \| null` | Its exit code, or null when it was stopped. |
| `stdout` | `string` | What it wrote to its output, read as UTF-8 text. |
| `stderr` | `string` | What it wrote to its error output. |

### DocumentInfo

The document open in the tab, and the tab of it on screen.

| Field | Type | Meaning |
|---|---|---|
| `documentId` | `string` | The document's id, as in its address after `/documents/`. |
| `workspaceId` | `string` | The workspace's id, as in the address after `/w/`. |
| `elementId` | `string` | The id of the tab of the document on screen, as in the address after `/e/`. |
| `elementName` | `string` | The name of that tab, such as `Part Studio 1`. |
| `place` | `Exclude<Place, 'tab'>` | The kind of tab on screen. |
| `canEdit` | `boolean` | Whether the person can change this document. |

### DocumentTab

A tab of the open workspace.

| Field | Type | Meaning |
|---|---|---|
| `elementId` | `string` | Its id, as in the address after `/e/`. |
| `name` | `string` | Its name, such as `Part Studio 1`. |
| `type` | `'partStudio' \| 'assembly' \| 'drawing' \| 'variableStudio' \| 'featureStudio' \| 'other'` | What kind of tab it is. `other` is an imported file or another app's tab. |

### DocumentWorkspace

A workspace of the open document, as Onshape's Versions and history panel lists it.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id, as in the address after `/w/`. |
| `name` | `string` | Its name, such as `Main`. |

### PartSource

Where an instance or a row of a Bill of Materials comes from: Onshape's ids, and the tab's name when the tab is in this workspace. A part's id is unique only within its tab, so two sources are of the same part only when all their ids match, though maybe in different configurations: `assembly.configuration` reads an instance's. These are read in a workspace; in a version of the document, Onshape may name the version in a row's source and not in an instance's.

| Field | Type | Meaning |
|---|---|---|
| `documentId` | `string` | The document's id, or `''` when Onshape's address for the part is of a shape cadflow does not read. |
| `versionId` | `string` | The version's id, or `''` when it follows a tab of a workspace or is at a point in a workspace's history, or the address is not read. |
| `elementId` | `string` | The tab's id. |
| `tab` | `string \| null` | The tab's name, such as `Part Studio 1`, when it is a tab of this workspace. It is null for a version, a point in history, another workspace or another document, and for a tab this workspace no longer has. `documents.contents` names a version's tabs. |
| `partId` | `string` | The part's id, or `''` for an Assembly. |

### Units

The units a workspace shows and takes values in, by the names Onshape gives them, as its Workspace units dialog sets them.

| Field | Type | Meaning |
|---|---|---|
| `length` | `'millimeter' \| 'centimeter' \| 'meter' \| 'inch' \| 'foot' \| 'yard'` | The unit of length. |
| `angle` | `'degree' \| 'radian'` | The unit of angle. |
| `mass` | `'kilogram' \| 'gram' \| 'pound' \| 'ounce'` | The unit of mass. |

### Feature

One feature in a Part Studio's feature list.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | The feature's id, which stays the same when it is renamed. |
| `name` | `string` | The name shown in the feature list, such as `Extrude 1`. |
| `type` | `string` | The kind of feature, such as `extrude` or `newSketch`. |
| `state` | `FeatureState` | Whether it built, built with a warning, failed or is suppressed. |

### FeatureDetails

A feature with its parameters, as `partStudio.feature` reads it. Each parameter holds the value a change would set it to, so a value read can be given back to `partStudio.change`.

| Field | Type | Meaning |
|---|---|---|
| `from` | `string \| null` | For a custom feature, the Feature Studio it is from, as `partStudio.featureTypes` gives it. `null` for one of Onshape's own. |
| `parameters` | `Parameters` | Its parameters, by id. A quantity is its expression as it was typed, such as `'25 mm'` or `'#depth * 2'`. Geometry is Onshape's ids for it, or `sketchRegions` for every region of a sketch. A parameter cadflow cannot read so that setting it back keeps it, such as a reference to another document or a list whose items' selections Onshape does not give, is left out. |

### Geometry

Geometry a change points at: one of the default planes, an item by Onshape's id for it (the ids `selection.changed` gives, such as `JHK` for a face), or every region of a sketch, named as `Change` names a feature.

```ts
export type Geometry = { plane: 'top' | 'front' | 'right' } | { id: string } | { sketchRegions: string };
```

### FeatureReference

A feature in a feature list, such as the features a pattern copies, named as `Change` names a feature.

```ts
export type FeatureReference = { feature: string };
```

### ParameterValue

A feature parameter's value, by the kind `partStudio.featureTypes` gives the parameter: - `boolean`: `true` or `false`. - `choice`: the option's id, such as `'THROUGH_ALL'`, or the name its dialog shows, such as `'Through all'`. - `text`, and `quantity`: an expression with its unit, such as `'25 mm'`, `'30 deg'` or `'#depth * 2'`. - `geometry`: a list of geometry. - `features`: a list of features, such as `[{ feature: 'F1' }]`. - `lookup`: the choices of a lookup table by name, as its dialog's dropdowns set them, such as a hole's `{ holeType: 'Tapped', size: '#8' }`. Choices left out keep what the parameter holds. - `list`: the items of an array, each with its own parameters, such as a fillet's points on edges `[{ edge: [{ id: 'JHl' }], pointOnEdgeRadius: '2 mm' }]`. Each item's parameters left out keep their defaults; an empty list has no items. - `partStudio`: the configuration a reference to another Part Studio, such as a Derived feature's, takes its parts in: a `ConfigurationValue` for each input of that Part Studio, by its id or name, such as `{ Size: 'Large', Length: '12.5 in' }`. cadflow reads that Part Studio's inputs to check each value before anything is sent; one it cannot read takes its inputs by id, and so does a feature an earlier change in the same part of a step adds, which is not there yet. Inputs left out keep their values. An input passed through from this Part Studio's configuration takes the value and follows it no more. cadflow sets only a reference that points at a Part Studio already, as Onshape's dialog makes one.

```ts
export type ParameterValue = ItemValue | { [id: string]: ItemValue }[];
```

### ItemValue

A value an array's item holds in one of its parameters: any value but another list of items.

```ts
export type ItemValue = boolean | string | (Geometry | FeatureReference)[] | { [choice: string]: ConfigurationValue };
```

### ConfigurationValue

The value a configuration input is set to, by the input's type: - `list`: an option, by its id or its name. - `checkbox`: `true` or `false`. - `length` and `angle`: an expression with its units, such as `'12.5 in'` or `'30 deg'`, or a number in the input's own units. - `integer` and `real`: a number, or an expression with no units. - `text`: its text.

```ts
export type ConfigurationValue = string | number | boolean;
```

### FeatureTypeParameter

A parameter of a kind of feature, as `partStudio.featureTypes` lists it.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | The id a change sets it by. |
| `name` | `string` | The name Onshape's dialog shows. |
| `kind` | `'boolean' \| 'choice' \| 'quantity' \| 'text' \| 'geometry' \| 'features' \| 'lookup' \| 'list' \| 'partStudio' \| 'other'` | The kind of value it takes. cadflow cannot set an `other` one. |
| `options` | `{ id: string; name: string }[]` | A choice's options, by the id that sets it and the name Onshape shows. |
| `items` | `FeatureTypeParameter[]` | A list's parameters, which each of its items has. |

### FeatureType

A kind of feature a Part Studio offers, as its toolbar and dialogs know it.

| Field | Type | Meaning |
|---|---|---|
| `type` | `string` | The type a change adds it by, such as `extrude`. |
| `name` | `string` | The name Onshape shows, such as `Extrude`. |
| `from` | `string \| null` | For a custom feature, where it is from, as Onshape's toolbar names it: the document, version and Feature Studio of one from another document, such as `FRC tools / V17 / Belt`, or the Feature Studio's own name, such as `Feature Studio 1`, in this document. `null` for one of Onshape's own. |
| `parameters` | `FeatureTypeParameter[]` | Its parameters, in the order of its dialog. |

### Parameters

A feature's parameters, by the ids Onshape's FeatureScript gives them, such as `depth` for an extrude.

```ts
export type Parameters = { [id: string]: ParameterValue };
```

### NewFeature

A feature to add at the end of the feature list, before the rollback bar. `type` is Onshape's name for the kind of feature, such as `extrude`, `revolve`, `fillet` or `cPlane`, or a custom feature's type that `partStudio.featureTypes` lists. Parameters left out are what Onshape's own dialog fills in, which can depend on the model: an extrude over a part adds to it unless its `operationType` is `'NEW'`. Give a `ref` to point at the feature from a later change in the same step.

| Field | Type | Meaning |
|---|---|---|
| `type` | `string` | The kind of feature, such as `extrude`, or a custom feature's, such as `hexShaft`. |
| `from` | `string \| null` | For a custom feature, the Feature Studio it is from, as `partStudio.featureTypes` gives it. Needed only when the Part Studio knows the type from more than one. `null` is one of Onshape's own. |
| `name` | `string` | The name in the feature list. Left out, Onshape numbers it, such as `Extrude 2`. |
| `ref` | `string` | A name later changes in the same step use for this feature, and the answer's `refs` key. |
| `parameters` | `Parameters` | The parameters to set. |

### VariableType

What a variable holds: a length, an angle, a plain number, or any value FeatureScript allows.

```ts
export type VariableType = 'length' | 'angle' | 'number' | 'any';
```

### NewVariable

A variable to add with a Variable feature at the end of the feature list, as Onshape's Variable tool adds one. A feature uses it only if the Variable feature comes before it: put it first with `{ move: ref, after: null }` in the same step.

| Field | Type | Meaning |
|---|---|---|
| `name` | `string` | Its name, without the `#`, such as `width`. Features use it as `#width`. |
| `expression` | `string` | Its expression, such as `'40 mm'` or `'#width / 2'`. |
| `type` | `VariableType` | What it holds. Left out, a length, as Onshape's Variable tool starts with. |
| `ref` | `string` | A name later changes in the same step use for its Variable feature, and the answer's `refs` key. |

### Variable

A variable set with an expression: by a Variable feature in a Part Studio, or in a Variable Studio's table.

| Field | Type | Meaning |
|---|---|---|
| `name` | `string` | Its name, without the `#`. |
| `type` | `VariableType` | What it holds. |
| `expression` | `string` | Its expression, as Onshape keeps it, such as `'40 mm'`. |
| `description` | `string` | Its description, or `''`. |
| `feature` | `string` | In a Part Studio, the id of the Variable feature that sets it. A Variable Studio's variable has none. |

### ConfigurationInput

A configuration input of a Part Studio, as its configuration panel lists it: a list, a checkbox, a number or text, with its default as `Configuration` gives values.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id, which configurations name it by. |
| `name` | `string` | The name shown in the configuration panel, such as `Size`. |
| `type` | `'list' \| 'checkbox' \| 'text' \| 'integer' \| 'real' \| 'length' \| 'angle'` | What kind of input it is, in the words a new input takes: a number is an `integer`, a `real` number, a `length` or an `angle`. |
| `options` | `{ id: string; name: string }[]` | A list's options, by the id that sets it and the name shown. |
| `units` | `Units['length'] \| Units['angle'] \| ''` | A number's units, as Onshape names them, such as `inch`, or `''` for an integer or a real number. |
| `min` | `number` | The smallest value a number takes, in its units. |
| `max` | `number` | The largest value a number takes, in its units. |
| `default` | `string \| boolean` | Its default: a list's option id, a checkbox's `true` or `false`, a number's expression or a text's text. |

### Configuration

A configuration: the inputs, and the value each is set to, by the input's id: a list's option id, a checkbox's `true` or `false`, a number's expression such as `'4 in'`, and a text's text.

| Field | Type | Meaning |
|---|---|---|
| `inputs` | `ConfigurationInput[]` | The inputs, in the order of the configuration panel. |
| `values` | `{ [input: string]: string \| boolean }` | The value each input is set to, by the input's id. |

### SketchEntity

An entity of a new sketch. Positions are millimetres in the sketch's own plane.

Lines, circles, rectangles, arcs, points and ellipses have an `id` that constraints use, and their points are named after it: `<id>.start` and `<id>.end` for a line or an arc, `<id>.center` for a circle, an arc or an ellipse. A rectangle is four lines, `<id>.bottom`, `<id>.right`, `<id>.top` and `<id>.left`, joined at the corners, two level and two upright.

- An arc is centred on `center` and runs from `from` round to the direction of `to`, counter-clockwise unless `clockwise`. Its radius is the distance from `center` to `from` unless `radius` gives another. - An ellipse's `radius` is its larger one. `angle` turns that axis from the sketch's x, in degrees counter-clockwise.

Splines, slots and text are drawn by Onshape's own sketch tools, which add the constraints they add when you draw them, and name what they draw themselves, so these take no `id`. `partStudio.sketch` reads the names Onshape gave them.

- A spline runs through its points, at least 2, with the end slopes Onshape's spline tool gives it. A closed one goes through at least 3. - A slot of `width` goes round a line or arc of the same sketch, named by its id. The path is often a construction line. - Text starts `at` its lower left corner and is `height` tall, as wide as its letters make it, in a font Onshape offers, such as `OpenSans-Regular.ttf`, the one it uses unless you give another. A font Onshape does not offer is refused, and the message lists the ones it does.

```ts
export type SketchEntity = | { line: string; from: [number, number]; to: [number, number]; construction?: boolean } | { circle: string; center: [number, number]; radius: number; construction?: boolean } | { rectangle: string; from: [number, number]; to: [number, number] } | { arc: string; center: [number, number]; from: [number, number]; to: [number, number]; radius?: number; clockwise?: boolean; construction?: boolean } | { point: string; at: [number, number]; construction?: boolean } | { ellipse: string; center: [number, number]; radius: number; minorRadius: number; angle?: number; construction?: boolean } | { spline: [number, number][]; closed?: boolean; construction?: boolean } | { slot: string; width: number; construction?: boolean } | { text: string; at: [number, number]; height: number; font?: string; construction?: boolean };
```

### SketchConstraint

A constraint or dimension in a sketch, naming the entities or points it holds. A dimension's `value` is an expression with its unit, such as `'40 mm'`. `distance` measures between two points or entities, at the shortest, or only across (`horizontal`) or up (`vertical`).

```ts
export type SketchConstraint = { coincident: [string, string] } | { parallel: [string, string] } | { perpendicular: [string, string] } | { equal: [string, string] } | { concentric: [string, string] } | { tangent: [string, string] } | { horizontal: string } | { vertical: string } | { fix: string } | { length: string; value: string } | { radius: string; value: string } | { diameter: string; value: string } | { distance: [string, string]; value: string; direction?: 'minimum' | 'horizontal' | 'vertical' };
```

### SketchEntityRead

An entity of a sketch, as `partStudio.sketch` reads it, where Onshape solved it to. Positions are millimetres in the sketch's own plane, as the 3D view draws them, to a ten-thousandth of a millimetre. A line and a circle read as a new sketch takes them. An arc runs from `from` to `to`, counter-clockwise unless `clockwise`. A point is a point of its own, not an end of a curve. Ellipses, splines, conics, text and images are `other`, with their kind and no positions.

```ts
export type SketchEntityRead = | { line: string; from: [number, number]; to: [number, number]; construction: boolean } | { circle: string; center: [number, number]; radius: number; construction: boolean } | { arc: string; center: [number, number]; radius: number; from: [number, number]; to: [number, number]; clockwise: boolean; construction: boolean } | { point: string; at: [number, number] } | { other: string; kind: 'ellipse' | 'spline' | 'conic' | 'text' | 'image' | 'curve'; construction: boolean };
```

### SketchConstraintRead

A constraint or dimension of a sketch, as `partStudio.sketch` reads it. A dimension has a `value`.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id in the sketch. |
| `type` | `string` | Onshape's kind of constraint, such as `coincident`, `tangent`, `distance`, `angle` or `diameter`. One cadflow does not know is `other`. |
| `holds` | `string[]` | The entities and points of the sketch it holds, such as `line1` or `line1.start`. |
| `external` | `string[]` | Onshape's ids for what it holds outside the sketch, such as an edge of a part. |
| `value` | `string` | A dimension's expression, as it was typed, such as `'40 mm'` or `'#width'`. |
| `direction` | `string` | Which way a distance measures: `minimum`, `horizontal` or `vertical`. |

### SketchRead

A sketch, as `partStudio.sketch` reads it.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | The sketch's feature id. |
| `name` | `string` | Its name in the feature list. |
| `plane` | `{ origin: [number, number, number]; x: [number, number, number]; y: [number, number, number] }` | Its plane in the model: where its origin is, in millimetres, and which way its x and y point. A point `[a, b]` of the sketch is at `origin + a * x + b * y`. |
| `entities` | `SketchEntityRead[]` | Its entities, in the order Onshape keeps them. |
| `constraints` | `SketchConstraintRead[]` | Its constraints and dimensions, in the order Onshape keeps them. |

### NewSketch

A sketch to add at the end of the feature list. It goes `on` a default plane or a planar face. On a face, the sketch's origin is where the model's origin falls on the face's plane, and its axes are Onshape's choice for that plane.

| Field | Type | Meaning |
|---|---|---|
| `on` | `Geometry` | The plane or planar face it is drawn on. |
| `name` | `string` | The name in the feature list. Left out, Onshape numbers it, such as `Sketch 2`. |
| `ref` | `string` | A name later changes in the same step use for this sketch, and the answer's `refs` key. |
| `entities` | `SketchEntity[]` | What it draws. |
| `constraints` | `SketchConstraint[]` | Its constraints and dimensions. |

### Material

A part's material, as Onshape's material dialog sets one:

- `{ name }` picks a material from Onshape's Material Library by the name the dialog shows, such as `'Aluminum - 6061'`. - `{ name, library }` picks one from another material library your account has, by the library's name. - `{ name, density }` makes one of your own, in kilograms per cubic metre, as the dialog's Custom tab does. - `{ from }` copies another part's material, by that part's id.

A library material comes from the library's latest version, with every property it defines.

```ts
export type Material = { name: string } | { name: string; library: string } | { name: string; density: number } | { from: string };
```

### PartChange

A part's properties to set. Each one given is one entry in Onshape's undo list, and the step's one undo takes them all back. A property left out stays as it is.

| Field | Type | Meaning |
|---|---|---|
| `part` | `string` | The part's id, as `partStudio.parts` gives it. |
| `name` | `string` | Its name in the parts list, without spaces around it, as Onshape keeps it. |
| `material` | `Material` | Its material. |
| `color` | `string` | Its colour, as `#rrggbb`. |
| `opacity` | `number` | How opaque it is, from 0, clear, to 1. |
| `hidden` | `boolean` | Whether it is hidden, as the parts list's own Hide and Show set it: saved in the workspace and seen by everyone in it. To hide a part from this view alone, use `view.setPartLook`. |

### NewFolder

A folder in the feature list, around features that sit together in it, and folders in it. Give a `ref` to point at the folder from a later change in the same step.

| Field | Type | Meaning |
|---|---|---|
| `name` | `string` | The folder's name. |
| `holds` | `string[]` | The features and folders it holds. They must sit together in the feature list. |
| `ref` | `string` | A name later changes in the same step use for this folder, and the answer's `refs` key. |

### Change

One change to the Part Studio. A feature, folder, part, configuration input or option is named by name, id or ref: the `ref` an earlier change in the same step gave it, Onshape's id for it, as `partStudio.features`, `partStudio.parts` and `partStudio.configuration` give it, or the name Onshape shows, when exactly one has it. Names are read when the step starts, so something an earlier change in the step made or renamed is named by its ref or id. A name none or several have throws `not-found`, which lists the names there are or the ids of the several.

- `move` puts a feature after another feature or a whole folder, or first with `after: null`, or last `into` a folder. After a feature in a folder is in that folder. - `rename` renames a feature or a folder. - `part` sets a part's name, material, colour, opacity and whether it is hidden. - `folder` makes a folder, and `unpack` takes a folder away, leaving what it held where it was. - `insert` adds a part from another Part Studio of this document, or from a tab in a version of another document, by the ids in its address, as a Derived feature, the way Onshape's Insert dialog does. `name` renames the feature. A part from a configured Part Studio is inserted in the `configuration` asked for, as an Assembly's `insert` is.

A Part Studio's configuration: `addInput` adds an input, as `NewInput` says; `addOption` adds an option to a list input; `renameInput` and `deleteInput` rename and delete one; `configuration` shows the Part Studio with each input named set to a `ConfigurationValue`. Onshape makes an option's id from its name, such as `Extra_large`. An input or option an earlier change in the step adds or renames is named by its new name too, as an option has no ref.

`passThrough` makes a feature's reference to another Part Studio, such as a Derived feature's, follow an input of this Part Studio's configuration: the input of the same name in the Part Studio it points at takes this input's value, as Onshape's Input propagation dialog sets it. Onshape matches two lists only when every option of this one is an option of that one, and says why when it cannot. Setting the reference's value with `edit` makes it follow no more. Onshape matches nothing for a reference `insert` made, which it builds whole rather than as its dialog does, so `passThrough` takes a reference made in Onshape's dialog.

A tab of this document is named by the name it shows or its id. `useVariableStudio` makes the Part Studio use every variable of a Variable Studio, as the variable table's Insert Variable Studio does. Two Variable Studios with the same name are refused: the Part Studio tells them apart only by name.

A variable is named without its `#`. `addVariable` adds a Variable feature; `setVariable` sets the expression and `deleteVariable` deletes the Variable feature that sets it, as the Part Studio is when the change is sent. A name that no Variable feature, or more than one, sets is refused: set one of several with `edit` and its feature's id.

```ts
export type Change = | { add: NewFeature } | { sketch: NewSketch } | { edit: string; parameters: Parameters } | { rename: string; name: string } | { move: string; after: string | null } | { move: string; into: string } | { suppress: string } | { unsuppress: string } | { delete: string } | PartChange | { folder: NewFolder } | { unpack: string } | { addVariable: NewVariable } | { setVariable: string; expression: string } | { deleteVariable: string } | { addInput: NewInput } | { addOption: string; name: string } | { renameInput: string; name: string } | { deleteInput: string } | { configuration: { [input: string]: ConfigurationValue } } | { passThrough: string; to: string } | { useVariableStudio: string } | { insert: { from: string | OtherDocumentTab; part: string; configuration?: { [input: string]: ConfigurationValue }; name?: string; ref?: string } };
```

### NewInput

A configuration input to add, by its name, with a `ref` a later change can name it by: - a list, with its `options` by name, the first its default; - a `checkbox`, with its `default`, `false` if left out; - `text`, with its `default`, empty if left out; - a `length` or `angle`, with its `default`, `min` and `max` in its `units`, millimetres or degrees if left out; - an `integer` or a `real` number, with its `default`, `min` and `max`.

An input that is not a list takes its id from its name, as Onshape's dialog does, such as `Shaft_length`.

```ts
export type NewInput = { name: string; ref?: string } & ( | { options: string[] } | { type: 'checkbox'; default?: boolean } | { type: 'text'; default?: string } | { type: 'length'; default: number; min: number; max: number; units?: Units['length'] } | { type: 'angle'; default: number; min: number; max: number; units?: Units['angle'] } | { type: 'integer' | 'real'; default: number; min: number; max: number } );
```

### Part

A part in the Part Studio on screen.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id, which stays the same when it is renamed. |
| `name` | `string` | The name shown in the parts list, such as `Part 1`. |
| `material` | `{ name: string; library: string \| null; density: number \| null } \| null` | Its material, or null when it has none. `library` is the library it came from, null for one of your own, and `density` is in kilograms per cubic metre, null when Onshape keeps it in another unit. |
| `color` | `string \| null` | Its own colour, as `#rrggbb`, or null when Onshape draws it in a colour of its choosing. |
| `opacity` | `number` | How opaque it is, from 0, clear, to 1. |
| `hidden` | `boolean` | Whether it is hidden, as the parts list's Hide sets it. |

### Folder

A folder in the feature list, or in the Assembly's instance list.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id, which stays the same when it is renamed. |
| `name` | `string` | Its name. |
| `folder` | `string \| null` | The id of the folder it is in, or null at the top. |
| `holds` | `string[]` | The ids of the features, instances and folders directly in it, in order. |

### Step

What a step in parts gives its function. Each `change` sends one part of the step and answers what that part added. A ref an earlier part gave works in a later one.

| Field | Type | Meaning |
|---|---|---|
| `change` | `change(changes: C[]): Promise<ChangeResult>;` | Sends one part of the step: the changes, in order, through the `model.changing` chain as any step's are. Send the next part only once this one answered. |

### StepOptions

Where a step of `partStudio.change` or `assembly.change` goes.

| Field | Type | Meaning |
|---|---|---|
| `tab` | `string` | The tab to change, by the name it shows or its id, as in its address after `/e/`. Without it, the step goes to the tab on screen. |

### ChangeResult

What `partStudio.change` and `assembly.change` answer: what the step added.

| Field | Type | Meaning |
|---|---|---|
| `added` | `string[]` | The ids of the features, sketches and folders, or the instances, mates, mate connectors and folders, the step added, in order. |
| `refs` | `{ [ref: string]: string }` | The id of each thing the step gave a `ref`, by its ref. |

### Point

A point in a Part Studio or an Assembly, in millimetres from its origin: `[x, y, z]`.

```ts
export type Point = [number, number, number];
```

### MateType

The kinds of mate `assembly.change` makes between two connectors. Tangent and width mates take other sides: see `AssemblyChange`.

```ts
export type MateType = 'fastened' | 'revolute' | 'slider' | 'cylindrical' | 'pinSlot' | 'planar' | 'ball' | 'parallel';
```

### RelationType

The kinds of mate relation `assembly.change` makes.

```ts
export type RelationType = 'gear' | 'rackAndPinion' | 'screw' | 'linear';
```

### MateValues

Where a mate holds its instances, by the moves it allows: `x`, `y` and `z` along its own axes, in millimetres, and `angle` about its z axis, in degrees. A slider moves by z, a revolute by angle, a cylindrical by z and angle, a pin slot by x and angle, a planar by x, y and angle, and a parallel by all four. A fastened mate moves by none.

| Field | Type | Meaning |
|---|---|---|
| `x` | `number` | Along the mate's x axis, in millimetres. |
| `y` | `number` | Along the mate's y axis, in millimetres. |
| `z` | `number` | Along the mate's z axis, in millimetres. |
| `angle` | `number` | About the mate's z axis, in degrees. |

### InferredPoint

A point Onshape infers on a face, edge or vertex of an instance, as its mate and mate connector dialogs offer them. A connector there has its z along the face's normal or the edge's axis.

- `center`: the centre of a round edge, such as a hole's rim. - `centroid`: the middle of a flat face. - `point`: a vertex, or the tip of a conical face, such as where a chamfer's sides would meet. - `midpoint`: the middle of a straight edge. - `axisTop`, `axisMiddle` and `axisBottom`: the ends and middle of a round face's axis, such as a bore's. - `loopCenter`: the centre of a hole's loop of straight edges in a flat face, such as a square hole's. Give the face as `id` and one edge of the loop as `second`. A round hole's is `center` on its rim. - `virtualSharp`: on a flat face, the corner a rounded edge cut off, where the straight edges either side of it would meet. Give the face as `id` and the rounded edge as `second`.

```ts
export type InferredPoint = 'center' | 'centroid' | 'point' | 'midpoint' | 'axisTop' | 'axisMiddle' | 'axisBottom' | 'loopCenter' | 'virtualSharp';
```

### Connector

Where a mate or mate connector attaches, as Onshape's own mate dialog lets you pick it. An instance or connector is named as `AssemblyChange` names it.

- `{ origin }`: an instance's own origin. - `{ instance, id, at }`: a point Onshape infers on a face, edge or vertex of an instance, by Onshape's id of it, as `selection.changed` gives it. It follows the face or edge when the part changes, as a bolt mated to a hole's rim moves with the hole. - `{ instance, partConnector }`: a mate connector of the part's own, by the id of its feature in the part's Part Studio, which `partStudio.features()` there gives with its name. An Assembly holds a part's connectors by id only, so cadflow cannot find one by name from there. - `{ assemblyOrigin }`: the Assembly's own origin, with the connector's z along its x, y or z axis. - `{ connector }`: a mate connector made in the Assembly.

```ts
export type Connector = | { origin: string } | { instance: string; id: string; at: InferredPoint; second?: string } | { instance: string; partConnector: string } | { assemblyOrigin: 'x' | 'y' | 'z' } | { connector: string };
```

### Rotation

A turn about one of a connector's or mate's own axes, in degrees.

| Field | Type | Meaning |
|---|---|---|
| `axis` | `'x' \| 'y' \| 'z'` | The axis it turns about. |
| `angle` | `number` | How far, in degrees. |

### ConnectorSettings

How a mate connector is turned and moved from where it sits, as the settings of Onshape's mate connector dialog. A setting left out stays as it is.

| Field | Type | Meaning |
|---|---|---|
| `offset` | `Point` | Moves it along its own x, y and z, in millimetres. |
| `rotation` | `Rotation \| null` | Turns it about one of its own axes. `null` turns it back, as a read gives for one not turned. |
| `flip` | `boolean` | Turns its z axis round, as Flip primary axis does. |
| `reorient` | `'+x' \| '+y' \| '-x' \| '-y'` | Where its x axis points, as Reorient secondary axis sets it: along `+x`, `+y`, `-x` or `-y` of where it sits. |
| `align` | `{ primary?: InstanceEntity; secondary?: InstanceEntity } \| null` | Lines its z axis up with `primary` and its x axis with `secondary`, faces or edges of instances, as Realign does. In an edit, an axis left out stays as it is. `null` takes that away. |
| `between` | `InstanceEntity \| null` | Puts it halfway between where it sits and this face, as the dialog's Between entities does. `null` takes that away. |

### MateLimit

The least and most a mate may move along or about one axis, in millimetres or degrees. An end left out or `null` is no limit that way, except in an edit to a mate whose limits are already on, where an end left out stays as it is. An end given alone is checked against the one it keeps.

| Field | Type | Meaning |
|---|---|---|
| `min` | `number \| null` | The least, or `null` for none. |
| `max` | `number \| null` | The most, or `null` for none. |

### MateSettings

The settings of a mate between two connectors, as Onshape's mate dialog has them. A setting left out stays as it is. Onshape offers each only on the kinds of mate it fits, and a setting a kind does not have is refused before anything is sent:

- `offset` along x and y: fastened and slider; along z: fastened, revolute, planar and pin slot. - `rotation`: fastened, slider, revolute, planar and pin slot, but never about an axis the mate turns freely about, such as a revolute's z: Onshape leaves such a mate failing. An edit to a mate already turned so, such as one made by hand, goes through. - `limits`: `x` on a pin slot, planar or parallel; `y` on a planar or parallel; `z` on a slider, cylindrical or parallel; `angle` on a revolute, cylindrical, pin slot, planar or parallel; `cone`, the most a ball tilts, on a ball.

| Field | Type | Meaning |
|---|---|---|
| `flip` | `boolean` | Turns the first side round, as Flip primary axis does. |
| `reorient` | `'+x' \| '+y' \| '-x' \| '-y'` | Where the first side's x axis points against the second's, as Reorient secondary axis sets it. |
| `offset` | `Point` | Moves the first side from the second along the mate's own x, y and z, in millimetres. |
| `rotation` | `Rotation \| null` | Turns the first side about one of the mate's own axes. `null` turns it back, as a read gives for one not turned. |
| `limits` | `{ x?: MateLimit; y?: MateLimit; z?: MateLimit; angle?: MateLimit; cone?: number } \| null` | How far the mate may move, in millimetres and degrees. `null` takes its limits away. |

### TangentSettings

The settings of a tangent mate. A setting left out stays as it is.

| Field | Type | Meaning |
|---|---|---|
| `flip` | `boolean` | Turns which side of the face or edge the other touches, as Flip primary axis does. |
| `propagate` | `boolean` | Carries the touch on across faces tangent to the one given, as Tangent propagation does. |

### InstanceEntity

A face, edge or vertex of an instance of a part in an Assembly, with Onshape's id for it on the part. Name the instance at the top as `AssemblyChange` names it, as `{ instance, id }`, or by the ids of the instances from the top down to it, as `{ path, id }`, which reaches inside sub-assemblies; a path of one id is an instance at the top. Name it one way, not both. An `Item` that `screen.pick` or `cadflow.selection` gives in an Assembly is one as it is, since it has its `path`.

```ts
export type InstanceEntity = { instance: string; id: string } | { path: string[]; id: string } | Item;
```

### Measurement

One of Onshape's measurements of what `measure` was given, as its Measure tool lists them. A distance's `value` is in millimetres, with `from` and `to` the two points it runs between; a length, diameter or radius is in millimetres, an angle in degrees and an area in square millimetres. Which measurements come depends on what is measured: two parallel faces give their minimum, maximum and parallel distances and their areas, two faces at an angle give that angle.

```ts
export type Measurement = | { type: 'minDistance' | 'maxDistance' | 'parallelDistance' | 'perpendicularDistance' | 'centerDistance' | 'axisPerpendicularDistance' | 'parallelAxisDistance' | 'centerAxisDistance'; value: number; from: Point; to: Point } | { type: 'length' | 'diameter' | 'radius' | 'maxRadius' | 'minRadius' | 'area' | 'angle' | 'perpendicularPlaneAngle' | 'perpendicularAxisAngle' | 'perpendicularLineAngle' | 'tangentAngle' | 'intersectionAngle'; value: number };
```

### MassProperties

The mass properties of parts or instances together, as Onshape's Mass properties tool works them out from each part's material.

| Field | Type | Meaning |
|---|---|---|
| `mass` | `number \| null` | The mass in kilograms, or null when a part has no material. |
| `volume` | `number` | The volume in cubic millimetres. |
| `area` | `number` | The surface area in square millimetres. |
| `centroid` | `Point` | The centre of mass, in millimetres, or the centre of volume when `mass` is null. |
| `inertia` | `[Point, Point, Point] \| null` | The inertia tensor about the centroid, in kg·mm², as three rows, or null when `mass` is null. |
| `withoutMaterial` | `string[]` | The parts, or in an Assembly the instances, that have no material. |

### BillOfMaterialsRow

A row of an Assembly's Bill of Materials: a part in one configuration.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | The row's id, which `setPartNumber` takes. |
| `name` | `string` | The part's name. |
| `partNumber` | `string` | Its part number in this row's configuration, or `''` when it has none. |
| `source` | `PartSource & { configuration: string }` | Where the part comes from, as an instance's `source` says, and its configuration as Onshape encodes it, such as `List_size=Large`, or `''` for the default one. An instance's source has no configuration, so when one part is in the Bill of Materials in two configurations, its rows cannot be told apart by an instance's source alone. |

### OtherDocumentTab

A tab in a version of another document, by Onshape's ids, as in its address: `/documents/<documentId>/v/<versionId>/e/<elementId>`.

| Field | Type | Meaning |
|---|---|---|
| `documentId` | `string` | The document's id. |
| `versionId` | `string` | The id of the version to insert from: Onshape inserts from another document only at a version. |
| `elementId` | `string` | The tab's id: a Part Studio or an Assembly. |

### StandardContent

A component of Onshape's standard content, by the four choices of the Insert dialog's Standard content tab, as Onshape names them: `{ standard: 'ISO', category: 'Nuts', type: 'Hex nuts', component: 'Hex flange nut ISO 4161' }`.

| Field | Type | Meaning |
|---|---|---|
| `standard` | `string` | The standard, such as `ISO` or `ANSI inch`. |
| `category` | `string` | The category in that standard, such as `Nuts`. |
| `type` | `string` | The type in that category, such as `Hex nuts`. |
| `component` | `string` | The component of that type, as the dialog lists it. |

### ExportFormat

A file format Onshape's Export dialog makes: a mesh (`stl`) or a CAD file.

```ts
export type ExportFormat = 'stl' | 'step' | 'parasolid' | 'iges';
```

### ExportOptions

What to export and how.

| Field | Type | Meaning |
|---|---|---|
| `format` | `ExportFormat` | The file's format. |
| `save` | `boolean` | Save the file where the person chooses, as Onshape's dialog downloads it, instead of answering it. |
| `units` | `'millimeter' \| 'centimeter' \| 'meter' \| 'inch' \| 'foot'` | An STL file's units, millimetres if left out. Only STL takes units. |
| `resolution` | `'coarse' \| 'medium' \| 'fine'` | How finely an STL file follows curves, as the dialog's Resolution sets it: medium if left out. Only STL takes it. |

### PartStudioExportOptions

What to export of a Part Studio and how.

| Field | Type | Meaning |
|---|---|---|
| `parts` | `string[]` | The parts to export, by id, as `partStudio.parts` gives them. Every part if left out. |

### ExportedFile

An exported file.

| Field | Type | Meaning |
|---|---|---|
| `name` | `string` | The file's name, as Onshape named it. |
| `data` | `string` | The file's contents in base64. Left out when the file was saved. |

### FileToImport

A file to import: its name, whose extension tells Onshape what kind of file it is, and its contents.

| Field | Type | Meaning |
|---|---|---|
| `name` | `string` | The file's name, such as `bracket.step`. Onshape names the new tabs after it. |
| `data` | `string` | The file's contents in base64, as an export gives them, at most 50 MB. |

### ImportOptions

The choices Onshape's Import dialog offers for a file imported into a document. Each is left as the dialog first shows it when left out.

| Field | Type | Meaning |
|---|---|---|
| `singlePartStudio` | `boolean` | Combine an assembly's parts into a single Part Studio, with no Assembly, as the dialog's "Combine to a single Part Studio" does. |
| `units` | `Units['length']` | A mesh file's units, such as an STL file's, which the file does not say. Millimetres if left out, or metres for OBJ, as the dialog first offers. Only a mesh file takes units. |
| `yAxisUp` | `boolean` | Orient the model with its Y axis up, for a file from a program that works that way. |
| `appearances` | `boolean` | Import the appearances the file gives its parts. On if left out. |
| `materialDensity` | `boolean` | Import the material density the file gives its parts, where its kind of file can say it. |
| `composite` | `boolean` | Make a composite part of the bodies in each Part Studio. Not with `singlePartStudio`. |
| `joinSurfaces` | `boolean` | Join surfaces whose edges meet into one. Not with `singlePartStudio`. |
| `igesPostprocessing` | `boolean` | Clean up an IGES file's shapes, which can take longer. |

### ImportedTab

A Part Studio or Assembly an import made.

| Field | Type | Meaning |
|---|---|---|
| `elementId` | `string` | The tab's id, as in its address after `/e/`, which an Assembly's `insert` takes as `from`. |
| `name` | `string` | The tab's name. |
| `type` | `'partStudio' \| 'assembly'` | The kind of tab. |

### ImportResult

What an import made.

| Field | Type | Meaning |
|---|---|---|
| `file` | `{ elementId: string; name: string }` | The tab that holds the file itself, which Onshape makes for every file it imports. |
| `tabs` | `ImportedTab[]` | The Part Studios and Assemblies Onshape made from the file. Empty for a file it does not translate into a model, such as an image or a PDF. |

### InsertSource

What an Assembly's `insert` brings in, and what `replace` puts in an instance's place: a tab of this document, a tab in a version of another document, or standard content; the part, for a Part Studio; and its `configuration`, a `ConfigurationValue` for each input.

```ts
export type InsertSource = { from: string | OtherDocumentTab | StandardContent; part?: string; configuration?: { [input: string]: ConfigurationValue } };
```

### AssemblyChange

One change to the Assembly. An instance, mate, mate connector, relation, pattern or folder is named by name, id or ref: the `ref` an earlier change in the same step gave it, Onshape's id for it, as `assembly.tree` gives it, or the name Onshape shows, such as `Bolt <1>`, when exactly one of that kind in the Assembly's own tree or mate list has it, not inside a sub-assembly. A tab, part, configuration input or option is named by the name Onshape shows or its id too. Names are read when the step starts, so something an earlier change in the step made is named by its ref. A name none or several have throws `not-found`, which lists the names there are or the ids of the several.

- `insert` puts a part from a Part Studio of this document, or a whole Assembly of this document, `at` a point (the origin if left out) or `onto` a connector, which fastens the new instance's origin to it. `from` can also be a tab in a version of another document, by the ids in its address, as Onshape's Insert dialog inserts from other documents, or a component of Onshape's standard content, inserted whole. - `replace` puts what `with` names in an instance's place, as Onshape's Replace instance does: `with` takes what `insert` takes. The instance keeps its id, where it is and the mates on it, so a longer bolt or another motor stays mated. With `all`, every instance of the same part in the same configuration is replaced too. A mate on a face or edge the new part does not have is left failing, so the step is taken back. - `mate` joins two connectors with a mate of a kind, with the settings of `MateSettings`, and Onshape moves instances to solve it: a fastened mate between two origins brings them together, whatever their `at`. A connector can sit anywhere `Connector` names, so a bolt mated to the centre of a hole's rim follows the hole when the part changes. - A `tangent` mate holds a face, edge or vertex of one instance touching one of another, with no connectors, and a `width` mate centres the `tab` pair of connectors between the `width` pair. - `connector` makes a mate connector where `on` names: an instance's origin, by the instance, or anywhere `Connector` names, another connector too, turned and moved by the settings of `ConnectorSettings`. - `edit` sets a mate's or mate connector's `settings`, as the mate or connector dialog does, such as `{ edit: hinge, settings: { offset: [0, 0, 10] } }`. A mate's settings can change its `type` too. A relation is edited by its `parameters`, Onshape's ids for them, such as a screw's `relationLength: '2 mm'`; a number there is a number with its unit (mm, cm, m, in, ft, deg or rad), not an expression with variables. A mate or mate connector given `parameters` is refused, since its settings reach all it has. A width mate has no settings to edit: make it again to change it. - `rename` renames a mate, a mate connector or a folder. Onshape does not rename an instance. - `move` takes an instance to a point, keeping how it is turned. Mates and fixing can hold it. With `into` it puts an instance or mate last in a folder, and with `after` right after another instance, mate or folder, in the same folder as that one. - `folder` makes a folder holding instances and folders, or one in the mate list holding mates, mate connectors and relations, and `unpack` takes a folder away, leaving what it held where it was. A folder holds things of one list only. - `fix`, `unfix`, `hide` and `show` act on an instance; `delete` takes out any of the three. An instance of an Assembly cannot be fixed or unfixed: Onshape offers no fix for one. `hide` and `show` also take a mate, a mate connector, or `'origin'` for the Assembly's own origin, as the eye of its row does: saved in the workspace and seen by everyone in it. To hide something from this view alone, use `view.setPartLook`. Delete a mate and the connectors on an instance before the instance. - `configure` sets the configuration an instance uses: a `ConfigurationValue` for each input named, as `assembly.configuration` gives them. Inputs left out keep their values. - `suppress` and `unsuppress` act on an instance, a mate, a group, a pattern or a mirror. - `group` makes the instances it holds move as one, as Onshape's Group does. - `pattern` copies instances `count` times in all, seeds included: `linear` along an edge of an instance, `distance` apart, or `circular` round an edge, over `angle`, a full turn if left out. - `mirror` copies instances across a plane through a face of an instance. - `relation` ties mates together, as Onshape's Mate relation does: `gear` turns one revolute or cylindrical mate with another, `ratio` times as far; `linear` slides one mate with another, `ratio` times as far; `rackAndPinion` turns a revolute with a slider, which moves `perTurn` for each turn; and `screw` makes one cylindrical mate move `perTurn` along for each turn. The second mate moves against the first, as meshed gears turn, and a screw moves back as it turns forward; `reverse` turns that round. A relation is a mate in `delete`, `suppress`, `rename` and `edit`, and `assembly.tree` lists it in `relations`. - `replicate` copies `seeds` onto each face of the `targets` that matches the face `mate` holds the seeds to, mated as the seeds are, as Onshape's Replicate does with faces in parts. `mate` must hold a face, so it is a mate made in Onshape: a mate `assembly.change` makes holds origins and connectors, and Onshape refuses to replicate from it. - `drive` moves a mate to the values `to` gives, as typing a value on a mate in the 3D view does, and Onshape moves instances to solve it. Values left out stay as they are. A suppressed mate is refused; unsuppress it earlier in the same step to drive it. - `update` moves an instance that is `outOfDate` to the newest version of the document it comes from, as the Reference manager's selective update does. An instance already at the newest version is left as it is. One that follows a tab of this workspace, standard content, or one from a revision is refused.

A pattern, mirror or replicate is known by its id, which the step answers in `added` and under its `ref`, and `assembly.tree` lists in `patterns`; `delete` and `suppress` take it.

A part from a configured Part Studio is inserted in the `configuration` asked for: a `ConfigurationValue` for each input; inputs left out take their defaults. From another document, a configuration takes one more call to Onshape, to read its inputs, and a configured Part Studio inserted with none is refused: Onshape offers its parts only for a configuration.

Standard content takes its `configuration` by the dialog's names or Onshape's ids for its parameters, such as `{ Size: 'M8', Finish: 'Zinc' }`. cadflow sets the lists and text; the rest, such as material, keep the component's defaults. Its lengths are lists too, so a number names the option written as that number, such as `{ Length: 3 }`. A name Onshape does not offer at any level is refused before anything is made, with the names it does offer.

A step reads what it inserts or replaces with from Onshape once, however many times it uses it, so forty bolts of one size cost the reads of one. Onshape limits how often an account reads standard content. When it answers that this account has asked too much, cadflow waits as long as Onshape asks and asks again, a few times at most, and answers `busy` when Onshape asks for a long wait.

```ts
export type AssemblyChange = | { insert: InsertSource & { at?: Point; onto?: Connector; ref?: string } } | { replace: string; with: InsertSource; all?: boolean } | { suppress: string } | { unsuppress: string } | { group: { holds: string[]; name?: string; ref?: string } } | { pattern: { type: 'linear'; seeds: string[]; direction: InstanceEntity; distance: string; count: number; ref?: string } } | { pattern: { type: 'circular'; seeds: string[]; axis: InstanceEntity; angle?: string; count: number; ref?: string } } | { mirror: { seeds: string[]; plane: InstanceEntity; ref?: string } } | { mate: { type: MateType; between: [Connector, Connector]; name?: string; ref?: string } & MateSettings } | { mate: { type: 'tangent'; between: [InstanceEntity, InstanceEntity]; name?: string; ref?: string } & TangentSettings } | { mate: { type: 'width'; tab: [Connector, Connector]; width: [Connector, Connector]; name?: string; ref?: string } } | { relation: { type: RelationType; mates: string[]; ratio?: number; perTurn?: string; reverse?: boolean; name?: string; ref?: string } } | { replicate: { seeds: string[]; mate: string; targets: string[]; ref?: string } } | { drive: string; to: MateValues } | { connector: { on: string | Connector; name?: string; ref?: string } & ConnectorSettings } | { edit: string; parameters: Parameters } | { edit: string; settings: (MateSettings & { type?: MateType }) | TangentSettings | ConnectorSettings } | { rename: string; name: string } | { move: string; to: Point } | { move: string; into: string } | { move: string; after: string } | { fix: string } | { unfix: string } | { hide: string } | { show: string } | { delete: string } | { configure: string; values: { [input: string]: ConfigurationValue } } | { update: string } | { folder: { name: string; holds: string[]; ref?: string } } | { unpack: string };
```

### Instance

An instance in the Assembly on screen: at its top, in one of its folders, or inside an instance of another Assembly. Every instance's `position` and `axes` are in the frame of the Assembly on screen, wherever it sits.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id, which stays the same when it moves. |
| `path` | `string[]` | The ids of the instances from the top of the Assembly down to it, ending with its own, as an `Item`'s `path` names them. Folders are not in it. |
| `name` | `string` | The name shown in the instance list, such as `Part 1 <1>`. |
| `source` | `PartSource` | Where it comes from. `assembly.configuration` reads the configuration it is in. |
| `outOfDate` | `boolean` | Whether it comes from a version of a document that has a newer version, as Onshape's instance list marks it. Onshape checks a moment after the Assembly opens, and false until then. `assembly.change` with `update` moves it to the newest version. |
| `position` | `Point` | Where its origin is, in millimetres. |
| `axes` | `{ x: Point; y: Point; z: Point }` | Which way its own x, y and z axes point, as unit vectors. With `position` they place every point of its part: a point `p` of the part is at `position + p[0] * x + p[1] * y + p[2] * z`. |
| `fixed` | `boolean` | Whether it is fixed where it is. |
| `hidden` | `boolean` | Whether it is hidden in the 3D view. |
| `suppressed` | `boolean` | Whether it is suppressed. |
| `folder` | `string \| null` | The id of the folder it is in, or null at the top. |
| `instances` | `Instance[]` | For an instance of an Assembly, the instances in it, in the order of its instance list. An instance of a part has none: check that it is there before going through it. |

### Mate

A mate in the Assembly on screen.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its feature id, which stays the same when it is renamed. |
| `name` | `string` | The name shown in the mate list, such as `Fastened 1`. |
| `type` | `MateType \| 'tangent' \| 'width' \| 'other'` | Its kind, or `other` for a kind of Onshape's that cadflow does not name. |
| `state` | `FeatureState` | Whether it solved, with a warning, failed or is suppressed. |
| `message` | `string` | Onshape's message about it, if it has one. |
| `instances` | `(string \| null)[]` | The ids of the instances each of its two connectors sits on, or null where Onshape does not say. |
| `hidden` | `boolean` | Whether it is hidden, as the eye of its row in the mate list sets it. |
| `folder` | `string \| null` | The id of the mate list's folder it is in, or null at the top. |

### MateConnector

A mate connector at the top of the Assembly on screen.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its feature id, which stays the same when it is renamed. |
| `name` | `string` | The name shown in the mate list, such as `Mate connector 1`. |
| `instance` | `string \| null` | The id of the instance it sits on, or null on the Assembly's origin or where Onshape does not say. |
| `state` | `FeatureState` | Whether it built, built with a warning, failed or is suppressed. |
| `message` | `string` | Onshape's message about it, if it has one. |
| `hidden` | `boolean` | Whether it is hidden, as the eye of its row in the mate list sets it. |
| `folder` | `string \| null` | The id of the mate list's folder it is in, or null at the top. |

### MateRelation

A mate relation in the Assembly on screen.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its feature id, which stays the same when it is renamed. |
| `name` | `string` | The name shown in the mate list, such as `Relation 1`. |
| `type` | `RelationType` | Its kind. |
| `mates` | `string[]` | The ids of the mates it ties together. |
| `state` | `FeatureState` | Whether it solved, with a warning, failed or is suppressed. |
| `message` | `string` | Onshape's message about it, if it has one. |
| `folder` | `string \| null` | The id of the mate list's folder it is in, or null at the top. |

### AssemblyTree

What `assembly.tree` answers: what is in the Assembly, at the top and in folders.

| Field | Type | Meaning |
|---|---|---|
| `origin` | `{ hidden: boolean }` | The Assembly's own origin: whether it is hidden, as the eye of its row in the instance list sets it. |
| `instances` | `Instance[]` | The instances at the top and in its folders, in the order of the instance list. |
| `mates` | `Mate[]` | The mates, in the order of the mate list. |
| `connectors` | `MateConnector[]` | The mate connectors made in the Assembly itself. |
| `relations` | `MateRelation[]` | The mate relations, in the order of the mate list. |
| `folders` | `Folder[]` | The folders of the instance list. |
| `mateFolders` | `Folder[]` | The folders of the mate list. |
| `patterns` | `AssemblyPattern[]` | The patterns, mirrors and replicates, which `suppress`, `unsuppress` and `delete` take by their ids. |

### EntityRead

A face or edge of an instance as `assembly.mate` and `assembly.connector` read it back: the instance's id, or for one inside a sub-assembly its path from the top. Onshape answers no id for the face or edge, so only its instance is known.

```ts
export type EntityRead = { instance: string } | { path: string[] };
```

### ConnectorRead

Where a mate or mate connector attaches, as `assembly.mate` and `assembly.connector` read it back: a `Connector`, but a point Onshape infers comes back as its instance and `at` only, as Onshape answers no id for the face, edge or vertex.

```ts
export type ConnectorRead = Exclude<Connector, { at: InferredPoint }> | { instance: string; at: InferredPoint };
```

### MateDetails

What `assembly.mate` answers: a mate's sides and settings, in the shapes `assembly.change` takes them. A side Onshape holds in a way cadflow does not name is null.

```ts
export type MateDetails = | ({ id: string; name: string; type: MateType; between: [ConnectorRead | null, ConnectorRead | null] } & Required<Pick<MateSettings, 'flip' | 'reorient' | 'offset'>> & { rotation: Rotation | null; limits: { x?: MateLimit; y?: MateLimit; z?: MateLimit; angle?: MateLimit; cone?: number } | null }) | ({ id: string; name: string; type: 'tangent'; between: [EntityRead | null, EntityRead | null] } & Required<TangentSettings>) | { id: string; name: string; type: 'width'; tab: [ConnectorRead | null, ConnectorRead | null]; width: [ConnectorRead | null, ConnectorRead | null] };
```

### ConnectorDetails

What `assembly.connector` answers: where a mate connector made in the Assembly sits, and its settings.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its feature id. |
| `name` | `string` | Its name. |
| `on` | `ConnectorRead \| null` | Where it sits, or null where Onshape holds it in a way cadflow does not name. |
| `offset` | `Point` | How far it is moved along its own axes, in millimetres. |
| `rotation` | `Rotation \| null` | How it is turned, or null when it is not. |
| `flip` | `boolean` | Whether its z axis is turned round. |
| `reorient` | `'+x' \| '+y' \| '-x' \| '-y'` | Where its x axis points. |
| `align` | `{ primary?: EntityRead; secondary?: EntityRead } \| null` | The faces or edges its axes are lined up with, or null when they are not. |
| `between` | `EntityRead \| null` | The face it sits halfway to, or null. |

### AssemblyPattern

A pattern, mirror or replicate in an Assembly.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id. |
| `name` | `string` | Its name, such as `Linear pattern 1`. |
| `state` | `FeatureState` | Whether it builds, is suppressed or fails. |
| `message` | `string` | Onshape's message when it has one. |

### ModelChangingEvent

A step about to be sent to Onshape, as `model.changing` carries it: the changes, as the package wrote them, for the place they go to. A handler can pass on changed ones.

```ts
export type ModelChangingEvent = { place: 'partStudio'; changes: Change[]; package: string } | { place: 'assembly'; changes: AssemblyChange[]; package: string };
```

### NoticeOptions

How a notice reaches the person besides cadflow's shell.

| Field | Type | Meaning |
|---|---|---|
| `system` | `boolean` | Also show it as the computer's own notification while cadflow's window is not in front. A click on it brings cadflow forward. |
| `sound` | `string` | Play a sound with it: the path of a `.wav`, `.mp3` or `.ogg` file of up to 1 MB in your package's folder, such as `sounds/chime.wav`. A file cadflow cannot read or does not take is named in cadflow's log under your package's id, and the notice still shows. |

### CommandEvent

A command about to run, as `command.running` carries it.

| Field | Type | Meaning |
|---|---|---|
| `command` | `string` | The command's id, such as `acme.count` or `tabs.new`. |
| `args` | `{ [key: string]: Json }` | The arguments it runs with. A handler can pass on changed ones. Most of cadflow's own take none; the rest take an id, such as a tab's. |
| `source` | `CommandSource` | Who asked for it. |

### CommandFinishedEvent

A command that finished, as `command.finished` carries it.

| Field | Type | Meaning |
|---|---|---|
| `command` | `string` | The command's id. |
| `args` | `{ [key: string]: Json }` | The arguments it was asked to run with, before any handler changed them. |
| `source` | `CommandSource` | Who asked for it. |
| `result` | `Json` | What it answered, if it answered anything. |
| `error` | `{ code: string; message: string }` | Why it failed, if it failed. |
| `stoppedBy` | `string` | The package that stopped it before it ran, if one did. Then `result` is that package's answer. |

### EventMap

The events, by name, with what each carries: cadflow's, and those of the packages whose types you saved beside your code, which `packages.docs` makes. `command.running` and `tab.closing` happen just before something, and their handlers run as a chain that can change or stop it. The rest happened already, and each handler is told.

| Field | Type | Meaning |
|---|---|---|
| `command.running` | `CommandEvent` | Before: a command is about to run, asked for by a key, the shell or an outside program. Runs in the tab on screen. The commands that manage packages, such as `packages.turnOff`, skip it, so no package can stop one; and so do those only the person runs. |
| `command.finished` | `CommandFinishedEvent` | After: a command finished, with its result or its error. Told in the tab on screen, for every command but those only the person runs. |
| `tab.closing` | `{ tab: number }` | Before: the tab is about to close, because the person or a program asked. Stop it to keep the tab open. `tab` is its id in `tabs.list`. |
| `place.changed` | `{ place: Exclude<Place, 'tab'> \| 'none'; previous: Exclude<Place, 'tab'> \| 'none' }` | After: the person moved to another kind of tab of the document, such as from a Part Studio to an Assembly. `none` is before Onshape has the document open. |
| `document.opened` | `{ documentId: string; inThisTab: boolean }` | After: a tab finished opening a document. Told in every tab; `inThisTab` says whether it was this one. |
| `document.closed` | `{ documentId: string; inThisTab: boolean }` | After: another tab left a document, by going elsewhere or closing. |
| `setting.changed` | `{ id: string; value: SettingValue }` | After: one of your package's settings changed, on the **Settings** screen, in `settings.json`, or by your own code with `settings.set`. |
| `package.changed` | `{ package: string; on: boolean }` | After: a package was turned on or off. A tab where a turned-off package's code ran loads again first, and its packages hear this once they have started. |
| `person.idle` | `Record<string, never>` | After: no input anywhere on the computer for five minutes. |
| `person.active` | `Record<string, never>` | After: input came again after the person was idle. |
| `selection.changed` | `{ ids: string[] }` | After: what is selected in the Part Studio or Assembly on screen changed. `ids` are Onshape's ids of what is selected. |
| `pointer.moved` | `{ over: string \| null }` | After: what is under the pointer in the 3D view changed, at most once a frame. `over` is Onshape's id of it, or null. |
| `model.changing` | `ModelChangingEvent` | Before: a package, or an outside program as the package `outside`, is about to change the Part Studio or Assembly on screen, with `partStudio.change` or `assembly.change`; `place` says which. Pass on changed `changes`, or stop the step, which then fails with `cancelled`. |
| `model.changed` | `{ elementId: string }` | After: the model changed, by an edit or an undo, by anyone. |
| `dialog.opened` | `OpenDialog` | After: one of Onshape's feature dialogs opened in the Part Studio or Assembly on screen, for a new feature or an edit, such as Extrude, a sketch or a mate, and its rows show. A dialog with no rows is not told. To add a row of your own to it, use `screen.dialogRow`, which cadflow places and checks. Your code may also change the dialog in Onshape's page itself, as any script on it can: the dialog is `#feature-dialog`, and each row is marked with its parameter's id in `data-parameter-id`, names Onshape may change without notice. cadflow checks each dialog that opens: if one is not as it expects, the event stops coming and the person is told once that part of cadflow is off. |

### EventName

The name of one of cadflow's events.

```ts
export type EventName = keyof EventMap;
```

### BeforeEventName

The events whose handlers run as a chain, just before something happens.

```ts
export type BeforeEventName = 'command.running' | 'tab.closing' | 'model.changing' | keyof PackageBeforeEvents;
```

### Emitted

What a before-event's chain ended with, as `cadflow.events.emit` answers it.

| Field | Type | Meaning |
|---|---|---|
| `value` | `Json` | What the chain answered: what your `final` answered, or what a handler answered in its place. |
| `stoppedBy` | `string` | The package that stopped the event, if one did. Then your `final` did not run. |

### JsonObject

Arguments, or an event's fields, as JSON.

```ts
export type JsonObject = { [key: string]: Json };
```

### Next

Passes a before-event on to the rest of its chain, and in the end to what it is about, such as running the command. Give it a changed event to pass that on instead. It answers what the rest answered, or throws its error.

```ts
export type Next<E> = (event?: E) => Promise<Json | undefined>;
```

### Filter

Plain values an event must have for a handler to run, such as `{ command: 'acme.count' }`. A field left out matches anything.

```ts
export type Filter<N extends EventName> = { [K in keyof EventMap[N]]?: EventMap[N][K] extends string | number | boolean | null ? EventMap[N][K] : never };
```

### Handler

What runs for an event. A before-event's handler also gets `next`: call it to let the event go ahead, and return what it answers, or something else in its place. Not calling it stops the event.

```ts
export type Handler<N extends EventName> = N extends BeforeEventName ? (event: EventMap[N], next: Next<EventMap[N]>) => unknown : (event: EventMap[N]) => unknown;
```

### FunctionMap

The functions you can call with `cadflow.functions.call`, by id, with the arguments each takes and what it answers: cadflow's toolkit, under the name `cadflow`, and the functions of the packages whose types you saved beside your code, which `packages.docs` makes.

| Field | Type | Meaning |
|---|---|---|
| `cadflow.document.info` | `{ args: Record<string, never>; result: DocumentInfo }` | The same as `cadflow.document.info()`. |
| `cadflow.document.name` | `{ args: Record<string, never>; result: string }` | The same as `cadflow.document.name()`. |
| `cadflow.document.units` | `{ args: Record<string, never>; result: Units }` | The same as `cadflow.document.units()`. |
| `cadflow.document.setUnits` | `{ args: { units: Partial<Units> }; result: Units }` | The same as `cadflow.document.setUnits(units)`. |
| `cadflow.document.tabs` | `{ args: Record<string, never>; result: DocumentTab[] }` | The same as `cadflow.document.tabs()`. |
| `cadflow.document.workspaces` | `{ args: Record<string, never>; result: DocumentWorkspace[] }` | The same as `cadflow.document.workspaces()`. |
| `cadflow.document.switchWorkspace` | `{ args: { workspace: string }; result: { workspaceId: string } }` | The same as `cadflow.document.switchWorkspace(workspace)`. |
| `cadflow.document.addVariableStudio` | `{ args: Record<string, never>; result: { elementId: string; name: string } }` | The same as `cadflow.document.addVariableStudio()`. |
| `cadflow.documents.find` | `{ args: { search?: string; limit?: number }; result: OtherDocument[] }` | The same as `cadflow.documents.find(options)`. |
| `cadflow.documents.versions` | `{ args: { document: string }; result: DocumentVersion[] }` | The same as `cadflow.documents.versions(document)`. |
| `cadflow.documents.contents` | `{ args: { document: string; version: string }; result: VersionTab[] }` | The same as `cadflow.documents.contents(document, version)`. |
| `cadflow.document.featureStudios` | `{ args: Record<string, never>; result: FeatureStudio[] }` | The same as `cadflow.document.featureStudios()`. |
| `cadflow.document.import` | `{ args: ImportOptions & { file: FileToImport }; result: ImportResult }` | The same as `cadflow.document.import(file, options)`. |
| `cadflow.variableStudio.variables` | `{ args: Record<string, never>; result: Variable[] }` | The same as `cadflow.variableStudio.variables()`. |
| `cadflow.variableStudio.setVariable` | `{ args: { name: string; expression: string }; result: Variable }` | The same as `cadflow.variableStudio.setVariable(name, expression)`. |
| `cadflow.variableStudio.addVariable` | `{ args: { name: string; expression: string; type?: VariableType }; result: Variable }` | The same as `cadflow.variableStudio.addVariable(name, expression, type)`. |
| `cadflow.variableStudio.deleteVariable` | `{ args: { name: string }; result: void }` | The same as `cadflow.variableStudio.deleteVariable(name)`. |
| `cadflow.partStudio.features` | `{ args: Record<string, never>; result: Feature[] }` | The same as `cadflow.partStudio.features()`. |
| `cadflow.partStudio.feature` | `{ args: { id: string }; result: FeatureDetails }` | The same as `cadflow.partStudio.feature(id)`. |
| `cadflow.partStudio.sketch` | `{ args: { id: string }; result: SketchRead }` | The same as `cadflow.partStudio.sketch(id)`. |
| `cadflow.partStudio.parts` | `{ args: Record<string, never>; result: Part[] }` | The same as `cadflow.partStudio.parts()`. |
| `cadflow.partStudio.geometry` | `{ args: { ids: string[] }; result: (Item \| null)[] }` | The same as `cadflow.partStudio.geometry(ids)`. |
| `cadflow.partStudio.partGeometry` | `{ args: { part: string }; result: PartGeometry }` | The same as `cadflow.partStudio.partGeometry(part)`. |
| `cadflow.partStudio.alongLine` | `{ args: { line: Line }; result: { hits: LineHit[]; unread: string[] } }` | The same as `cadflow.partStudio.alongLine(line)`. |
| `cadflow.partStudio.folders` | `{ args: Record<string, never>; result: Folder[] }` | The same as `cadflow.partStudio.folders()`. |
| `cadflow.partStudio.variables` | `{ args: Record<string, never>; result: Variable[] }` | The same as `cadflow.partStudio.variables()`. |
| `cadflow.partStudio.configuration` | `{ args: Record<string, never>; result: Configuration }` | The same as `cadflow.partStudio.configuration()`. |
| `cadflow.partStudio.featureTypes` | `{ args: Record<string, never>; result: FeatureType[] }` | The same as `cadflow.partStudio.featureTypes()`. |
| `cadflow.partStudio.measure` | `{ args: { ids: string[] }; result: Measurement[] }` | The same as `cadflow.partStudio.measure(ids)`. |
| `cadflow.partStudio.massProperties` | `{ args: { parts?: string[] }; result: MassProperties }` | The same as `cadflow.partStudio.massProperties(parts)`. |
| `cadflow.partStudio.change` | `{ args: { changes: Change[]; tab?: string }; result: ChangeResult }` | The same as `cadflow.partStudio.change(changes, { tab })`. |
| `cadflow.partStudio.export` | `{ args: PartStudioExportOptions; result: ExportedFile }` | The same as `cadflow.partStudio.export(options)`. |
| `cadflow.assembly.tree` | `{ args: Record<string, never>; result: AssemblyTree }` | The same as `cadflow.assembly.tree()`. |
| `cadflow.assembly.configuration` | `{ args: { instance: string }; result: Configuration }` | The same as `cadflow.assembly.configuration(instance)`. |
| `cadflow.assembly.mateValues` | `{ args: { mate: string }; result: MateValues }` | The same as `cadflow.assembly.mateValues(mate)`. |
| `cadflow.assembly.mate` | `{ args: { mate: string }; result: MateDetails }` | The same as `cadflow.assembly.mate(mate)`. |
| `cadflow.assembly.connector` | `{ args: { connector: string }; result: ConnectorDetails }` | The same as `cadflow.assembly.connector(connector)`. |
| `cadflow.assembly.billOfMaterials` | `{ args: Record<string, never>; result: BillOfMaterialsRow[] }` | The same as `cadflow.assembly.billOfMaterials()`. |
| `cadflow.assembly.setPartNumber` | `{ args: { row: string; partNumber: string }; result: BillOfMaterialsRow }` | The same as `cadflow.assembly.setPartNumber(row, partNumber)`. |
| `cadflow.assembly.measure` | `{ args: { entities: InstanceEntity[] }; result: Measurement[] }` | The same as `cadflow.assembly.measure(entities)`. |
| `cadflow.assembly.geometry` | `{ args: { items: InstanceEntity[] }; result: (Item \| null)[] }` | The same as `cadflow.assembly.geometry(items)`. |
| `cadflow.assembly.partGeometry` | `{ args: { instance: string } \| { path: string[] }; result: PartGeometry }` | The same as `cadflow.assembly.partGeometry(instance)`. |
| `cadflow.assembly.alongLine` | `{ args: { line: Line }; result: { hits: (LineHit & { path: string[] })[]; unread: string[][] } }` | The same as `cadflow.assembly.alongLine(line)`. |
| `cadflow.assembly.massProperties` | `{ args: { instances?: string[] }; result: MassProperties }` | The same as `cadflow.assembly.massProperties(instances)`. |
| `cadflow.assembly.change` | `{ args: { changes: AssemblyChange[]; tab?: string }; result: ChangeResult }` | The same as `cadflow.assembly.change(changes, { tab })`. |
| `cadflow.assembly.export` | `{ args: ExportOptions; result: ExportedFile }` | The same as `cadflow.assembly.export(options)`. |
| `cadflow.view.turnTo` | `{ args: { view: StandardView }; result: void }` | The same as `cadflow.view.turnTo(view)`. |
| `cadflow.view.fit` | `{ args: Record<string, never>; result: void }` | The same as `cadflow.view.fit()`. |
| `cadflow.view.camera` | `{ args: Record<string, never>; result: Camera }` | The same as `cadflow.view.camera()`. |
| `cadflow.view.setCamera` | `{ args: { camera: Partial<Pick<Camera, 'perspective' \| 'height'>> & Pick<Camera, 'eye' \| 'direction' \| 'up'> }; result: Camera }` | The same as `cadflow.view.setCamera(camera)`. |
| `cadflow.view.namedViews` | `{ args: Record<string, never>; result: string[] }` | The same as `cadflow.view.namedViews()`. |
| `cadflow.view.showNamedView` | `{ args: { name: string }; result: void }` | The same as `cadflow.view.showNamedView(name)`. |
| `cadflow.view.renderMode` | `{ args: Record<string, never>; result: RenderMode \| 'analysis' }` | The same as `cadflow.view.renderMode()`. |
| `cadflow.view.setRenderMode` | `{ args: { mode: RenderMode }; result: RenderMode }` | The same as `cadflow.view.setRenderMode(mode)`. |
| `cadflow.view.section` | `{ args: Record<string, never>; result: SectionPlane[] }` | The same as `cadflow.view.section()`. |
| `cadflow.view.setSection` | `{ args: { planes: SectionPlane[] }; result: SectionPlane[] }` | The same as `cadflow.view.setSection(planes)`. |
| `cadflow.view.graphics` | `{ args: Record<string, never>; result: Graphics }` | The same as `cadflow.view.graphics()`. |
| `cadflow.view.setGraphics` | `{ args: { graphics: Partial<Graphics> \| null }; result: Graphics }` | The same as `cadflow.view.setGraphics(graphics)`, held for the caller. |
| `cadflow.view.setPartLook` | `{ args: { part: string; look: PartLook \| null }; result: void }` | The same as `cadflow.view.setPartLook(part, look)`, held for the caller. |
| `cadflow.selection.items` | `{ args: Record<string, never>; result: Selected[] }` | The same as `cadflow.selection.items()`. |
| `cadflow.selection.pointer` | `{ args: Record<string, never>; result: { item: Selected \| null; at: Point \| null } }` | The same as `cadflow.selection.pointer()`. |
| `cadflow.selection.set` | `{ args: { ids: string[]; add?: boolean }; result: Selected[] }` | The same as `cadflow.selection.set(ids, { add })`. |
| `cadflow.view.highlight` | `{ args: { items: ViewItem[] \| HighlightGroup[]; outline?: boolean; color?: string }; result: void }` | The same as `cadflow.view.highlight(items, options)`. |
| `cadflow.view.isolate` | `{ args: { items: ViewItem[]; opacity?: number; internal?: boolean; selectable?: boolean }; result: void }` | The same as `cadflow.view.isolate(items, options)`. |
| `cadflow.view.picture` | `{ args: PictureOptions; result: Picture }` | The same as `cadflow.view.picture(options)`. |
| `cadflow.view.addShapes` | `{ args: { shapes: Shape \| Shape[]; frame?: Frame }; result: { id: string } }` | The same as `cadflow.view.addShapes(shapes, { frame })`. The shapes are the caller's. |
| `cadflow.view.updateShapes` | `{ args: { id: string; shapes: Shape \| Shape[]; frame?: Frame }; result: void }` | The same as `cadflow.view.updateShapes(id, shapes, { frame })`. |
| `cadflow.view.moveShapes` | `{ args: { id: string; frame: Frame }; result: void }` | The same as `cadflow.view.moveShapes(id, frame)`. |
| `cadflow.view.removeShapes` | `{ args: { id: string }; result: void }` | The same as `cadflow.view.removeShapes(id)`. |
| `cadflow.drawing.selection` | `{ args: Record<string, never>; result: string[] }` | The same as `cadflow.drawing.selection()`. |
| `cadflow.drawing.entities` | `{ args: Record<string, never>; result: DrawingEntity[] }` | The same as `cadflow.drawing.entities()`. |
| `cadflow.onshape.commands` | `{ args: Record<string, never>; result: OnshapeCommand[] }` | The same as `cadflow.onshape.commands()`. |
| `cadflow.onshape.run` | `{ args: { id: string; values?: { [id: string]: string \| boolean } }; result: { dialog: boolean } }` | The same as `cadflow.onshape.run(id, values)`. |
| `cadflow.onshape.closeDialog` | `{ args: Record<string, never>; result: { closed: boolean } }` | The same as `cadflow.onshape.closeDialog()`. |
| `cadflow.onshape.undo` | `{ args: Record<string, never>; result: { entries: string[] } }` | The same as `cadflow.onshape.undo()`. |
| `cadflow.onshape.redo` | `{ args: Record<string, never>; result: { entries: string[] } }` | The same as `cadflow.onshape.redo()`. |

### ArgsOf

The arguments a call to `F` takes: those in `FunctionMap`, or any JSON object for a function it does not list. An id that may be one of several takes none until your code narrows it to one.

```ts
export type ArgsOf<F extends string> = string extends F ? JsonObject : (F extends unknown ? (id: F) => void : never) extends (id: infer One) => void ? ([One] extends [never] ? never : F extends keyof FunctionMap ? FunctionMap[F]['args'] : JsonObject) : never;
```

### CallInfo

Who called one of your functions: a package's id, or `outside` for an outside program.

| Field | Type | Meaning |
|---|---|---|
| `caller` | `string` | The calling package's id, such as `initech.report`, or `outside`. |

### FeatureStudio

A Feature Studio of the document and its FeatureScript.

| Field | Type | Meaning |
|---|---|---|
| `elementId` | `string` | Its tab's id, as in its address after `/e/`. |
| `name` | `string` | Its tab's name, such as `Feature Studio 1`. |
| `text` | `string` | Its whole text, or `''` when it has none. |

### OtherDocument

A document the person can open, as `cadflow.documents.find` answers it.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id, as in its address after `/documents/`. |
| `name` | `string` | Its name. |
| `modifiedAt` | `string` | When it last changed, as an ISO 8601 time. |
| `latestVersion` | `{ id: string; name: string } \| null` | Its newest version, which the Insert dialog offers first, or null when it has none. |

### DocumentVersion

A version of a document.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id, as in the address after `/v/`. |
| `name` | `string` | Its name, such as `V1`. |
| `createdAt` | `string` | When it was made, as an ISO 8601 time. |
| `description` | `string` | Its description, or `''`. |

### VersionPartStudio

A Part Studio in a version of a document.

| Field | Type | Meaning |
|---|---|---|
| `elementId` | `string` | The tab's id, as in the address after `/e/`. |
| `name` | `string` | Its name, such as `Part Studio 1`. |
| `type` | `'partStudio'` | What kind of tab it is. |
| `parts` | `{ id: string; name: string }[]` | Its parts, by id and name. |

### VersionAssembly

An Assembly in a version of a document.

| Field | Type | Meaning |
|---|---|---|
| `elementId` | `string` | The tab's id, as in the address after `/e/`. |
| `name` | `string` | Its name, such as `Assembly 1`. |
| `type` | `'assembly'` | What kind of tab it is. |

### VersionTab

A Part Studio or Assembly in a version of a document.

```ts
export type VersionTab = VersionPartStudio | VersionAssembly;
```

### ViewItem

Something in the 3D view: in a Part Studio, a part by its name or id, or a face or edge by its id, as `selection.changed` and `partStudio.parts` give them; in an Assembly, an instance by its name or id, or a face or edge of an instance as an `InstanceEntity`, a picked `Item` included. A text that is no part's or instance's name is read as an id, such as a face's, and one that several have throws `not-found`. The answer gives ids.

```ts
export type ViewItem = string | InstanceEntity;
```

### HighlightOptions

How `view.highlight` draws: filled, or with `outline` only the edges around each item, in the comment blue or a colour of yours.

| Field | Type | Meaning |
|---|---|---|
| `outline` | `boolean` | Draws only the edges around each item. |
| `color` | `string` | The colour to draw in, as `#rrggbb`. Without it, the highlight is the blue of Onshape's comments. A tab shows at most five colours at once, besides that blue, across every package. |

### HighlightGroup

Items that `view.highlight` draws in one look, beside groups in other looks.

| Field | Type | Meaning |
|---|---|---|
| `items` | `ViewItem[]` | The items to draw in this group's look. |

### IsolateOptions

How `view.isolate` shows the rest of the model, as the controls of Onshape's Isolate panel set it. What you leave out stays as the person last set it in that panel.

| Field | Type | Meaning |
|---|---|---|
| `opacity` | `number` | How much of the rest shows, from 0, unseen, to 1, as solid as Onshape's slider allows. |
| `internal` | `boolean` | Shows the inside of the rest, as the panel's Show internal geometry does. |
| `selectable` | `boolean` | Lets the person pick the rest, as the panel's Select transparent geometry does. |

### ShapeLook

How a shape `view.addShapes` draws looks. Without a colour, a solid or mesh is amber, `#f5a524`, and a copy keeps its part's colours. A colour is for a copy's faces, and its edges keep their own; a see-through copy's edges are drawn faint, as Onshape draws a see-through part's.

| Field | Type | Meaning |
|---|---|---|
| `color` | `string` | Its colour, as `#rrggbb`. |
| `opacity` | `number` | How opaque it is, from 0, clear, to 1, the default. |
| `width` | `number` | How many pixels wide its lines and points are drawn, from 1 to 20. 2 by default. |

### Shape

One shape `view.addShapes` draws, in millimetres in its group's own frame: one of the kit's solids, a line or arrow, a copy of a part, or a mesh of triangles, lines and points.

- `box` is the box between two opposite corners. - `cylinder` runs along its axis from `from` to `to`. With few `sides` it is a prism, such as a hex with 6. It is round by default. - `cone` narrows from `radius` at `from` to `toRadius`, 0 by default, at `to`. - `arrow` is a line with a head at `to`. - `copy` draws a copy of something in the model by its id, where it is, moved by the frame: a part in a Part Studio, as `partStudio.parts` lists it, or an instance in an Assembly, as `assembly.tree` lists it. A sub-assembly's instance is copied with all that is inside it. An instance inside a sub-assembly is copied by its path, as a selected instance's `path` gives it, such as `[subAssemblyId, instanceId]`. It draws it as the model has it, so it follows each rebuild; one deleted since has no copy until it is back. - A mesh has `triangles`, three points to each, `lines`, two points to each, and `points`.

```ts
export type Shape = | (ShapeLook & { box: { from: Point; to: Point } }) | (ShapeLook & { cylinder: { from: Point; to: Point; radius: number; sides?: number } }) | (ShapeLook & { cone: { from: Point; to: Point; radius: number; toRadius?: number; sides?: number } }) | (ShapeLook & { sphere: { center: Point; radius: number } }) | (ShapeLook & { line: { from: Point; to: Point } }) | (ShapeLook & { arrow: { from: Point; to: Point } }) | (ShapeLook & { copy: string | string[] }) | (ShapeLook & { triangles?: Point[]; lines?: Point[]; points?: Point[] });
```

### Frame

Where a group of shapes sits in the model, as a mate connector does: its own origin, and its own z and x directions. Its shapes are given in this frame, so a bolt drawn once along z is moved onto a hole by its frame alone. Without one, the group sits at the model's origin, in the model's axes. Without `x`, the model's x is taken, or its y when `z` is along x; an `x` not square to `z` is made square.

| Field | Type | Meaning |
|---|---|---|
| `origin` | `Point` | Where its origin is in the model, in millimetres. |
| `z` | `Point` | Its z direction, `[0, 0, 1]` by default. |
| `x` | `Point` | Its x direction. |

### OnshapeCommand

One of Onshape's own commands, as Onshape's tool search offers it in the tab on screen.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | The command's id, which stays the same across reloads: Onshape's name for it, such as `extrude` or `fillet`, then its details when it has some, such as `mate:FASTENED` for one of an Assembly's mates, or a custom feature's Feature Studio. |
| `label` | `string` | The name Onshape shows for it, such as `Extrude`. |
| `feature` | `string` | For one of Onshape's own Part Studio features, its kind, which an `add` in `partStudio.change` takes as its `type` to make the feature with no dialog, such as `extrude`. |

### DrawingEntity

One thing on the sheet a Drawing shows.

| Field | Type | Meaning |
|---|---|---|
| `handle` | `string` | Its handle, which the Drawing keeps for as long as the entity exists, such as `'100000EA'`. |
| `type` | `string` | Its kind, as the Drawing names it: `OnshapeViewObject` for a view, or a CAD kind such as `AcDbLine`, `AcDbMText` or `AcDbCircle`. |
| `layer` | `string` | The name of its layer, such as `Viewports` or `TITLE_BLOCK`. |
| `hidden` | `boolean` | Whether the Drawing hides it. |

### ScreenElement

What React made with `createElement`.

| Field | Type | Meaning |
|---|---|---|
| `type` | `unknown` | The element's kind: a tag name such as `div`, or a component. |
| `props` | `unknown` | What it was given. |
| `key` | `string \| null` | The key that tells it apart from its neighbours in a list. |

### ScreenNode

What React draws: an element, text, a number, or nothing (`null`, `false`, `true` or `undefined`), or a list of them.

```ts
export type ScreenNode = ScreenElement | string | number | boolean | null | undefined | ScreenNode[];
```

### Component

A component: a function that takes its props and answers what to draw.

```ts
export type Component<P> = (props: P) => ScreenNode;
```

### ElementPointerEvent

A press, move or release of the pointer on one of your elements. For a drag, call `currentTarget.setPointerCapture(pointerId)` on the press, so the moves and the release still come while the pointer is outside the element.

| Field | Type | Meaning |
|---|---|---|
| `clientX` | `number` | Across the page, in pixels. |
| `clientY` | `number` | Down the page, in pixels. |
| `button` | `number` | The button that changed: 0 is the main one. |
| `buttons` | `number` | The buttons held, one bit each: 1 is the main one. |
| `pointerId` | `number` | Which pointer it is, for `setPointerCapture`. |
| `shiftKey` | `boolean` | Whether Shift was held. |
| `ctrlKey` | `boolean` | Whether Ctrl was held. |
| `altKey` | `boolean` | Whether Alt was held. |
| `metaKey` | `boolean` | Whether the Windows or Command key was held. |
| `currentTarget` | `{ setPointerCapture(pointerId: number): void; releasePointerCapture(pointerId: number): void; getBoundingClientRect(): { left: number; top: number; width: number; height: number } }` | The element the handler is on. |
| `preventDefault` | `() => void` | Stops the browser's own reaction, such as selecting text while dragging. |

### ElementProps

What a plain element such as `div`, `span` or `img` takes. `className` takes the layout classes the guide lists. An `img` shows a `data:` or `blob:` address in `src`, or a picture from a site your manifest names; an `option` takes its `value`. `onPointerCancel` comes when the pointer is lost mid-drag, as when the window loses it: end the drag there as on a release.

```ts
export type ElementProps = { className?: string; title?: string; src?: string; alt?: string; value?: string; key?: string | number; style?: { [name: string]: string | number }; onClick?: () => void; onPointerDown?: (event: ElementPointerEvent) => void; onPointerMove?: (event: ElementPointerEvent) => void; onPointerUp?: (event: ElementPointerEvent) => void; onPointerCancel?: (event: ElementPointerEvent) => void; [attribute: `aria-${string}`]: string | boolean | undefined };
```

### ReactApi

React 19, as `cadflow.screen.React`. Your package's page code gets its own copy, apart from every other package's. These are the parts most packages use; the rest of React's api is there too.

| Field | Type | Meaning |
|---|---|---|
| `createElement` | `{ (type: string, props?: ElementProps \| null, ...children: ScreenNode[]): ScreenElement; <P>(type: Component<P>, props?: P \| null, ...children: ScreenNode[]): ScreenElement }` | Makes an element: a tag name such as `'div'` with its props, or a component with its props, and its children. |
| `Fragment` | `Component<{ children?: ScreenNode }>` | Groups children without adding an element around them, as `createElement(React.Fragment, null, ...)`. |
| `useState` | `<T>(initial: T \| (() => T)) => [T, (next: T \| ((previous: T) => T)) => void]` | State a component keeps between draws, and the function that changes it and draws again. |
| `useEffect` | `(effect: () => void \| (() => void), deps?: readonly unknown[]) => void` | Runs `effect` after a draw when one of `deps` changed, and the function it answers before the next run or when the component goes. |
| `useRef` | `<T>(initial: T) => { current: T }` | A box that keeps a value between draws without drawing again when it changes. |
| `useMemo` | `<T>(make: () => T, deps: readonly unknown[]) => T` | A value worked out again only when one of `deps` changed. |

### ButtonProps

A button's props. Pick a `variant` and `size`; the look comes from cadflow's design.

| Field | Type | Meaning |
|---|---|---|
| `variant` | `'default' \| 'outline' \| 'ghost' \| 'quiet'` | `default` for the one main action, `outline` for the others, `ghost` and `quiet` for buttons in toolbars and lists. |
| `size` | `'default' \| 'sm' \| 'icon' \| 'icon-sm'` | `default` is 28 pixels tall; `icon` and `icon-sm` are square, for a button with only an icon. |
| `onClick` | `() => void` | Runs when the person clicks the button or presses Enter or Space on it. |
| `disabled` | `boolean` | Greys the button out and stops clicks. |
| `title` | `string` | The tooltip. |
| `aria-label` | `string` | What a screen reader says, for a button with only an icon. |
| `children` | `ScreenNode` | What the button shows: a label that names its action, and an icon if you like. |

### InputProps

A text box's props.

| Field | Type | Meaning |
|---|---|---|
| `value` | `string` | The text in the box, when your component keeps it in state. |
| `onChange` | `(event: { target: { value: string } }) => void` | Runs on each change; read the text from `event.target.value`. |
| `placeholder` | `string` | Grey text shown while the box is empty. |
| `type` | `'text' \| 'number'` | `text` or `number`. |
| `disabled` | `boolean` | Greys the box out. |
| `aria-label` | `string` | What a screen reader says the box is for. |

### TextareaProps

A text box for several lines' props. Enter starts a new line.

| Field | Type | Meaning |
|---|---|---|
| `value` | `string` | The text in the box, when your component keeps it in state. |
| `onChange` | `(event: { target: { value: string } }) => void` | Runs on each change; read the text from `event.target.value`. |
| `placeholder` | `string` | Grey text shown while the box is empty. |
| `rows` | `number` | How many lines tall it starts. It grows with its text, up to about twelve lines, then scrolls. |
| `disabled` | `boolean` | Greys the box out. |
| `aria-label` | `string` | What a screen reader says the box is for. |

### SwitchProps

A switch's props.

| Field | Type | Meaning |
|---|---|---|
| `checked` | `boolean` | Whether it is on. |
| `onCheckedChange` | `(checked: boolean) => void` | Runs when the person turns it on or off. |
| `disabled` | `boolean` | Greys the switch out. |
| `aria-label` | `string` | What a screen reader says the switch turns on and off. |

### NativeSelectProps

A list's props: the system's own select, with `option` elements as its children.

| Field | Type | Meaning |
|---|---|---|
| `value` | `string` | The value of the chosen option. |
| `onChange` | `(event: { target: { value: string } }) => void` | Runs when the person chooses another; read the value from `event.target.value`. |
| `children` | `ScreenNode` | The `option` elements, made with `createElement('option', { value }, label)`. |
| `disabled` | `boolean` | Greys the list out. |
| `aria-label` | `string` | What a screen reader says the list is for. |

### Components

cadflow's components, as the shell uses them, in cadflow's design and Onshape's theme.

| Field | Type | Meaning |
|---|---|---|
| `Button` | `Component<ButtonProps>` | A button. |
| `Input` | `Component<InputProps>` | A one-line text box. |
| `Kbd` | `Component<{ keys: string }>` | Keys as cadflow writes them, such as `Ctrl+Shift+T`. |
| `NativeSelect` | `Component<NativeSelectProps>` | The system's own list to choose from. |
| `Progress` | `Component<{ value: number }>` | How much of a task is done, from 0 to 1. |
| `Switch` | `Component<SwitchProps>` | An on and off switch. |
| `Textarea` | `Component<TextareaProps>` | A text box for several lines, such as notes or a longer prompt. |

### Where

Where `screen.show` puts a label: `point` pins it to a point in the model, and it follows the view as it turns; `pointer` keeps it by the pointer over the view. A panel is declared in your manifest and drawn with `screen.panel`.

```ts
export type Where = { place: 'point'; at: Point } | { place: 'pointer' };
```

### Panel

A panel your manifest declares, as `screen.panel` answers it. Its show and close commands, and its close button, work on it too. The person moves a `float` panel by its title and sizes it from its lower right corner, or with the arrow keys on its title, and cadflow shows it where they last left it, in every tab, until they choose Put panels back.

| Field | Type | Meaning |
|---|---|---|
| `show` | `() => void` | Shows it, drawing what your function answers. Showing it while it shows does nothing; showing it while another answer of `screen.panel` for the same id shows it fails with `invalid-args`. |
| `close` | `() => void` | Takes it away, without calling `onClose`. Closing it twice does nothing. |
| `render` | `() => void` | Calls your function again and draws what it answers, while it shows. |
| `shown` | `boolean` | Whether it shows now. |

### Shown

Something `screen.show` put on screen.

| Field | Type | Meaning |
|---|---|---|
| `render` | `(node: ScreenNode) => void` | Draws it again with what you give, in place of what it showed. |
| `move` | `(at: Point) => void` | Moves a `point` label to another point. |
| `close` | `() => void` | Takes it off the screen. Closing it twice does nothing. |

### ProgressNote

A progress note that `screen.progress` showed.

| Field | Type | Meaning |
|---|---|---|
| `update` | `(text: string, done?: number) => void` | Changes its text, and how much of the task is done, from 0 to 1. Without `done`, no bar shows. |
| `end` | `() => void` | Takes the note away, when the task is done or stopped. |

### PickKind

The kinds of item `screen.pick` asks for.

```ts
export type PickKind = 'face' | 'edge' | 'vertex';
```

### Item

A face, edge or vertex, as `screen.pick`, `cadflow.selection` and `partStudio.geometry` answer it, with Onshape's id for it, such as `selection.changed` gives. cadflow reads a face, edge or vertex of a part the same way however it was found: the same face picked and listed by `partGeometry` has the same fields, beside pick's `at` and how `partGeometry` says they meet, a face's `loops` and an edge's `faces` and `vertices`, which only it gives. Positions are points in the model, directions are unit vectors, and a radius or length is in millimetres. A field cadflow does not know for the item is left out. `part` is the part it is on, by the id `partStudio.parts` gives; a plane or a sketch is on no part. `feature` is the feature that made it.

In an Assembly, every instance of a part has the same ids, so `path` says which instance the item is on: the ids of the instances from the top of the Assembly down to the part's. Positions and directions are where the instance puts them. Such an item is an `InstanceEntity` as it is, so `assembly.change`, `assembly.measure`, `assembly.geometry` and `view.highlight` take it.

A round face's `axis` runs through `origin`. A cylinder's `hole` is true when the part is outside it, as in a hole, and false when the part is inside it, as in a boss or a shaft; its `ends` are the two points on its axis where the face starts and stops, so a hole's depth is the distance between them. A circle's `axis` points along its plane's normal, one way or the other: Onshape keeps no direction for it.

```ts
export type Item = ( | { kind: 'face'; id: string; surface: 'plane' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'other'; origin?: Point; normal?: Point; axis?: Point; radius?: number; hole?: boolean; ends?: [Point, Point] } | { kind: 'edge'; id: string; curve: 'line' | 'circle' | 'other'; from?: Point; to?: Point; length?: number; center?: Point; axis?: Point; radius?: number } | { kind: 'vertex'; id: string; point?: Point } ) & { part?: string; feature?: string; path?: string[] };
```

### PartGeometry

Every face, edge and vertex of one part, each an `Item`, with how they meet. An edge has the `faces` it bounds and its `vertices`, a line's from its start to its end. A face has its `loops`.

| Field | Type | Meaning |
|---|---|---|
| `faces` | `(ItemOf<'face'> & { loops: Loop[] })[]` | The part's faces, each with its loops. |
| `edges` | `(ItemOf<'edge'> & { faces: string[]; vertices: string[] })[]` | The part's edges, each with the faces it bounds and its vertices. |
| `vertices` | `ItemOf<'vertex'>[]` | The part's vertices. |

### Loop

A run of a face's edges joined end to end, by their ids, with the vertex each edge starts at. An edge that closes on itself, such as a whole circle, is a loop alone, with no vertex. A face's largest loop comes first. On a flat face that is its outline, which runs anticlockwise seen from the side the face faces, and the loops inside it, its holes and cutouts, run clockwise.

| Field | Type | Meaning |
|---|---|---|
| `edges` | `string[]` | The edges in order around the loop. |
| `vertices` | `string[]` | The vertex each edge starts at, in the same order. |

### Line

A line through the model: the point it passes `through` and its `direction`, which need not be a unit vector, in millimetres. With a `radius`, a rod of that radius around the line.

| Field | Type | Meaning |
|---|---|---|
| `through` | `Point` | A point the line passes through. |
| `direction` | `Point` | The way the line runs. |
| `radius` | `number` | The rod's radius, in millimetres. None, or 0, for the line alone. |

### LineHit

Where a line, or the rod around it, meets a face of a part: Onshape's id of the face, the `part` it is on, and how far along the line the meeting starts and stops, in millimetres from the line's point in its direction: the line runs both ways, so a meeting behind the point is less than 0. A line that crosses a face meets it at one point, so `from` and `to` are the same. A line that crosses a face twice, as across a hole, meets it twice.

| Field | Type | Meaning |
|---|---|---|
| `face` | `string` | Onshape's id of the face. |
| `part` | `string` | The part the face is on. |
| `from` | `number` | Where along the line the meeting starts. |
| `to` | `number` | Where along the line the meeting stops. |

### PickCount

How many items `screen.pick` asks for: exactly a number, or at least `min` and at most `max`.

```ts
export type PickCount = number | { min?: number; max?: number };
```

### ItemOf

The item of a kind: a face for `face`, and so on.

```ts
export type ItemOf<K extends PickKind> = Extract<Item, { kind: K }>;
```

### Selected

Something selected in the Part Studio or Assembly on screen, or under the pointer, by its kind, with Onshape's id for it. A face, edge or vertex is an `Item`. A `point` is one Onshape finds on an edge, such as its midpoint, by the edge's id. A `part` has the id `partStudio.parts` gives, and an `instance` or a `pattern` (a pattern, mirror or replicate) the id `assembly.tree` gives; an instance's `path` is its own path from the top of the Assembly, ending with its id. A `feature` is one of the feature list's or an Assembly's mates, mate connectors and groups, by its id, with Onshape's `type` for it, such as `extrude` or `mate`.

```ts
export type Selected = Item | { kind: 'point'; id: string; point?: Point; path?: string[] } | { kind: 'part'; id: string; name: string } | { kind: 'instance'; id: string; name: string; path: string[] } | { kind: 'pattern'; id: string; name: string } | { kind: 'feature'; id: string; type: string } | { kind: 'folder'; id: string } | { kind: 'other'; id: string };
```

### KeyPress

A key the person pressed while your package held input. `key` is the key as typed, such as `a`, `A` or `ArrowUp`.

| Field | Type | Meaning |
|---|---|---|
| `key` | `string` | The key as typed. |
| `code` | `string` | The key's place on the keyboard, whatever it types, such as `KeyA`. |
| `shift` | `boolean` | Whether Shift was held. |
| `ctrl` | `boolean` | Whether Ctrl was held. |
| `alt` | `boolean` | Whether Alt was held. |
| `meta` | `boolean` | Whether the Windows or Command key was held. |
| `repeat` | `boolean` | Whether the key is held down and repeating. |

### PointerInput

The pointer over the 3D view while your package held input: a press, a move, a release, or a click (a press and release in one place). `x` and `y` are the page's, in pixels. `over` is Onshape's id of what is under the pointer; a click also has `at`, the point in the model clicked.

| Field | Type | Meaning |
|---|---|---|
| `type` | `'down' \| 'move' \| 'up' \| 'click'` | What happened. |
| `x` | `number` | Across the page, in pixels. |
| `y` | `number` | Down the page, in pixels. |
| `over` | `string \| null` | Onshape's id of what is under the pointer, or null. |
| `at` | `Point \| null` | For a click: the point in the model under the pointer, or null over empty space. |

### TopRowItem

A button or readout in the shell's top row, beside the address bar, while a tab where your code runs is on screen.

| Field | Type | Meaning |
|---|---|---|
| `text` | `string` | What it says, at most 40 characters, such as `3 holes`. |
| `icon` | `string` | A Lucide icon's name, such as `ruler`, as lucide.dev lists it. |
| `command` | `string` | One of your commands, which a click runs. Without it, the item is a readout. |
| `title` | `string` | The tooltip. |

### OpenDialog

One of Onshape's feature dialogs, as `dialog.opened` and `screen.dialogRow` tell of it.

| Field | Type | Meaning |
|---|---|---|
| `feature` | `string` | Its feature's kind, such as `extrude` or `mate`. |
| `featureId` | `string` | The feature's id, as `partStudio.features` or `assembly.tree` gives it. A new feature keeps this id once the person accepts it, so it is how you find what you kept for the feature. |
| `isNew` | `boolean` | Whether the dialog makes a new feature, not edits one. |
| `parameters` | `string[]` | The ids of the rows it shows as it opens, such as `depth`, which change as the person works. |

### DialogRow

A row `screen.dialogRow` puts in Onshape's dialogs.

| Field | Type | Meaning |
|---|---|---|
| `render` | `() => void` | Calls your function again for each dialog it shows in, and draws what it answers. |
| `remove` | `() => void` | Takes it out of the dialogs it shows in, and out of the dialogs that open later. Removing it twice does nothing. |

### OnshapeEntry

An entry in Onshape's toolbar or right-click menu: one of your commands, which a click runs, named by its title.

| Field | Type | Meaning |
|---|---|---|
| `command` | `string` | One of your commands. |
| `icon` | `string` | A Lucide icon's name, such as `ruler`. A toolbar entry needs one. |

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
| `host` | `string` | no | The host code: a JavaScript file in the package folder that runs in your package's host, a process of its own, from when something first needs it until it has been idle a while. |
| `asks` | `{ data?: boolean; network?: string[]; onshape?: boolean; programs?: string[] }` | no | What your code may reach: its own data folder, sites on the network, Onshape as the person, and programs. |
| `commands` | `object[]` | no | The commands it adds. Each entry is described below. Without it: `[]`. |
| `panels` | `object[]` | no | The panels its page code draws beside the document or over the 3D view. Each entry is described below. Without it: `[]`. |
| `settings` | `object[]` | no | The settings it adds, in the order the Settings screen shows them. Each entry is described below. Without it: `[]`. |
| `functions` | `object[]` | no | The functions it offers other packages. Each entry is described below. Without it: `[]`. |
| `events` | `object[]` | no | The events it sends, which other packages can hear. Each entry is described below. Without it: `[]`. |
| `needs` | `object[]` | no | The packages it calls or hears, each required or optional. Each entry is described below. Without it: `[]`. |
| `tabs` | `object[]` | no | The tabs of its own it can open, each with a command that opens it. Each entry is described below. Without it: `[]`. |

### Commands

A command your code handles with cadflow.commands.handle: your page code, or your host code for a command in the app place.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `commands[].id` | `string` | yes | The command's id: your package's id, a dot, then a name of its own, such as acme.count. |
| `commands[].title` | `string` | yes | What the palette and the Keys screen show, such as Count the features. |
| `commands[].places` | `("app" \| "onshape" \| "partStudio" \| "assembly" \| "variableStudio" \| "drawing")[]` | no | Where it works. cadflow offers it and runs its keys only there. app stands alone. Without it: `["onshape"]`. |
| `commands[].keys` | `string[]` | no | Suggested keys. They apply only where the person has not chosen otherwise, and the person can change them. |

### Settings

Each setting has these fields, and the fields of its type below.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `settings[].id` | `string` | yes | The setting's id: your package's id, a dot, then a name of its own, such as acme.view. |
| `settings[].title` | `string` | yes | What the Settings screen shows, such as View to turn to. |
| `settings[].description` | `string` | no | One or two sentences under the title on the Settings screen. Without it: `""`. |
| `settings[].was` | `string` | no | The id this setting had in an earlier version, when a release renames it. cadflow moves the person's value from the old id to this one, if it fits this setting. A setting that keeps its id keeps its value with no help. |
| `settings[].section` | `string` | no | A heading the Settings screen puts it under, inside your package's settings, such as Export. Settings with the same section sit together. |
| `settings[].when` | `{ setting: string; is: boolean \| string \| number }` | no | Show this setting only while another setting of your package has a value, such as a format shown only while exporting is on. Your code still reads its value either way. |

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

#### number

A number. Your code reads the number.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `settings[].type` | `"number"` | yes | A number, with a unit if it has one. |
| `settings[].default` | `number` | yes | The number until the person changes it. |
| `settings[].min` | `number` | no | The least number the person can give. |
| `settings[].max` | `number` | no | The greatest number the person can give. |
| `settings[].step` | `number` | no | How far the arrows on the Settings screen move it, such as 0.1. The person can still type any number. |
| `settings[].unit` | `string` | no | What the Settings screen shows after the number, such as mm. Your code reads the number alone. |

```json
{
  "id": "acme.clearance",
  "title": "Hole clearance",
  "type": "number",
  "default": 0.2,
  "min": 0,
  "step": 0.05,
  "unit": "mm"
}
```

#### choices

Several choices from a list. Your code reads the chosen options' values.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `settings[].type` | `"choices"` | yes | Any number of a list. |
| `settings[].options` | `object[]` | yes | The choices, in the order shown. Each entry is described below. |
| `settings[].default` | `string[]` | yes | The values chosen until the person changes them. Each must be one of the options. |

```json
{
  "id": "acme.standards",
  "title": "Standards to offer",
  "type": "choices",
  "options": [
    {
      "value": "iso",
      "label": "ISO"
    },
    {
      "value": "din",
      "label": "DIN"
    }
  ],
  "default": [
    "iso"
  ]
}
```

#### key

Keys the person records on the Settings screen, such as keys your own panel listens for. Your code reads them as the Keys screen writes them, or an empty text for none. cadflow runs nothing on them: a key that runs a command belongs in the command's keys.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `settings[].type` | `"key"` | yes | Keys the person presses. |
| `settings[].default` | `string` | yes | The keys until the person changes them, written as the Keys screen shows keys, such as Alt+Shift+I. Empty for none. |

```json
{
  "id": "acme.insert",
  "title": "Quick-insert key",
  "type": "key",
  "default": "Alt+Shift+I"
}
```

#### colour

A colour. Your code reads it as # and six hex digits in lowercase.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `settings[].type` | `"colour"` | yes | A colour. |
| `settings[].default` | `string` | yes | The colour until the person changes it, such as #e0792f. |

```json
{
  "id": "acme.highlight",
  "title": "Highlight colour",
  "type": "colour",
  "default": "#e0792f"
}
```

#### list

A list of texts the person adds to and takes from. Your code reads the texts in order.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `settings[].type` | `"list"` | yes | A list of texts the person builds up. |
| `settings[].default` | `string[]` | yes | The list until the person changes it. |

```json
{
  "id": "acme.prefixes",
  "title": "Part prefixes",
  "type": "list",
  "default": [
    "BP-"
  ]
}
```

#### folder

A folder the person chooses on the Settings screen. Your code reads its full path, or an empty text while none is chosen. Your host code may read the files in it, and change them with write.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `settings[].type` | `"folder"` | yes | A folder the person chooses. |
| `settings[].default` | `""` | no | Always empty: no folder is chosen until the person chooses one. Without it: `""`. |
| `settings[].write` | `boolean` | no | Whether your host code may also change files in the folder. Without it, it may only read them. Without it: `false`. |

```json
{
  "id": "acme.parts",
  "title": "Parts folder",
  "type": "folder"
}
```

#### secret

A secret, such as an API key or a token, which the person types on the Settings screen or your host code sets with cadflow.secrets.set. cadflow keeps it in the system's key store, never in settings.json, and only your host code reads it, with cadflow.secrets.get. It belongs to this computer: it does not travel with the user folder.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `settings[].type` | `"secret"` | yes | A secret, such as an API key. |

```json
{
  "id": "acme.key",
  "title": "Acme API key",
  "type": "secret"
}
```

### Functions

A function other packages can call with cadflow.functions.call. Your page code, or your host code for a host function, hands cadflow its code with cadflow.functions.handle.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `functions[].id` | `string` | yes | The function's id: your package's id, a dot, then a name of its own, such as acme.features. |
| `functions[].description` | `string` | yes | What it does and answers, for its docs and types. |
| `functions[].args` | `value type` | no | The arguments it takes, as an object type. cadflow refuses a call whose arguments do not fit. Without it, it takes no arguments. |
| `functions[].result` | `value type` | no | What it answers. cadflow refuses an answer that does not fit. Without it, the answer can be any JSON. |
| `functions[].errors` | `{ [key: string]: string }` | no | The errors your code can throw on purpose, as code and meaning. A caller gets an error with that code; an error whose code is not listed reaches the caller as failed. Without it: `{}`. |
| `functions[].host` | `boolean` | no | Whether its code is in your host code, which runs in your host. Without it, it is in your page code and runs in the tab. Without it: `false`. |

```json
{
  "id": "acme.features",
  "description": "Answers how many features the Part Studio on screen has.",
  "args": {
    "type": "object",
    "properties": {
      "failing": {
        "type": "boolean",
        "description": "Count only the features that failed"
      }
    }
  },
  "result": {
    "type": "object",
    "properties": {
      "features": {
        "type": "integer"
      }
    },
    "required": [
      "features"
    ]
  },
  "errors": {
    "wrong-place": "The tab on screen is not a Part Studio."
  }
}
```

### Events

An event your page code sends with cadflow.events.emit, which other packages hear with cadflow.events.on.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `events[].id` | `string` | yes | The event's id: your package's id, a dot, then a name of its own, such as acme.turned. |
| `events[].kind` | `"before" \| "after"` | yes | before: sent just before something your code does, and its handlers run as a chain that can change or stop it. after: sent once it happened. |
| `events[].description` | `string` | yes | When it is sent, for its docs and types. |
| `events[].data` | `value type` | no | What it carries, as an object type. cadflow refuses an event that does not fit. Without it, it carries no fields. |

```json
{
  "id": "acme.turned",
  "kind": "after",
  "description": "Acme turned the view.",
  "data": {
    "type": "object",
    "properties": {
      "view": {
        "type": "string"
      }
    },
    "required": [
      "view"
    ]
  }
}
```

### Needs

A package whose functions your code calls or whose events it hears.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `needs[].id` | `string` | yes | The package's id, such as acme. |
| `needs[].optional` | `boolean` | no | Whether your package also works without it. A required package is turned on first, and your package does not run without it. Without it: `false`. |

```json
{
  "id": "acme"
}
```

```json
{
  "id": "globex",
  "optional": true
}
```

### Tabs

A tab of your own: a page from your package folder, apart from Onshape, that opens beside the Onshape tabs.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `tabs[].id` | `string` | yes | The tab's id: your package's id, a dot, then a name of its own, such as acme.parts. cadflow gives it a command to show it and one to close it, such as acme.parts.show and acme.parts.close. |
| `tabs[].title` | `string` | yes | Its name in the palette, as in Show Parts browser and Close Parts browser. The tab shows the title of its page. |
| `tabs[].page` | `string` | yes | The page the tab shows: an HTML file in the package folder. It and the files it loads come only from the package folder. |
| `tabs[].keys` | `string[]` | no | Suggested keys for its show command. They apply only where the person has not chosen otherwise, and the person can change them. |

```json
{
  "id": "acme.parts",
  "title": "Parts browser",
  "page": "tabs/parts.html"
}
```

### Value types

A function's `args` and `result`, and an event's `data`, are value types: a small part of JSON Schema that cadflow checks each value against where it crosses from one package to another. Each has a `type`: `string`, `number`, `integer`, `boolean`, `null`, `array` or `object`. A string or number can list the only values allowed in `enum`, and a number its `minimum` and `maximum`. An array gives its entries' type in `items`. An object gives its fields in `properties`, and those it must have in `required`; it takes no other fields. Any of them can have a `description`, which the package's docs and types show.

### A whole manifest

The manifest of acme, the made-up package every example uses:

```json
{
  "$schema": "./manifest.schema.json",
  "id": "acme",
  "name": "Acme",
  "version": "1.0.0",
  "developer": "Acme",
  "description": "Counts the features in a Part Studio, turns the model to a chosen view, and reads a parts list.",
  "page": "page.js",
  "host": "host.js",
  "asks": {
    "data": true,
    "network": [
      "example.com"
    ],
    "programs": [
      "git"
    ]
  },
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
    },
    {
      "id": "acme.tally",
      "title": "Tally the parts list",
      "places": [
        "app"
      ]
    }
  ],
  "panels": [
    {
      "id": "acme.panel",
      "title": "Acme",
      "place": "side"
    },
    {
      "id": "acme.bolt",
      "title": "Bolt",
      "place": "side"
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
    },
    {
      "id": "acme.folder",
      "title": "Parts folder",
      "description": "The folder that holds parts.csv.",
      "type": "folder"
    },
    {
      "id": "acme.token",
      "title": "Acme token",
      "description": "Your token for Acme's site.",
      "type": "secret"
    }
  ],
  "functions": [
    {
      "id": "acme.features",
      "description": "Answers how many features the Part Studio on screen has.",
      "args": {
        "type": "object",
        "properties": {
          "failing": {
            "type": "boolean",
            "description": "Count only the features that failed"
          }
        }
      },
      "result": {
        "type": "object",
        "properties": {
          "features": {
            "type": "integer"
          }
        },
        "required": [
          "features"
        ]
      },
      "errors": {
        "wrong-place": "The tab on screen is not a Part Studio."
      }
    },
    {
      "id": "acme.parts",
      "description": "Answers the lines of parts.csv, in the parts folder.",
      "host": true,
      "result": {
        "type": "array",
        "items": {
          "type": "string"
        }
      },
      "errors": {
        "no-folder": "No parts folder is chosen."
      }
    },
    {
      "id": "acme.picture",
      "description": "Answers a bolt's picture from example.com, as base64.",
      "host": true,
      "result": {
        "type": "string"
      }
    }
  ],
  "events": [
    {
      "id": "acme.turning",
      "kind": "before",
      "description": "Acme is about to turn the view. Pass on another view, or stop the turn.",
      "data": {
        "type": "object",
        "properties": {
          "view": {
            "type": "string"
          }
        },
        "required": [
          "view"
        ]
      }
    },
    {
      "id": "acme.turned",
      "kind": "after",
      "description": "Acme turned the view.",
      "data": {
        "type": "object",
        "properties": {
          "view": {
            "type": "string"
          }
        },
        "required": [
          "view"
        ]
      }
    }
  ]
}
```

## Outside control operations

Every operation runs the same way from the command line (`cadflow call <name> <json>`), over JSON-RPC (the method is the name) and over MCP (the tool is the name). Access is the level a client needs: read, act or full. Besides the errors listed, any call can end with `unknown-operation`, `invalid-args`, `not-allowed` or `internal`. MCP also offers a program with act access each function of the packages the person lets outside programs call, as a tool named by its id, which runs as `functions.call` does.

### app.quit

Close cadflow by its windows, the way a person would, through the app.quit command, which a package's chain can stop. Answers before it closes. Access: act.

Arguments: none.

Answers: `{ stoppedBy?: string }`

### commands.list

List every command, with its keys and whether it can run now. Access: read.

Arguments: none.

Answers: `{ commands: { id: string; title: string; keys: string[]; available: boolean; package?: string; takes?: string }[] }`

### commands.run

Run a command, as its key or the palette would, and answer what it gave back. It runs through its chain first, so a package listening for command.running in the tab on screen can act before it, change its arguments or stop it. The commands that manage packages, such as packages.turnOff, skip the chain, so no package can stop them, and need the access of the operation of the same name. A package's command runs in the tab on screen. Access: act.

Arguments:

- `id`: `string`.
- `args` (optional): `{ [key: string]: JSON }`. Arguments for the command, which a package's command gets as an object. What one of cadflow's own must be given is its takes in commands.list. tabs.close may take a tab's id as id, and closes the tab on screen without one.

Answers: `{ result?: JSON; stoppedBy?: string }`

Errors:

- `command-not-found`: There is no command with that id.
- `not-available`: The command cannot run now, or not in the place on screen.
- `not-allowed`: Only the person can run this command, from a key or the palette.
- `refused`: The person refused a change the command made, or it may only read; what it did before that stays done.
- `failed`: The command ran and failed. The message says why.

### docs.read

Read the developer docs of the cadflow that answers, so they match it exactly. llms.txt says where each part of the docs is and links to the rest by path, such as reference.md or guides/01_first-package.md; cadflow.d.ts holds the api's types for a package's code; manifest.schema.json is the JSON Schema of a package's manifest.json. Access: read.

Arguments:

- `file` (optional): `string`. Which file to read: llms.txt, a path it links to, cadflow.d.ts or manifest.schema.json. Without it: `"llms.txt"`.

Answers: `{ version: string; file: string; text: string }`

Errors:

- `no-file`: The docs have no file at that path. llms.txt links to every file they have.

### events.read

Read what happened in cadflow since it started: tabs opened, closed, switched and navigated, commands finished, documents opened and closed, packages and settings changed, the place, the model and the selection changed, and the person going idle and coming back. Also the events that packages declare, by their ids such as acme.views.turned, from the packages the person lets outside programs call: an after-event once it is sent, a before-event once its handlers let it go ahead, with what they changed. Pass `next` back as `after` with `wait` to follow them. model.changed, selection.changed and packages' events come only while a program reads them. Access: read.

Arguments:

- `after` (optional): `number`. Only events after this seq. Without it, the latest events.
- `names` (optional): `("tab.opened" | "tab.closed" | "tab.switched" | "tab.navigated" | "command.finished" | "document.opened" | "document.closed" | "package.changed" | "setting.changed" | "person.idle" | "person.active" | "place.changed" | "model.changed" | "selection.changed" | string)[]`. Only these events, cadflow's or packages'. Without it, every one.
- `limit` (optional): `number`. Without it: `200`.
- `wait` (optional): `boolean`. If no event matches yet, wait for one, for up to 25 seconds. Without it: `false`.

Answers: `{ events: ({ seq: number; time: string; name: "tab.opened" | "tab.closed" | "tab.switched" | "tab.navigated" | "command.finished" | "document.opened" | "document.closed" | "package.changed" | "setting.changed" | "person.idle" | "person.active" | "place.changed" | "model.changed" | "selection.changed" | string; tab?: number; data: { [key: string]: JSON } })[]; next: number }`

### functions.call

Call a package's function, as another package would, or one of the toolkit's by its name in cadflow.d.ts, such as cadflow.document.info, and answer what it gave back: a page function or the toolkit's in the tab on screen, a host function in the package's host, with no tab needed. The person must first allow outside programs to call a package's functions, on the Packages screen; the toolkit's need no allowing. Access: act.

Arguments:

- `id`: `string`. The function's id, such as acme.features.
- `args` (optional): `{ [key: string]: JSON }`. Its arguments, which must fit its manifest.
- `tab` (optional): `number`. The tab you mean, from tabs.list, which must be the tab on screen. Without it, the tab on screen.

Answers: `{ result?: JSON; error?: { code: string; message: string } }`

Errors:

- `package-not-found`: No package in the packages folder offers the function.
- `not-allowed`: The person has not let outside programs call the package's functions.
- `package-off`: The package is off, missing or broken, or has not started in the tab on screen.
- `function-not-found`: The package, or cadflow, offers no function with that id.
- `invalid-args`: The arguments do not fit the function's manifest. The message names the field.
- `no-handler`: The package runs, but its code has not handed cadflow the function.
- `not-available`: No tab is open, the tab you named has no page yet, the tab is not an Onshape document or not ready, or the part of Onshape's page the function needs is off.
- `failed`: The function failed, answered something its manifest does not allow, or did not finish in time.
- `host-stopped`: The package's host stopped before it answered: it stopped by itself, stopped answering, or used too much memory. The next call starts it again.
- `host-off`: The package's host stopped twice, or its code failed as it started, so cadflow left it off until the package changes or is turned off and on.
- `tab-not-found`: No open tab has that id.
- `not-on-screen`: The tab you named is not on screen: switch to it first.

### keys.add

Bind keys to a command. The binding is saved to keys.json. A key runs its command as the person, without asking, so it needs full access. Access: full.

Arguments:

- `keys`: `string`. Such as Ctrl+Shift+T, or Ctrl+K Ctrl+S.
- `command`: `string`.
- `inText` (optional): `boolean`. Run it while typing in a text box too.

Answers: `{}`

Errors:

- `not-saved`: keys.json could not be written.
- `not-allowed`: Only the person can bind a key to this command, on the Keys screen.
- `command-not-found`: There is no command with that id.
- `invalid-keys`: cadflow cannot read those keys.

### keys.change

Give a binding new keys, in one save. Your own binding keeps whether it runs in text boxes. A key runs its command as the person, without asking, so it needs full access. Access: full.

Arguments:

- `command`: `string`.
- `from`: `string`. The keys it has now.
- `to`: `string`. The new keys.
- `source`: `"cadflow" | "you"`. Which binding: yours, or the one cadflow suggests.
- `row` (optional): `{ entry: number; inText: boolean }`. For one of yours, which one, as keys.list showed it. Refused if keys.json has changed since.

Answers: `{}`

Errors:

- `not-saved`: keys.json could not be written.
- `not-allowed`: Only the person can bind a key to this command, on the Keys screen.
- `invalid-keys`: cadflow cannot read the new keys.
- `binding-not-found`: No binding has those keys and that command.

### keys.list

List every binding with its command, keys, place and source, and any mistakes in keys.json. Access: read.

Arguments: none.

Answers: `{ bindings: ({ keys: string; command: string; place: "app"; source: "cadflow" | "you"; inText: boolean; runs: boolean; runsInText: boolean; clashesWith: string[]; entry?: number; package?: string })[]; problems: { file: string; line?: number; message: string; package?: string }[] }`

### keys.remove

Take a binding away, the person's own or one cadflow suggested. The person's keys are theirs to keep, so it needs full access. Access: full.

Arguments:

- `keys`: `string`.
- `command`: `string`.
- `source` (optional): `"cadflow" | "you"`. Which binding, when yours and cadflow's have the same keys. Without it, yours.
- `row` (optional): `{ entry: number; inText: boolean }`. For one of yours, which one, as keys.list showed it. Refused if keys.json has changed since.

Answers: `{}`

Errors:

- `not-saved`: keys.json could not be written.
- `binding-not-found`: No binding has those keys and that command.

### logs.read

Read the log lines written since cadflow started. Earlier runs' logs stay in the user folder's logs folder. Access: read.

Arguments:

- `after` (optional): `number`. Only lines after this seq. Without it, the latest lines.
- `grep` (optional): `string`. Only lines containing this text, ignoring case.
- `limit` (optional): `number`. Without it: `200`.
- `wait` (optional): `boolean`. If no line matches yet, wait for one, for up to 25 seconds. Without it: `false`.

Answers: `{ lines: ({ seq: number; time: string; level: "info" | "warn" | "error"; source: string; message: string })[]; next: number }`

### packages.agree

Install a package that waits for review and turn it on, or apply an update that waits because it asks for more. Installing and turning on are one step: if the package cannot be turned on, nothing is installed and it still waits. The install or update finishes whole or changes nothing. It runs the command of the same name. Access: full.

Arguments:

- `id`: `string`. The waiting package's id.
- `review` (optional): `string`. The review value of what the person saw: the package's review, or its update's. If something else waits now, nothing is installed.

Answers: `{ package: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string } }`

Errors:

- `nothing-waiting`: No install or update of that package waits for review.
- `changed`: What waits is not what was reviewed: another release, or a picked folder that changed since. Review it again.
- `needs`: It cannot be turned on: a package it requires is missing or cannot be used. The message names it. Nothing was installed.
- `invalid`: It cannot be turned on: its manifest has a mistake. Nothing was installed.
- `installed`: A package with that id was installed meanwhile. Remove it first.
- `not-saved`: The packages folder or packages.json could not be written. Nothing changed.
- `other-repository`: An update's address now holds another repository than the one the package was installed from. The update is dropped, and the package's refused says so.
- `no-release`: GitHub has no repository at an update's address. Nothing changed, and the update still waits.
- `github-failed`: GitHub could not be reached, refused the request, or sent something cadflow could not read. The message says which.

### packages.allowOutside

Let outside programs call a package's functions and hear its events, or stop them. Only the person can allow it, from the Packages screen or by editing packages.json; an outside program can stop it but not allow it. Saved to packages.json. Access: full.

Arguments:

- `id`: `string`.
- `allowed`: `boolean`.

Answers: `{ package: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string } }`

Errors:

- `package-not-found`: No package in the user folder has that id.
- `not-saved`: packages.json could not be written.
- `not-allowed`: An outside program asked to allow it. Only the person can.

### packages.checkUpdates

Look for a newer release of each package installed from GitHub. One that asks for nothing more than the installed version is installed at once, whole or not at all, and keeps the person's settings. One that asks for more waits for packages.agree. cadflow also checks by itself, on the schedule of its own updates. Access: full.

Arguments: none.

Answers: `{ updated: string[]; waiting: string[]; failed: { id: string; message: string }[] }`

### packages.chooseFolder

Ask the person to pick a package folder in a dialog, then get it ready to install as packages.install does, on the Packages screen. It runs the packages.addFolder command, so a package listening for command.running hears it. Answers no package when the person cancels. Access: full.

Arguments: none.

Answers: `{ package?: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string }; stoppedBy?: string }`

Errors:

- `bad-address`: The address names no GitHub repository and no folder on this computer.
- `no-release`: GitHub has no release of the repository, or the repository is private and the GitHub CLI is not signed in to an account that can read it.
- `no-archive`: The latest release has no cadflow-package.json, or it does not name an archive attached to the release.
- `hash-mismatch`: The archive does not match the SHA-512 in the release's cadflow-package.json, so cadflow refused it.
- `too-large`: The archive is larger than cadflow takes.
- `github-failed`: GitHub could not be reached, refused the request, or sent something cadflow could not read. The message says which.
- `invalid`: The archive or folder holds no package cadflow can use. The message names the file and line.
- `installed`: A package with that id, or one that starts the same way, is already installed. Remove it first.
- `waiting`: A package with that id already waits for review. Install it or cancel it first.

### packages.decline

Drop an install or an update that waits for review. Nothing is installed. A declined update is offered again when the next check finds it. Access: full.

Arguments:

- `id`: `string`.

Answers: `{}`

Errors:

- `nothing-waiting`: No install or update of that package waits for review.

### packages.dev

Load a package from a folder on this computer where it is, and run it: a developer's one call after each build, as `cadflow dev` makes. A package loaded from that folder is read again and restarted in every tab, or turned on if it is off. Otherwise it is installed from the folder and turned on at once, with no review, since the program asking holds full access. It runs the packages.reload, packages.turnOn or packages.agree command. Access: full.

Arguments:

- `folder`: `string`. The package folder's full path.

Answers: `{ package: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string }; logAfter: number }`

Errors:

- `bad-address`: The address names no GitHub repository and no folder on this computer.
- `no-release`: GitHub has no release of the repository, or the repository is private and the GitHub CLI is not signed in to an account that can read it.
- `no-archive`: The latest release has no cadflow-package.json, or it does not name an archive attached to the release.
- `hash-mismatch`: The archive does not match the SHA-512 in the release's cadflow-package.json, so cadflow refused it.
- `too-large`: The archive is larger than cadflow takes.
- `github-failed`: GitHub could not be reached, refused the request, or sent something cadflow could not read. The message says which.
- `invalid`: The archive or folder holds no package cadflow can use. The message names the file and line.
- `installed`: A package with that id, or one that starts the same way, is already installed. Remove it first.
- `waiting`: A package with that id already waits for review. Install it or cancel it first.
- `package-not-found`: No package in the user folder has that id.
- `needs`: It cannot be turned on: a package it requires is missing or cannot be used. The message names it.
- `changed`: The folder changed while it was read. Run it again.
- `not-saved`: The packages folder or packages.json could not be written. Nothing changed.

### packages.docs

A package's reference, made from its manifest: its functions, events, commands and settings in Markdown, and the TypeScript types of its functions and events. Save the types beside your page code, next to cadflow.d.ts, and calls to its functions are checked. Access: read.

Arguments:

- `id`: `string`.

Answers: `{ markdown: string; types: string }`

Errors:

- `package-not-found`: No package in the user folder has that id.
- `invalid`: The package cannot be used: its manifest has a mistake.

### packages.eval

Run code in a package's world in a tab, as its page code runs, and answer what it returns. The code is the body of an async function: it reaches the package's `cadflow`, can await, and answers with `return`, such as `return await cadflow.partStudio.features()`. The answer must turn into JSON. Without a tab, the tab on screen. Access: full.

Arguments:

- `id`: `string`. The package whose world runs the code.
- `code`: `string`.
- `tab` (optional): `number`. The tab's id, from tabs.list.

Answers: `{ result?: JSON; error?: { code: string; message: string } }`

Errors:

- `package-not-found`: No package in the user folder has that id.
- `tab-not-found`: No open tab has that id.
- `package-off`: The package is off, or has not started in the tab.
- `not-available`: No tab is open, or the tab has no page yet or is not an Onshape document.
- `invalid-args`: The code does not parse. The message says where.
- `failed`: Its answer could not be turned into JSON, the package stopped first, or it did not finish within 60 seconds.

### packages.install

Get a package ready to install, from a GitHub repository's latest release or from a folder on this computer, and show it on the Packages screen for the person to review. A release's archive is downloaded and checked against the SHA-512 in its cadflow-package.json. Nothing is installed until packages.agree: until then the packages folder and packages.json are unchanged. Access: full.

Arguments:

- `from`: `string`. A GitHub repository, as owner/repo or its address such as https://github.com/acme/notes, or a folder's full path.

Answers: `{ package: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string } }`

Errors:

- `bad-address`: The address names no GitHub repository and no folder on this computer.
- `no-release`: GitHub has no release of the repository, or the repository is private and the GitHub CLI is not signed in to an account that can read it.
- `no-archive`: The latest release has no cadflow-package.json, or it does not name an archive attached to the release.
- `hash-mismatch`: The archive does not match the SHA-512 in the release's cadflow-package.json, so cadflow refused it.
- `too-large`: The archive is larger than cadflow takes.
- `github-failed`: GitHub could not be reached, refused the request, or sent something cadflow could not read. The message says which.
- `invalid`: The archive or folder holds no package cadflow can use. The message names the file and line.
- `installed`: A package with that id, or one that starts the same way, is already installed. Remove it first.
- `waiting`: A package with that id already waits for review. Install it or cancel it first.

### packages.list

List the packages in the user folder's packages folder, with what each adds and whether it is on. The ones that are on come first, in the order they run. Access: read.

Arguments: none.

Answers: `{ packages: ({ id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string })[]; installs: ({ id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string })[]; problems: { file: string; line?: number; message: string; package?: string }[] }`

### packages.log

Read a package's log since cadflow started: each event it handled, command it ran and function it answered, how long each took, what it called, and what failed, with the place in your source. Kept in memory, the latest few hundred entries per package. Failures also go to cadflow's log. Access: read.

Arguments:

- `id`: `string`.
- `after` (optional): `number`. Only entries after this seq. Without it, the latest entries.
- `limit` (optional): `number`. Without it: `200`.
- `wait` (optional): `boolean`. If no entry is there yet, wait for one, for up to 25 seconds. Without it: `false`.

Answers: `{ entries: ({ seq: number; time: string; package: string; kind: "started" | "event" | "command" | "function" | "call" | "sent" | "screen"; name: string; ms?: number; error?: { code?: string; message: string; at?: string; stack?: string[] }; values?: JSON })[]; next: number }`

Errors:

- `package-not-found`: No package in the user folder has that id.

### packages.move

Move a package that is on to another place in the order packages run in, counted from 0. When packages handle the same event, the one earlier in the order runs first. Saved to packages.json, and it applies at once, with no restart. It runs the command of the same name. Access: act.

Arguments:

- `id`: `string`.
- `index`: `number`. Its new place. Past the end means last.

Answers: `{ packages: ({ id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string })[] }`

Errors:

- `package-not-found`: No package in the user folder has that id.
- `not-saved`: packages.json could not be written.
- `not-on`: The package is off: only packages that are on have a place in the order.

### packages.reload

Read a package again from its folder and restart its code in every tab, as after a rebuild. It runs the command of the same name. Access: full.

Arguments:

- `id`: `string`.

Answers: `{ package: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string } }`

Errors:

- `package-not-found`: No package in the user folder has that id.

### packages.remove

Remove a package: turn it off and delete its folder from the packages folder. A package loaded from a folder the person picked is only forgotten; its folder stays. The person's values for its settings stay in settings.json, ready for when it comes back, unless settings is true. Its secrets are cleared either way. Access: full.

Arguments:

- `id`: `string`.
- `settings` (optional): `boolean`. Also remove the person's values for its settings from settings.json. Without it: `false`.

Answers: `{}`

Errors:

- `package-not-found`: No package in the user folder has that id.
- `not-saved`: The package, its secrets, its settings or packages.json could not be changed. The message says whether the package is still installed, and whether its secrets are cleared.

### packages.search

Search GitHub for repositories marked with the cadflow-package topic: public ones, and, for a caller with full access, the private ones the person's GitHub account can read when the GitHub CLI is signed in. Install one with packages.install. Access: read.

Arguments:

- `words` (optional): `string`. Words to search for. Empty lists every package repository. Without it: `""`.

Answers: `{ results: { repo: string; description: string; stars: number; installed: boolean }[] }`

Errors:

- `github-failed`: GitHub could not be reached or refused the search. The message says why, such as its limit on requests.

### packages.turnOff

Turn a package off: its commands, bindings and settings go at once, and every tab its code ran in loads again, which is the only way to stop that code. Saved to packages.json. It runs the command of the same name. Access: act.

Arguments:

- `id`: `string`.

Answers: `{ package: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string } }`

Errors:

- `package-not-found`: No package in the user folder has that id.
- `not-saved`: packages.json could not be written.

### packages.turnOn

Turn a package on: its code runs in every Onshape tab and its commands, bindings and settings appear. Saved to packages.json. It runs the command of the same name. Access: full.

Arguments:

- `id`: `string`.

Answers: `{ package: { id: string; name: string; version: string; developer: string; description: string; folder: string; on: boolean; state: "off" | "on" | "failed" | "waiting" | "invalid"; problem?: string; commands: ({ id: string; title: string; places: ("app" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing")[]; keys: string[] })[]; settings: { id: string; title: string; secret: boolean }[]; functions: { id: string; description: string }[]; events: ({ id: string; kind: "before" | "after" })[]; needs: { id: string; optional: boolean }[]; outside: boolean; reaches: string[]; host?: { state: "stopped" | "starting" | "running" | "off"; pid?: number; problem?: string }; source: { type: "github"; repo: string; tag: string } | { type: "folder"; path: string } | { type: "copied" }; review?: string; update?: { version: string; tag: string; review: string; reaches: string[] }; refused?: string } }`

Errors:

- `package-not-found`: No package in the user folder has that id.
- `not-saved`: packages.json could not be written.
- `invalid`: The package cannot be used: its manifest has a mistake.
- `needs`: A package it requires is missing or cannot be used. The message names it.

### programs.approve

Pair the program waiting to pair, at the access it asked for or lower. Only the person can approve, on the Programs screen. Access: full.

Arguments:

- `access` (optional): `"read" | "act" | "full"`. The access to give it, no more than it asked for. Leave it out to give what it asked for.

Answers: `{ program: { id: string; name: string; access: "read" | "act" | "full"; changes: "read" | "ask" | "allow"; documents: ({ id: string; name: string; changes: "read" | "ask" | "allow" })[]; paired: string; lastActed: string | null } }`

Errors:

- `nothing-waiting`: No program is waiting to pair.
- `not-allowed`: An outside program asked to approve. Only the person can.
- `too-much`: The access is more than the program asked for.
- `not-saved`: programs.json could not be written. Nothing was paired.

### programs.decline

Turn away the program waiting to pair. Access: full.

Arguments: none.

Answers: `{}`

Errors:

- `nothing-waiting`: No program is waiting to pair.

### programs.list

List the paired programs, and the program waiting to pair if one is. Access: full.

Arguments: none.

Answers: `{ programs: ({ id: string; name: string; access: "read" | "act" | "full"; changes: "read" | "ask" | "allow"; documents: ({ id: string; name: string; changes: "read" | "ask" | "allow" })[]; paired: string; lastActed: string | null })[]; waiting: { name: string; access: "read" | "act" | "full" } | null }`

### programs.revoke

Unpair a program: its token stops working at once and its open connections close. Access: full.

Arguments:

- `id`: `string`.

Answers: `{}`

Errors:

- `program-not-found`: No paired program has that id.
- `not-saved`: programs.json could not be written. The program is unpaired until cadflow closes.

### programs.setChanges

Choose what a program at act access may do to models: read, ask before each change, or allow. With document, only in that document, and null changes forgets the choice there. Only the person can choose, on the Programs screen or the palette. Access: full.

Arguments:

- `id`: `string`.
- `changes`: `"read" | "ask" | "allow" | null`.
- `document` (optional): `{ id: string; name: string }`.

Answers: `{ program: { id: string; name: string; access: "read" | "act" | "full"; changes: "read" | "ask" | "allow"; documents: ({ id: string; name: string; changes: "read" | "ask" | "allow" })[]; paired: string; lastActed: string | null } }`

Errors:

- `program-not-found`: No paired program has that id.
- `not-allowed`: An outside program asked. Only the person can choose.
- `not-act`: The program does not have act access: one at read access only reads, one at full access changes freely.
- `invalid-args`: null changes needs a document: a program always has a choice of its own.
- `not-saved`: programs.json could not be written. Nothing changed.

### screen.ask

Ask the person a question in a tab's Onshape page, with one to four choices as buttons, and answer the one they pressed, or null when they pressed Esc or nobody answered within five minutes. The first choice is the main one. Each choice names its action, such as 'Replace bolts', not 'Yes'. Access: act.

Arguments:

- `question`: `string`.
- `choices`: `string[]`.
- `tab` (optional): `number`. The tab, from tabs.list. Without it, the tab on screen.

Answers: `{ choice: string | null }`

Errors:

- `tab-not-found`: No open tab has that id.
- `not-available`: No tab is open, or the tab has no page yet, is not an Onshape document or is still loading, so nothing can show in it.
- `screen-off`: What outside programs show was turned off in the tab after it failed. It comes back when the tab reloads.
- `busy`: A package or another program is already asking the person something, or taking their input, in the tab.

### screen.label

Pin a short label in a tab's Onshape page: at a point in the model, where it follows the view, or beside the pointer. Answers its id for screen.update and screen.remove. It stays until it is removed, the program is unpaired, or the tab reloads. Access: act.

Arguments:

- `text`: `string`.
- `at`: `JSON[] | "pointer"`. A point in the model, or "pointer" to follow the pointer.
- `tab` (optional): `number`. The tab, from tabs.list. Without it, the tab on screen.

Answers: `{ id: number }`

Errors:

- `tab-not-found`: No open tab has that id.
- `not-available`: No tab is open, or the tab has no page yet, is not an Onshape document or is still loading, so nothing can show in it.
- `screen-off`: What outside programs show was turned off in the tab after it failed. It comes back when the tab reloads.

### screen.pick

Let the person pick faces, edges or vertices in the 3D view of a tab, with the prompt shown, and answer what they picked, each as cadflow.d.ts's Item with the point they clicked, or null when they pressed Esc or nobody finished within five minutes. Enter finishes a pick of several. Access: act.

Arguments:

- `kind`: `"face" | "edge" | "vertex" | ("face" | "edge" | "vertex")[]`. What can be picked.
- `prompt`: `string`. What to pick, such as "Pick a face to measure".
- `count` (optional): `number | { min?: number; max?: number }`. How many: exactly a number, or { min, max }. Without it, one.
- `tab` (optional): `number`. The tab, from tabs.list. Without it, the tab on screen.

Answers: `{ picked: { [key: string]: JSON }[] | null }`

Errors:

- `tab-not-found`: No open tab has that id.
- `not-available`: No tab is open, or the tab has no page yet, is not an Onshape document or is still loading, so nothing can show in it.
- `screen-off`: What outside programs show was turned off in the tab after it failed. It comes back when the tab reloads.
- `busy`: A package or another program is already asking the person something, or taking their input, in the tab.
- `wrong-place`: The tab is not a Part Studio or an Assembly, where there is a 3D view to pick in.

### screen.progress

Show a progress note at the bottom of a tab's 3D view, and answer its id for screen.update and screen.remove. It stays until it is removed, the program is unpaired, or the tab reloads. Access: act.

Arguments:

- `text`: `string`.
- `done` (optional): `number`. How much is done, from 0 to 1. Without it, no bar shows.
- `tab` (optional): `number`. The tab, from tabs.list. Without it, the tab on screen.

Answers: `{ id: number }`

Errors:

- `tab-not-found`: No open tab has that id.
- `not-available`: No tab is open, or the tab has no page yet, is not an Onshape document or is still loading, so nothing can show in it.
- `screen-off`: What outside programs show was turned off in the tab after it failed. It comes back when the tab reloads.

### screen.remove

Take away a progress note or a label this program showed. Taking away one that is already gone does nothing. Access: act.

Arguments:

- `id`: `number`. What screen.progress or screen.label answered.

Answers: `{}`

### screen.update

Change what a progress note or a label says, how much of a progress note is done, or move a label at a point to another point. Access: act.

Arguments:

- `id`: `number`. What screen.progress or screen.label answered.
- `text` (optional): `string`.
- `done` (optional): `number`. A progress note's part done.
- `at` (optional): `JSON[]`. A point label's new point.

Answers: `{}`

Errors:

- `not-found`: Nothing this program showed has that id: it was removed, or its tab reloaded or closed.
- `invalid-args`: done is only for a progress note, and at only for a label at a point.

### settings.chooseFolder

Ask the person to choose a folder for a folder setting in a dialog, and set it. A package's host code may then read the files in it, and change them when the setting allows. Answers no setting when the person cancels. Access: full.

Arguments:

- `id`: `string`.

Answers: `{ setting?: { id: string; title: string; description: string; group: string; type: "boolean" | "choice" | "text" | "number" | "choices" | "key" | "colour" | "list" | "folder" | "secret"; options?: { value: string; label: string }[]; min?: number; max?: number; step?: number; unit?: string; section?: string; when?: { setting: string; is: boolean | string | number }; default: boolean | string | number | string[]; value: boolean | string | number | string[]; changed: boolean; package?: string } }`

Errors:

- `setting-not-found`: There is no setting with that id.
- `not-saved`: settings.json could not be written.
- `not-a-folder`: The setting is not a folder setting.
- `invalid-value`: cadflow cannot give that folder to a package. The message says why.

### settings.list

List cadflow's settings with their values and defaults, and any mistakes in settings.json. Access: read.

Arguments: none.

Answers: `{ settings: ({ id: string; title: string; description: string; group: string; type: "boolean" | "choice" | "text" | "number" | "choices" | "key" | "colour" | "list" | "folder" | "secret"; options?: { value: string; label: string }[]; min?: number; max?: number; step?: number; unit?: string; section?: string; when?: { setting: string; is: boolean | string | number }; default: boolean | string | number | string[]; value: boolean | string | number | string[]; changed: boolean; package?: string })[]; problems: { file: string; line?: number; message: string; package?: string }[] }`

### settings.reset

Put a setting back to its default. For a secret, clear it. Access: act.

Arguments:

- `id`: `string`.

Answers: `{ setting: { id: string; title: string; description: string; group: string; type: "boolean" | "choice" | "text" | "number" | "choices" | "key" | "colour" | "list" | "folder" | "secret"; options?: { value: string; label: string }[]; min?: number; max?: number; step?: number; unit?: string; section?: string; when?: { setting: string; is: boolean | string | number }; default: boolean | string | number | string[]; value: boolean | string | number | string[]; changed: boolean; package?: string } }`

Errors:

- `setting-not-found`: There is no setting with that id.
- `not-saved`: settings.json could not be written.
- `not-allowed`: An outside program needs full access to clear a secret.

### settings.set

Change a setting. It applies at once and is saved to settings.json, or for a secret, encrypted with the system's key store. An empty secret clears it. Access: act.

Arguments:

- `id`: `string`.
- `value`: `boolean | string | number | string[]`.

Answers: `{ setting: { id: string; title: string; description: string; group: string; type: "boolean" | "choice" | "text" | "number" | "choices" | "key" | "colour" | "list" | "folder" | "secret"; options?: { value: string; label: string }[]; min?: number; max?: number; step?: number; unit?: string; section?: string; when?: { setting: string; is: boolean | string | number }; default: boolean | string | number | string[]; value: boolean | string | number | string[]; changed: boolean; package?: string } }`

Errors:

- `setting-not-found`: There is no setting with that id.
- `not-saved`: settings.json could not be written.
- `invalid-value`: The value does not fit the setting.
- `not-allowed`: A folder setting gives a package's host its files, and a secret is the person's to give a package or take away, so an outside program needs full access to set either.

### shell.notify

Tell the person something, as a package's notify does: a short notice in the shell, and with system, the computer's own notification too while cadflow is not in front. A click on that brings cadflow forward. Such as when a program waits on the person. Access: act.

Arguments:

- `text`: `string`.
- `system` (optional): `boolean`. Also the computer's own notification, while cadflow is not in front.

Answers: `{}`

### shell.show

Show the palette, or the keys, settings, packages or programs screen, or close the one open with null. Access: act.

Arguments:

- `screen`: `"palette" | "keys" | "settings" | "packages" | "programs" | null`.
- `search` (optional): `string`. Text to put in the screen's search box, such as a package's name.

Answers: `{}`

### tabs.close

Close a tab. A package in the tab listening for tab.closing can stop it, as to ask the person first. Access: act.

Arguments:

- `id`: `number`. The tab's id, from tabs.list.

Answers: `{ stoppedBy?: string }`

Errors:

- `tab-not-found`: No open tab has that id.

### tabs.list

List the open tabs, in order. Access: read.

Arguments: none.

Answers: `{ tabs: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string; window?: true }[] }`

### tabs.move

Move a tab to a place in the tab strip, counted from 0. Access: act.

Arguments:

- `id`: `number`. The tab's id, from tabs.list.
- `index`: `number`. Past the end means last.

Answers: `{ tabs: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string; window?: true }[] }`

Errors:

- `tab-not-found`: No open tab has that id.
- `not-available`: That tab is in a window of its own: move it back to the strip first.

### tabs.navigate

Go to what was typed in the address bar: an address, or words to search for. Without an id, the tab on screen. Access: act.

Arguments:

- `id` (optional): `number`. The tab's id, from tabs.list.
- `to`: `string`.

Answers: `{ tab: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string; window?: true } }`

Errors:

- `tab-not-found`: No open tab has that id.
- `no-tab`: No tab is open.

### tabs.open

Open a page in a new tab and show it. Access: act.

Arguments:

- `url`: `string`. An http or https address.

Answers: `{ tab: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string; window?: true } }`

### tabs.reopen

Open the tab closed last again, at its address. Access: act.

Arguments: none.

Answers: `{ tab: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string; window?: true } }`

Errors:

- `nothing-closed`: No tab has been closed since cadflow started.
- `cancelled`: A package's command.running handler stopped it.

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

Answers: `{ tab: { id: number; url: string; title: string; active: boolean; loading: boolean; canGoBack: boolean; canGoForward: boolean; favicon?: string; window?: true } }`

Errors:

- `tab-not-found`: No open tab has that id.

### toolkit.checks

What the toolkit found in a tab's Onshape page at its last self-test, and the place on screen. A piece that failed turns off only the functions that need it. Without an id, the tab on screen. Access: read.

Arguments:

- `id` (optional): `number`. The tab's id, from tabs.list.

Answers: `{ place: "none" | "onshape" | "partStudio" | "assembly" | "variableStudio" | "drawing"; tested: boolean; checks: { piece: string; ok: boolean; message?: string }[] }`

Errors:

- `tab-not-found`: No open tab has that id.
- `not-available`: No tab is open, or the tab has no page yet: switch to it first.

### window.screenshot

Take a picture of the window as it is on screen: the shell and the tab on screen. Access: read.

Arguments: none.

Answers: `{ png: string; width: number; height: number }`

Errors:

- `not-on-screen`: The window is not drawn: it is covered, minimised or on a locked screen.
- `code-on-screen`: A GitHub sign-in code is on screen. Whoever enters it signs the person's GitHub CLI in, so no outside program sees the window until the sign-in ends.
