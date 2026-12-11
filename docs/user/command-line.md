# The command line

cadflow comes with a command line, `cadflow`, that does what you can do in the app: open tabs, run commands, take pictures, read the log, install packages. Scripts and AI agents use it to drive cadflow. Run `cadflow --help` to list its commands.

## Get it

**Windows.** The installer puts `cadflow` on your PATH. Open a new terminal after installing, and `cadflow --help` works. Uninstalling cadflow takes it off again.

**macOS.** Add the folder that holds it to your PATH, in `~/.zshrc`:

```sh
export PATH="/Applications/cadflow.app/Contents/Resources/bin:$PATH"
```

**Linux.** An AppImage keeps its files inside itself, so unpack it once and use the unpacked copy:

```sh
./cadflow-*.AppImage --appimage-extract
mv squashfs-root ~/.local/share/cadflow
echo 'export PATH="$HOME/.local/share/cadflow/resources/bin:$PATH"' >> ~/.bashrc
```

Start cadflow from `~/.local/share/cadflow/cadflow` from then on, so the app and its command line are the same version. The unpacked copy does not update itself: unpack each new version the same way.

## Use it

Each command talks to the cadflow that is running on your user folder. `cadflow launch` starts it if it is not running. To try something without touching your own setup, give every command the same empty folder:

```sh
cadflow launch --user-folder ~/cadflow-try --url https://example.com
cadflow tabs list --user-folder ~/cadflow-try
cadflow quit --user-folder ~/cadflow-try
```

`cadflow quit` closes cadflow by its window, as you would. If a package keeps cadflow open, as to ask you first, it says which package and exits with code 1. `cadflow tabs close` does the same when a package keeps the tab open.

On Windows, `cadflow` is a `.cmd` file, so PowerShell hands it an argument without spaces unquoted, and `cmd` takes `&`, `|`, `<`, `>` or `^` in it as its own. In PowerShell, put such an argument, such as an address with `&` in it, in both kinds of quotes: `cadflow tabs open '"https://example.com/?a=1&b=2"'`. In `cmd`, double quotes are enough.
