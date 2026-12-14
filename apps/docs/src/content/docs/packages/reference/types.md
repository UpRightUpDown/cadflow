---
title: "Types"
description: "The types the functions of the cadflow object take and answer."
editUrl: false
sidebar:
  order: 2
---

<!-- Made by `npm run docs` from the doc comments in packages/api/cadflow.d.ts, the manifest schema in packages/contracts/src/package.ts and the operations in packages/contracts. Edit those, never this file. -->

The types the functions take and answer. Page code seldom names them: TypeScript works them out from the functions of `cadflow`.

## `Place`

A place a function or command works in. `onshape` is any Onshape document. `partStudio`, `assembly`, `variableStudio` and `drawing` are the kind of tab the document shows. `app` is your host code, which runs in your package's host with or without a document open: a command in the app place runs there. `tab` is a page of your package's own tab, which the manifest's `tabs` declares; a command never runs there, so a manifest does not name it.

```ts
export type Place = 'app' | 'onshape' | 'partStudio' | 'assembly' | 'variableStudio' | 'drawing' | 'tab';
```

## `SettingValue`

A setting's value: `true` or `false` for an on/off setting, a number for a number, a list of texts for several choices and a list, and text for the rest.

```ts
export type SettingValue = boolean | string | number | string[];
```

## `Json`

A value that travels as JSON, as a command's arguments and answer do.

```ts
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
```

## `CommandSource`

Who asked for a command: a key, cadflow's shell (the palette, or one of its buttons), or an outside program.

```ts
export type CommandSource = 'key' | 'shell' | 'outside';
```

## `FeatureState`

A feature's state in the feature list. `info`, `warning` and `error` match Onshape's marks.

```ts
export type FeatureState = 'ok' | 'info' | 'warning' | 'error' | 'suppressed';
```

## `StandardView`

A standard view of the model. `top`, `front` and `right` look along the model's Z, Y and X axes.

```ts
export type StandardView = 'isometric' | 'dimetric' | 'trimetric' | 'top' | 'front' | 'right';
```

## `RenderMode`

How Onshape draws the model, as its view menu's render modes do. `wireframe` draws every edge and no faces; Onshape's menu does not offer it, but its renderer has it.

```ts
export type RenderMode = 'shaded' | 'shadedWithoutEdges' | 'shadedWithHiddenEdges' | 'hiddenEdgesRemoved' | 'hiddenEdgesVisible' | 'wireframe' | 'translucent';
```

## `Camera`

Where the 3D view looks from, in the model's coordinates, in millimetres.

| Field | Type | Meaning |
|---|---|---|
| `eye` | `Point` | The point it looks from. |
| `direction` | `[number, number, number]` | The direction it looks in. |
| `up` | `[number, number, number]` | The direction that is up on screen. |
| `perspective` | `boolean` | Whether the view is in perspective. |
| `height` | `number \| null` | How much of the model it shows top to bottom, or null in perspective, which shows more the further away. |

## `PictureOptions`

What `view.picture` draws. Left out, the picture is the view as the person sees it.

| Field | Type | Meaning |
|---|---|---|
| `camera` | `{ eye?: Point; direction: [number, number, number]; up: [number, number, number]; height?: number }` | Where the picture looks from, as `view.setCamera` takes a camera. Without `eye`, the picture looks along `direction` from wherever it shows what it shows, as `fit` does. Left out, the view's own camera. |
| `items` | `ViewItem[]` | The only parts, in a Part Studio, or instances, in an Assembly, the picture shows, as `view.highlight` takes items. A face or edge of an instance shows the whole instance. Left out, everything the view shows. |
| `fit` | `boolean` | Moves the camera, keeping its direction and up, to show what the picture shows, as Onshape's Fit does. |

## `Picture`

A picture of the 3D view.

| Field | Type | Meaning |
|---|---|---|
| `format` | `'png'` | The file type of `data`. |
| `data` | `string` | The picture as a PNG file, in base64. Where nothing is drawn it is see-through. |
| `width` | `number` | Its width in pixels, the view's own. |
| `height` | `number` | Its height in pixels, the view's own. |

## `SectionPlane`

A plane that cuts the 3D view, as Onshape's section view does, keeping what is on the side its normal points away from.

| Field | Type | Meaning |
|---|---|---|
| `point` | `Point` | A point on the plane, in millimetres. |
| `normal` | `[number, number, number]` | The direction square to the plane. |

## `Graphics`

The values of Onshape's Graphics preferences, as its dialog shows them.

| Field | Type | Meaning |
|---|---|---|
| `ambientOcclusion` | `number` | How strong the shading in corners is, from 0 to 100 percent. |
| `shininess` | `number` | How shiny shaded faces are, from 1 to 100 percent. |
| `specular` | `string` | The colour of the light's shine, as `#rrggbb`. |
| `fieldOfView` | `number` | How wide a perspective view sees, from 1 to 90 degrees. |
| `lineWidth` | `number` | How wide edges are drawn, from 0.1 to 3 pixels. |

## `PartLook`

How a part looks in the 3D view. What is left out stays as Onshape draws it.

| Field | Type | Meaning |
|---|---|---|
| `color` | `string` | Its colour, as `#rrggbb`. |
| `opacity` | `number` | How opaque it is, from 0, clear, to 1. |
| `hidden` | `boolean` | Whether it is hidden. |

## `CadflowError`

The error every `cadflow` function throws. `code` says what went wrong, as listed with each function, and `message` says it in words a person can read.

| Field | Type | Meaning |
|---|---|---|
| `code` | `string` | Such as `wrong-place` or `not-available`. |

## `PickedFile`

A file the person picked in a dialog, as `files.pick` answers it. Give it to `files.read` or `files.write` in place of a path. It reaches only that file, and only until your host stops.

| Field | Type | Meaning |
|---|---|---|
| `picked` | `number` | cadflow's number for it, in your host. |
| `name` | `string` | The file's name, without its folder, such as `parts.csv`. |

## `FilePickOptions`

What `files.pick` asks for.

| Field | Type | Meaning |
|---|---|---|
| `save` | `boolean` | Ask where to save a file, which you may then write and read, in place of which file to open, which you may only read. |
| `title` | `string` | The dialog's title, after your package's name. |
| `filters` | `{ name: string; extensions: string[] }[]` | The kinds of file it offers, such as `{ name: 'Lists', extensions: ['csv'] }`; `*` is any. |

## `FileEntry`

A file or folder inside a folder, as `files.list` answers it.

| Field | Type | Meaning |
|---|---|---|
| `name` | `string` | Its name, such as `parts.csv`. |
| `folder` | `boolean` | Whether it is a folder. |

## `FetchAnswer`

What a request answered, as `net.fetch` gives it.

| Field | Type | Meaning |
|---|---|---|
| `status` | `number` | The status, such as 200. |
| `ok` | `boolean` | Whether the status is from 200 to 299. |
| `headers` | `{ [name: string]: string }` | The headers, by lowercase name. |
| `text` | `string` | The body, read as UTF-8 text. |

## `FetchBytes`

What a request answered when you asked for `as: 'base64'`.

| Field | Type | Meaning |
|---|---|---|
| `status` | `number` | The status, such as 200. |
| `ok` | `boolean` | Whether the status is from 200 to 299. |
| `headers` | `{ [name: string]: string }` | The headers, by lowercase name. |
| `data` | `string` | The body's bytes, as base64. Page code can show a picture as `data:image/png;base64,` and this; `new TextDecoder().decode(Uint8Array.fromBase64(data))` reads text from it. |

## `FetchOptions`

What a request sends, beside its address.

| Field | Type | Meaning |
|---|---|---|
| `method` | `string` | Such as `POST`. Without it, `GET`. |
| `headers` | `{ [name: string]: string }` | The headers to send, by name. |
| `body` | `string` | The body, as text, or as base64 with `as: 'base64'`. Send JSON with `JSON.stringify`. |
| `as` | `'text' \| 'base64'` | `text`, the default, or `base64` for bytes such as a picture or an STL file: `body` is then base64, and the answer comes as base64 in `data`. |

## `ProgramAnswer`

What a program did, as `programs.run` answers it.

| Field | Type | Meaning |
|---|---|---|
| `code` | `number \| null` | Its exit code, or null when it was stopped. |
| `stdout` | `string` | What it wrote to its output, read as UTF-8 text. |
| `stderr` | `string` | What it wrote to its error output. |

## `DocumentInfo`

The document open in the tab, and the tab of it on screen.

| Field | Type | Meaning |
|---|---|---|
| `documentId` | `string` | The document's id, as in its address after `/documents/`. |
| `workspaceId` | `string` | The workspace's id, as in the address after `/w/`. |
| `elementId` | `string` | The id of the tab of the document on screen, as in the address after `/e/`. |
| `elementName` | `string` | The name of that tab, such as `Part Studio 1`. |
| `place` | `Exclude<Place, 'tab'>` | The kind of tab on screen. |
| `canEdit` | `boolean` | Whether the person can change this document. |

## `DocumentTab`

A tab of the open workspace.

| Field | Type | Meaning |
|---|---|---|
| `elementId` | `string` | Its id, as in the address after `/e/`. |
| `name` | `string` | Its name, such as `Part Studio 1`. |
| `type` | `'partStudio' \| 'assembly' \| 'drawing' \| 'variableStudio' \| 'featureStudio' \| 'other'` | What kind of tab it is. `other` is an imported file or another app's tab. |

## `DocumentWorkspace`

A workspace of the open document, as Onshape's Versions and history panel lists it.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id, as in the address after `/w/`. |
| `name` | `string` | Its name, such as `Main`. |

## `PartSource`

Where an instance or a row of a Bill of Materials comes from: Onshape's ids, and the tab's name when the tab is in this workspace. A part's id is unique only within its tab, so two sources are of the same part only when all their ids match, though maybe in different configurations: `assembly.configuration` reads an instance's. These are read in a workspace; in a version of the document, Onshape may name the version in a row's source and not in an instance's.

| Field | Type | Meaning |
|---|---|---|
| `documentId` | `string` | The document's id, or `''` when Onshape's address for the part is of a shape cadflow does not read. |
| `versionId` | `string` | The version's id, or `''` when it follows a tab of a workspace or is at a point in a workspace's history, or the address is not read. |
| `elementId` | `string` | The tab's id. |
| `tab` | `string \| null` | The tab's name, such as `Part Studio 1`, when it is a tab of this workspace. It is null for a version, a point in history, another workspace or another document, and for a tab this workspace no longer has. `documents.contents` names a version's tabs. |
| `partId` | `string` | The part's id, or `''` for an Assembly. |

## `Units`

The units a workspace shows and takes values in, by the names Onshape gives them, as its Workspace units dialog sets them.

| Field | Type | Meaning |
|---|---|---|
| `length` | `'millimeter' \| 'centimeter' \| 'meter' \| 'inch' \| 'foot' \| 'yard'` | The unit of length. |
| `angle` | `'degree' \| 'radian'` | The unit of angle. |
| `mass` | `'kilogram' \| 'gram' \| 'pound' \| 'ounce'` | The unit of mass. |

## `Feature`

One feature in a Part Studio's feature list.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | The feature's id, which stays the same when it is renamed. |
| `name` | `string` | The name shown in the feature list, such as `Extrude 1`. |
| `type` | `string` | The kind of feature, such as `extrude` or `newSketch`. |
| `state` | `FeatureState` | Whether it built, built with a warning, failed or is suppressed. |

## `FeatureDetails`

A feature with its parameters, as `partStudio.feature` reads it. Each parameter holds the value a change would set it to, so a value read can be given back to `partStudio.change`.

| Field | Type | Meaning |
|---|---|---|
| `from` | `string \| null` | For a custom feature, the Feature Studio it is from, as `partStudio.featureTypes` gives it. `null` for one of Onshape's own. |
| `parameters` | `Parameters` | Its parameters, by id. A quantity is its expression as it was typed, such as `'25 mm'` or `'#depth * 2'`. Geometry is Onshape's ids for it, or `sketchRegions` for every region of a sketch. A parameter cadflow cannot read so that setting it back keeps it, such as a reference to another document or a list whose items' selections Onshape does not give, is left out. |

## `Geometry`

Geometry a change points at: one of the default planes, an item by Onshape's id for it (the ids `selection.changed` gives, such as `JHK` for a face), or every region of a sketch, named as `Change` names a feature.

```ts
export type Geometry = { plane: 'top' | 'front' | 'right' } | { id: string } | { sketchRegions: string };
```

## `FeatureReference`

A feature in a feature list, such as the features a pattern copies, named as `Change` names a feature.

```ts
export type FeatureReference = { feature: string };
```

## `ParameterValue`

A feature parameter's value, by the kind `partStudio.featureTypes` gives the parameter: - `boolean`: `true` or `false`. - `choice`: the option's id, such as `'THROUGH_ALL'`, or the name its dialog shows, such as `'Through all'`. - `text`, and `quantity`: an expression with its unit, such as `'25 mm'`, `'30 deg'` or `'#depth * 2'`. - `geometry`: a list of geometry. - `features`: a list of features, such as `[{ feature: 'F1' }]`. - `lookup`: the choices of a lookup table by name, as its dialog's dropdowns set them, such as a hole's `{ holeType: 'Tapped', size: '#8' }`. Choices left out keep what the parameter holds. - `list`: the items of an array, each with its own parameters, such as a fillet's points on edges `[{ edge: [{ id: 'JHl' }], pointOnEdgeRadius: '2 mm' }]`. Each item's parameters left out keep their defaults; an empty list has no items. - `partStudio`: the configuration a reference to another Part Studio, such as a Derived feature's, takes its parts in: a `ConfigurationValue` for each input of that Part Studio, by its id or name, such as `{ Size: 'Large', Length: '12.5 in' }`. cadflow reads that Part Studio's inputs to check each value before anything is sent; one it cannot read takes its inputs by id, and so does a feature an earlier change in the same part of a step adds, which is not there yet. Inputs left out keep their values. An input passed through from this Part Studio's configuration takes the value and follows it no more. cadflow sets only a reference that points at a Part Studio already, as Onshape's dialog makes one.

```ts
export type ParameterValue = ItemValue | { [id: string]: ItemValue }[];
```

## `ItemValue`

A value an array's item holds in one of its parameters: any value but another list of items.

```ts
export type ItemValue = boolean | string | (Geometry | FeatureReference)[] | { [choice: string]: ConfigurationValue };
```

## `ConfigurationValue`

The value a configuration input is set to, by the input's type: - `list`: an option, by its id or its name. - `checkbox`: `true` or `false`. - `length` and `angle`: an expression with its units, such as `'12.5 in'` or `'30 deg'`, or a number in the input's own units. - `integer` and `real`: a number, or an expression with no units. - `text`: its text.

```ts
export type ConfigurationValue = string | number | boolean;
```

## `FeatureTypeParameter`

A parameter of a kind of feature, as `partStudio.featureTypes` lists it.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | The id a change sets it by. |
| `name` | `string` | The name Onshape's dialog shows. |
| `kind` | `'boolean' \| 'choice' \| 'quantity' \| 'text' \| 'geometry' \| 'features' \| 'lookup' \| 'list' \| 'partStudio' \| 'other'` | The kind of value it takes. cadflow cannot set an `other` one. |
| `options` | `{ id: string; name: string }[]` | A choice's options, by the id that sets it and the name Onshape shows. |
| `items` | `FeatureTypeParameter[]` | A list's parameters, which each of its items has. |

## `FeatureType`

A kind of feature a Part Studio offers, as its toolbar and dialogs know it.

| Field | Type | Meaning |
|---|---|---|
| `type` | `string` | The type a change adds it by, such as `extrude`. |
| `name` | `string` | The name Onshape shows, such as `Extrude`. |
| `from` | `string \| null` | For a custom feature, where it is from, as Onshape's toolbar names it: the document, version and Feature Studio of one from another document, such as `FRC tools / V17 / Belt`, or the Feature Studio's own name, such as `Feature Studio 1`, in this document. `null` for one of Onshape's own. |
| `parameters` | `FeatureTypeParameter[]` | Its parameters, in the order of its dialog. |

## `Parameters`

A feature's parameters, by the ids Onshape's FeatureScript gives them, such as `depth` for an extrude.

```ts
export type Parameters = { [id: string]: ParameterValue };
```

## `NewFeature`

A feature to add at the end of the feature list, before the rollback bar. `type` is Onshape's name for the kind of feature, such as `extrude`, `revolve`, `fillet` or `cPlane`, or a custom feature's type that `partStudio.featureTypes` lists. Parameters left out are what Onshape's own dialog fills in, which can depend on the model: an extrude over a part adds to it unless its `operationType` is `'NEW'`. Give a `ref` to point at the feature from a later change in the same step.

| Field | Type | Meaning |
|---|---|---|
| `type` | `string` | The kind of feature, such as `extrude`, or a custom feature's, such as `hexShaft`. |
| `from` | `string \| null` | For a custom feature, the Feature Studio it is from, as `partStudio.featureTypes` gives it. Needed only when the Part Studio knows the type from more than one. `null` is one of Onshape's own. |
| `name` | `string` | The name in the feature list. Left out, Onshape numbers it, such as `Extrude 2`. |
| `ref` | `string` | A name later changes in the same step use for this feature, and the answer's `refs` key. |
| `parameters` | `Parameters` | The parameters to set. |

## `VariableType`

What a variable holds: a length, an angle, a plain number, or any value FeatureScript allows.

```ts
export type VariableType = 'length' | 'angle' | 'number' | 'any';
```

## `NewVariable`

A variable to add with a Variable feature at the end of the feature list, as Onshape's Variable tool adds one. A feature uses it only if the Variable feature comes before it: put it first with `{ move: ref, after: null }` in the same step.

| Field | Type | Meaning |
|---|---|---|
| `name` | `string` | Its name, without the `#`, such as `width`. Features use it as `#width`. |
| `expression` | `string` | Its expression, such as `'40 mm'` or `'#width / 2'`. |
| `type` | `VariableType` | What it holds. Left out, a length, as Onshape's Variable tool starts with. |
| `ref` | `string` | A name later changes in the same step use for its Variable feature, and the answer's `refs` key. |

## `Variable`

A variable set with an expression: by a Variable feature in a Part Studio, or in a Variable Studio's table.

| Field | Type | Meaning |
|---|---|---|
| `name` | `string` | Its name, without the `#`. |
| `type` | `VariableType` | What it holds. |
| `expression` | `string` | Its expression, as Onshape keeps it, such as `'40 mm'`. |
| `description` | `string` | Its description, or `''`. |
| `feature` | `string` | In a Part Studio, the id of the Variable feature that sets it. A Variable Studio's variable has none. |

## `ConfigurationInput`

A configuration input of a Part Studio, as its configuration panel lists it: a list, a checkbox, a number or text, with its default as `Configuration` gives values.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id, which configurations name it by. |
| `name` | `string` | The name shown in the configuration panel, such as `Size`. |
| `type` | `'list' \| 'checkbox' \| 'text' \| 'integer' \| 'real' \| 'length' \| 'angle'` | What kind of input it is, in the words a new input takes: a number is an `integer`, a `real` number, a `length` or an `angle`. |
| `options` | `{ id: string; name: string }[]` | A list's options, by the id that sets it and the name shown. |
| `units` | `Units['length'] \| Units['angle'] \| ''` | A number's units, as Onshape names them, such as `inch`, or `''` for an integer or a real number. |
| `min` | `number` | The smallest value a number takes, in its units. |
| `max` | `number` | The largest value a number takes, in its units. |
| `default` | `string \| boolean` | Its default: a list's option id, a checkbox's `true` or `false`, a number's expression or a text's text. |

## `Configuration`

A configuration: the inputs, and the value each is set to, by the input's id: a list's option id, a checkbox's `true` or `false`, a number's expression such as `'4 in'`, and a text's text.

| Field | Type | Meaning |
|---|---|---|
| `inputs` | `ConfigurationInput[]` | The inputs, in the order of the configuration panel. |
| `values` | `{ [input: string]: string \| boolean }` | The value each input is set to, by the input's id. |

## `SketchEntity`

An entity of a new sketch. Positions are millimetres in the sketch's own plane.

Lines, circles, rectangles, arcs, points and ellipses have an `id` that constraints use, and their points are named after it: `<id>.start` and `<id>.end` for a line or an arc, `<id>.center` for a circle, an arc or an ellipse. A rectangle is four lines, `<id>.bottom`, `<id>.right`, `<id>.top` and `<id>.left`, joined at the corners, two level and two upright.

- An arc is centred on `center` and runs from `from` round to the direction of `to`, counter-clockwise unless `clockwise`. Its radius is the distance from `center` to `from` unless `radius` gives another. - An ellipse's `radius` is its larger one. `angle` turns that axis from the sketch's x, in degrees counter-clockwise.

Splines, slots and text are drawn by Onshape's own sketch tools, which add the constraints they add when you draw them, and name what they draw themselves, so these take no `id`. `partStudio.sketch` reads the names Onshape gave them.

- A spline runs through its points, at least 2, with the end slopes Onshape's spline tool gives it. A closed one goes through at least 3. - A slot of `width` goes round a line or arc of the same sketch, named by its id. The path is often a construction line. - Text starts `at` its lower left corner and is `height` tall, as wide as its letters make it, in a font Onshape offers, such as `OpenSans-Regular.ttf`, the one it uses unless you give another. A font Onshape does not offer is refused, and the message lists the ones it does.

```ts
export type SketchEntity = | { line: string; from: [number, number]; to: [number, number]; construction?: boolean } | { circle: string; center: [number, number]; radius: number; construction?: boolean } | { rectangle: string; from: [number, number]; to: [number, number] } | { arc: string; center: [number, number]; from: [number, number]; to: [number, number]; radius?: number; clockwise?: boolean; construction?: boolean } | { point: string; at: [number, number]; construction?: boolean } | { ellipse: string; center: [number, number]; radius: number; minorRadius: number; angle?: number; construction?: boolean } | { spline: [number, number][]; closed?: boolean; construction?: boolean } | { slot: string; width: number; construction?: boolean } | { text: string; at: [number, number]; height: number; font?: string; construction?: boolean };
```

## `SketchConstraint`

A constraint or dimension in a sketch, naming the entities or points it holds. A dimension's `value` is an expression with its unit, such as `'40 mm'`. `distance` measures between two points or entities, at the shortest, or only across (`horizontal`) or up (`vertical`).

```ts
export type SketchConstraint = { coincident: [string, string] } | { parallel: [string, string] } | { perpendicular: [string, string] } | { equal: [string, string] } | { concentric: [string, string] } | { tangent: [string, string] } | { horizontal: string } | { vertical: string } | { fix: string } | { length: string; value: string } | { radius: string; value: string } | { diameter: string; value: string } | { distance: [string, string]; value: string; direction?: 'minimum' | 'horizontal' | 'vertical' };
```

## `SketchEntityRead`

An entity of a sketch, as `partStudio.sketch` reads it, where Onshape solved it to. Positions are millimetres in the sketch's own plane, as the 3D view draws them, to a ten-thousandth of a millimetre. A line and a circle read as a new sketch takes them. An arc runs from `from` to `to`, counter-clockwise unless `clockwise`. A point is a point of its own, not an end of a curve. Ellipses, splines, conics, text and images are `other`, with their kind and no positions.

```ts
export type SketchEntityRead = | { line: string; from: [number, number]; to: [number, number]; construction: boolean } | { circle: string; center: [number, number]; radius: number; construction: boolean } | { arc: string; center: [number, number]; radius: number; from: [number, number]; to: [number, number]; clockwise: boolean; construction: boolean } | { point: string; at: [number, number] } | { other: string; kind: 'ellipse' | 'spline' | 'conic' | 'text' | 'image' | 'curve'; construction: boolean };
```

## `SketchConstraintRead`

A constraint or dimension of a sketch, as `partStudio.sketch` reads it. A dimension has a `value`.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id in the sketch. |
| `type` | `string` | Onshape's kind of constraint, such as `coincident`, `tangent`, `distance`, `angle` or `diameter`. One cadflow does not know is `other`. |
| `holds` | `string[]` | The entities and points of the sketch it holds, such as `line1` or `line1.start`. |
| `external` | `string[]` | Onshape's ids for what it holds outside the sketch, such as an edge of a part. |
| `value` | `string` | A dimension's expression, as it was typed, such as `'40 mm'` or `'#width'`. |
| `direction` | `string` | Which way a distance measures: `minimum`, `horizontal` or `vertical`. |

## `SketchRead`

A sketch, as `partStudio.sketch` reads it.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | The sketch's feature id. |
| `name` | `string` | Its name in the feature list. |
| `plane` | `{ origin: [number, number, number]; x: [number, number, number]; y: [number, number, number] }` | Its plane in the model: where its origin is, in millimetres, and which way its x and y point. A point `[a, b]` of the sketch is at `origin + a * x + b * y`. |
| `entities` | `SketchEntityRead[]` | Its entities, in the order Onshape keeps them. |
| `constraints` | `SketchConstraintRead[]` | Its constraints and dimensions, in the order Onshape keeps them. |

## `NewSketch`

A sketch to add at the end of the feature list. It goes `on` a default plane or a planar face. On a face, the sketch's origin is where the model's origin falls on the face's plane, and its axes are Onshape's choice for that plane.

| Field | Type | Meaning |
|---|---|---|
| `on` | `Geometry` | The plane or planar face it is drawn on. |
| `name` | `string` | The name in the feature list. Left out, Onshape numbers it, such as `Sketch 2`. |
| `ref` | `string` | A name later changes in the same step use for this sketch, and the answer's `refs` key. |
| `entities` | `SketchEntity[]` | What it draws. |
| `constraints` | `SketchConstraint[]` | Its constraints and dimensions. |

## `Material`

A part's material, as Onshape's material dialog sets one:

- `{ name }` picks a material from Onshape's Material Library by the name the dialog shows, such as `'Aluminum - 6061'`. - `{ name, library }` picks one from another material library your account has, by the library's name. - `{ name, density }` makes one of your own, in kilograms per cubic metre, as the dialog's Custom tab does. - `{ from }` copies another part's material, by that part's id.

A library material comes from the library's latest version, with every property it defines.

```ts
export type Material = { name: string } | { name: string; library: string } | { name: string; density: number } | { from: string };
```

## `PartChange`

A part's properties to set. Each one given is one entry in Onshape's undo list, and the step's one undo takes them all back. A property left out stays as it is.

| Field | Type | Meaning |
|---|---|---|
| `part` | `string` | The part's id, as `partStudio.parts` gives it. |
| `name` | `string` | Its name in the parts list, without spaces around it, as Onshape keeps it. |
| `material` | `Material` | Its material. |
| `color` | `string` | Its colour, as `#rrggbb`. |
| `opacity` | `number` | How opaque it is, from 0, clear, to 1. |
| `hidden` | `boolean` | Whether it is hidden, as the parts list's own Hide and Show set it: saved in the workspace and seen by everyone in it. To hide a part from this view alone, use `view.setPartLook`. |

## `NewFolder`

A folder in the feature list, around features that sit together in it, and folders in it. Give a `ref` to point at the folder from a later change in the same step.

| Field | Type | Meaning |
|---|---|---|
| `name` | `string` | The folder's name. |
| `holds` | `string[]` | The features and folders it holds. They must sit together in the feature list. |
| `ref` | `string` | A name later changes in the same step use for this folder, and the answer's `refs` key. |

## `Change`

One change to the Part Studio. A feature, folder, part, configuration input or option is named by name, id or ref: the `ref` an earlier change in the same step gave it, Onshape's id for it, as `partStudio.features`, `partStudio.parts` and `partStudio.configuration` give it, or the name Onshape shows, when exactly one has it. Names are read when the step starts, so something an earlier change in the step made or renamed is named by its ref or id. A name none or several have throws `not-found`, which lists the names there are or the ids of the several.

- `move` puts a feature after another feature or a whole folder, or first with `after: null`, or last `into` a folder. After a feature in a folder is in that folder. - `rename` renames a feature or a folder. - `part` sets a part's name, material, colour, opacity and whether it is hidden. - `folder` makes a folder, and `unpack` takes a folder away, leaving what it held where it was. - `insert` adds a part from another Part Studio of this document, or from a tab in a version of another document, by the ids in its address, as a Derived feature, the way Onshape's Insert dialog does. `name` renames the feature. A part from a configured Part Studio is inserted in the `configuration` asked for, as an Assembly's `insert` is.

A Part Studio's configuration: `addInput` adds an input, as `NewInput` says; `addOption` adds an option to a list input; `renameInput` and `deleteInput` rename and delete one; `configuration` shows the Part Studio with each input named set to a `ConfigurationValue`. Onshape makes an option's id from its name, such as `Extra_large`. An input or option an earlier change in the step adds or renames is named by its new name too, as an option has no ref.

`passThrough` makes a feature's reference to another Part Studio, such as a Derived feature's, follow an input of this Part Studio's configuration: the input of the same name in the Part Studio it points at takes this input's value, as Onshape's Input propagation dialog sets it. Onshape matches two lists only when every option of this one is an option of that one, and says why when it cannot. Setting the reference's value with `edit` makes it follow no more. Onshape matches nothing for a reference `insert` made, which it builds whole rather than as its dialog does, so `passThrough` takes a reference made in Onshape's dialog.

A tab of this document is named by the name it shows or its id. `useVariableStudio` makes the Part Studio use every variable of a Variable Studio, as the variable table's Insert Variable Studio does. Two Variable Studios with the same name are refused: the Part Studio tells them apart only by name.

A variable is named without its `#`. `addVariable` adds a Variable feature; `setVariable` sets the expression and `deleteVariable` deletes the Variable feature that sets it, as the Part Studio is when the change is sent. A name that no Variable feature, or more than one, sets is refused: set one of several with `edit` and its feature's id.

```ts
export type Change = | { add: NewFeature } | { sketch: NewSketch } | { edit: string; parameters: Parameters } | { rename: string; name: string } | { move: string; after: string | null } | { move: string; into: string } | { suppress: string } | { unsuppress: string } | { delete: string } | PartChange | { folder: NewFolder } | { unpack: string } | { addVariable: NewVariable } | { setVariable: string; expression: string } | { deleteVariable: string } | { addInput: NewInput } | { addOption: string; name: string } | { renameInput: string; name: string } | { deleteInput: string } | { configuration: { [input: string]: ConfigurationValue } } | { passThrough: string; to: string } | { useVariableStudio: string } | { insert: { from: string | OtherDocumentTab; part: string; configuration?: { [input: string]: ConfigurationValue }; name?: string; ref?: string } };
```

## `NewInput`

A configuration input to add, by its name, with a `ref` a later change can name it by: - a list, with its `options` by name, the first its default; - a `checkbox`, with its `default`, `false` if left out; - `text`, with its `default`, empty if left out; - a `length` or `angle`, with its `default`, `min` and `max` in its `units`, millimetres or degrees if left out; - an `integer` or a `real` number, with its `default`, `min` and `max`.

An input that is not a list takes its id from its name, as Onshape's dialog does, such as `Shaft_length`.

```ts
export type NewInput = { name: string; ref?: string } & ( | { options: string[] } | { type: 'checkbox'; default?: boolean } | { type: 'text'; default?: string } | { type: 'length'; default: number; min: number; max: number; units?: Units['length'] } | { type: 'angle'; default: number; min: number; max: number; units?: Units['angle'] } | { type: 'integer' | 'real'; default: number; min: number; max: number } );
```

## `Part`

A part in the Part Studio on screen.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id, which stays the same when it is renamed. |
| `name` | `string` | The name shown in the parts list, such as `Part 1`. |
| `material` | `{ name: string; library: string \| null; density: number \| null } \| null` | Its material, or null when it has none. `library` is the library it came from, null for one of your own, and `density` is in kilograms per cubic metre, null when Onshape keeps it in another unit. |
| `color` | `string \| null` | Its own colour, as `#rrggbb`, or null when Onshape draws it in a colour of its choosing. |
| `opacity` | `number` | How opaque it is, from 0, clear, to 1. |
| `hidden` | `boolean` | Whether it is hidden, as the parts list's Hide sets it. |

## `Folder`

A folder in the feature list, or in the Assembly's instance list.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id, which stays the same when it is renamed. |
| `name` | `string` | Its name. |
| `folder` | `string \| null` | The id of the folder it is in, or null at the top. |
| `holds` | `string[]` | The ids of the features, instances and folders directly in it, in order. |

## `Step`

What a step in parts gives its function. Each `change` sends one part of the step and answers what that part added. A ref an earlier part gave works in a later one.

| Field | Type | Meaning |
|---|---|---|
| `change` | `change(changes: C[]): Promise<ChangeResult>;` | Sends one part of the step: the changes, in order, through the `model.changing` chain as any step's are. Send the next part only once this one answered. |

## `StepOptions`

Where a step of `partStudio.change` or `assembly.change` goes.

| Field | Type | Meaning |
|---|---|---|
| `tab` | `string` | The tab to change, by the name it shows or its id, as in its address after `/e/`. Without it, the step goes to the tab on screen. |

## `ChangeResult`

What `partStudio.change` and `assembly.change` answer: what the step added.

| Field | Type | Meaning |
|---|---|---|
| `added` | `string[]` | The ids of the features, sketches and folders, or the instances, mates, mate connectors and folders, the step added, in order. |
| `refs` | `{ [ref: string]: string }` | The id of each thing the step gave a `ref`, by its ref. |

## `Point`

A point in a Part Studio or an Assembly, in millimetres from its origin: `[x, y, z]`.

```ts
export type Point = [number, number, number];
```

## `MateType`

The kinds of mate `assembly.change` makes between two connectors. Tangent and width mates take other sides: see `AssemblyChange`.

```ts
export type MateType = 'fastened' | 'revolute' | 'slider' | 'cylindrical' | 'pinSlot' | 'planar' | 'ball' | 'parallel';
```

## `RelationType`

The kinds of mate relation `assembly.change` makes.

```ts
export type RelationType = 'gear' | 'rackAndPinion' | 'screw' | 'linear';
```

## `MateValues`

Where a mate holds its instances, by the moves it allows: `x`, `y` and `z` along its own axes, in millimetres, and `angle` about its z axis, in degrees. A slider moves by z, a revolute by angle, a cylindrical by z and angle, a pin slot by x and angle, a planar by x, y and angle, and a parallel by all four. A fastened mate moves by none.

| Field | Type | Meaning |
|---|---|---|
| `x` | `number` | Along the mate's x axis, in millimetres. |
| `y` | `number` | Along the mate's y axis, in millimetres. |
| `z` | `number` | Along the mate's z axis, in millimetres. |
| `angle` | `number` | About the mate's z axis, in degrees. |

## `InferredPoint`

A point Onshape infers on a face, edge or vertex of an instance, as its mate and mate connector dialogs offer them. A connector there has its z along the face's normal or the edge's axis.

- `center`: the centre of a round edge, such as a hole's rim. - `centroid`: the middle of a flat face. - `point`: a vertex, or the tip of a conical face, such as where a chamfer's sides would meet. - `midpoint`: the middle of a straight edge. - `axisTop`, `axisMiddle` and `axisBottom`: the ends and middle of a round face's axis, such as a bore's. - `loopCenter`: the centre of a hole's loop of straight edges in a flat face, such as a square hole's. Give the face as `id` and one edge of the loop as `second`. A round hole's is `center` on its rim. - `virtualSharp`: on a flat face, the corner a rounded edge cut off, where the straight edges either side of it would meet. Give the face as `id` and the rounded edge as `second`.

```ts
export type InferredPoint = 'center' | 'centroid' | 'point' | 'midpoint' | 'axisTop' | 'axisMiddle' | 'axisBottom' | 'loopCenter' | 'virtualSharp';
```

## `Connector`

Where a mate or mate connector attaches, as Onshape's own mate dialog lets you pick it. An instance or connector is named as `AssemblyChange` names it.

- `{ origin }`: an instance's own origin. - `{ instance, id, at }`: a point Onshape infers on a face, edge or vertex of an instance, by Onshape's id of it, as `selection.changed` gives it. It follows the face or edge when the part changes, as a bolt mated to a hole's rim moves with the hole. - `{ instance, partConnector }`: a mate connector of the part's own, by the id of its feature in the part's Part Studio, which `partStudio.features()` there gives with its name. An Assembly holds a part's connectors by id only, so cadflow cannot find one by name from there. - `{ assemblyOrigin }`: the Assembly's own origin, with the connector's z along its x, y or z axis. - `{ connector }`: a mate connector made in the Assembly.

```ts
export type Connector = | { origin: string } | { instance: string; id: string; at: InferredPoint; second?: string } | { instance: string; partConnector: string } | { assemblyOrigin: 'x' | 'y' | 'z' } | { connector: string };
```

## `Rotation`

A turn about one of a connector's or mate's own axes, in degrees.

| Field | Type | Meaning |
|---|---|---|
| `axis` | `'x' \| 'y' \| 'z'` | The axis it turns about. |
| `angle` | `number` | How far, in degrees. |

## `ConnectorSettings`

How a mate connector is turned and moved from where it sits, as the settings of Onshape's mate connector dialog. A setting left out stays as it is.

| Field | Type | Meaning |
|---|---|---|
| `offset` | `Point` | Moves it along its own x, y and z, in millimetres. |
| `rotation` | `Rotation \| null` | Turns it about one of its own axes. `null` turns it back, as a read gives for one not turned. |
| `flip` | `boolean` | Turns its z axis round, as Flip primary axis does. |
| `reorient` | `'+x' \| '+y' \| '-x' \| '-y'` | Where its x axis points, as Reorient secondary axis sets it: along `+x`, `+y`, `-x` or `-y` of where it sits. |
| `align` | `{ primary?: InstanceEntity; secondary?: InstanceEntity } \| null` | Lines its z axis up with `primary` and its x axis with `secondary`, faces or edges of instances, as Realign does. In an edit, an axis left out stays as it is. `null` takes that away. |
| `between` | `InstanceEntity \| null` | Puts it halfway between where it sits and this face, as the dialog's Between entities does. `null` takes that away. |

## `MateLimit`

The least and most a mate may move along or about one axis, in millimetres or degrees. An end left out or `null` is no limit that way, except in an edit to a mate whose limits are already on, where an end left out stays as it is. An end given alone is checked against the one it keeps.

| Field | Type | Meaning |
|---|---|---|
| `min` | `number \| null` | The least, or `null` for none. |
| `max` | `number \| null` | The most, or `null` for none. |

## `MateSettings`

The settings of a mate between two connectors, as Onshape's mate dialog has them. A setting left out stays as it is. Onshape offers each only on the kinds of mate it fits, and a setting a kind does not have is refused before anything is sent:

- `offset` along x and y: fastened and slider; along z: fastened, revolute, planar and pin slot. - `rotation`: fastened, slider, revolute, planar and pin slot, but never about an axis the mate turns freely about, such as a revolute's z: Onshape leaves such a mate failing. An edit to a mate already turned so, such as one made by hand, goes through. - `limits`: `x` on a pin slot, planar or parallel; `y` on a planar or parallel; `z` on a slider, cylindrical or parallel; `angle` on a revolute, cylindrical, pin slot, planar or parallel; `cone`, the most a ball tilts, on a ball.

| Field | Type | Meaning |
|---|---|---|
| `flip` | `boolean` | Turns the first side round, as Flip primary axis does. |
| `reorient` | `'+x' \| '+y' \| '-x' \| '-y'` | Where the first side's x axis points against the second's, as Reorient secondary axis sets it. |
| `offset` | `Point` | Moves the first side from the second along the mate's own x, y and z, in millimetres. |
| `rotation` | `Rotation \| null` | Turns the first side about one of the mate's own axes. `null` turns it back, as a read gives for one not turned. |
| `limits` | `{ x?: MateLimit; y?: MateLimit; z?: MateLimit; angle?: MateLimit; cone?: number } \| null` | How far the mate may move, in millimetres and degrees. `null` takes its limits away. |

## `TangentSettings`

The settings of a tangent mate. A setting left out stays as it is.

| Field | Type | Meaning |
|---|---|---|
| `flip` | `boolean` | Turns which side of the face or edge the other touches, as Flip primary axis does. |
| `propagate` | `boolean` | Carries the touch on across faces tangent to the one given, as Tangent propagation does. |

## `InstanceEntity`

A face, edge or vertex of an instance of a part in an Assembly, with Onshape's id for it on the part. Name the instance at the top as `AssemblyChange` names it, as `{ instance, id }`, or by the ids of the instances from the top down to it, as `{ path, id }`, which reaches inside sub-assemblies; a path of one id is an instance at the top. Name it one way, not both. An `Item` that `screen.pick` or `cadflow.selection` gives in an Assembly is one as it is, since it has its `path`.

```ts
export type InstanceEntity = { instance: string; id: string } | { path: string[]; id: string } | Item;
```

## `Measurement`

One of Onshape's measurements of what `measure` was given, as its Measure tool lists them. A distance's `value` is in millimetres, with `from` and `to` the two points it runs between; a length, diameter or radius is in millimetres, an angle in degrees and an area in square millimetres. Which measurements come depends on what is measured: two parallel faces give their minimum, maximum and parallel distances and their areas, two faces at an angle give that angle.

```ts
export type Measurement = | { type: 'minDistance' | 'maxDistance' | 'parallelDistance' | 'perpendicularDistance' | 'centerDistance' | 'axisPerpendicularDistance' | 'parallelAxisDistance' | 'centerAxisDistance'; value: number; from: Point; to: Point } | { type: 'length' | 'diameter' | 'radius' | 'maxRadius' | 'minRadius' | 'area' | 'angle' | 'perpendicularPlaneAngle' | 'perpendicularAxisAngle' | 'perpendicularLineAngle' | 'tangentAngle' | 'intersectionAngle'; value: number };
```

## `MassProperties`

The mass properties of parts or instances together, as Onshape's Mass properties tool works them out from each part's material.

| Field | Type | Meaning |
|---|---|---|
| `mass` | `number \| null` | The mass in kilograms, or null when a part has no material. |
| `volume` | `number` | The volume in cubic millimetres. |
| `area` | `number` | The surface area in square millimetres. |
| `centroid` | `Point` | The centre of mass, in millimetres, or the centre of volume when `mass` is null. |
| `inertia` | `[Point, Point, Point] \| null` | The inertia tensor about the centroid, in kg·mm², as three rows, or null when `mass` is null. |
| `withoutMaterial` | `string[]` | The parts, or in an Assembly the instances, that have no material. |

## `BillOfMaterialsRow`

A row of an Assembly's Bill of Materials: a part in one configuration.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | The row's id, which `setPartNumber` takes. |
| `name` | `string` | The part's name. |
| `partNumber` | `string` | Its part number in this row's configuration, or `''` when it has none. |
| `source` | `PartSource & { configuration: string }` | Where the part comes from, as an instance's `source` says, and its configuration as Onshape encodes it, such as `List_size=Large`, or `''` for the default one. An instance's source has no configuration, so when one part is in the Bill of Materials in two configurations, its rows cannot be told apart by an instance's source alone. |

## `OtherDocumentTab`

A tab in a version of another document, by Onshape's ids, as in its address: `/documents/<documentId>/v/<versionId>/e/<elementId>`.

| Field | Type | Meaning |
|---|---|---|
| `documentId` | `string` | The document's id. |
| `versionId` | `string` | The id of the version to insert from: Onshape inserts from another document only at a version. |
| `elementId` | `string` | The tab's id: a Part Studio or an Assembly. |

## `StandardContent`

A component of Onshape's standard content, by the four choices of the Insert dialog's Standard content tab, as Onshape names them: `{ standard: 'ISO', category: 'Nuts', type: 'Hex nuts', component: 'Hex flange nut ISO 4161' }`.

| Field | Type | Meaning |
|---|---|---|
| `standard` | `string` | The standard, such as `ISO` or `ANSI inch`. |
| `category` | `string` | The category in that standard, such as `Nuts`. |
| `type` | `string` | The type in that category, such as `Hex nuts`. |
| `component` | `string` | The component of that type, as the dialog lists it. |

## `ExportFormat`

A file format Onshape's Export dialog makes: a mesh (`stl`) or a CAD file.

```ts
export type ExportFormat = 'stl' | 'step' | 'parasolid' | 'iges';
```

## `ExportOptions`

What to export and how.

| Field | Type | Meaning |
|---|---|---|
| `format` | `ExportFormat` | The file's format. |
| `save` | `boolean` | Save the file where the person chooses, as Onshape's dialog downloads it, instead of answering it. |
| `units` | `'millimeter' \| 'centimeter' \| 'meter' \| 'inch' \| 'foot'` | An STL file's units, millimetres if left out. Only STL takes units. |
| `resolution` | `'coarse' \| 'medium' \| 'fine'` | How finely an STL file follows curves, as the dialog's Resolution sets it: medium if left out. Only STL takes it. |

## `PartStudioExportOptions`

What to export of a Part Studio and how.

| Field | Type | Meaning |
|---|---|---|
| `parts` | `string[]` | The parts to export, by id, as `partStudio.parts` gives them. Every part if left out. |

## `ExportedFile`

An exported file.

| Field | Type | Meaning |
|---|---|---|
| `name` | `string` | The file's name, as Onshape named it. |
| `data` | `string` | The file's contents in base64. Left out when the file was saved. |

## `FileToImport`

A file to import: its name, whose extension tells Onshape what kind of file it is, and its contents.

| Field | Type | Meaning |
|---|---|---|
| `name` | `string` | The file's name, such as `bracket.step`. Onshape names the new tabs after it. |
| `data` | `string` | The file's contents in base64, as an export gives them, at most 50 MB. |

## `ImportOptions`

The choices Onshape's Import dialog offers for a file imported into a document. Each is left as the dialog first shows it when left out.

| Field | Type | Meaning |
|---|---|---|
| `singlePartStudio` | `boolean` | Combine an assembly's parts into a single Part Studio, with no Assembly, as the dialog's "Combine to a single Part Studio" does. |
| `units` | `Units['length']` | A mesh file's units, such as an STL file's, which the file does not say. Millimetres if left out, or metres for OBJ, as the dialog first offers. Only a mesh file takes units. |
| `yAxisUp` | `boolean` | Orient the model with its Y axis up, for a file from a program that works that way. |
| `appearances` | `boolean` | Import the appearances the file gives its parts. On if left out. |
| `materialDensity` | `boolean` | Import the material density the file gives its parts, where its kind of file can say it. |
| `composite` | `boolean` | Make a composite part of the bodies in each Part Studio. Not with `singlePartStudio`. |
| `joinSurfaces` | `boolean` | Join surfaces whose edges meet into one. Not with `singlePartStudio`. |
| `igesPostprocessing` | `boolean` | Clean up an IGES file's shapes, which can take longer. |

## `ImportedTab`

A Part Studio or Assembly an import made.

| Field | Type | Meaning |
|---|---|---|
| `elementId` | `string` | The tab's id, as in its address after `/e/`, which an Assembly's `insert` takes as `from`. |
| `name` | `string` | The tab's name. |
| `type` | `'partStudio' \| 'assembly'` | The kind of tab. |

## `ImportResult`

What an import made.

| Field | Type | Meaning |
|---|---|---|
| `file` | `{ elementId: string; name: string }` | The tab that holds the file itself, which Onshape makes for every file it imports. |
| `tabs` | `ImportedTab[]` | The Part Studios and Assemblies Onshape made from the file. Empty for a file it does not translate into a model, such as an image or a PDF. |

## `InsertSource`

What an Assembly's `insert` brings in, and what `replace` puts in an instance's place: a tab of this document, a tab in a version of another document, or standard content; the part, for a Part Studio; and its `configuration`, a `ConfigurationValue` for each input.

```ts
export type InsertSource = { from: string | OtherDocumentTab | StandardContent; part?: string; configuration?: { [input: string]: ConfigurationValue } };
```

## `AssemblyChange`

One change to the Assembly. An instance, mate, mate connector, relation, pattern or folder is named by name, id or ref: the `ref` an earlier change in the same step gave it, Onshape's id for it, as `assembly.tree` gives it, or the name Onshape shows, such as `Bolt <1>`, when exactly one of that kind in the Assembly's own tree or mate list has it, not inside a sub-assembly. A tab, part, configuration input or option is named by the name Onshape shows or its id too. Names are read when the step starts, so something an earlier change in the step made is named by its ref. A name none or several have throws `not-found`, which lists the names there are or the ids of the several.

- `insert` puts a part from a Part Studio of this document, or a whole Assembly of this document, `at` a point (the origin if left out) or `onto` a connector, which fastens the new instance's origin to it. `from` can also be a tab in a version of another document, by the ids in its address, as Onshape's Insert dialog inserts from other documents, or a component of Onshape's standard content, inserted whole. - `replace` puts what `with` names in an instance's place, as Onshape's Replace instance does: `with` takes what `insert` takes. The instance keeps its id, where it is and the mates on it, so a longer bolt or another motor stays mated. With `all`, every instance of the same part in the same configuration is replaced too. A mate on a face or edge the new part does not have is left failing, so the step is taken back. - `mate` joins two connectors with a mate of a kind, with the settings of `MateSettings`, and Onshape moves instances to solve it: a fastened mate between two origins brings them together, whatever their `at`. A connector can sit anywhere `Connector` names, so a bolt mated to the centre of a hole's rim follows the hole when the part changes. - A `tangent` mate holds a face, edge or vertex of one instance touching one of another, with no connectors, and a `width` mate centres the `tab` pair of connectors between the `width` pair. - `connector` makes a mate connector where `on` names: an instance's origin, by the instance, or anywhere `Connector` names, another connector too, turned and moved by the settings of `ConnectorSettings`. - `edit` sets a mate's or mate connector's `settings`, as the mate or connector dialog does, such as `{ edit: hinge, settings: { offset: [0, 0, 10] } }`. A mate's settings can change its `type` too. A relation is edited by its `parameters`, Onshape's ids for them, such as a screw's `relationLength: '2 mm'`; a number there is a number with its unit (mm, cm, m, in, ft, deg or rad), not an expression with variables. A mate or mate connector given `parameters` is refused, since its settings reach all it has. A width mate has no settings to edit: make it again to change it. - `rename` renames a mate, a mate connector or a folder. Onshape does not rename an instance. - `move` takes an instance to a point, keeping how it is turned. Mates and fixing can hold it. With `into` it puts an instance or mate last in a folder, and with `after` right after another instance, mate or folder, in the same folder as that one. - `folder` makes a folder holding instances and folders, or one in the mate list holding mates, mate connectors and relations, and `unpack` takes a folder away, leaving what it held where it was. A folder holds things of one list only. - `fix`, `unfix`, `hide` and `show` act on an instance; `delete` takes out any of the three. An instance of an Assembly cannot be fixed or unfixed: Onshape offers no fix for one. `hide` and `show` also take a mate, a mate connector, or `'origin'` for the Assembly's own origin, as the eye of its row does: saved in the workspace and seen by everyone in it. To hide something from this view alone, use `view.setPartLook`. Delete a mate and the connectors on an instance before the instance. - `configure` sets the configuration an instance uses: a `ConfigurationValue` for each input named, as `assembly.configuration` gives them. Inputs left out keep their values. - `suppress` and `unsuppress` act on an instance, a mate, a group, a pattern or a mirror. - `group` makes the instances it holds move as one, as Onshape's Group does. - `pattern` copies instances `count` times in all, seeds included: `linear` along an edge of an instance, `distance` apart, or `circular` round an edge, over `angle`, a full turn if left out. - `mirror` copies instances across a plane through a face of an instance. - `relation` ties mates together, as Onshape's Mate relation does: `gear` turns one revolute or cylindrical mate with another, `ratio` times as far; `linear` slides one mate with another, `ratio` times as far; `rackAndPinion` turns a revolute with a slider, which moves `perTurn` for each turn; and `screw` makes one cylindrical mate move `perTurn` along for each turn. The second mate moves against the first, as meshed gears turn, and a screw moves back as it turns forward; `reverse` turns that round. A relation is a mate in `delete`, `suppress`, `rename` and `edit`, and `assembly.tree` lists it in `relations`. - `replicate` copies `seeds` onto each face of the `targets` that matches the face `mate` holds the seeds to, mated as the seeds are, as Onshape's Replicate does with faces in parts. `mate` must hold a face, so it is a mate made in Onshape: a mate `assembly.change` makes holds origins and connectors, and Onshape refuses to replicate from it. - `drive` moves a mate to the values `to` gives, as typing a value on a mate in the 3D view does, and Onshape moves instances to solve it. Values left out stay as they are. A suppressed mate is refused; unsuppress it earlier in the same step to drive it. - `update` moves an instance that is `outOfDate` to the newest version of the document it comes from, as the Reference manager's selective update does. An instance already at the newest version is left as it is. One that follows a tab of this workspace, standard content, or one from a revision is refused.

A pattern, mirror or replicate is known by its id, which the step answers in `added` and under its `ref`, and `assembly.tree` lists in `patterns`; `delete` and `suppress` take it.

A part from a configured Part Studio is inserted in the `configuration` asked for: a `ConfigurationValue` for each input; inputs left out take their defaults. From another document, a configuration takes one more call to Onshape, to read its inputs, and a configured Part Studio inserted with none is refused: Onshape offers its parts only for a configuration.

Standard content takes its `configuration` by the dialog's names or Onshape's ids for its parameters, such as `{ Size: 'M8', Finish: 'Zinc' }`. cadflow sets the lists and text; the rest, such as material, keep the component's defaults. Its lengths are lists too, so a number names the option written as that number, such as `{ Length: 3 }`. A name Onshape does not offer at any level is refused before anything is made, with the names it does offer.

A step reads what it inserts or replaces with from Onshape once, however many times it uses it, so forty bolts of one size cost the reads of one. Onshape limits how often an account reads standard content. When it answers that this account has asked too much, cadflow waits as long as Onshape asks and asks again, a few times at most, and answers `busy` when Onshape asks for a long wait.

```ts
export type AssemblyChange = | { insert: InsertSource & { at?: Point; onto?: Connector; ref?: string } } | { replace: string; with: InsertSource; all?: boolean } | { suppress: string } | { unsuppress: string } | { group: { holds: string[]; name?: string; ref?: string } } | { pattern: { type: 'linear'; seeds: string[]; direction: InstanceEntity; distance: string; count: number; ref?: string } } | { pattern: { type: 'circular'; seeds: string[]; axis: InstanceEntity; angle?: string; count: number; ref?: string } } | { mirror: { seeds: string[]; plane: InstanceEntity; ref?: string } } | { mate: { type: MateType; between: [Connector, Connector]; name?: string; ref?: string } & MateSettings } | { mate: { type: 'tangent'; between: [InstanceEntity, InstanceEntity]; name?: string; ref?: string } & TangentSettings } | { mate: { type: 'width'; tab: [Connector, Connector]; width: [Connector, Connector]; name?: string; ref?: string } } | { relation: { type: RelationType; mates: string[]; ratio?: number; perTurn?: string; reverse?: boolean; name?: string; ref?: string } } | { replicate: { seeds: string[]; mate: string; targets: string[]; ref?: string } } | { drive: string; to: MateValues } | { connector: { on: string | Connector; name?: string; ref?: string } & ConnectorSettings } | { edit: string; parameters: Parameters } | { edit: string; settings: (MateSettings & { type?: MateType }) | TangentSettings | ConnectorSettings } | { rename: string; name: string } | { move: string; to: Point } | { move: string; into: string } | { move: string; after: string } | { fix: string } | { unfix: string } | { hide: string } | { show: string } | { delete: string } | { configure: string; values: { [input: string]: ConfigurationValue } } | { update: string } | { folder: { name: string; holds: string[]; ref?: string } } | { unpack: string };
```

## `Instance`

An instance in the Assembly on screen: at its top, in one of its folders, or inside an instance of another Assembly. Every instance's `position` and `axes` are in the frame of the Assembly on screen, wherever it sits.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id, which stays the same when it moves. |
| `path` | `string[]` | The ids of the instances from the top of the Assembly down to it, ending with its own, as an `Item`'s `path` names them. Folders are not in it. |
| `name` | `string` | The name shown in the instance list, such as `Part 1 <1>`. |
| `source` | `PartSource` | Where it comes from. `assembly.configuration` reads the configuration it is in. |
| `outOfDate` | `boolean` | Whether it comes from a version of a document that has a newer version, as Onshape's instance list marks it. Onshape checks a moment after the Assembly opens, and false until then. `assembly.change` with `update` moves it to the newest version. |
| `position` | `Point` | Where its origin is, in millimetres. |
| `axes` | `{ x: Point; y: Point; z: Point }` | Which way its own x, y and z axes point, as unit vectors. With `position` they place every point of its part: a point `p` of the part is at `position + p[0] * x + p[1] * y + p[2] * z`. |
| `fixed` | `boolean` | Whether it is fixed where it is. |
| `hidden` | `boolean` | Whether it is hidden in the 3D view. |
| `suppressed` | `boolean` | Whether it is suppressed. |
| `folder` | `string \| null` | The id of the folder it is in, or null at the top. |
| `instances` | `Instance[]` | For an instance of an Assembly, the instances in it, in the order of its instance list. An instance of a part has none: check that it is there before going through it. |

## `Mate`

A mate in the Assembly on screen.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its feature id, which stays the same when it is renamed. |
| `name` | `string` | The name shown in the mate list, such as `Fastened 1`. |
| `type` | `MateType \| 'tangent' \| 'width' \| 'other'` | Its kind, or `other` for a kind of Onshape's that cadflow does not name. |
| `state` | `FeatureState` | Whether it solved, with a warning, failed or is suppressed. |
| `message` | `string` | Onshape's message about it, if it has one. |
| `instances` | `(string \| null)[]` | The ids of the instances each of its two connectors sits on, or null where Onshape does not say. |
| `hidden` | `boolean` | Whether it is hidden, as the eye of its row in the mate list sets it. |
| `folder` | `string \| null` | The id of the mate list's folder it is in, or null at the top. |

## `MateConnector`

A mate connector at the top of the Assembly on screen.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its feature id, which stays the same when it is renamed. |
| `name` | `string` | The name shown in the mate list, such as `Mate connector 1`. |
| `instance` | `string \| null` | The id of the instance it sits on, or null on the Assembly's origin or where Onshape does not say. |
| `state` | `FeatureState` | Whether it built, built with a warning, failed or is suppressed. |
| `message` | `string` | Onshape's message about it, if it has one. |
| `hidden` | `boolean` | Whether it is hidden, as the eye of its row in the mate list sets it. |
| `folder` | `string \| null` | The id of the mate list's folder it is in, or null at the top. |

## `MateRelation`

A mate relation in the Assembly on screen.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its feature id, which stays the same when it is renamed. |
| `name` | `string` | The name shown in the mate list, such as `Relation 1`. |
| `type` | `RelationType` | Its kind. |
| `mates` | `string[]` | The ids of the mates it ties together. |
| `state` | `FeatureState` | Whether it solved, with a warning, failed or is suppressed. |
| `message` | `string` | Onshape's message about it, if it has one. |
| `folder` | `string \| null` | The id of the mate list's folder it is in, or null at the top. |

## `AssemblyTree`

What `assembly.tree` answers: what is in the Assembly, at the top and in folders.

| Field | Type | Meaning |
|---|---|---|
| `origin` | `{ hidden: boolean }` | The Assembly's own origin: whether it is hidden, as the eye of its row in the instance list sets it. |
| `instances` | `Instance[]` | The instances at the top and in its folders, in the order of the instance list. |
| `mates` | `Mate[]` | The mates, in the order of the mate list. |
| `connectors` | `MateConnector[]` | The mate connectors made in the Assembly itself. |
| `relations` | `MateRelation[]` | The mate relations, in the order of the mate list. |
| `folders` | `Folder[]` | The folders of the instance list. |
| `mateFolders` | `Folder[]` | The folders of the mate list. |
| `patterns` | `AssemblyPattern[]` | The patterns, mirrors and replicates, which `suppress`, `unsuppress` and `delete` take by their ids. |

## `EntityRead`

A face or edge of an instance as `assembly.mate` and `assembly.connector` read it back: the instance's id, or for one inside a sub-assembly its path from the top. Onshape answers no id for the face or edge, so only its instance is known.

```ts
export type EntityRead = { instance: string } | { path: string[] };
```

## `ConnectorRead`

Where a mate or mate connector attaches, as `assembly.mate` and `assembly.connector` read it back: a `Connector`, but a point Onshape infers comes back as its instance and `at` only, as Onshape answers no id for the face, edge or vertex.

```ts
export type ConnectorRead = Exclude<Connector, { at: InferredPoint }> | { instance: string; at: InferredPoint };
```

## `MateDetails`

What `assembly.mate` answers: a mate's sides and settings, in the shapes `assembly.change` takes them. A side Onshape holds in a way cadflow does not name is null.

```ts
export type MateDetails = | ({ id: string; name: string; type: MateType; between: [ConnectorRead | null, ConnectorRead | null] } & Required<Pick<MateSettings, 'flip' | 'reorient' | 'offset'>> & { rotation: Rotation | null; limits: { x?: MateLimit; y?: MateLimit; z?: MateLimit; angle?: MateLimit; cone?: number } | null }) | ({ id: string; name: string; type: 'tangent'; between: [EntityRead | null, EntityRead | null] } & Required<TangentSettings>) | { id: string; name: string; type: 'width'; tab: [ConnectorRead | null, ConnectorRead | null]; width: [ConnectorRead | null, ConnectorRead | null] };
```

## `ConnectorDetails`

What `assembly.connector` answers: where a mate connector made in the Assembly sits, and its settings.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its feature id. |
| `name` | `string` | Its name. |
| `on` | `ConnectorRead \| null` | Where it sits, or null where Onshape holds it in a way cadflow does not name. |
| `offset` | `Point` | How far it is moved along its own axes, in millimetres. |
| `rotation` | `Rotation \| null` | How it is turned, or null when it is not. |
| `flip` | `boolean` | Whether its z axis is turned round. |
| `reorient` | `'+x' \| '+y' \| '-x' \| '-y'` | Where its x axis points. |
| `align` | `{ primary?: EntityRead; secondary?: EntityRead } \| null` | The faces or edges its axes are lined up with, or null when they are not. |
| `between` | `EntityRead \| null` | The face it sits halfway to, or null. |

## `AssemblyPattern`

A pattern, mirror or replicate in an Assembly.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id. |
| `name` | `string` | Its name, such as `Linear pattern 1`. |
| `state` | `FeatureState` | Whether it builds, is suppressed or fails. |
| `message` | `string` | Onshape's message when it has one. |

## `ModelChangingEvent`

A step about to be sent to Onshape, as `model.changing` carries it: the changes, as the package wrote them, for the place they go to. A handler can pass on changed ones.

```ts
export type ModelChangingEvent = { place: 'partStudio'; changes: Change[]; package: string } | { place: 'assembly'; changes: AssemblyChange[]; package: string };
```

## `NoticeOptions`

How a notice reaches the person besides cadflow's shell.

| Field | Type | Meaning |
|---|---|---|
| `system` | `boolean` | Also show it as the computer's own notification while cadflow's window is not in front. A click on it brings cadflow forward. |
| `sound` | `string` | Play a sound with it: the path of a `.wav`, `.mp3` or `.ogg` file of up to 1 MB in your package's folder, such as `sounds/chime.wav`. A file cadflow cannot read or does not take is named in cadflow's log under your package's id, and the notice still shows. |

## `CommandEvent`

A command about to run, as `command.running` carries it.

| Field | Type | Meaning |
|---|---|---|
| `command` | `string` | The command's id, such as `acme.count` or `tabs.new`. |
| `args` | `{ [key: string]: Json }` | The arguments it runs with. A handler can pass on changed ones. Most of cadflow's own take none; the rest take an id, such as a tab's. |
| `source` | `CommandSource` | Who asked for it. |

## `CommandFinishedEvent`

A command that finished, as `command.finished` carries it.

| Field | Type | Meaning |
|---|---|---|
| `command` | `string` | The command's id. |
| `args` | `{ [key: string]: Json }` | The arguments it was asked to run with, before any handler changed them. |
| `source` | `CommandSource` | Who asked for it. |
| `result` | `Json` | What it answered, if it answered anything. |
| `error` | `{ code: string; message: string }` | Why it failed, if it failed. |
| `stoppedBy` | `string` | The package that stopped it before it ran, if one did. Then `result` is that package's answer. |

## `EventMap`

The events, by name, with what each carries: cadflow's, and those of the packages whose types you saved beside your code, which `packages.docs` makes. `command.running` and `tab.closing` happen just before something, and their handlers run as a chain that can change or stop it. The rest happened already, and each handler is told.

| Field | Type | Meaning |
|---|---|---|
| `command.running` | `CommandEvent` | Before: a command is about to run, asked for by a key, the shell or an outside program. Runs in the tab on screen. The commands that manage packages, such as `packages.turnOff`, skip it, so no package can stop one; and so do those only the person runs. |
| `command.finished` | `CommandFinishedEvent` | After: a command finished, with its result or its error. Told in the tab on screen, for every command but those only the person runs. |
| `tab.closing` | `{ tab: number }` | Before: the tab is about to close, because the person or a program asked. Stop it to keep the tab open. `tab` is its id in `tabs.list`. |
| `place.changed` | `{ place: Exclude<Place, 'tab'> \| 'none'; previous: Exclude<Place, 'tab'> \| 'none' }` | After: the person moved to another kind of tab of the document, such as from a Part Studio to an Assembly. `none` is before Onshape has the document open. |
| `document.opened` | `{ documentId: string; inThisTab: boolean }` | After: a tab finished opening a document. Told in every tab; `inThisTab` says whether it was this one. |
| `document.closed` | `{ documentId: string; inThisTab: boolean }` | After: another tab left a document, by going elsewhere or closing. |
| `setting.changed` | `{ id: string; value: SettingValue }` | After: one of your package's settings changed, on the **Settings** screen, in `settings.json`, or by your own code with `settings.set`. |
| `package.changed` | `{ package: string; on: boolean }` | After: a package was turned on or off. A tab where a turned-off package's code ran loads again first, and its packages hear this once they have started. |
| `person.idle` | `Record<string, never>` | After: no input anywhere on the computer for five minutes. |
| `person.active` | `Record<string, never>` | After: input came again after the person was idle. |
| `selection.changed` | `{ ids: string[] }` | After: what is selected in the Part Studio or Assembly on screen changed. `ids` are Onshape's ids of what is selected. |
| `pointer.moved` | `{ over: string \| null }` | After: what is under the pointer in the 3D view changed, at most once a frame. `over` is Onshape's id of it, or null. |
| `model.changing` | `ModelChangingEvent` | Before: a package, or an outside program as the package `outside`, is about to change the Part Studio or Assembly on screen, with `partStudio.change` or `assembly.change`; `place` says which. Pass on changed `changes`, or stop the step, which then fails with `cancelled`. |
| `model.changed` | `{ elementId: string }` | After: the model changed, by an edit or an undo, by anyone. |
| `dialog.opened` | `OpenDialog` | After: one of Onshape's feature dialogs opened in the Part Studio or Assembly on screen, for a new feature or an edit, such as Extrude, a sketch or a mate, and its rows show. A dialog with no rows is not told. To add a row of your own to it, use `screen.dialogRow`, which cadflow places and checks. Your code may also change the dialog in Onshape's page itself, as any script on it can: the dialog is `#feature-dialog`, and each row is marked with its parameter's id in `data-parameter-id`, names Onshape may change without notice. cadflow checks each dialog that opens: if one is not as it expects, the event stops coming and the person is told once that part of cadflow is off. |

## `EventName`

The name of one of cadflow's events.

```ts
export type EventName = keyof EventMap;
```

## `BeforeEventName`

The events whose handlers run as a chain, just before something happens.

```ts
export type BeforeEventName = 'command.running' | 'tab.closing' | 'model.changing' | keyof PackageBeforeEvents;
```

## `Emitted`

What a before-event's chain ended with, as `cadflow.events.emit` answers it.

| Field | Type | Meaning |
|---|---|---|
| `value` | `Json` | What the chain answered: what your `final` answered, or what a handler answered in its place. |
| `stoppedBy` | `string` | The package that stopped the event, if one did. Then your `final` did not run. |

## `JsonObject`

Arguments, or an event's fields, as JSON.

```ts
export type JsonObject = { [key: string]: Json };
```

## `Next`

Passes a before-event on to the rest of its chain, and in the end to what it is about, such as running the command. Give it a changed event to pass that on instead. It answers what the rest answered, or throws its error.

```ts
export type Next<E> = (event?: E) => Promise<Json | undefined>;
```

## `Filter`

Plain values an event must have for a handler to run, such as `{ command: 'acme.count' }`. A field left out matches anything.

```ts
export type Filter<N extends EventName> = { [K in keyof EventMap[N]]?: EventMap[N][K] extends string | number | boolean | null ? EventMap[N][K] : never };
```

## `Handler`

What runs for an event. A before-event's handler also gets `next`: call it to let the event go ahead, and return what it answers, or something else in its place. Not calling it stops the event.

```ts
export type Handler<N extends EventName> = N extends BeforeEventName ? (event: EventMap[N], next: Next<EventMap[N]>) => unknown : (event: EventMap[N]) => unknown;
```

## `FunctionMap`

The functions you can call with `cadflow.functions.call`, by id, with the arguments each takes and what it answers: cadflow's toolkit, under the name `cadflow`, and the functions of the packages whose types you saved beside your code, which `packages.docs` makes.

| Field | Type | Meaning |
|---|---|---|
| `cadflow.document.info` | `{ args: Record<string, never>; result: DocumentInfo }` | The same as `cadflow.document.info()`. |
| `cadflow.document.name` | `{ args: Record<string, never>; result: string }` | The same as `cadflow.document.name()`. |
| `cadflow.document.units` | `{ args: Record<string, never>; result: Units }` | The same as `cadflow.document.units()`. |
| `cadflow.document.setUnits` | `{ args: { units: Partial<Units> }; result: Units }` | The same as `cadflow.document.setUnits(units)`. |
| `cadflow.document.tabs` | `{ args: Record<string, never>; result: DocumentTab[] }` | The same as `cadflow.document.tabs()`. |
| `cadflow.document.workspaces` | `{ args: Record<string, never>; result: DocumentWorkspace[] }` | The same as `cadflow.document.workspaces()`. |
| `cadflow.document.switchWorkspace` | `{ args: { workspace: string }; result: { workspaceId: string } }` | The same as `cadflow.document.switchWorkspace(workspace)`. |
| `cadflow.document.addVariableStudio` | `{ args: Record<string, never>; result: { elementId: string; name: string } }` | The same as `cadflow.document.addVariableStudio()`. |
| `cadflow.documents.find` | `{ args: { search?: string; limit?: number }; result: OtherDocument[] }` | The same as `cadflow.documents.find(options)`. |
| `cadflow.documents.versions` | `{ args: { document: string }; result: DocumentVersion[] }` | The same as `cadflow.documents.versions(document)`. |
| `cadflow.documents.contents` | `{ args: { document: string; version: string }; result: VersionTab[] }` | The same as `cadflow.documents.contents(document, version)`. |
| `cadflow.document.featureStudios` | `{ args: Record<string, never>; result: FeatureStudio[] }` | The same as `cadflow.document.featureStudios()`. |
| `cadflow.document.import` | `{ args: ImportOptions & { file: FileToImport }; result: ImportResult }` | The same as `cadflow.document.import(file, options)`. |
| `cadflow.variableStudio.variables` | `{ args: Record<string, never>; result: Variable[] }` | The same as `cadflow.variableStudio.variables()`. |
| `cadflow.variableStudio.setVariable` | `{ args: { name: string; expression: string }; result: Variable }` | The same as `cadflow.variableStudio.setVariable(name, expression)`. |
| `cadflow.variableStudio.addVariable` | `{ args: { name: string; expression: string; type?: VariableType }; result: Variable }` | The same as `cadflow.variableStudio.addVariable(name, expression, type)`. |
| `cadflow.variableStudio.deleteVariable` | `{ args: { name: string }; result: void }` | The same as `cadflow.variableStudio.deleteVariable(name)`. |
| `cadflow.partStudio.features` | `{ args: Record<string, never>; result: Feature[] }` | The same as `cadflow.partStudio.features()`. |
| `cadflow.partStudio.feature` | `{ args: { id: string }; result: FeatureDetails }` | The same as `cadflow.partStudio.feature(id)`. |
| `cadflow.partStudio.sketch` | `{ args: { id: string }; result: SketchRead }` | The same as `cadflow.partStudio.sketch(id)`. |
| `cadflow.partStudio.parts` | `{ args: Record<string, never>; result: Part[] }` | The same as `cadflow.partStudio.parts()`. |
| `cadflow.partStudio.geometry` | `{ args: { ids: string[] }; result: (Item \| null)[] }` | The same as `cadflow.partStudio.geometry(ids)`. |
| `cadflow.partStudio.partGeometry` | `{ args: { part: string }; result: PartGeometry }` | The same as `cadflow.partStudio.partGeometry(part)`. |
| `cadflow.partStudio.alongLine` | `{ args: { line: Line }; result: { hits: LineHit[]; unread: string[] } }` | The same as `cadflow.partStudio.alongLine(line)`. |
| `cadflow.partStudio.folders` | `{ args: Record<string, never>; result: Folder[] }` | The same as `cadflow.partStudio.folders()`. |
| `cadflow.partStudio.variables` | `{ args: Record<string, never>; result: Variable[] }` | The same as `cadflow.partStudio.variables()`. |
| `cadflow.partStudio.configuration` | `{ args: Record<string, never>; result: Configuration }` | The same as `cadflow.partStudio.configuration()`. |
| `cadflow.partStudio.featureTypes` | `{ args: Record<string, never>; result: FeatureType[] }` | The same as `cadflow.partStudio.featureTypes()`. |
| `cadflow.partStudio.measure` | `{ args: { ids: string[] }; result: Measurement[] }` | The same as `cadflow.partStudio.measure(ids)`. |
| `cadflow.partStudio.massProperties` | `{ args: { parts?: string[] }; result: MassProperties }` | The same as `cadflow.partStudio.massProperties(parts)`. |
| `cadflow.partStudio.change` | `{ args: { changes: Change[]; tab?: string }; result: ChangeResult }` | The same as `cadflow.partStudio.change(changes, { tab })`. |
| `cadflow.partStudio.export` | `{ args: PartStudioExportOptions; result: ExportedFile }` | The same as `cadflow.partStudio.export(options)`. |
| `cadflow.assembly.tree` | `{ args: Record<string, never>; result: AssemblyTree }` | The same as `cadflow.assembly.tree()`. |
| `cadflow.assembly.configuration` | `{ args: { instance: string }; result: Configuration }` | The same as `cadflow.assembly.configuration(instance)`. |
| `cadflow.assembly.mateValues` | `{ args: { mate: string }; result: MateValues }` | The same as `cadflow.assembly.mateValues(mate)`. |
| `cadflow.assembly.mate` | `{ args: { mate: string }; result: MateDetails }` | The same as `cadflow.assembly.mate(mate)`. |
| `cadflow.assembly.connector` | `{ args: { connector: string }; result: ConnectorDetails }` | The same as `cadflow.assembly.connector(connector)`. |
| `cadflow.assembly.billOfMaterials` | `{ args: Record<string, never>; result: BillOfMaterialsRow[] }` | The same as `cadflow.assembly.billOfMaterials()`. |
| `cadflow.assembly.setPartNumber` | `{ args: { row: string; partNumber: string }; result: BillOfMaterialsRow }` | The same as `cadflow.assembly.setPartNumber(row, partNumber)`. |
| `cadflow.assembly.measure` | `{ args: { entities: InstanceEntity[] }; result: Measurement[] }` | The same as `cadflow.assembly.measure(entities)`. |
| `cadflow.assembly.geometry` | `{ args: { items: InstanceEntity[] }; result: (Item \| null)[] }` | The same as `cadflow.assembly.geometry(items)`. |
| `cadflow.assembly.partGeometry` | `{ args: { instance: string } \| { path: string[] }; result: PartGeometry }` | The same as `cadflow.assembly.partGeometry(instance)`. |
| `cadflow.assembly.alongLine` | `{ args: { line: Line }; result: { hits: (LineHit & { path: string[] })[]; unread: string[][] } }` | The same as `cadflow.assembly.alongLine(line)`. |
| `cadflow.assembly.massProperties` | `{ args: { instances?: string[] }; result: MassProperties }` | The same as `cadflow.assembly.massProperties(instances)`. |
| `cadflow.assembly.change` | `{ args: { changes: AssemblyChange[]; tab?: string }; result: ChangeResult }` | The same as `cadflow.assembly.change(changes, { tab })`. |
| `cadflow.assembly.export` | `{ args: ExportOptions; result: ExportedFile }` | The same as `cadflow.assembly.export(options)`. |
| `cadflow.view.turnTo` | `{ args: { view: StandardView }; result: void }` | The same as `cadflow.view.turnTo(view)`. |
| `cadflow.view.fit` | `{ args: Record<string, never>; result: void }` | The same as `cadflow.view.fit()`. |
| `cadflow.view.camera` | `{ args: Record<string, never>; result: Camera }` | The same as `cadflow.view.camera()`. |
| `cadflow.view.setCamera` | `{ args: { camera: Partial<Pick<Camera, 'perspective' \| 'height'>> & Pick<Camera, 'eye' \| 'direction' \| 'up'> }; result: Camera }` | The same as `cadflow.view.setCamera(camera)`. |
| `cadflow.view.namedViews` | `{ args: Record<string, never>; result: string[] }` | The same as `cadflow.view.namedViews()`. |
| `cadflow.view.showNamedView` | `{ args: { name: string }; result: void }` | The same as `cadflow.view.showNamedView(name)`. |
| `cadflow.view.renderMode` | `{ args: Record<string, never>; result: RenderMode \| 'analysis' }` | The same as `cadflow.view.renderMode()`. |
| `cadflow.view.setRenderMode` | `{ args: { mode: RenderMode }; result: RenderMode }` | The same as `cadflow.view.setRenderMode(mode)`. |
| `cadflow.view.section` | `{ args: Record<string, never>; result: SectionPlane[] }` | The same as `cadflow.view.section()`. |
| `cadflow.view.setSection` | `{ args: { planes: SectionPlane[] }; result: SectionPlane[] }` | The same as `cadflow.view.setSection(planes)`. |
| `cadflow.view.graphics` | `{ args: Record<string, never>; result: Graphics }` | The same as `cadflow.view.graphics()`. |
| `cadflow.view.setGraphics` | `{ args: { graphics: Partial<Graphics> \| null }; result: Graphics }` | The same as `cadflow.view.setGraphics(graphics)`, held for the caller. |
| `cadflow.view.setPartLook` | `{ args: { part: string; look: PartLook \| null }; result: void }` | The same as `cadflow.view.setPartLook(part, look)`, held for the caller. |
| `cadflow.selection.items` | `{ args: Record<string, never>; result: Selected[] }` | The same as `cadflow.selection.items()`. |
| `cadflow.selection.pointer` | `{ args: Record<string, never>; result: { item: Selected \| null; at: Point \| null } }` | The same as `cadflow.selection.pointer()`. |
| `cadflow.selection.set` | `{ args: { ids: string[]; add?: boolean }; result: Selected[] }` | The same as `cadflow.selection.set(ids, { add })`. |
| `cadflow.view.highlight` | `{ args: { items: ViewItem[] \| HighlightGroup[]; outline?: boolean; color?: string }; result: void }` | The same as `cadflow.view.highlight(items, options)`. |
| `cadflow.view.isolate` | `{ args: { items: ViewItem[]; opacity?: number; internal?: boolean; selectable?: boolean }; result: void }` | The same as `cadflow.view.isolate(items, options)`. |
| `cadflow.view.picture` | `{ args: PictureOptions; result: Picture }` | The same as `cadflow.view.picture(options)`. |
| `cadflow.view.addShapes` | `{ args: { shapes: Shape \| Shape[]; frame?: Frame }; result: { id: string } }` | The same as `cadflow.view.addShapes(shapes, { frame })`. The shapes are the caller's. |
| `cadflow.view.updateShapes` | `{ args: { id: string; shapes: Shape \| Shape[]; frame?: Frame }; result: void }` | The same as `cadflow.view.updateShapes(id, shapes, { frame })`. |
| `cadflow.view.moveShapes` | `{ args: { id: string; frame: Frame }; result: void }` | The same as `cadflow.view.moveShapes(id, frame)`. |
| `cadflow.view.removeShapes` | `{ args: { id: string }; result: void }` | The same as `cadflow.view.removeShapes(id)`. |
| `cadflow.drawing.selection` | `{ args: Record<string, never>; result: string[] }` | The same as `cadflow.drawing.selection()`. |
| `cadflow.drawing.entities` | `{ args: Record<string, never>; result: DrawingEntity[] }` | The same as `cadflow.drawing.entities()`. |
| `cadflow.onshape.commands` | `{ args: Record<string, never>; result: OnshapeCommand[] }` | The same as `cadflow.onshape.commands()`. |
| `cadflow.onshape.run` | `{ args: { id: string; values?: { [id: string]: string \| boolean } }; result: { dialog: boolean } }` | The same as `cadflow.onshape.run(id, values)`. |
| `cadflow.onshape.closeDialog` | `{ args: Record<string, never>; result: { closed: boolean } }` | The same as `cadflow.onshape.closeDialog()`. |
| `cadflow.onshape.undo` | `{ args: Record<string, never>; result: { entries: string[] } }` | The same as `cadflow.onshape.undo()`. |
| `cadflow.onshape.redo` | `{ args: Record<string, never>; result: { entries: string[] } }` | The same as `cadflow.onshape.redo()`. |

## `ArgsOf`

The arguments a call to `F` takes: those in `FunctionMap`, or any JSON object for a function it does not list. An id that may be one of several takes none until your code narrows it to one.

```ts
export type ArgsOf<F extends string> = string extends F ? JsonObject : (F extends unknown ? (id: F) => void : never) extends (id: infer One) => void ? ([One] extends [never] ? never : F extends keyof FunctionMap ? FunctionMap[F]['args'] : JsonObject) : never;
```

## `CallInfo`

Who called one of your functions: a package's id, or `outside` for an outside program.

| Field | Type | Meaning |
|---|---|---|
| `caller` | `string` | The calling package's id, such as `initech.report`, or `outside`. |

## `FeatureStudio`

A Feature Studio of the document and its FeatureScript.

| Field | Type | Meaning |
|---|---|---|
| `elementId` | `string` | Its tab's id, as in its address after `/e/`. |
| `name` | `string` | Its tab's name, such as `Feature Studio 1`. |
| `text` | `string` | Its whole text, or `''` when it has none. |

## `OtherDocument`

A document the person can open, as `cadflow.documents.find` answers it.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id, as in its address after `/documents/`. |
| `name` | `string` | Its name. |
| `modifiedAt` | `string` | When it last changed, as an ISO 8601 time. |
| `latestVersion` | `{ id: string; name: string } \| null` | Its newest version, which the Insert dialog offers first, or null when it has none. |

## `DocumentVersion`

A version of a document.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Its id, as in the address after `/v/`. |
| `name` | `string` | Its name, such as `V1`. |
| `createdAt` | `string` | When it was made, as an ISO 8601 time. |
| `description` | `string` | Its description, or `''`. |

## `VersionPartStudio`

A Part Studio in a version of a document.

| Field | Type | Meaning |
|---|---|---|
| `elementId` | `string` | The tab's id, as in the address after `/e/`. |
| `name` | `string` | Its name, such as `Part Studio 1`. |
| `type` | `'partStudio'` | What kind of tab it is. |
| `parts` | `{ id: string; name: string }[]` | Its parts, by id and name. |

## `VersionAssembly`

An Assembly in a version of a document.

| Field | Type | Meaning |
|---|---|---|
| `elementId` | `string` | The tab's id, as in the address after `/e/`. |
| `name` | `string` | Its name, such as `Assembly 1`. |
| `type` | `'assembly'` | What kind of tab it is. |

## `VersionTab`

A Part Studio or Assembly in a version of a document.

```ts
export type VersionTab = VersionPartStudio | VersionAssembly;
```

## `ViewItem`

Something in the 3D view: in a Part Studio, a part by its name or id, or a face or edge by its id, as `selection.changed` and `partStudio.parts` give them; in an Assembly, an instance by its name or id, or a face or edge of an instance as an `InstanceEntity`, a picked `Item` included. A text that is no part's or instance's name is read as an id, such as a face's, and one that several have throws `not-found`. The answer gives ids.

```ts
export type ViewItem = string | InstanceEntity;
```

## `HighlightOptions`

How `view.highlight` draws: filled, or with `outline` only the edges around each item, in the comment blue or a colour of yours.

| Field | Type | Meaning |
|---|---|---|
| `outline` | `boolean` | Draws only the edges around each item. |
| `color` | `string` | The colour to draw in, as `#rrggbb`. Without it, the highlight is the blue of Onshape's comments. A tab shows at most five colours at once, besides that blue, across every package. |

## `HighlightGroup`

Items that `view.highlight` draws in one look, beside groups in other looks.

| Field | Type | Meaning |
|---|---|---|
| `items` | `ViewItem[]` | The items to draw in this group's look. |

## `IsolateOptions`

How `view.isolate` shows the rest of the model, as the controls of Onshape's Isolate panel set it. What you leave out stays as the person last set it in that panel.

| Field | Type | Meaning |
|---|---|---|
| `opacity` | `number` | How much of the rest shows, from 0, unseen, to 1, as solid as Onshape's slider allows. |
| `internal` | `boolean` | Shows the inside of the rest, as the panel's Show internal geometry does. |
| `selectable` | `boolean` | Lets the person pick the rest, as the panel's Select transparent geometry does. |

## `ShapeLook`

How a shape `view.addShapes` draws looks. Without a colour, a solid or mesh is amber, `#f5a524`, and a copy keeps its part's colours. A colour is for a copy's faces, and its edges keep their own; a see-through copy's edges are drawn faint, as Onshape draws a see-through part's.

| Field | Type | Meaning |
|---|---|---|
| `color` | `string` | Its colour, as `#rrggbb`. |
| `opacity` | `number` | How opaque it is, from 0, clear, to 1, the default. |
| `width` | `number` | How many pixels wide its lines and points are drawn, from 1 to 20. 2 by default. |

## `Shape`

One shape `view.addShapes` draws, in millimetres in its group's own frame: one of the kit's solids, a line or arrow, a copy of a part, or a mesh of triangles, lines and points.

- `box` is the box between two opposite corners. - `cylinder` runs along its axis from `from` to `to`. With few `sides` it is a prism, such as a hex with 6. It is round by default. - `cone` narrows from `radius` at `from` to `toRadius`, 0 by default, at `to`. - `arrow` is a line with a head at `to`. - `copy` draws a copy of something in the model by its id, where it is, moved by the frame: a part in a Part Studio, as `partStudio.parts` lists it, or an instance in an Assembly, as `assembly.tree` lists it. A sub-assembly's instance is copied with all that is inside it. An instance inside a sub-assembly is copied by its path, as a selected instance's `path` gives it, such as `[subAssemblyId, instanceId]`. It draws it as the model has it, so it follows each rebuild; one deleted since has no copy until it is back. - A mesh has `triangles`, three points to each, `lines`, two points to each, and `points`.

```ts
export type Shape = | (ShapeLook & { box: { from: Point; to: Point } }) | (ShapeLook & { cylinder: { from: Point; to: Point; radius: number; sides?: number } }) | (ShapeLook & { cone: { from: Point; to: Point; radius: number; toRadius?: number; sides?: number } }) | (ShapeLook & { sphere: { center: Point; radius: number } }) | (ShapeLook & { line: { from: Point; to: Point } }) | (ShapeLook & { arrow: { from: Point; to: Point } }) | (ShapeLook & { copy: string | string[] }) | (ShapeLook & { triangles?: Point[]; lines?: Point[]; points?: Point[] });
```

## `Frame`

Where a group of shapes sits in the model, as a mate connector does: its own origin, and its own z and x directions. Its shapes are given in this frame, so a bolt drawn once along z is moved onto a hole by its frame alone. Without one, the group sits at the model's origin, in the model's axes. Without `x`, the model's x is taken, or its y when `z` is along x; an `x` not square to `z` is made square.

| Field | Type | Meaning |
|---|---|---|
| `origin` | `Point` | Where its origin is in the model, in millimetres. |
| `z` | `Point` | Its z direction, `[0, 0, 1]` by default. |
| `x` | `Point` | Its x direction. |

## `OnshapeCommand`

One of Onshape's own commands, as Onshape's tool search offers it in the tab on screen.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | The command's id, which stays the same across reloads: Onshape's name for it, such as `extrude` or `fillet`, then its details when it has some, such as `mate:FASTENED` for one of an Assembly's mates, or a custom feature's Feature Studio. |
| `label` | `string` | The name Onshape shows for it, such as `Extrude`. |
| `feature` | `string` | For one of Onshape's own Part Studio features, its kind, which an `add` in `partStudio.change` takes as its `type` to make the feature with no dialog, such as `extrude`. |

## `DrawingEntity`

One thing on the sheet a Drawing shows.

| Field | Type | Meaning |
|---|---|---|
| `handle` | `string` | Its handle, which the Drawing keeps for as long as the entity exists, such as `'100000EA'`. |
| `type` | `string` | Its kind, as the Drawing names it: `OnshapeViewObject` for a view, or a CAD kind such as `AcDbLine`, `AcDbMText` or `AcDbCircle`. |
| `layer` | `string` | The name of its layer, such as `Viewports` or `TITLE_BLOCK`. |
| `hidden` | `boolean` | Whether the Drawing hides it. |

## `ScreenElement`

What React made with `createElement`.

| Field | Type | Meaning |
|---|---|---|
| `type` | `unknown` | The element's kind: a tag name such as `div`, or a component. |
| `props` | `unknown` | What it was given. |
| `key` | `string \| null` | The key that tells it apart from its neighbours in a list. |

## `ScreenNode`

What React draws: an element, text, a number, or nothing (`null`, `false`, `true` or `undefined`), or a list of them.

```ts
export type ScreenNode = ScreenElement | string | number | boolean | null | undefined | ScreenNode[];
```

## `Component`

A component: a function that takes its props and answers what to draw.

```ts
export type Component<P> = (props: P) => ScreenNode;
```

## `ElementPointerEvent`

A press, move or release of the pointer on one of your elements. For a drag, call `currentTarget.setPointerCapture(pointerId)` on the press, so the moves and the release still come while the pointer is outside the element.

| Field | Type | Meaning |
|---|---|---|
| `clientX` | `number` | Across the page, in pixels. |
| `clientY` | `number` | Down the page, in pixels. |
| `button` | `number` | The button that changed: 0 is the main one. |
| `buttons` | `number` | The buttons held, one bit each: 1 is the main one. |
| `pointerId` | `number` | Which pointer it is, for `setPointerCapture`. |
| `shiftKey` | `boolean` | Whether Shift was held. |
| `ctrlKey` | `boolean` | Whether Ctrl was held. |
| `altKey` | `boolean` | Whether Alt was held. |
| `metaKey` | `boolean` | Whether the Windows or Command key was held. |
| `currentTarget` | `{ setPointerCapture(pointerId: number): void; releasePointerCapture(pointerId: number): void; getBoundingClientRect(): { left: number; top: number; width: number; height: number } }` | The element the handler is on. |
| `preventDefault` | `() => void` | Stops the browser's own reaction, such as selecting text while dragging. |

## `ElementProps`

What a plain element such as `div`, `span` or `img` takes. `className` takes the layout classes the guide lists. An `img` shows a `data:` or `blob:` address in `src`, or a picture from a site your manifest names; an `option` takes its `value`. `onPointerCancel` comes when the pointer is lost mid-drag, as when the window loses it: end the drag there as on a release.

```ts
export type ElementProps = { className?: string; title?: string; src?: string; alt?: string; value?: string; key?: string | number; style?: { [name: string]: string | number }; onClick?: () => void; onPointerDown?: (event: ElementPointerEvent) => void; onPointerMove?: (event: ElementPointerEvent) => void; onPointerUp?: (event: ElementPointerEvent) => void; onPointerCancel?: (event: ElementPointerEvent) => void; [attribute: `aria-${string}`]: string | boolean | undefined };
```

## `ReactApi`

React 19, as `cadflow.screen.React`. Your package's page code gets its own copy, apart from every other package's. These are the parts most packages use; the rest of React's api is there too.

| Field | Type | Meaning |
|---|---|---|
| `createElement` | `{ (type: string, props?: ElementProps \| null, ...children: ScreenNode[]): ScreenElement; <P>(type: Component<P>, props?: P \| null, ...children: ScreenNode[]): ScreenElement }` | Makes an element: a tag name such as `'div'` with its props, or a component with its props, and its children. |
| `Fragment` | `Component<{ children?: ScreenNode }>` | Groups children without adding an element around them, as `createElement(React.Fragment, null, ...)`. |
| `useState` | `<T>(initial: T \| (() => T)) => [T, (next: T \| ((previous: T) => T)) => void]` | State a component keeps between draws, and the function that changes it and draws again. |
| `useEffect` | `(effect: () => void \| (() => void), deps?: readonly unknown[]) => void` | Runs `effect` after a draw when one of `deps` changed, and the function it answers before the next run or when the component goes. |
| `useRef` | `<T>(initial: T) => { current: T }` | A box that keeps a value between draws without drawing again when it changes. |
| `useMemo` | `<T>(make: () => T, deps: readonly unknown[]) => T` | A value worked out again only when one of `deps` changed. |

## `ButtonProps`

A button's props. Pick a `variant` and `size`; the look comes from cadflow's design.

| Field | Type | Meaning |
|---|---|---|
| `variant` | `'default' \| 'outline' \| 'ghost' \| 'quiet'` | `default` for the one main action, `outline` for the others, `ghost` and `quiet` for buttons in toolbars and lists. |
| `size` | `'default' \| 'sm' \| 'icon' \| 'icon-sm'` | `default` is 28 pixels tall; `icon` and `icon-sm` are square, for a button with only an icon. |
| `onClick` | `() => void` | Runs when the person clicks the button or presses Enter or Space on it. |
| `disabled` | `boolean` | Greys the button out and stops clicks. |
| `title` | `string` | The tooltip. |
| `aria-label` | `string` | What a screen reader says, for a button with only an icon. |
| `children` | `ScreenNode` | What the button shows: a label that names its action, and an icon if you like. |

## `InputProps`

A text box's props.

| Field | Type | Meaning |
|---|---|---|
| `value` | `string` | The text in the box, when your component keeps it in state. |
| `onChange` | `(event: { target: { value: string } }) => void` | Runs on each change; read the text from `event.target.value`. |
| `placeholder` | `string` | Grey text shown while the box is empty. |
| `type` | `'text' \| 'number'` | `text` or `number`. |
| `disabled` | `boolean` | Greys the box out. |
| `aria-label` | `string` | What a screen reader says the box is for. |

## `TextareaProps`

A text box for several lines' props. Enter starts a new line.

| Field | Type | Meaning |
|---|---|---|
| `value` | `string` | The text in the box, when your component keeps it in state. |
| `onChange` | `(event: { target: { value: string } }) => void` | Runs on each change; read the text from `event.target.value`. |
| `placeholder` | `string` | Grey text shown while the box is empty. |
| `rows` | `number` | How many lines tall it starts. It grows with its text, up to about twelve lines, then scrolls. |
| `disabled` | `boolean` | Greys the box out. |
| `aria-label` | `string` | What a screen reader says the box is for. |

## `SwitchProps`

A switch's props.

| Field | Type | Meaning |
|---|---|---|
| `checked` | `boolean` | Whether it is on. |
| `onCheckedChange` | `(checked: boolean) => void` | Runs when the person turns it on or off. |
| `disabled` | `boolean` | Greys the switch out. |
| `aria-label` | `string` | What a screen reader says the switch turns on and off. |

## `NativeSelectProps`

A list's props: the system's own select, with `option` elements as its children.

| Field | Type | Meaning |
|---|---|---|
| `value` | `string` | The value of the chosen option. |
| `onChange` | `(event: { target: { value: string } }) => void` | Runs when the person chooses another; read the value from `event.target.value`. |
| `children` | `ScreenNode` | The `option` elements, made with `createElement('option', { value }, label)`. |
| `disabled` | `boolean` | Greys the list out. |
| `aria-label` | `string` | What a screen reader says the list is for. |

## `Components`

cadflow's components, as the shell uses them, in cadflow's design and Onshape's theme.

| Field | Type | Meaning |
|---|---|---|
| `Button` | `Component<ButtonProps>` | A button. |
| `Input` | `Component<InputProps>` | A one-line text box. |
| `Kbd` | `Component<{ keys: string }>` | Keys as cadflow writes them, such as `Ctrl+Shift+T`. |
| `NativeSelect` | `Component<NativeSelectProps>` | The system's own list to choose from. |
| `Progress` | `Component<{ value: number }>` | How much of a task is done, from 0 to 1. |
| `Switch` | `Component<SwitchProps>` | An on and off switch. |
| `Textarea` | `Component<TextareaProps>` | A text box for several lines, such as notes or a longer prompt. |

## `Where`

Where `screen.show` puts a label: `point` pins it to a point in the model, and it follows the view as it turns; `pointer` keeps it by the pointer over the view. A panel is declared in your manifest and drawn with `screen.panel`.

```ts
export type Where = { place: 'point'; at: Point } | { place: 'pointer' };
```

## `Panel`

A panel your manifest declares, as `screen.panel` answers it. Its show and close commands, and its close button, work on it too. The person moves a `float` panel by its title and sizes it from its lower right corner, or with the arrow keys on its title, and cadflow shows it where they last left it, in every tab, until they choose Put panels back.

| Field | Type | Meaning |
|---|---|---|
| `show` | `() => void` | Shows it, drawing what your function answers. Showing it while it shows does nothing; showing it while another answer of `screen.panel` for the same id shows it fails with `invalid-args`. |
| `close` | `() => void` | Takes it away, without calling `onClose`. Closing it twice does nothing. |
| `render` | `() => void` | Calls your function again and draws what it answers, while it shows. |
| `shown` | `boolean` | Whether it shows now. |

## `Shown`

Something `screen.show` put on screen.

| Field | Type | Meaning |
|---|---|---|
| `render` | `(node: ScreenNode) => void` | Draws it again with what you give, in place of what it showed. |
| `move` | `(at: Point) => void` | Moves a `point` label to another point. |
| `close` | `() => void` | Takes it off the screen. Closing it twice does nothing. |

## `ProgressNote`

A progress note that `screen.progress` showed.

| Field | Type | Meaning |
|---|---|---|
| `update` | `(text: string, done?: number) => void` | Changes its text, and how much of the task is done, from 0 to 1. Without `done`, no bar shows. |
| `end` | `() => void` | Takes the note away, when the task is done or stopped. |

## `PickKind`

The kinds of item `screen.pick` asks for.

```ts
export type PickKind = 'face' | 'edge' | 'vertex';
```

## `Item`

A face, edge or vertex, as `screen.pick`, `cadflow.selection` and `partStudio.geometry` answer it, with Onshape's id for it, such as `selection.changed` gives. cadflow reads a face, edge or vertex of a part the same way however it was found: the same face picked and listed by `partGeometry` has the same fields, beside pick's `at` and how `partGeometry` says they meet, a face's `loops` and an edge's `faces` and `vertices`, which only it gives. Positions are points in the model, directions are unit vectors, and a radius or length is in millimetres. A field cadflow does not know for the item is left out. `part` is the part it is on, by the id `partStudio.parts` gives; a plane or a sketch is on no part. `feature` is the feature that made it.

In an Assembly, every instance of a part has the same ids, so `path` says which instance the item is on: the ids of the instances from the top of the Assembly down to the part's. Positions and directions are where the instance puts them. Such an item is an `InstanceEntity` as it is, so `assembly.change`, `assembly.measure`, `assembly.geometry` and `view.highlight` take it.

A round face's `axis` runs through `origin`. A cylinder's `hole` is true when the part is outside it, as in a hole, and false when the part is inside it, as in a boss or a shaft; its `ends` are the two points on its axis where the face starts and stops, so a hole's depth is the distance between them. A circle's `axis` points along its plane's normal, one way or the other: Onshape keeps no direction for it.

```ts
export type Item = ( | { kind: 'face'; id: string; surface: 'plane' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'other'; origin?: Point; normal?: Point; axis?: Point; radius?: number; hole?: boolean; ends?: [Point, Point] } | { kind: 'edge'; id: string; curve: 'line' | 'circle' | 'other'; from?: Point; to?: Point; length?: number; center?: Point; axis?: Point; radius?: number } | { kind: 'vertex'; id: string; point?: Point } ) & { part?: string; feature?: string; path?: string[] };
```

## `PartGeometry`

Every face, edge and vertex of one part, each an `Item`, with how they meet. An edge has the `faces` it bounds and its `vertices`, a line's from its start to its end. A face has its `loops`.

| Field | Type | Meaning |
|---|---|---|
| `faces` | `(ItemOf<'face'> & { loops: Loop[] })[]` | The part's faces, each with its loops. |
| `edges` | `(ItemOf<'edge'> & { faces: string[]; vertices: string[] })[]` | The part's edges, each with the faces it bounds and its vertices. |
| `vertices` | `ItemOf<'vertex'>[]` | The part's vertices. |

## `Loop`

A run of a face's edges joined end to end, by their ids, with the vertex each edge starts at. An edge that closes on itself, such as a whole circle, is a loop alone, with no vertex. A face's largest loop comes first. On a flat face that is its outline, which runs anticlockwise seen from the side the face faces, and the loops inside it, its holes and cutouts, run clockwise.

| Field | Type | Meaning |
|---|---|---|
| `edges` | `string[]` | The edges in order around the loop. |
| `vertices` | `string[]` | The vertex each edge starts at, in the same order. |

## `Line`

A line through the model: the point it passes `through` and its `direction`, which need not be a unit vector, in millimetres. With a `radius`, a rod of that radius around the line.

| Field | Type | Meaning |
|---|---|---|
| `through` | `Point` | A point the line passes through. |
| `direction` | `Point` | The way the line runs. |
| `radius` | `number` | The rod's radius, in millimetres. None, or 0, for the line alone. |

## `LineHit`

Where a line, or the rod around it, meets a face of a part: Onshape's id of the face, the `part` it is on, and how far along the line the meeting starts and stops, in millimetres from the line's point in its direction: the line runs both ways, so a meeting behind the point is less than 0. A line that crosses a face meets it at one point, so `from` and `to` are the same. A line that crosses a face twice, as across a hole, meets it twice.

| Field | Type | Meaning |
|---|---|---|
| `face` | `string` | Onshape's id of the face. |
| `part` | `string` | The part the face is on. |
| `from` | `number` | Where along the line the meeting starts. |
| `to` | `number` | Where along the line the meeting stops. |

## `PickCount`

How many items `screen.pick` asks for: exactly a number, or at least `min` and at most `max`.

```ts
export type PickCount = number | { min?: number; max?: number };
```

## `ItemOf`

The item of a kind: a face for `face`, and so on.

```ts
export type ItemOf<K extends PickKind> = Extract<Item, { kind: K }>;
```

## `Selected`

Something selected in the Part Studio or Assembly on screen, or under the pointer, by its kind, with Onshape's id for it. A face, edge or vertex is an `Item`. A `point` is one Onshape finds on an edge, such as its midpoint, by the edge's id. A `part` has the id `partStudio.parts` gives, and an `instance` or a `pattern` (a pattern, mirror or replicate) the id `assembly.tree` gives; an instance's `path` is its own path from the top of the Assembly, ending with its id. A `feature` is one of the feature list's or an Assembly's mates, mate connectors and groups, by its id, with Onshape's `type` for it, such as `extrude` or `mate`.

```ts
export type Selected = Item | { kind: 'point'; id: string; point?: Point; path?: string[] } | { kind: 'part'; id: string; name: string } | { kind: 'instance'; id: string; name: string; path: string[] } | { kind: 'pattern'; id: string; name: string } | { kind: 'feature'; id: string; type: string } | { kind: 'folder'; id: string } | { kind: 'other'; id: string };
```

## `KeyPress`

A key the person pressed while your package held input. `key` is the key as typed, such as `a`, `A` or `ArrowUp`.

| Field | Type | Meaning |
|---|---|---|
| `key` | `string` | The key as typed. |
| `code` | `string` | The key's place on the keyboard, whatever it types, such as `KeyA`. |
| `shift` | `boolean` | Whether Shift was held. |
| `ctrl` | `boolean` | Whether Ctrl was held. |
| `alt` | `boolean` | Whether Alt was held. |
| `meta` | `boolean` | Whether the Windows or Command key was held. |
| `repeat` | `boolean` | Whether the key is held down and repeating. |

## `PointerInput`

The pointer over the 3D view while your package held input: a press, a move, a release, or a click (a press and release in one place). `x` and `y` are the page's, in pixels. `over` is Onshape's id of what is under the pointer; a click also has `at`, the point in the model clicked.

| Field | Type | Meaning |
|---|---|---|
| `type` | `'down' \| 'move' \| 'up' \| 'click'` | What happened. |
| `x` | `number` | Across the page, in pixels. |
| `y` | `number` | Down the page, in pixels. |
| `over` | `string \| null` | Onshape's id of what is under the pointer, or null. |
| `at` | `Point \| null` | For a click: the point in the model under the pointer, or null over empty space. |

## `TopRowItem`

A button or readout in the shell's top row, beside the address bar, while a tab where your code runs is on screen.

| Field | Type | Meaning |
|---|---|---|
| `text` | `string` | What it says, at most 40 characters, such as `3 holes`. |
| `icon` | `string` | A Lucide icon's name, such as `ruler`, as lucide.dev lists it. |
| `command` | `string` | One of your commands, which a click runs. Without it, the item is a readout. |
| `title` | `string` | The tooltip. |

## `OpenDialog`

One of Onshape's feature dialogs, as `dialog.opened` and `screen.dialogRow` tell of it.

| Field | Type | Meaning |
|---|---|---|
| `feature` | `string` | Its feature's kind, such as `extrude` or `mate`. |
| `featureId` | `string` | The feature's id, as `partStudio.features` or `assembly.tree` gives it. A new feature keeps this id once the person accepts it, so it is how you find what you kept for the feature. |
| `isNew` | `boolean` | Whether the dialog makes a new feature, not edits one. |
| `parameters` | `string[]` | The ids of the rows it shows as it opens, such as `depth`, which change as the person works. |

## `DialogRow`

A row `screen.dialogRow` puts in Onshape's dialogs.

| Field | Type | Meaning |
|---|---|---|
| `render` | `() => void` | Calls your function again for each dialog it shows in, and draws what it answers. |
| `remove` | `() => void` | Takes it out of the dialogs it shows in, and out of the dialogs that open later. Removing it twice does nothing. |

## `OnshapeEntry`

An entry in Onshape's toolbar or right-click menu: one of your commands, which a click runs, named by its title.

| Field | Type | Meaning |
|---|---|---|
| `command` | `string` | One of your commands. |
| `icon` | `string` | A Lucide icon's name, such as `ruler`. A toolbar entry needs one. |
