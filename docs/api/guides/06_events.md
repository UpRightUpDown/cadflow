# Hear and change what happens

An event is something that happened, or is about to happen, that your package can react to. Your page code listens with `cadflow.events.on`. Most events report what already happened, such as the place changing. Three happen just before something: a command is about to run, a tab is about to close, and a package is about to change the model. A handler for one of those can let it go ahead, change it, or stop it, which is how one package changes what another package, or cadflow itself, does without either knowing about the other.

## Listen for an event

Give `cadflow.events.on` the event's name and a handler. It answers a function that stops listening:

```ts
const stop = cadflow.events.on('place.changed', (event) => {
  cadflow.log(`Moved from ${event.previous} to ${event.place}.`);
});
stop();
```

Give a filter before the handler to run it only for some events. A filter is an object of plain values, and each must equal the event's field of the same name:

```ts
cadflow.events.on('setting.changed', { id: 'acme.view' }, (event) => {
  cadflow.log(`The view to turn to is now ${event.value}.`);
});
```

Your page code runs in every Onshape document tab, so the same handler is added in each tab. A tab's code hears what happens in that tab, such as the selection changing there. Every tab's code hears what happens to cadflow, such as a setting changing or a package being turned on. A command runs in the tab on screen, so only the code in that tab hears it.

## The events

| Event | Kind | When | Carries |
|---|---|---|---|
| `command.running` | Before | A key, the shell or an outside program asked for a command | `command`, `args`, `source` |
| `command.finished` | After | That command finished | the same, with `result`, `error` or `stoppedBy` |
| `tab.closing` | Before | The person or a program asked to close the tab | `tab` |
| `place.changed` | After | The person moved to another kind of tab, such as from a Part Studio to an Assembly | `place`, `previous` |
| `document.opened` | After | A tab finished opening a document | `documentId`, `inThisTab` |
| `document.closed` | After | Another tab left a document | `documentId`, `inThisTab` |
| `setting.changed` | After | The person changed one of your package's settings | `id`, `value` |
| `package.changed` | After | A package was turned on or off | `package`, `on` |
| `person.idle` | After | No input anywhere on the computer for five minutes | nothing |
| `person.active` | After | Input again after that | nothing |
| `selection.changed` | After | What is selected in the Part Studio or Assembly changed | `ids` |
| `pointer.moved` | After | What is under the pointer in the 3D view changed, at most once a frame | `over` |
| `model.changing` | Before | A package, or an outside program as `outside`, is about to change the Part Studio or Assembly with `partStudio.change` or `assembly.change` | `changes`, `package`, `place` |
| `model.changed` | After | The model changed, by an edit or an undo, by anyone | `elementId` |
| `dialog.opened` | After | One of Onshape's feature dialogs opened, such as Extrude, a sketch or a mate, and its rows show | `feature`, `featureId`, `isNew`, `parameters` |

The reference gives each event's fields in `EventMap`.

A few things to know:

- Your code starts as the tab loads, usually before Onshape has the document open, so it hears the first `place.changed`, from `none`. Code that starts later, as when the person turns your package on, hears only the changes after it starts. Call `cadflow.document.info()` to know where it is now.
- When a package is turned off, every tab its code ran in loads again. The packages in those tabs start afresh, then hear `package.changed`.
- `selection.changed` and `pointer.moved` give Onshape's ids of what is selected or under the pointer. `cadflow.selection.items()` and `cadflow.selection.pointer()` say what kind of thing each is, and where the pointer is in the model. `partStudio.change` takes a face's id to sketch on, or an item's id for a parameter that takes a selection.
- If Onshape's page has changed so that cadflow cannot watch the selection, the pointer, the model or its dialogs, those events stop coming in that tab, and the shell says that part of the toolkit is off. cadflow checks each dialog as it opens, so `dialog.opened` stops too when Onshape changes the dialogs themselves: see [Add to Onshape's dialogs](11_screen.md#add-to-onshapes-dialogs).

## Wrap another package's command

Running a command is a before-event, `command.running`, so your package can run code before or after any command: its own, another package's, or one of cadflow's, such as `page.reload`. The commands that answer a change an outside program asked for, and choose what programs may do in a document, are the exception: only you run them, and no package hears them, as `command.running` or `command.finished`, nor holds them. The commands that manage packages, such as `packages.turnOff`, skip `command.running`, so no package can keep itself or another on, but your package hears their `command.finished`. You need only the command's id. The palette and the **Keys** screen show it, as does `cadflow call commands.list`, except a command that must be given something, its `takes` there: only `commands.run` runs one.

A before-event's handler gets the event and `next`. Call `next` to let the event go on, and return what it answers. This package notes each time Acme's `acme.turn` runs, and what it answered:

```ts
cadflow.events.on('command.running', { command: 'acme.turn' }, async (event, next) => {
  cadflow.log(`acme.turn is about to run, asked for by ${event.source}.`);
  const answer = await next();
  cadflow.log(`acme.turn answered ${JSON.stringify(answer)}.`);
  return answer;
});
```

To change the command, pass `next` a changed event. Only `args` can change: the command and who asked for it stay the same. The command's code gets the new arguments:

```ts
cadflow.events.on('command.running', { command: 'acme.turn' }, (event, next) => {
  return next({ ...event, args: { ...event.args, view: 'top' } });
});
```

The command decides what its arguments mean. Read its package's docs, or its code, to learn which it takes.

To stop the command, return without calling `next`. The command never runs, and what you return is its answer. Outside control gets it with `stoppedBy` naming your package. This handler lets the person turn the view, and stops an outside program from doing it:

```ts
cadflow.events.on('command.running', { command: 'acme.turn' }, (event, next) => {
  if (event.source === 'outside') {
    cadflow.notify('Held a turn an outside program asked for.');
    return { held: true };
  }
  return next();
});
```

If the command fails, `await next()` throws its error, with its `code`. Catch it to answer something else, or let it through.

`tab.closing` works the same way: stop it, and the tab stays open. So does `model.changing`, which [Change the model](08_changing-the-model.md) describes.

## The order handlers run in

When several handlers listen for the same before-event, they run one after another, as a chain. Packages run in the order on the **Packages** screen, where the person can move them, and a package's own handlers run in the order its code added them. A handler that calls `next` hands the event to the next handler, and the last `next` runs the command. So the first handler in the chain is the first to act before the command, and the last to act on its answer.

An outside program changes the order with `packages.move`:

```sh
cadflow call packages.move '{"id":"acme","index":0}'
```

## When a handler fails

A handler that throws, or takes more than five seconds of its own time, is skipped: the event carries on as if the handler had called `next` with the event unchanged. The person sees one message naming your package, and the log says which event:

```sh
cadflow logs --grep "was skipped"
```

Time spent waiting on `next`, such as for the command to run, does not count toward the five seconds. A handler for an event that already happened is never waited on; if it throws, the person is told the same way.

## Check it

Run the command from outside and read the log. The answer says whether a package stopped it:

```sh
cadflow call commands.run '{"id":"acme.turn"}'
cadflow logs --grep acme
```

To try a key or the palette, press it in the cadflow you launched; `source` in the event then says `key` or `shell`.
