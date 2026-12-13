# Onshape's page, beyond the toolkit

[02_onshape.md](02_onshape.md) holds what the toolkit relies on today. This page holds the rest of Onshape's page: how it is put together, its socket, what the tab already holds, the 3D view and Onshape's own screen. Read it before a toolkit function reaches somewhere new.

Onshape calls each Part Studio, Assembly and other part of a document a tab. Here those are elements, as in Onshape's code, and a tab is cadflow's page in the window.

Everything here is Onshape's own page objects and messages. Messages are named by their Onshape name, as `getMessageName()` gives it, since class ids are only stable within a build.

## How the page is put together

Onshape's client is one webpack build in TypeScript, over AngularJS 1, Backbone, RxJS and jQuery. Its scripts are named by bundle and hash, such as `serialize.<hash>.js` for the message classes, the binary reader and writer, `woolsthorpe.<hash>.js` for the app (document controller, connection, selection manager, AngularJS services) and `webgl.<hash>.js` for the viewer and renderer. The hashes change with each Onshape release, so their names are a cheap way to notice one.

- **AngularJS** holds the services, such as `StateService`, `ConfigurationsService`, `ElementToolbarService`, `CustomKeyboardShortcutsService` and `ThemeService`. `btTs.injector.<name>` returns the one Onshape's screens use. `angular.element(document.body).injector().get(name)` returns one of the same class, often another instance. A controller can be reached from its element: `angular.element(el).controller('osTable')`.
- **Backbone** models hold elements and the document: `get('name')`, `on('change:microversionId', fn)`. The viewer is a Backbone view on `#canvas`.
- **RxJS** observables carry socket pushes and selection changes, and socket calls answer with Q promises.
- **Globals** on `window`: `btTs`, `BTMessageConnection`, `clientPackageVersion` (the build id), `angular`, and gl-matrix's `vec3`, `mat4` and the rest.
- **Addresses** are `/documents/<did>/w/<wid>/e/<eid>` in a workspace and `/v/<vid>/` in place of `/w/<wid>/` in a version.
- **Code that changes how Onshape starts** must run before Onshape's scripts do. `executeInMainWorld` called while the preload itself runs is that early. The toolkit is put in later, once the packages for the tab arrive, so it cannot change Onshape's start.

### The three objects everything hangs off

| Object | Reach it by | Holds |
|---|---|---|
| The document controller | `btTs.ui.controller.documentcontroller.Controller.getOpenDocumentController()` | The viewer (`getViewer()`), the active element's controllers, the element connection, Onshape's own element and undo calls |
| The document model | `btTs.ui.model.document.Model.getOpenDocumentModel()` | The active element (`getActiveElement()`), each element by id, the document's and each element's `microversionId`, `workspaceId`, `canEdit` |
| The socket | `BTMessageConnection.currentConnections['bt.model.main']` | Every edit, push and reply |

Each element's `get('index')` is its place in the tab bar, and `get('elementType')` its kind: 0 a Part Studio, 1 an Assembly, 3 a Feature Studio, 8 a Variable Studio, and 5 every app's tab, a Drawing being the one whose `dataType` is `onshape-app/drawing`.

`btTs` is filled once a document loads and is empty before. Each of these can also be found by a needle, as `02_onshape.md` describes, though the toolkit does not. The ones that hold: `getOpenDocumentController(){`, `getOpenDocumentModel(){` together with `getOpenDocumentActiveElement(){`, `getCommandToolbarModel(){` for the undo list's `undoStrings` and `redoStrings`, and `"bt.selectionMgr.processSelection"` for the selection manager.

- **Feature specs**: read `FeatureSpecManager.instance` and never call `getSingleton()`, which makes a second, empty one.
- **Message classes** are all in one module. Each has `getClassId()` and `getMessageName()`, and the class factory maps either to a constructor, replies included.

## The socket

One socket, `bt.model.main`, carries every edit, the display data, collaboration, locks and pings. cadflow never opens a socket of its own and never reads frames: it builds messages from Onshape's own classes and calls Onshape's connection.

### The connection

- `BTMessageConnection.currentConnections['bt.model.main']` is the raw connection. Read it fresh each time. A socket reconnect replaces only the socket: the object, `allSerializableMessagesObservable` and the subject behind `getMessagesToServerObservable()` stay, and their subscriptions keep hearing. A move to another workspace or version keeps the object but closes it, which completes that subject and puts a new one in its place, so a subscriber has to subscribe again once its stream completes; `getObservableOfSerializableMessages()` and `getObservableForMessageType(Cls)` last. Never call `getConnection` with another name: that adds a stray entry that never connects.
- The document controller's `elementConnection` wraps it for the element on screen, and is what Onshape's dialogs send through. The toolkit sends through it and watches the raw connection under it. A send through the wrapper of an element no longer on screen is lost. A socket reconnect keeps the same wrapper.
- On connect, Onshape sends `GBTClientFunctionality` and `ui.document.GBTUiDocumentReconnected`, and the server pushes `GBTConnectionInfo`, `GBTRandomSeed`, `ui.collaboration.GBTUiClientList` and `ui.document.GBTUiDocumentContentsMessage`, then the shown element is registered with `ui.document.GBTUiElementChangeRegistration`. Pings are `GBTPingCall`, answered by `GBTPingResponse`.
- `ui.document.GBTUiDocumentContentsMessage` comes on every connect and after every change of units or elements. Its `container` lists each element as a `document.GBTDocumentElement` with its `elementId`, `microversion`, `type` and `name`, where a Part Studio is 0 and an Assembly 1, and it carries the document's `defaultUnits` and `globalVariableStudioIds`.
- When the socket closes, every waiting promise rejects with a plain object, `{data: {message: 'Element session ended'}}`, not an `Error`, so `String(e)` gives `[object Object]`. The server may still finish those writes: read the state again before trying one again. A message written while the socket is closed is lost (`send`) or never answered (`callAndPromise`), so check `isClosed()` first.

### Sending

| Method | Answer | When it fails |
|---|---|---|
| `send(msg)` | None | The server may push `GBTErrorMessage` with the message's `messageId`, and Onshape shows a bubble |
| `call(msg, fn)` | `fn(reply)` | `fn` is never called, so the caller waits for ever |
| `callAndPromise(msg)` | A Q promise | Rejects with Onshape's text. It has no time limit of its own |

- A call goes out as `GBTRemoteCall {callId, call}` and its answer comes back as `GBTRemoteResponse {callId, response}`, matched by `callId`, not by order. Messages leave in the order JavaScript sends them.
- Some answers succeed and still carry a refusal: `ui.GBTUiMessageResult {errorEnum, error}`, and an `error` field on others. Check them.
- Q resolves on a macrotask, so by the time an `await` on a call resumes, every push that came before its answer has been handled.
- Build a message as `new Cls()` and then set its fields. A fresh instance's defaults matter, and some fields must be `null` where the class's default is an object, as `02_onshape.md` and the code say for each message. A left-out `nodeId` gets a random one, but a parse node's `nodeId: ''` must stay empty: Onshape drops a feature whose parse nodes have ids.

### Listening

- `allSerializableMessagesObservable` carries every message that comes in except answers. Onshape replaces it on every move to another document, workspace or version, so a subscriber has to notice and subscribe again; a socket reconnect keeps it. `getObservableOfSerializableMessages()` and `getObservableForMessageType(Cls)` last across reconnects.
- Pushes are handled inside the socket's `onmessage`, Onshape's own subscribers first, so a later subscriber sees Onshape's models already updated.
- Onshape offers taps that need no patching: `addConnectionHook({getName, messageSent, callSent, responseReceived, messageReceived})`, `getCallsToServerObservable()`, `getMessagesToServerObservable()` (a call's item carries the message in `.call`), `addSerializableMessageHandler(id, Cls, fn)` and `getDisconnectObservable()`.
- A hook runs with no `try` around it: a throw in `messageSent` stops the message, and a throw in `responseReceived` leaves its caller waiting for ever.
- Onshape's own handlers drop pushes for elements that are not on screen. A subscriber on the raw connection sees them all.

### The wire

Frames are binary with permessage-deflate, in the `v1.chunked.onshape.com` subprotocol. A message is a version header, a table of each string once, the class id and its fields, each field tagged with its kind (bool, int, enum, float, date, string, array, map or message). Frames out are split into chunks; frames in are not. Onshape's own reader and writer handle all of it: no code needs to encode a frame by hand, and Onshape's reader decodes any message held as bytes.

### Ids

| Id | Shape |
|---|---|
| `callId` | A counter per connection |
| `messageId` | 24 letters and digits |
| `nodeId` | 16 or 17 characters of letters, digits, `+` and `/` |
| Feature id | Letters and digits, then `_` and a number; `createBelScriptFeature` makes Onshape's own, so the toolkit never builds one |
| Sketch entity id | 12 characters, chosen by the client |

Any unique id of the right shape works.

## Knowing a write landed

An answer proves nothing: the server answers edits it drops. These pushes can follow an Assembly edit:

| Push | Echoes the `messageId` | Means |
|---|---|---|
| `ui.GBTUiUpdateUiState` | No | Accepted, with the new undo list |
| `ui.document.GBTUiUpdateDocumentMicroversionMessage` | No | Applied; `changedElementMicroversionIds` names each element changed |
| `GBTElementRequestCompletion` | Yes, for a write of one message | Comes before the rebuild: do not act on it |
| `ui.GBTUiAssemblyElementDefinition` | No | The tree and feature states are right from here |
| `assemblydisplay.GBTRootAssemblyDisplayData` | No | Positions in the view are right from here |
| `ui.assembly.GBTUiAssemblyItemInfoList` | No: its `infos` carry the `requestId` of the instance list's subscription | The instance list's view of the change has come |

- These are signs, not proof. A write has landed when what it changed reads back from the tab, as `02_onshape.md` describes for each change. `GBTErrorMessage` with the write's `messageId` is a failure. A mate started before the previous rebuild has finished can fail.
- In a Part Studio, the sign is `ui.document.GBTUiUpdateDocumentMicroversionMessage` naming the studio, or `GBTElementRequestCompletion` for it. Feature states come in `ui.GBTUiComputedData` (status 0 ok, 1 info, 2 warning, 3 error), and the whole feature tree in `ui.GBTUiPartStudio`.
- In a run of writes sent back to back, only the last one's id is echoed.
- `ui.GBTUiUpdateUiState` with both lists empty and a new microversion means Onshape emptied the history, as a workspace switch does.

## Order and timing

- The server takes one connection's messages in order. Writes sent back to back are applied one at a time and then share one rebuild and one set of display pushes, so each extra write in a run costs far less than one alone. In a large Assembly most of a write's time is the rebuild and the tab redrawing its instance tree.
- **Edit sessions must never interleave.** Two `ui.assembly.GBTUiAssemblyAddNode` edits opened before either is committed make only the second, with clean answers. Open, fill and commit one session at a time, with nothing else in flight. Writes of one message, such as an insert or a delete, may follow each other freely.
- A batch's time limit has to grow with its size.
- **The server holds an edit's answer until its rebuild is done**, then sends the rebuild's pushes and the answer together: in a Part Studio the answer follows `ui.GBTUiComputedData`, in an Assembly the instance list's `ui.assembly.GBTUiAssemblyItemInfoList`. In a small document that is a few hundred milliseconds. A ping is answered at once.
- **A page out of sight reads its socket late.** Chromium throttles a hidden page and runs its process at low priority, so frames that reached the computer wait in the page for seconds, sometimes over a minute, and its timers stretch to a second or more apart; Onshape's own ping goes every 30 seconds instead of every 5. The server sent them on time: it is the page that reads them late. Every message waits alike, answers and pushes, so a step that goes on while its tab is out of sight takes far longer and can run out of time. A tab with a step or one of Onshape's commands waiting on Onshape therefore stays awake until it ends.
- The server builds a configuration the first time it is asked for, which takes seconds; after that it is quick. The first look-up of a library's insertables can take longer still.
- Onshape never locks input while the server works. A click is handled against what the tab holds, which may be stale. Its mate dialogs take the inference under the pointer, which is stale while the server is busy, so they can lose clicks.
- Onshape solves nothing in the page: mates, drags and sketch constraints are solved on the server. The page moves a copy ahead in two places, sketch drags and Part Studio manipulators, and replaces it with the server's answer.

## Reading what the tab holds

Almost every read comes from the tab's memory and sends nothing. In this section `manager` is `viewer.getModelViewManagers().getManager()`.

### Assemblies

- **Occurrences** are `manager.assemblies[elementId].occurrences`, keyed by the instance path joined with `.`. Each has `occurrenceData.occurrence.path`, `occurrenceData.transform` (`m00` to `m23`, row-major, in metres; `getGlMatrix()` gives it column-major), `isFixed`, `isHidden`, `partIds`, `displayedPartIds` and `fullElementId`. The tree's node model also answers `getFixed()`. The instances inside a sub-assembly have occurrences of their own, keyed by their whole path without folders, and their transforms are already in the top Assembly's frame. An instance of an Assembly has no `partIds`, and a suppressed instance no occurrence.
- **The tree**, `definition.assemblyTree.pathToNodes`, holds a sub-assembly's contents under its path, such as `S.child`, or `S.folder.child` inside a folder, beside `S.itemList` and `S.mateList`. A node's `type` is 1 for an instance of an Assembly and 0 for one of a part.
- **Paths are the tab's, not REST's.** A copy a pattern made sits under `[patternId, instanceId]`, and a part of a whole Part Studio inserted at once under `[instanceId, partId]`. Queries sent over the socket need these paths.
- **Names and sources**: the active element's `getAssemblyTreeNodeFromOccurrencePath(path)` gives `name_`, `documentId`, `documentVersionId`, `elementId`, `suppressed` and `iconName`. Tree helpers such as `toggleSuppressionOnNodes` take these node objects, not paths.
- **A part's own mate connectors** in an Assembly: `manager.getPartStudioDataFromOccurrence(occurrence.occurrenceData.occurrence).mateConnectorComponent`, with `featureToIds` and `idToMetaData` by the connector's feature id. Their names are not there: only the part's Part Studio has them.
- **Mates** of a part: `mateIndicatorData`, a map from a mate's feature id to its `mateType` and `mateConnectorIds`, and `mateConnectorData[id]`, the connector's path and frame in part space.
- **What changed**: the viewer's `ASSEMBLY_DATA_PROCESSED` event lists the occurrences and mates added, changed and deleted by each update, so nothing needs comparing.

### Part geometry

`manager.getPartStudioDataFromOccurrence(occurrence).bodyComponent` holds a loaded Part Studio's geometry, in part space and metres.

- `idToMetaData[deterministicId]`, per face, edge and vertex, has `bodyId`, `featureIds`, `geometries[0]` and `meshIncrement`. Deterministic ids are the same as REST's.
  - A face's `surfaceType` is 0 plane, 1 cylinder, 2 cone, 3 sphere, 4 torus, 5 other, 6 revolved, 7 extruded, 8 mesh or 9 spline, with `surfaceParameters` holding its origin, normal or axis, x direction and radius.
  - An edge's `edgeType` is 0 other, 1 line, 2 spline, 3 circle, 4 ellipse, 5 intersection, 6 curve on a surface, 7 polyline or 8 conic, with `isClosed`. Its points are only in `meshIncrement.points`; a circle is exact as the circle through three points far apart.
- `bodyMetaData[partId]` has `name`, `bounds` (in part space), `isTessellationLoaded`, `isComposite`, `constituentBodyIds_`, `isSketchBody`, `isFlattenedSheetMetalBody`, `isBendCenterLineBody` and the part's appearance. A hidden part is loaded too. `bodyToEntity.get(partId)` lists a body's entities; a body packed lazily needs `getEntitiesForBody(partId)` first.
- **Face loops are not kept**, but follow from the points: every point an edge is drawn with is also a point of both faces it bounds, and a vertex's point is one of its edges' points.
- **There is no query for a line through the model.** `viewer.raycast` casts only from the camera through a pixel, against one mesh, so a line is tested against the faces' triangles.
- **Edge points change layout**: a plain polyline until first drawn, then four points per segment for wide lines, and some open edges are stored there and back. Never keep a count of points.
- **Only loaded studios have geometry**, and a body over the memory budget is a box with no entities. A part just inserted shows its geometry a moment after the answer: wait on `viewer.hasPendingBodiesToLoad()`.

### Part Studios

- **The feature list** is the active element's `nodes`, in tree order, one node per row including folders and the rollback bar. Each has `featureId`, `nodeId`, `featureType`, `name`, `namespace`, `featureMsg` (a `bsedit.GBTMFeature`, or a `bsedit.GBTMSketch`), `computedDataMsg`, `queryData`, `isSketch`, `isFolder`, `isRollbackBar`, `hasRegenError`, `suppressed` and `rolledBack`.
- **Computed data** has `status`, `computedParameters`, `regenTime` and `writtenVariables`, the server's values of the variables a feature sets. A sketch's adds `planeMatrix`, `degreesOfFreedom` and `solveStatus`.
- **Parts**, hidden ones too: the part list controller's `getPartListModel().getPartsArray()`, with `name`, `appearance`, `material`, `customProperties` (where the part number is) and `isReleased`.
- **Studios the tab has visited** stay in `modelViewManagers[0].partStudios`, with their sketches, planes and mate connectors. One not visited in this page load reads empty.

### Reads that send a message

| Message | Reads | Watch for |
|---|---|---|
| `ui.GBTUiGetCurvatureCall` | Curvature and the b-spline net of faces | Costly for many faces |
| `ui.GBTUiGetDihedralCall` | The angle between two faces along an edge | |
| `ui.assembly.GBTUiAssemblyTreeItemDefinitionRequest` | One feature's whole definition | The tab keeps no mate's parameters, so this is how they are read |

### Meshes

- A face's `meshIncrement` is `{points, indices, primitiveType}`. Type 3 is a list of triangles; anything else is a strip, where every other triangle is flipped and degenerate ones are skipped. Apply the occurrence's matrix, and flip the winding when its determinant is negative. A composite part draws through `constituentBodyIds_`.
- Display data comes as `display.GBTPartStudioDisplayData` for one Part Studio and `assemblydisplay.GBTRootAssemblyDisplayData` for an Assembly, as changes after each rebuild. It is a binary stream of its own: faces on analytic surfaces come as quantized (u, v) pairs, edges as small integers in a box, faces as triangle strips. A connection hook sees each before the renderer does, which is a cheap sign that geometry changed.

## Changing the model, beyond the toolkit

`02_onshape.md` has the messages the toolkit sends. These are the others Onshape's interface sends, and what is known about each.

### The rules every edit follows

- Every edit is in Onshape's `category.GBTUiClientEditElementMessage` and has an `editDescription`. Most edits the server applies become one undo entry with that text, on a stack the server keeps per element, but not all: some make no entry and some are named by Onshape, as `02_onshape.md` says for each. Text comes from the class's own `constructEditMessage(what, detail)` where it has one, else `<what> : <detail>`.
- The server takes edits only for the elements registered with `ui.document.GBTUiElementChangeRegistration`. An edit for another is answered and dropped. While another element is registered, the server ignores the one on screen.

### Elements that are not on screen

Onshape registers one element, the one on screen, through the document controller's `sendElementChangeRegistrationMessage`. The message holds a list, `elementIds`, and the server takes a list of several.

- **An edit to an element off screen.** With the element on screen and another both registered, the server takes edits for either, sent on the raw connection with the other element's `elementId`. Each lands as it would on screen: an undo entry on that element's own list, a new microversion for it, and a rebuild of whatever uses it, such as an Assembly that holds its parts. A Part Studio renamed from its Assembly, and an Assembly instance hidden from its Part Studio, both land this way. The element on screen keeps taking its own edits.
- **The page drops what comes back.** Onshape's handlers drop pushes for an element that is not on screen, so the page's own models of the other element go stale. Read back from the raw connection, or from the element once it is on screen again.
- **Switching to it can break the tab.** A person who opens the other element while both are still registered gets an empty feature list and no toolbar, which `resyncClientData()` does not always mend and a reload does. Register the element on screen alone again as soon as the edits land. The element then opens normally.
- Onshape itself never registers more than one element. So a server change can stop this without notice.
- A dialog's edit session is `ui.GBTUiUpdateEditRollbackState`, `ui.GBTUiBeginEdit` on an existing feature, `ui.GBTUiSpecifyFeature` per change, then `ui.GBTUiCommit`, or `ui.GBTUiCancel`. A `ui.GBTUiSpecifyFeature` and commit with no `ui.GBTUiBeginEdit` answer cleanly and change nothing. A session whose commit never came stays open on the server until cancelled.
- An edit made while the person has a dialog open joins that dialog's session. The assembly model's `idEditingFeature` and `isOperationInProgress`, and `hasActiveFeatureController()` on the document controller, say whether one is open.

### Grouping and undo

- Ways to make one undo entry of several edits: one message that carries several (a delete of many nodes, a quick edit with a list of changes, an insert of many copies), an edit session, or an operation, `ui.assembly.GBTUiBeginOperation {operationId}`, the edits, then `ui.GBTUiCommit` on the operation's id, where `ui.GBTUiCancel` takes back everything in it.
- Inside an operation, inserts, mates made in one message and new folders work. A mate's edit session spoils the whole operation, and moving instances or mates into folders is refused. Onshape itself puts only one-message edits in an operation. An operation does not hold back rebuilds.
- `ui.GBTUiUndo` and `ui.GBTUiRedo` take `undoSteps`. Onshape's command bus also undoes: `command:undoChanges` and `command:redoChanges` with a count.
- `odc.updateUndoState(state)` restores the undo list Onshape shows from a `ui.GBTUiUpdateUiState`, unless a dialog is open.

### Assemblies

- **Mate types**: 0 slider, 1 cylindrical, 2 revolute, 3 pin slot, 4 planar, 5 ball, 6 fastened, 7 parallel. All eight are made by `ui.assembly.GBTUiCreateInferencedMate` with `addToModel: false`; with `addToModel: true` it refuses pin slot and ball.
- **A mate's settings**: `ui.assembly.GBTUiCreateInferencedMate` with `addToModel: false` answers a whole `assembly.GBTMMate` without adding it. Set its parameters (`primaryAxisAlignment`, `secondaryAxisAlignment`, `mateOffsetEnabled`, `rotationType`, `rotation`, limits), then send it with `ui.assembly.GBTUiAssemblyAddNode` and commit it in one synchronous run. Limits are `bsedit.GBTMParameterNullableQuantity` with `isNull: true` when off; a ball's limit is a cone angle. A nonzero rotation about z on a revolute, planar or pin slot mate leaves it failing with `Invalid rotation type.`
- **Queries**: `assembly.GBTMInferenceQueryWithOccurrence {path, deterministicIds, inferenceType}`, where `inferenceType` is 0 part origin, 1 point, 2 centroid, 3 centre, 4 mid point, 5 to 7 top, middle and bottom of an axis, 8 to 10 the origin's x, y and z, 11 a loop's centre, 12 virtual sharp, where a rounded corner's straight edges would meet. Both take the flat face in `deterministicIds` and one edge in `secondDeterministicId`: an edge of a hole's loop, never a round one's or the outer loop's, or the rounded edge. A point on a conical face is its tip. `assembly.GBTMPartStudioMateConnectorQuery` names a connector of the part's own, and `assembly.GBTMFeatureQueryWithOccurrence {path: [], featureId: 'Origin'}` the Assembly's origin. A definition read gives every query back without `deterministicIds`.
- **Mate connectors, tangent and width mates** come from the feature specs as `assembly.GBTMMateConnector`, `assembly.GBTMGeometryMate` and `assembly.GBTMWidthMate`. A connector's parameters: `originType` (`ON_ENTITY` or `BETWEEN_ENTITIES`), `originQuery`, `originAdditionalQuery`, `realign` with `primaryAxisQuery` and `secondaryAxisQuery`, `flipPrimary`, `secondaryAxisType`, and `transform` with `translationX` to `translationZ`, `rotationType` and `rotation`.
- **Mate folders**: `ui.assembly.GBTUiCreateAssemblyFolder {includedNodeIds}` with mate ids, `ui.assembly.GBTUiAssemblyReorderMates {sourceFeatures, targetFeature, targetOption}` to move mates, and the tree's `createRenameMessage` with `folderType: 1`.
- **Group parts before mating to them**, and commit the group before fastening any of them; a part mated elsewhere and grouped after is over-constrained.
- **Hidden mate connectors** follow fixed rules, which Onshape does not document. The connector's x axis is the Part Studio's x with its z part removed, or +y when z runs along x. On a flat face its z is the face's outward normal, not the stored surface normal, which points either way. A mate places its first side at the second's frame times the flip and secondary turn, then the offset, then the rotation.
- **A mate is edited in place**, never by REST: a REST update breaks its hidden connectors for good.
- **A new mate starts hidden**, however it is made, as Onshape's help says of every mate: its row is grey in the mate list, its tree node has bit 2 of `commonFlags` set and its node model's `visibility` is 1. A new mate connector starts shown, with `visibility` 2.
- **Other edits Onshape's interface sends**: `ui.assembly.GBTUiPasteOccurrences` (its promise resolves when the paste fails too: check `errorEnum`), `ui.assembly.GBTUiMoveToNewSubAssembly` (which makes a new element), `ui.assembly.GBTUiBatchVisibilityChange`, and the drag messages `ui.assembly.drag.GBTUiAssemblyTranslationStart`, `...Change` and `ui.assembly.drag.GBTUiAssemblyDragEnd`, with `...RotationStart` and `...RotationChange` for turns. Never send a drag start with `measureDuringDragCall: null` (see Traps in `02_onshape.md`).
- `ui.assembly.GBTUiCreateMultipleInferencedMates` inserts parts and makes none of the mates asked for.
- **Replicate** is an `assembly.GBTAssemblyReplicate` edit with `replicateFeature`: `seedInstances`, `seedMate`, `seedEntityType` (`FACE` or `EDGE`), `targetInstances`, and target faces or edges. Its dialog fills `seedMate` with the seeds' mate once a seed is picked; the server makes one copy per matching face or edge of the target. Matching edges takes faces or planes to find them in (`edgeTargetType`), not instances.
- **Rigid body** (`assembly.GBTMRigidFeature`) is for simulation. Onshape's Group is what makes instances move as one.
- **New names are numbered**, as in a Part Studio: a group named "Group 1" shows as "Group 1 1".
- **In-context edits**: `ui.assembly.GBTUiAddOrUpdateAssemblyReferenceInPartstudio` starts editing a part in the Assembly's context, and **Create version and update in assembly** sends `ui.GBTUiChangeAssemblyContext` and then `ui.assembly.GBTUiCreateExternalReferenceVersion`, which makes a version of the linked document over the socket and answers the instance's new version.

### Part Studios

- **The rollback bar** moves with `ui.GBTUiRollbackMessage`; the feature list controller's `getRollEditMessage()` builds one to the end, and `getRollEditMessage(node)` one to just after a node. It builds nothing while a feature is being edited. Edits then rebuild only up to the bar.
- **Paused rebuilding** (`ui.GBTUiBeginDelayedEdit`, then `...RegenerateDelayedEdit`, `...CommitDelayedEdit` or `...DiscardDelayedEdit`) is a tool for the person: while it is on, new features, sketches and queries are blocked.
- **Sketches** have their own edits (`ui.sketch.GBTUiSketchAddCircleCall`, `...AddLineCall`, `...AddPointCall`, `...AddConstraintCall`, `...AddDimensionCall`, `...ModifyDimensionCall`, `...SetConstructionCall`, `...UseExternalEntities`, `ui.sketch.GBTUiDeleteSketchEntityCall`), sent inside a sketch's edit session in sketch metres. A dimension is added, then made driving and set by two modify calls. The toolkit instead sends a whole sketch as one feature.
- **A custom feature** is a feature whose `namespace` names its Feature Studio: `e<element>::m<microversion>` in the same document, `d<document>::v<version>::e<element>::m<microversion>` from another. The Part Studio must know its spec, through its imports or the custom features toolbar, or the add is refused with "Feature has invalid type".
- **A material's library reference** is a new `document.GBTFullElementIdWithDocument`, never the `document.GBTFullElementId` a `document.GBTExternalReference` holds. The same material message repairs a broken one.
- **Part properties beyond the toolkit**: `ui.GBTUiClearPartProperties` clears them, and `ui.GBTUiSpecifySubPartProperty` and `ui.GBTUiAddSubPartProperty` set properties of a part's faces.

### Elements and documents

- **Rename an element**: `ui.document.GBTUiRenameElement {elementId, name, editDescription}`.
- **New element**: the document controller's `insertNewBuiltinTab(type, undefined, undefined, true)`, where the last argument keeps the current element on screen, resolves to the new element's id. It sends `ui.document.GBTUiInsertElement`, whose `type` is 0 for a Part Studio, 1 an Assembly, 3 a Feature Studio and 8 a Variable Studio.
- **Switch element**: `StateService.goToElement(id)`, then wait for the registration. Switching commits any open Assembly dialog.
- **Versions, branches and the document's name** are made, and history is read, by Onshape's own dialogs over REST, except the version **Create version and update in assembly** makes (see Assemblies), and nothing comes over the socket afterwards except a rename: `ui.GBTUiDocumentRenamed` for the document and `ui.GBTUiWorkspaceRenamed` for a workspace. `DocumentPropertyService.showSaveVersionDialog()` and `showCreateWorkspaceDialog(...)` return an observable that opens nothing until subscribed, and block every later version or branch dialog until it completes.
- **Read the document's state** from the document model: `workspaceId`, `microversionId`, `defaultWorkspaceId`, `isWorkspaceLocked`, `canEdit`; and `DocumentPropertyService.currentWorkspace`, `currentVersionId` (empty in a workspace) and `currentDocument.name`.

## FeatureScript and Feature Studios

The page edits a Feature Studio only while it is on screen, and reads one from anywhere in the document.

- **Its text from any element** comes from Onshape's search across Feature Studios, `ui.featurescript.GBTUiFSSearchRequest`, a call that changes nothing. With `regularExpression: true` and `searchString` `[\s\S]+`, the answer's `elementIdToMatches[elementId][0].matchingLines` holds each studio's whole text as the server has it, which leaves out typing still open in an editor that has not synced. `elementNameGlobFilter` narrows the search by tab name, and `complete` says whether the search covered every studio.
- **Its text on screen** comes from the active element controller's `getEditSession()`, once `isLoaded`, `aceDocument` and `changeCache.lastMicroversionId` are set: `aceDocument.getValue()`.
- **A write** goes only when `changeCache.areAllEditsSyncronized()` (Onshape's spelling) is true, since otherwise someone is typing. It is `ui.featurescript.GBTUiFeatureScriptEdit` with `baseMicroversion` the session's last microversion and one change of a span's `start`, `end` and `newText`. The server pushes `ui.featurescript.GBTUiFeatureScriptData` echoing the `messageId` with the new microversion, and the editor applies it as it does a collaborator's edit.
- **The compile result** is `ui.featurescript.GBTUiFeatureStudiosAnalysisStatus`, whose `elementIdToAnalysis[elementId]` holds `notices` (level 0 internal, 1 error, 2 warning, 3 info) and `featureSpecs`. Each notice's place is in its `stackTrace`, a list of `line`, `column`, `endLine` and `endColumn`. Match it by microversion.
- **Commit** with `ui.GBTUiCommitFeatureStudios {featureStudioIds}` once nothing is at level 1 or below. Features placed from the studio move to the new code by themselves.
- **Watching a Part Studio** from a Feature Studio is `ui.featurescript.GBTUiWatchedPartStudioChanged`, after which the server pushes `ui.featurescript.GBTUiWatchedPartStudioResult`, which Onshape's notices use to show a studio's effect on one Part Studio. It only reads.
- **A new studio** is `insertNewBuiltinTab(3, ...)`. A custom feature from it in the same document needs no version.
- **Notices from a rebuild** come in `ui.GBTUiComputedData` as `computedData.notices` and `computedData.console`, and `debug()` geometry rides the display data as `display.GBTDebugGeometry`.

## The 3D view

Onshape's renderer is its own WebGL2 engine, reached through the viewer, `getOpenDocumentController().getViewer()` or `btTs.graphics.viewer.getActiveViewer()`, and the renderer's names in `btTs.graphics.camera`. It draws only when asked, so cadflow can add to the scene and draw over the frame without a loop of its own.

### Frames

- One `<canvas id="canvas">` in `div#viewerdiv.canvas-container`, made with `preserveDrawingBuffer`, so `toDataURL()` gives the last frame.
- `viewer.requestDraw()` asks for one frame, and each frame fires `VIEW_WILL_DRAW` then `VIEW_DID_DRAW`. Orbiting draws a frame per pointer move, and a full frame a moment after release. `viewer.draw(undefined)` draws one now, in the same task.
- `viewer.draw(time, { camera, forPrint })` draws with a camera other than the view's, which stays as it was, and fires both events with that camera. `forPrint` lets it draw while Onshape prints. `printToCanvas` and `retrievePrintedCanvasPixels` draw the view in tiles this way into a canvas of their own, then put the view's canvas back and draw it again. `retrieveViewportAsImage({ width, height })` fits the model, clears to white, hides the view cube and reads the pixels, then puts the camera back but does not draw again, so the view's canvas holds the picture until the next frame.
- A page that gets no animation frames, such as a hidden tab, draws only when something calls `draw` itself: `requestDraw` waits for a frame that never comes. It still loads a document, more slowly (see [02_onshape.md](02_onshape.md), A tab that is not shown).
- Use `viewer.getEffectiveDevicePixelRatio()`, not `window.devicePixelRatio`, which Onshape ignores except on Apple silicon.

### Events

`viewer.getEventDispatcher().on(name, fn)` and `off`, with plain-string names: `VIEW_WILL_DRAW`, `VIEW_DID_DRAW`, `VIEW_WILL_PICK`, `CANVAS_MOUSEMOVE`, `CANVAS_CLICK`, `CANVAS_MOUSEENTER`, `CANVAS_MOUSELEAVE`, `DEVICE_PIXEL_RATIO_CHANGED`, `ELEMENT_GRAPHICS_LOADING` (the first event when another element is shown), `ELEMENT_VIEW_INITIALIZED`, `BODIES_LOADED`, `ASSEMBLY_DATA_PROCESSED`, `NON_TRIVIAL_PART_STUDIO_DATA_PROCESSED`, `PICKS_BOX_SELECTED`, `SELECTION_REJECTED`, `CHANGE_VIEW`, `GRAPHICS_HANDLED_CLICK_EVENT`, `GL_CONTEXT_LOST`, `GL_CONTEXT_RESTORED` and `SESSION_ENDED`. The same names are values on `btTs.graphics.camera`.

- `CANVAS_CLICK` fires inside Onshape's click handler, before picking, and `stopPropagation()` on it stops the click: nothing is selected or sent, even with a dialog open. It does not see box selections, double clicks or taps.
- Stopping `CANVAS_MOUSEMOVE` freezes the hover and breaks orbiting.
- A left drag becomes a box selection after a short time and distance; a right drag orbits and a middle drag pans.

### Scene, occurrences and camera

- Each viewer has four scene graphs: main, preview, HUD and HUD model. Nodes group by how they are drawn (`NodeProperties`), not by part. A leaf holds one occurrence per instance, pointing into shared GPU buffers, so an Assembly draws the same ranges once per instance.
- `viewer.getOccurrenceIdManager()` maps names to numeric ids. Names are paths joined with `.`, `body.<meshOwnerId>.<bodyId>` in a Part Studio, `uielement.<n>` for interface elements. **Numeric ids change when another element is shown**: keep the name.
- `viewer.getOccurrenceDataManager().getOccurrenceData(id)` has `transform` (column-major), `visibility`, `isolated` and `isHiddenFromPick`. `setVisibility(0)` leaves an occurrence out of the next draw and `setVisibility(1)` puts it back, on the page only. In an Assembly an instance's name is its path, as the assembly model's `occurrences` keys it, with the Assembly itself under `''`; a subassembly's instances are listed under paths that start with its own. `setOccurrenceTransform` and `manager.batchUpdateOccurrenceTransforms` move what is drawn, on the page only, until the next display data.
- `viewer.getCamera()` has `eye`, `direction`, `up`, `near`, `far`, `viewMatrix` and `projectionMatrix`, column-major; changing them moves the view. `projectWorldPointToCanvas`, `canvasToWorld`, `getRay`, `getPixelSizeAtWorldPoint`, `getFrame` and `setFrame` convert, `clone`, `copyFrom` and `setViewPositionAndOrientation(eye, direction, up)` make and turn a camera of the page's own, `setExtents([left, bottom, -, right, top, -])` sets how much it shows, corrected to the canvas's shape, and the view controller's `getZoomFitTargetCamera(frame, viewer.getFitBounds(frame), true)` answers the camera that fits what is shown, as Fit does, without moving the view, and `getCanvasCoordinateFromEvent` and `getPageCoordinateFromCanvasXY` go between page and canvas. `animateToStandardView`, `zoomFit` and `animateTo(frame)` move the view. `prepareViewControllerForNewCamera` switches perspective without saving the person's choice, while the view menu's **Perspective** saves it.

### Picking

- `viewer.pick(x, y, {})` answers picks sorted vertex before edge before face, each with `deterministicId`, `occurrence.path`, `entityMetaData` and `isUIPick()`; its `location` is a pixel, not a point. Picking draws a small window with pick shaders, which is quick in an Assembly and slow in a Part Studio full of sketches, so never pick on every pointer move. To follow the pointer, intersect the camera's ray with known geometry.
- `getClosestPointAtPixel(x, y, r)` gives the world point under a pixel, drawing a depth pass each call, searching a small square of the given radius. `retrieveCanvasLocationWorldPosition` reads the one pixel at a point in CSS pixels from the canvas's corner, leaving previews out. `findDepthsInRect`, `pickMany` and `raycast` exist too.
- The pick pass draws edges at their drawn width, so a thin line far away cannot be picked. Widening it means wrapping `shaderSource` before Onshape compiles its programs.

### Highlights and how parts look

- Selection lists drive highlights: `manager.handleSelectionListHighlights(name, list, type)` registers a list of the page's own and highlights it natively, with types such as `PRE`, `ENTITY`, `PART`, `SECONDARY` and `ERROR`. Resetting a list clears every highlight of its type, so take entries out one by one.
- `viewer.getReferenceHighlights().updateHighlightColor(type, [r, g, b])` recolours a type on the page; with no colour it restores it. `btTs.selectionMgr.setCommentHighlightForDeterministicIds(ids, path)` highlights any entities, and `clearCommentHighlights()` clears them.
- `setOccurrenceAlphaModifier(occurrence, alpha)` keeps an alpha for an occurrence, which still takes clicks unless it is also hidden from picks. In a Part Studio it draws no differently: an opaque body stays opaque. The alpha is lost on a rebuild and when another element is shown.
- `BTAppearanceConstants.getManager().editConstant(...)` writes to the person's local storage and lasts across reloads: do not use it. The toolkit's graphics values set `constants` directly (see [02_onshape.md](02_onshape.md)).

### Drawing in the scene

- **Interface elements**: `new btTs.graphics.camera.UIElement(viewer)`, then `updateMeshIncrement(name, '', mesh, nodeProperties)`, `setTransform`, `show`, `hide` and `remove`. Meshes come from `createLine`, `createLines`, `createPoint`, `createTriangles`, `createCircle`, `createArrow`, or `new MeshIncrement(primitiveType, points, indices, id)`. Wide lines are laid out again at four vertices per segment, so size a colour array by `vertexCount()`. Picks and depth reads do not see them. `Object.keys(viewer.uiElements).length` finds leaks.
- **A copy of a loaded part** draws the part's own GPU ranges at an occurrence of the page's own: `getOrCreateIdForName('cadflow-...')`, `getOrCreateOccurrenceData`, `setIsolated(true)`, `isHiddenFromPick = true`, then a `new Node(name)` under `manager.getSharedBodyNode()` and `node.addOccurrenceGeometryToNode(nodeProperties, occurrenceData, null, ranges)`. Nothing is copied, it follows rebuilds and costs little a frame. The shared body node serves every element of the document, so such a copy outlives a switch to another element: remove it on `ELEMENT_GRAPHICS_LOADING` and build it again on `BODIES_LOADED`. Each one spends from a budget for the whole page that is never given back.
- `NodeProperties` sets `primitiveType`, `isPickable`, `isTwoSided`, `primitivesHaveTransparency`, `isShowThrough`, `isDepthTested`, `priority`, `zOffset`, `clippedBySectionPlanes`, `addsToBounds` and `material: new Material({color, lineWidth})`.
- Adding a real body occurrence with an alpha modifier looks right but enters depth reads and takes picks: do not.
- A feature preview is display data from the server, drawn in the preview scene graph; an added feature with no dialog makes one, and `viewer.destroyPreviewGraphics()` clears it.
- **Over the frame**, an HTML layer beside the canvas placed on each `VIEW_DID_DRAW` stays in step with the view; a one-pixel `findDepthsInRect` says whether a point is hidden. Keep it under Onshape's dialogs.

## Onshape's own screen

- **Keys**: `CustomKeyboardShortcutsService.shortcutSequenceActionMap` holds Onshape's bindings, keyed like `"Shift+KeyE::partStudio"`, and `KeyboardShortcutsService.keyboardShortcutsMap.getValue()` the same by place.
- **The command bus**, found by a needle on `"toggle_mateConnectors"`, runs Onshape's own commands by event name, such as `command:toggleAssemblyAllFeatureVisibility` with `['mateConnector']` and isolate.
- **The theme**: `ThemeService.setSessionTheme('dark' | 'light')` changes the page without changing the person's setting. Onshape's look is CSS custom properties named `--os-*`.
- **A query box** in a dialog takes the selection while it has focus (`btTs.selectionMgr.getSelectionFocus()`). A click in it sends `ui.GBTUiSpecifyFeature` at once and shows the row before the server answers; each `ui.GBTUiComputedData` then sets the box to the server's value.
- **What is in flight**: there is no lock, but `btTs.utils.TaskBeeperManagerGetSingleton().getActiveBeeperTaskNames()` lists calls waiting, and Onshape's spinner shows when one waits long.
- **Landmarks**:

| Selector | What it is |
|---|---|
| `.feature-dialog`, `#feature-dialog` | A feature dialog, with parameters at `[data-parameter-id]` and its OK at `.ns-dialog-button-ok` |
| `.os-param-query-list` | A query box in a dialog |
| `.tool[command-id]` | A toolbar button, by its command |
| `tab-list-item.os-tab-bar-tab` | An element's tab in Onshape's tab bar, named in `.os-tab-name` |
| `.os-list-item[data-id]` in `.ns-tree-root` | A row of the feature list or instance tree; `.is-folder`, `.has-regen-error`, `.ns-list-item-rollbackbar` |
| `#assembly-tree`, `#feature-list`, `#part-list` | Which kind of element is on screen |
| `.os-bom-table`, `.variable-tables-container os-table` | The Bill of Materials and the variable table, each with an `osTable` controller |
| `.element-spinner-container > .working-progress-explanation` | The spinner's text |
| `.osx-message-bubble` | Onshape's own notices |
| `iframe.foreign-data-container` | A Drawing, which is a page of its own from another origin |

Onshape draws its toolbar, tree and menus again as the person works, and builds the Insert dialog and tool menus only as they open, so anything added to them is put back after each change.

## More traps

- **Observables are replaced.** A subscriber on `allSerializableMessagesObservable` or `getMessagesToServerObservable()` that misses a move to another workspace or version stops hearing anything, with no error.
- **A message built from scratch can be wrong where a fresh one is right.** Compare a new message field by field with one Onshape sent before relying on it.
- **Wrap every callback that runs inside Onshape's code**: push subscribers, `CANVAS_CLICK`, draw events, connection hooks. On the first throw, turn that feature off for the tab and put back anything of Onshape's that was changed.
- **A patch to Onshape's code must be undoable**, such as a faster `markHighlightedAssemblyTreeItems`, which the instance tree runs on every Assembly update.
- **Some calls reach the person's settings**: `editConstant` writes local storage, and the view menu's **Perspective** saves the choice.
- **What changes between Onshape releases**: module numbers sometimes, export names and local names always. Needles, `btTs` names, message names and Angular service names are what last. The self-test is what notices.
