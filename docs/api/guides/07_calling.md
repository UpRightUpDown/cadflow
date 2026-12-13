# Call another package

A package can offer functions to other packages and send events of its own. Another package calls those functions and hears those events the same way it calls cadflow's toolkit and hears cadflow's events. Every call goes through cadflow, which checks who calls, checks the arguments and the answer against the manifest, and turns any failure into an error with a `code`.

This guide uses two made-up packages: `acme`, which offers a function and sends an event, and `initech`, which uses them.

## Offer a function

To offer a function, declare it in your manifest, then hand cadflow its code. The manifest gives its id, what it does, what it takes in `args`, what it answers in `result`, and the errors your code throws on purpose:

```json manifest
{
  "id": "acme",
  "name": "Acme",
  "version": "1.0.0",
  "developer": "Acme",
  "page": "page.js",
  "functions": [
    {
      "id": "acme.features",
      "description": "Answers how many features the Part Studio on screen has.",
      "args": { "type": "object", "properties": { "failing": { "type": "boolean", "description": "Count only the features that failed" } } },
      "result": { "type": "object", "properties": { "features": { "type": "integer" } }, "required": ["features"] },
      "errors": { "wrong-place": "The tab on screen is not a Part Studio." }
    }
  ]
}
```

A function's id is its own: it can match a command's id, as `acme.count` could name both. `args` and `result` are value types, a small part of JSON Schema that the reference describes under **Value types**. An object takes only the fields it lists.

Your page code hands cadflow the function's code with `cadflow.functions.handle`. The code gets the arguments, already checked, and who called. What it returns is the answer:

```ts
cadflow.functions.handle('acme.features', async (args, info) => {
  const features = await cadflow.partStudio.features();
  const counted = args.failing ? features.filter((feature) => feature.state === 'error') : features;
  cadflow.log(`${info.caller} asked how many features there are.`);
  return { features: counted.length };
});
```

To fail on purpose, throw an error whose `code` is one the manifest lists in `errors`. The codes cadflow gives a call itself, such as `failed` or `package-off`, cannot be listed. The caller gets that code. Any other error reaches the caller as `failed`. The toolkit's own errors keep their codes the same way, so `cadflow.partStudio.features()` failing with `wrong-place` reaches the caller as `wrong-place`, because the manifest above lists it.

## Call a function

To call another package's function, list that package in your manifest's `needs`, then call the function by id:

```json manifest
{
  "id": "initech",
  "name": "Initech",
  "version": "1.0.0",
  "developer": "Initech",
  "page": "page.js",
  "needs": [{ "id": "acme" }],
  "commands": [{ "id": "initech.report", "title": "Report the features", "places": ["partStudio"] }]
}
```

Then call the function from initech's page code, inside a handler such as its command's:

```ts
const { features } = await cadflow.functions.call('acme.features', { failing: true });
cadflow.notify(`${features} features failed.`);
```

The function runs in the same tab, in acme's code, and `call` answers what it returned. A package can call its own functions the same way, without listing itself. cadflow's own toolkit is offered the same way, under the name `cadflow`:

```ts
const info = await cadflow.functions.call('cadflow.document.info');
const counted = await cadflow.functions.call('cadflow.partStudio.features');
cadflow.log(`${info.elementName} has ${counted.length} features.`);
```

When a call fails, `call` throws an error with one of these codes, or one of the function's own:

| Code | Why |
|---|---|
| `package-off` | The package is off, missing or broken, or has not started in this tab |
| `not-needed` | Your manifest does not list the package in `needs` |
| `function-not-found` | The package, or cadflow, offers no function with that id |
| `invalid-args` | The arguments do not fit its manifest. The message names the field |
| `no-handler` | The package runs, but has not handed cadflow the function |
| `failed` | The function failed, or answered something its manifest does not allow |
| `host-stopped` | The function is in the package's host code, and its host stopped while it answered. The next call starts it again |
| `host-off` | The function is in the package's host code, and its host stopped twice or its code failed as it started, so cadflow left it off |
| `not-available` | Your host code called a function of `cadflow`, or a page code function while the tab on screen is not an Onshape document |
| `off` | Your package was turned off or stopped while its code still ran |

## Required and optional packages

A package in `needs` is required unless it says `"optional": true`. Packages that are on cannot need each other, even optionally, directly or through others: neither could start first. cadflow refuses to turn on the package that would close such a loop.

- **Required.** Turning your package on turns the required package on first, and its code starts first in each tab. If the required package is missing or broken, your package cannot be turned on, and the message names it. While the required package is off, your package stays on but does not run, and the **Packages** screen says which package it waits for.
- **Optional.** Your package runs with or without it. Check for it when you need it, by calling it and catching `package-off`:

```ts
const counted = await cadflow.functions.call('acme.features').catch((error) => {
  if (error.code !== 'package-off') throw error;
  cadflow.notify('Acme is off, so there is nothing to count.');
  return { features: 0 };
});
cadflow.log(`Counted ${counted.features} features.`);
```

When a package you need starts, stops or changes, your package's code starts again in each tab, so what it set up sees that package as it is now.

## Send your own events

To send an event of your own, declare it in your manifest's `events`, with `before` or `after` and what it carries in `data`, then send it with `cadflow.events.emit`. Acme's manifest would add:

```json
{
  "events": [
    { "id": "acme.turned", "kind": "after", "description": "Acme turned the view.", "data": { "type": "object", "properties": { "view": { "type": "string" } }, "required": ["view"] } }
  ]
}
```

```ts
cadflow.commands.handle('acme.turn', async () => {
  await cadflow.view.turnTo('top');
  await cadflow.events.emit('acme.turned', { view: 'top' });
  return { view: 'top' };
});
```

A package that lists acme in `needs` hears it with `cadflow.events.on`, with the same filters as cadflow's events:

```ts
cadflow.events.on('acme.turned', { view: 'top' }, (event) => {
  cadflow.log(`Acme turned to ${event.view}.`);
});
```

A before-event runs through the same chain as `command.running`, in the order of the **Packages** screen. Give `emit` the code that does what the event is about. It runs with the event as the last handler passed it on, unless a handler stopped it. `emit` answers what the chain answered, and `stoppedBy` when a package stopped it:

```ts
cadflow.commands.handle('acme.turn', async () => {
  const outcome = await cadflow.events.emit('acme.turning', { view: 'top' }, async (event) => {
    await cadflow.view.turnTo(event.view === 'front' ? 'front' : 'top');
    return { view: event.view };
  });
  if (outcome.stoppedBy) cadflow.notify(`${outcome.stoppedBy} kept the view where it was.`);
  return outcome.value;
});
```

The handler of a before-event can pass on changed data, which must still fit the manifest. A handler's filter fits the event as it starts.

## Get a package's types and docs

cadflow makes a package's reference and its TypeScript types from its manifest. Ask for them through outside control:

```sh
cadflow call packages.docs '{"id":"acme"}'
```

The answer has `markdown`, the reference, and `types`. Save `types` as `acme.d.ts` beside your page code, next to `cadflow.d.ts`. Your editor then checks each call to acme's functions and each handler of acme's events, and knows what each answers.

## Let outside programs call a function

An outside program can call a package's function with `functions.call`, in the tab on screen, once you allow it. To allow it, open the **Packages** screen and turn on **Outside programs can call its functions** under the package. An outside program cannot turn this on for itself:

```sh
cadflow call functions.call '{"id":"acme.features","args":{"failing":true}}'
```

The answer has `result`, or `error` with one of the function's own error codes. cadflow's own errors, such as `not-allowed` or `invalid-args`, end the call. The function's code gets `outside` as its caller.

Over MCP, each function you allowed is also a tool of its own, named by its id, with your manifest's description, errors and arguments, for a program paired with act access. Write the description for an agent that reads it to decide when to call. Most agents list tools once when they connect, so one reconnects to see a package the person allowed after that.

A package you allowed is heard too: `events.read` gives the events its manifest declares, by their ids. An after-event comes when your code sends it, and a before-event once its handlers let it go ahead, with what they changed:

```sh
cadflow events --follow --name acme.turned
```

The toolkit's functions need no allowing. An outside program calls them by the same names, in the Onshape document on screen, and a step it makes reaches `model.changing` with `outside` as its package:

```sh
cadflow call functions.call '{"id":"cadflow.document.info"}'
```

To make sure a call lands in the tab you mean, give its id from `tabs.list` as `tab`. The call then runs only while that tab is on screen, and answers `not-on-screen` otherwise.
