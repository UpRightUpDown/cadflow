# Packages

A package adds commands, keys and settings to cadflow. Its code runs inside your Onshape document tabs while it is on. cadflow adds nothing to Onshape by itself, so everything that changes how you model comes from a package you turned on.

## Add a package

Put the package's folder in the `packages` folder of your user folder. The folder holds the package's `manifest.json` and its code. cadflow sees the new folder within a second, with no restart, and lists the package off on the **Packages** screen. Open the screen from the palette with **Open packages**.

If a package cannot be used, the **Packages** screen says why, with the file and line, and the rest of cadflow carries on.

## Turn a package on or off

Before you turn a package on, read what it adds and what it reaches on the **Packages** screen. To turn it on, turn on its switch. Its commands show in the palette with their keys, its settings show on the **Settings** screen under its name, and its code starts in every Onshape document tab.

To turn it off, turn off its switch. Its commands, keys and settings go at once, with no restart. Each Onshape tab its code ran in loads again, because that is the only way to stop code already running in a page. Onshape saves each change as you make it, so the document comes back as you left it, though a dialog you had open closes. The values you set for its settings stay in `settings.json`, ready for when you turn it on again.

A package whose code stops with an error is turned off in that tab, and the shell names it with its file and line. A package that fails, or takes too long, while acting before a command is passed over for that once: the command runs, and the shell names the package. Onshape keeps working.

## The order packages run in

Packages can act before a command runs, and change it or stop it, as one that asks you something before a reload might. When two packages act on the same command, the one higher on the **Packages** screen goes first. The packages that are on are listed first, in that order. Move one with its up and down buttons; the new order applies at once, with no restart.

## When a package changes your model

A package can add, change and delete features in the Part Studio on screen, as you would in Onshape. Each command's changes are one step in Onshape's undo: one Ctrl+Z takes back everything the command changed, and one Ctrl+Y puts it back, as long as you changed nothing after it. If Onshape refuses part of a command's changes, cadflow takes back the rest, so nothing is left half done. In Onshape's undo list, each change is followed by the package's name in brackets.

A package does not change the model while you have a feature or sketch open for editing.

## Packages that need others

A package can call another package, which it lists as required or optional. The **Packages** screen shows what it needs. Turning it on turns on the packages it requires first. If one of them is not in your packages folder, or cannot be used, the package stays off and the screen names the one that is missing.

If you turn off a package that another one requires, the other one stays on but stops running, and the **Packages** screen says which package it waits for. It runs again once you turn that package back on.

## Let outside programs call a package

Some packages offer functions to other packages. An outside program, such as an AI agent you run, can call those functions too, once you allow it. To allow it, open the **Packages** screen and turn on **Outside programs can call its functions** under the package. An outside program cannot turn this on for itself. Turn the switch off to stop it.

## packages.json

The packages you turned on are listed in `packages.json` in your user folder, in the order they run:

```jsonc
{
  "on": ["acme.views"],
}
```

The packages whose functions outside programs can call are listed in `"outside"`, as in `"outside": ["acme.views"]`.

Editing this file by hand has the same effect as the switches. cadflow applies a saved change within a second.

## What a package can reach

A package's code runs only in Onshape document tabs, never on the sign-in page or another site. Each package runs apart from Onshape's code and from every other package's, and sees only its own settings. It cannot make network requests of its own.

> [!CAUTION]
> A package's code can see and change the Onshape page it runs in, the same as anything else on that page. Through the page it can also send what it sees elsewhere. Turn on only packages from people you trust.

## When Onshape changes

cadflow checks, each time a document opens, that Onshape's page has everything cadflow's toolkit relies on. If something is missing after an Onshape release, only the parts of the toolkit that need it turn off. The shell says so once. A package that needs one of those parts says so when you run its command, and Onshape itself keeps working.
