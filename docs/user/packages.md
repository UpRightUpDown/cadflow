# Packages

A package adds commands, bindings and settings to cadflow. Its code runs inside your Onshape document tabs while it is on. cadflow adds nothing to Onshape by itself, so everything that changes how you model comes from a package you turned on.

## Get a package

Open the **Packages** screen from the palette with **Open packages**. Under **Get a package**:

- **From GitHub.** Paste the address of the package's repository, such as `https://github.com/acme-co/acme`, and press Enter. cadflow downloads its latest release and checks it against the hash the release gives. A release that does not match is refused.
- **By searching.** Type words and press Enter. cadflow searches GitHub for public repositories marked as cadflow packages. Choose **Review** beside one.
- **From a private repository.** cadflow borrows your GitHub sign-in from the [GitHub CLI](https://cli.github.com) and keeps no copy of it. While `gh` is signed in, a private repository installs as a public one does, and searching also shows the private ones marked as cadflow packages that your account can read. To sign in, choose **Sign in to GitHub** under **Get a package**, or run **Sign in to GitHub for private packages** from the palette, and enter the code it shows on the GitHub page that opens. Only you can start signing in, because the code signs `gh` in for your whole computer, and while the code shows no outside program can take a picture of the window. An outside program you paired sees private repositories in a search only if you gave it full access.
- **From a folder.** Choose **Add a folder** and pick the package's folder. cadflow loads it where it is, sees each change to it within a second, and never updates it. This is how you try a package someone is still writing. The palette's **Add a package from a folder** does the same.

Before anything is installed, cadflow shows the package: its name, who made it, what it adds and what it asks for. Choose **Install and turn on** to install it, or **Cancel** to leave everything as it was.

An outside program, such as an AI agent you run, can ask for a package too, with `cadflow install acme-co/acme`. The package waits for you on the **Packages** screen in the same way.

You can also put a package's folder in the `packages` folder of your user folder yourself. cadflow lists it off within a second, with no restart, and never updates it.

If a package cannot be used, the **Packages** screen says why, with the file and line, and the rest of cadflow carries on.

## Updates

A package you got from GitHub updates itself: cadflow looks for a newer release when it looks for a new version of itself, as the **Check for updates** setting says, and when you run **Check for updates**. An update installs whole, or not at all, and keeps the values you set for the package's settings.

An update that asks for more than the version you have waits for you. The **Packages** screen says what it asks for; choose **Update** to install it. Until then the version you have keeps working.

A package from a private repository updates while the GitHub CLI stays signed in to an account that can read it. Until then its update check fails, and the version you have keeps working.

An update comes only from the repository you installed the package from. If that repository was deleted and someone else made one at the same address, cadflow refuses the update, says so on the **Packages** screen, and keeps the version you have.

## Remove a package

Choose the bin beside the package on the **Packages** screen. **Remove** takes the package away, deleting its folder from the packages folder, and keeps the values you set for its settings, in case you install it again. Its secrets, such as an API key, are cleared either way, since a package installed later could take its id. **Remove with its settings** takes the rest too. A package you added from a folder is only forgotten: cadflow never deletes your folder.

## Turn a package on or off

Before you turn a package on, read what it adds and what it asks for on the **Packages** screen. To turn it on, turn on its switch. Its commands show in the palette with their keys, its settings show on the **Settings** screen under its name, and its code starts in every Onshape document tab.

To turn it off, turn off its switch. Its commands, bindings and settings go at once, with no restart, and any tab of its own closes. Each Onshape tab its code ran in loads again, because that is the only way to stop code already running in a page. Onshape saves each change as you make it, so the document comes back as you left it, though a dialog you had open closes. The values you set for its settings stay in `settings.json`, ready for when you turn it on again.

A package whose code stops with an error is turned off in that tab, and the shell names it with its file and line. A package that fails, or takes too long, while acting before a command is passed over for that once: the command runs, and the shell names the package. Onshape keeps working.

## The order packages run in

Packages can act before a command runs, and change it or stop it, as one that asks you something before a reload might. When two packages act on the same command, the one higher on the **Packages** screen goes first. The packages that are on are listed first, in that order. Move one with its up and down buttons; the new order applies at once, with no restart.

## When a package changes your model

A package can add, change and delete features in the Part Studio on screen, and insert, mate, move, fix, hide and delete instances in the Assembly on screen, as you would in Onshape. Each command's changes are one step in Onshape's undo: one Ctrl+Z takes back everything the command changed, and one Ctrl+Y puts it back, as long as you changed nothing after it. If Onshape refuses part of a command's changes, cadflow takes back the rest, so nothing is left half done. In Onshape's undo list, each change is followed by the package's name in brackets.

A package does not change the model while you have a feature or sketch open for editing.

## Packages that need others

A package can call another package, which it lists as required or optional. The **Packages** screen shows what it needs. Turning it on turns on the packages it requires first. If one of them is not in your packages folder, or cannot be used, the package stays off and the screen names the one that is missing.

If you turn off a package that another one requires, the other one stays on but stops running, and the **Packages** screen says which package it waits for. It runs again once you turn that package back on.

## Let outside programs call a package

Some packages offer functions and send events to other packages. An outside program, such as an AI agent you run, can call those functions and hear those events too, once you allow it. To allow it, open the **Packages** screen and turn on the **Outside programs can…** switch under the package. An outside program cannot turn this on for itself. Turn the switch off to stop it.

## packages.json

The packages you turned on are listed in `packages.json` in your user folder, in the order they run:

```jsonc
{
  "on": ["acme.views"],
}
```

The packages whose functions outside programs can call are listed in `"outside"`, as in `"outside": ["acme.views"]`. The folders you added, which cadflow loads where they are, are listed in `"folders"` by their full path. `"kept"` lists, for each package you removed, the settings whose values stay in `settings.json`, so removing it later with its settings clears them.

Editing this file by hand has the same effect as the switches. cadflow applies a saved change within a second.

## What a package asks for

A package's page code runs only in Onshape document tabs, never on the sign-in page or another site. Each package runs apart from Onshape's code and from every other package's, and sees only its own settings. Page code cannot read your files. Unless its code sets out to get round it, it reaches only the sites the package asks for, which the **Packages** screen lists, as it does for a host below; see the caution at the end of this section.

A package can open a tab of its own, such as a parts browser, with a Show command in the palette, such as **Show Parts browser**, and its Close command closes it. That tab shows a page from the package's folder. It shares nothing with your Onshape tabs, your Onshape sign-in included, and makes no network requests. To keep it beside Onshape, such as on a second screen, run **Move tab to its own window** from the palette while it is on screen; **Move tab back to the strip** puts it back. It opens in its window, where you left it, until you move it back.

A package can also have a host: a process of its own on your computer, where it does work outside the page. A host gets only what the package asks for, and the **Packages** screen lists each before you turn it on:

- **Its own folder.** `data/<package id>` in your user folder, where it keeps files. It stays when the package updates or is removed.
- **A folder you choose.** A package's setting may ask you for a folder. Choose it with **Choose…** on the **Settings** screen. The host can read the files in it, and change them only when the package says so. cadflow does not give a host your user folder, or a folder that holds it, or cadflow's own data, where your sign-in is kept.
- **Addresses on the internet.** Each one by name. The host sends no Onshape cookies with them.
- **Programs.** Each one by name. A program can do anything it does when you run it yourself, so a package that asks for one deserves the same trust as the program.

A host starts when its package needs it and stops when it has nothing to do. If a host stops by itself, cadflow says so once and starts it again when it is next needed; if it stops a second time, cadflow leaves it off until you turn the package off and on. Your tabs and Onshape carry on either way.

An update that asks for anything more waits for you, as above.

> [!CAUTION]
> A package's code can see and change the Onshape page it runs in, the same as anything else on that page. Through the page it can also send what it sees elsewhere. Turn on only packages from people you trust.

## When Onshape changes

cadflow checks, each time a document opens, that Onshape's page has everything cadflow's toolkit relies on. If something is missing after an Onshape release, only the parts of the toolkit that need it turn off. The shell says so once. A package that needs one of those parts says so when you run its command, and Onshape itself keeps working.
