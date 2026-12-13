# The user folder

The user folder holds everything you choose in cadflow: your settings, your keys, your packages and the logs. It is `.cadflow` in your home folder. Copy it to another computer to take your setup with you.

Your sign-in, your open tabs and the window's size and place are not in it. They belong to one computer, so cadflow keeps them in its own app data folder. That includes the Onshape email and password you last signed in with, encrypted with your system's key store, so cadflow can sign you back in when Onshape ends your session. Signing out stops that until you next sign in. To delete the saved email and password, run **Forget the saved Onshape login** from the palette. cadflow saves a login again only when you next sign in yourself.

The secrets you give packages, such as an API key, stay on the computer too, encrypted the same way. Set them again on the **Settings** screen after you copy the folder.

## Edit the files by hand

Each file is JSON with comments: `//` starts a comment, and a comma after the last entry is fine. When you save a file, cadflow applies it within a second, with no restart. The **Settings** and **Keys** screens write to the same files and keep your comments.

cadflow never overwrites a save it has not read, but if you save a file by hand at the very moment cadflow saves the same file, one of the two saves can be lost. Two cadflows sharing the folder take turns. If cadflow stops in the instant it is saving, it can leave a file named `.settings.json.lock` or `.keys.json.lock` behind; the next save says so and which file to delete.

If a file has a mistake, cadflow still starts. It skips what it cannot read, uses the rest, and shows the file and line at the right of the address bar and on the **Settings** or **Keys** screen. The line is also written to the log.

## settings.json

One object. Each entry is a setting's id and its value. A setting you leave out keeps its default. To find a setting's id, change it once on the **Settings** screen, and it appears in this file. A secret never appears here.

```jsonc
{
  // Search with DuckDuckGo instead of Google.
  "search.engine": "duckduckgo",
  "tabs.restore": false,
}
```

## keys.json

A list of bindings, each with its keys and the command they run. Write keys as the **Keys** screen shows them, such as `Ctrl+Shift+T`, or a sequence of up to three, such as `Ctrl+K Ctrl+S`. On macOS, `Cmd` is the Command key and `Option` the Option key.

```jsonc
[
  // Reopen a closed tab with Ctrl+Shift+R.
  { "keys": "Ctrl+Shift+R", "command": "tabs.reopen" },
  // Take away the Ctrl+R that cadflow suggests for reloading.
  { "keys": "Ctrl+R", "command": "-page.reload" },
]
```

A command written with `-` in front takes away a binding cadflow suggested. Your bindings always win over cadflow's.

A key that types a character, such as `G` or `Shift+1`, types it while you are in a text box. To make a binding run there too, add `"inText": true`.

## packages

One folder for each package. A package cadflow installed from GitHub holds `cadflow-release.json`, which names the repository its updates come from, by address and by GitHub's id for it. Delete that file and cadflow stops updating the package.

`.staging` holds packages while cadflow checks them, before they are installed or after they are removed. cadflow empties it when it starts.

## data

One folder for each package whose host keeps files of its own, named for the package. A package's host reaches only its own. Removing a package leaves its folder; delete it by hand if you no longer want what is in it.

## logs

One file a day, deleted after some days. cadflow has no log screen; outside control reads the logs.
