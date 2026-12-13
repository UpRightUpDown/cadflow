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

The tab's id is also a command. **Parts browser** shows in the palette, the person can give it a key on the **Keys** screen, and an outside program runs it with `cadflow run acme.browser`. Running it opens the tab, or brings it on screen if it is open already. The tab shows the title your page's `<title>` gives it.

A package with only tabs needs neither page code nor host code. A tab that reads files, the network or programs calls your host code for it.

## Write the page

The page and everything it loads come from your package folder, at an address of your package's own, such as `cadflow-package://acme/tabs/browser.html`. Link your scripts and styles by paths relative to the page:

```html
<!doctype html>
<title>Parts browser</title>
<link rel="stylesheet" href="browser.css" />
<ul id="parts"></ul>
<script src="browser.js"></script>
```

What the page may do is narrower than a web page:

- Scripts come only from files in your package. A script written inside the page does not run.
- Nothing comes from the network. Images and fonts come from your package, or as `data:` and `blob:` addresses your code makes.
- The tab shares nothing with Onshape's tabs: not the person's sign-in, not Onshape's page, not the toolkit.
- A link to a web address opens in a tab of its own. A link to another file of your package opens in the same tab.

## Reach cadflow

Your page gets a small `cadflow`:

- `cadflow.settings.get(id)` reads one of your package's settings.
- `cadflow.functions.call(id, args)` calls a host function of your package, or of a package your manifest lists in `needs`. A function in page code runs in the Onshape tab on screen, so a tab cannot call it.
- `cadflow.notify(text)` shows a notice in cadflow's shell.
- `cadflow.log(...parts)` writes a line to cadflow's log.

A call that fails throws an error with a `code`, as in page code. `off` means your package stopped while the tab was open.

```ts
const parts = await cadflow.functions.call('acme.parts', {});
cadflow.log(`acme listed ${parts.length} parts`);
```

## When the tab closes

The person closes your tab as any other. When your package is turned off, or stops because a package it requires stopped, its tabs close. A tab open when cadflow closes comes back next time, if your package still runs.
