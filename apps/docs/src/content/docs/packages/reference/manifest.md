---
title: "The manifest"
description: "Every field of a package's manifest.json, with examples."
editUrl: false
sidebar:
  order: 3
---

<!-- Made by `npm run docs` from the doc comments in packages/api/cadflow.d.ts, the manifest schema in packages/contracts/src/package.ts and the operations in packages/contracts. Edit those, never this file. -->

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

## Commands

A command your code handles with cadflow.commands.handle: your page code, or your host code for a command in the app place.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `commands[].id` | `string` | yes | The command's id: your package's id, a dot, then a name of its own, such as acme.count. |
| `commands[].title` | `string` | yes | What the palette and the Keys screen show, such as Count the features. |
| `commands[].places` | `("app" \| "onshape" \| "partStudio" \| "assembly" \| "variableStudio" \| "drawing")[]` | no | Where it works. cadflow offers it and runs its keys only there. app stands alone. Without it: `["onshape"]`. |
| `commands[].keys` | `string[]` | no | Suggested keys. They apply only where the person has not chosen otherwise, and the person can change them. |

## Settings

Each setting has these fields, and the fields of its type below.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `settings[].id` | `string` | yes | The setting's id: your package's id, a dot, then a name of its own, such as acme.view. |
| `settings[].title` | `string` | yes | What the Settings screen shows, such as View to turn to. |
| `settings[].description` | `string` | no | One or two sentences under the title on the Settings screen. Without it: `""`. |
| `settings[].was` | `string` | no | The id this setting had in an earlier version, when a release renames it. cadflow moves the person's value from the old id to this one, if it fits this setting. A setting that keeps its id keeps its value with no help. |
| `settings[].section` | `string` | no | A heading the Settings screen puts it under, inside your package's settings, such as Export. Settings with the same section sit together. |
| `settings[].when` | `{ setting: string; is: boolean \| string \| number }` | no | Show this setting only while another setting of your package has a value, such as a format shown only while exporting is on. Your code still reads its value either way. |

### boolean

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

### choice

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

### text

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

### number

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

### choices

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

### key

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

### colour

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

### list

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

### folder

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

### secret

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

## Functions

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

## Events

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

## Needs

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

## Tabs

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

## Value types

A function's `args` and `result`, and an event's `data`, are value types: a small part of JSON Schema that cadflow checks each value against where it crosses from one package to another. Each has a `type`: `string`, `number`, `integer`, `boolean`, `null`, `array` or `object`. A string or number can list the only values allowed in `enum`, and a number its `minimum` and `maximum`. An array gives its entries' type in `items`. An object gives its fields in `properties`, and those it must have in `required`; it takes no other fields. Any of them can have a `description`, which the package's docs and types show.

## A whole manifest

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
