# Open a tab of your own

Some tools need more room than a column beside the model: a parts browser, a report, a list of every document's checks. Your package can open a tab of its own in cadflow's tab strip, beside the Onshape tabs. The tab shows an HTML page from your package folder, written however you like.

## Declare the tab

Name each tab in `tabs`, with the page it shows:

```json manifest
{
  "id": "acme",
  "name": "Acme",
  "version": "1.0.0",
  "developer": "Acme",
  "host": "host.js",
  "settings": [{ "id": "acme.folder", "title": "Parts folder", "description": "The folder that holds parts.csv.", "type": "folder" }],
  "functions": [
    {
      "id": "acme.parts",
      "description": "Answers the lines of parts.csv, in the parts folder.",
      "host": true,
      "result": { "type": "array", "items": { "type": "string" } }
    }
  ],
  "tabs": [{ "id": "acme.browser", "title": "Parts browser", "page": "tabs/browser.html" }]
}
```

cadflow gives each tab two commands, as it does a panel: **Show Parts browser** (`acme.browser.show`) and **Close Parts browser** (`acme.browser.close`). They show in the palette, the person can give them keys on the **Keys** screen, and an outside program runs them, as in `cadflow call commands.run '{"id": "acme.browser.show"}'`. A tab can suggest keys for its show command in `keys`, as a command does. Show opens the tab, or brings it on screen if it is open already. Close is offered only while the tab is open. The tab shows the title your page's `<title>` gives it.

Here the person chooses the parts folder in the package's settings, and the host code reads parts.csv from it, as [Work outside the page](10_hosts.md) shows. A package with only tabs needs neither page code nor host code. A tab that reads files, the network or programs calls your host code for it.

## Write the page

The page and everything it loads come from your package folder, at an address of your package's own, such as `cadflow-package://acme/tabs/browser.html`. Load your scripts and styles by paths relative to the page, such as `<script src="browser.js" defer></script>` and `<link rel="stylesheet" href="browser.css">`.

What the page may do is narrower than a web page:

- Scripts come only from files in your package. A script written inside the page does not run.
- Nothing comes from the network. Images come from your package, or as `data:` and `blob:` addresses your code makes. Fonts come from your package, or as `data:` addresses.
- The tab shares nothing with Onshape's tabs: not the person's sign-in, not Onshape's page, not the toolkit.
- A link to a web address opens in a tab of its own. A link to another file of your package opens in the same tab.

## Reach cadflow

Your page gets a small `cadflow`:

- `cadflow.settings.get(id)` reads one of your package's settings, other than a secret, which only host code reads.
- `cadflow.functions.call(id, args)` calls a host function of your package, or of a package your manifest lists in `needs`. A function in page code runs in the Onshape document on screen, as when your host code calls it: while your own tab is the one on screen in the strip there is none, and the call fails with `not-available`. From a tab in a window of its own, it runs in the document on screen in cadflow's main window.
- `cadflow.commands.run(id, args)` runs one of your package's own commands, such as one that opens another of your tabs, and answers what it answers.
- `cadflow.notify(text)` shows a notice in cadflow's shell.
- `cadflow.log(...parts)` writes a line to cadflow's log.

A call that fails throws an error with a `code`, as in page code. `package-off` means your package stopped while the tab was open.

```ts
const parts = await cadflow.functions.call('acme.parts', {});
cadflow.log(`acme listed ${parts.length} parts`);
```

## In a window of its own

The person can move your tab out of the strip to a window of its own, such as on a second screen, with **Move tab to its own window**, and back with **Move tab back to the strip**. The page carries on as it was. Your tab's command then brings its window forward, and opens it in that window, at the same place, until the person moves it back. Outside control lists it with the other tabs, marked `window`.

## When the tab closes

The person closes your tab as any other, or its window. When your package is turned off, or stops because a package it requires stopped, its tabs close, in the strip or in windows of their own. If **Reopen tabs at start** is on, a tab open when cadflow closes comes back next time, in its window if it had one, if your package still runs.
