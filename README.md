<p align="center">
  <img src="build/icon.png" alt="" width="96" height="96">
</p>

<h1 align="center">cadflow</h1>

<p align="center">
  <strong>The IDE for CAD.</strong>
</p>

<p align="center">
  <a href="https://github.com/UpRightUpDown/cadflow/actions/workflows/check.yml"><img src="https://github.com/UpRightUpDown/cadflow/actions/workflows/check.yml/badge.svg?branch=main" alt="check"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-lightgray" alt="Windows, macOS and Linux">
</p>

<p align="center">
  <a href="https://github.com/UpRightUpDown/cadflow/releases/latest">Install</a> ·
  <a href="https://cadflow.dev/use/">Use it</a> ·
  <a href="https://cadflow.dev/packages/">Write a package</a> ·
  <a href="https://cadflow.dev/contribute/">Contribute</a>
</p>

<p align="center">
  <img src="apps/docs/src/assets/palette.png" alt="cadflow with the command palette open over an Onshape robot assembly" width="860">
</p>

cadflow opens Onshape in tabs, like a browser. Run any action by name from the palette or with a key, and add the tools you need with packages, so the CAD setup you end up with is your own.

- **Run anything by name.** Press Ctrl+Shift+P (Cmd+Shift+P on macOS) to run any action by name, or bind it to a key.
- **Keys and settings are files.** They live in your user folder as JSON with comments, and cadflow applies a change within a second of your save.
- **Outside programs can drive it.** The `cadflow` command line, a JSON-RPC socket and an MCP server can run every command, so a script or an AI agent can work in Onshape with you.
- **Onshape keeps working.** If part of cadflow fails, that part turns itself off and Onshape carries on as it would in a browser.

> [!NOTE]
> cadflow is early, and its package API can change between releases. [API changes](https://cadflow.dev/packages/changes/) lists each change and what a package must do about it.

## Install

Download the installer for Windows, macOS or Linux from the [latest release](https://github.com/UpRightUpDown/cadflow/releases/latest), run it, and sign in to Onshape in the first tab.

## Run from source

You need Node.js 24.15 or later.

```sh
npm install
npm run dev
```

To build, check and release cadflow, see [Set up for development](https://cadflow.dev/contribute/development/).

## Docs

The docs are at [cadflow.dev](https://cadflow.dev/), in three sections:

| Section | For |
| --- | --- |
| [Use cadflow](https://cadflow.dev/use/) | Your keys, settings, packages and user folder |
| [Write a package](https://cadflow.dev/packages/) | The guides and the package API's reference |
| [Contribute](https://cadflow.dev/contribute/) | How to work on cadflow, and how it works inside |

## Contribute

Read [CONTRIBUTING.md](CONTRIBUTING.md) before you open a pull request. People and AI agents follow the same rules.

## License

[MIT](LICENSE)
