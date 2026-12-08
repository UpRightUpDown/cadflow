# Onshape's page

`packages/toolkit` is the only code that names anything inside Onshape's page. This page holds how it finds things there, what it relies on and the traps.

## Finding code in the page

Onshape's client is one webpack build. Its chunks are pushed onto `window.webpackChunkNewton`, which is the way in to webpack's own `require`. Export names, local names and parameter names change every build, and module numbers often do. What lasts, best first: message class ids and names, plain-string event names, `btTs` names, AngularJS service names, then string literals and method names.

- **Needles.** `Function.prototype.toString.call(require.m[id])` gives a module's source. A needle is stable text in it, such as a method definition or a string literal. All of a lookup's needles together must match exactly one module, then the export is picked by its method names.
- **Read before requiring.** Requiring a module runs its code, so match on its source first.
- **Needles that broke** held minified parameter names, matched an empty mirror module as well (`getOpenDocumentModel(){` alone), or sat in several menus (`case"exit_isolate"`).
- **`btTs` first, needles behind it.** `btTs` names survive minification, but it exists only once a document loads and Onshape may not keep it, so needles are the fallback.

## Where the toolkit runs

The toolkit has to run in the page's own world, where Onshape's objects are, and nothing else of cadflow's does. The tab's preload copies one self-contained function there with Electron's `executeInMainWorld`, so that function can use nothing from outside its own body. What it hands back is reached through Electron's bridge, which copies data across and passes functions as calls. It keeps nothing on `window`, so Onshape's code cannot see it.

## Pieces and the self-test

Each thing the toolkit finds in the page is a piece, with the shape it must have. Each toolkit function names the pieces it needs and the places it works in.

- The self-test looks for every piece the place on screen uses, once per kind of place. It runs only once Onshape has the tab of the document on screen: the document model exists a while before the tab does, and a test in that gap reports false misses.
- A piece that is missing, or not in the shape the toolkit expects, stays off until the page loads again. Only the functions that need it answer `not-available`. The rest keep working.
- A page where Onshape never gets ready still reports what it found once the wait runs out.
- `CADFLOW_TOOLKIT_FAIL=<piece,...>` makes the named pieces miss, as an Onshape release might. The `toolkit-off` scenario uses it.

The pieces today come from `btTs`, Onshape's namespace of readable names, filled once a document loads, from the canvas's `data-view-shown` attribute, and, for changing the model, from Onshape's message classes. The events come from three of them: `btTs.selectionMgr`'s selection and preselection lists, each with an `eventObservable` that tells of every change, and the active element's `change:microversionId`, which fires on every edit and every undo, by anyone. None of them sends anything to Onshape. If `btTs` goes, the same objects are found by needle.

## Changing a Part Studio

`onshape-changes.ts` is a second self-contained function, run in the page's world beside `onshapePage`, so that reading keeps working when a piece only changing needs is missing. It sends a plan that `part-studio-changes.ts` checked and built in Onshape's terms first.

- **Message classes.** Onshape's message classes all sit in one webpack module. The toolkit finds it through webpack's own `require`, by the text `getMessageName(){return"ui.GBTUiAddFeatureCall"}`, and keeps each class by its message name, such as `ui.GBTUiCommit`. Names last across builds; export names and module numbers do not.
- **Onshape builds the feature.** A new feature is Onshape's own default for its type, from the feature list's `createBelScriptFeature` and the Part Studio's feature specs, with its new id. The package's values go into the parameters by the kind of parameter the spec gives, so a misspelt parameter fails before anything is sent. The specs load a while after the Part Studio shows, so a step waits for them.
- **The messages.** Each change is the message Onshape's own feature list or dialog sends, over the active element's connection: an add is `ui.GBTUiAddFeatureCall` then `ui.GBTUiCommit`, an edit `ui.GBTUiQuickEditFeature`, a rename the feature list's own `createRenameMessage`, then reorder, suppression and delete. Each makes one entry in Onshape's undo list, named by its edit description.
- **Read back.** Every change is read back from the feature list. An edit of a parameter that is not there answers cleanly, changes nothing and makes no undo entry.
- **Refused looks like accepted.** A bad reference, or a reorder above what a feature uses, is accepted and leaves the feature failing, with Onshape's message in `regenErrorMsg`. So a step that leaves a feature failing that did not fail before counts as refused, and the toolkit takes it back with Onshape's own undo. Those entries stay in Onshape's redo list until the next change.
- **Undo entries are only text, and take back by count.** Onshape's undo list holds each entry's text, and its undo takes back the newest entries. So each change's text ends with its package's name, and the toolkit watches the connection's own `getMessagesToServerObservable` for every edit this tab sends that no step sent, such as the person's. Onshape sends the undo list before it answers a call, so while no call waits on the connection the list holds every edit sent. A step takes the list as it starts in an instant when none waits. A change counts as made when the feature list shows it, or, while no other edit was sent, when its entry is the newest with the list grown by it. A take-back undoes only the changes the step made, only while their entries are the newest on top of the whole list as it was before, and only when no other edit was sent during the step. Otherwise it leaves the model as it is and says what is left. If Onshape ever fails to show a step's entries in time, that tab takes nothing back, and widens no Ctrl+Z or Ctrl+Y, until it loads again. The undo list belongs to one tab: another tab's edits never show in it, and it kept every entry in a test of 16.
- **New names are numbered.** Onshape adds a number to the name a new feature brings, even with `useInitialName`. A name the package chose is sent as a rename in the same step.
- **One undo for a step.** Onshape's document model fires `beforeSendUndoRedoMessage` with the undo or redo it is about to send. While a step's entries are exactly the newest on the undo list, no step is being sent and no call waits, the toolkit makes a one-entry undo take the whole step, and a one-entry redo put it back.
- **A sketch on a face** has its origin where the model's origin falls on the face's plane.

## Changing an Assembly

An Assembly's step runs through the same function, queue, undo-list watch, take-back and Ctrl+Z widening as a Part Studio's: Onshape's undo list and `beforeSendUndoRedoMessage` work the same in an Assembly. The connection both use is the document controller's `elementConnection`. Each change is one message Onshape's own tools send, and each makes one undo entry.

- **Insert** is `ui.assembly.GBTUiAssemblyInsertOccurrence` with an insertable from `ui.document.GBTUiQueryInsertablesForConfiguration`, a read that names the source tab, and `initialTransform` in metres. The new instance's id is the last entry of the answer's `insertedOccurrences[0].path`.
- **Mates** are `ui.assembly.GBTUiCreateInferencedMate` with `addToModel: true`, which commits a mate in one message, named by Onshape. An instance's origin is an inference query on its path with type 0 and no ids; a mate connector of the Assembly is a feature query with path `[]`. A fastened mate moves the first side's instance to the second side.
- **Mate connectors** are Onshape's own new connector from `ui.assembly.GBTUiCreateMateConnectorAtInstanceOrigin`, a read, then `ui.assembly.GBTUiAssemblyAddNode` sent with no answer and `ui.GBTUiCommit`, as its dialog does. A commit that fails sends `ui.GBTUiCancel`, so no edit stays open.
- **Move** is `assembly.GBTAlignAxisTransformOccurrences` from the instance's frame to the same frame at the new point, with `moveReferencePoint: true`; without it Onshape answers "Moving instances had no effect." Fix and hide are `GBTUiChangeOccurrenceFixedStatus` and `GBTUiChangeOccurrenceVisibility`. Delete is the Assembly's own `createDeleteNodesMessage`, rename its tree controller's `createRenameMessage`, and edit `ui.GBTUiQuickEditFeature` against the definition `GBTUiAssemblyTreeItemDefinitionRequest` reads, since the tab keeps no mate's parameters.
- **Refusals come two ways.** Some answers carry Onshape's refusal in `error`, such as a move mates hold. A mate to something it cannot resolve is accepted and left failing, with Onshape's message on its tree node, so a step that leaves a mate failing counts as refused, as in a Part Studio.
- **Read back** comes from the tree, `definition.assemblyTree.pathToNodes`, and the 3D view's occurrences, which hold each instance's transform, `isFixed` and `isHidden`. `assembly.tree` reads the same two. Both trail the undo list: the tree shows a new instance before the 3D view does, and after a solve or an undo the view catches up last. The view keeps the version of the display data it last placed the instances from, in `microversionIdAndConfiguration.microversion.theId`, and the element's `microversionId` moves with every edit and undo. The element's version can trail the tree too, so in an Assembly a change counts only once its own read-back holds, the element's version has moved past the one before its write, and the view shows that version. One that never does within a few seconds fails the step, which is taken back. Every edit and undo from the tab is a call, and Onshape sends the new version and display data before it answers, so a step starts only in an instant when no call waits and the view shows the element's version, and a take-back counts as shown once its undo is answered and the view shows the element's version. Another edit sent from the tab during an Assembly step stops it, as which version shows which change can no longer be told.

## Onshape's own commands

`onshape-commands.ts` is a third self-contained function in the page's world, so a piece only commands need turns off only them.

- **The list is Onshape's tool search.** `ElementToolbarService`, an AngularJS service on `btTs.injector`, answers `getSearchableTools()` for the tab on screen, or for the sketch while one is open, and `shouldShowTool` hides what the search hides. A command's id is its `command`, then `:` and its `commandDetails` when it has some: an Assembly's mates share `mate`, and a custom feature's details name its Feature Studio's version.
- **Until the feature specs load, the list is short.** For a moment after a Part Studio shows, the tool search offers about a third of its commands and a feature's dialog does not open, so listing and running wait for the spec manager's `getAreFeatureSpecsLoadedForCurrentElement()`, as a step does.
- **Running one is its button.** `executeCommand(namespace, command, details)` is the call the toolbar and the tool search make. It only fires an event on Onshape's command bus, so an unknown command does nothing quietly, and the id is checked against the list first. A command in `getDisabledCommands()` is refused, as its greyed-out button is.
- **A new command commits the open dialog.** Onshape's own create-feature code commits any edit in progress before it opens the next dialog, so a run answers `busy` while one is open. Inside a sketch the tool search also offers Extrude and Revolve, which would finish the sketch, so only the sketch's and constraints' own tools and modes run there. One run or close goes at a time in a tab.
- **Values go in through Onshape's paste.** Each parameter of the open dialog's `featureModel` has `setEditableValueUsingDataString`, which takes text as a person types it, answers Onshape's message when it does not fit, and sends the dialog's own edit. Onshape checks an expression with its server, so a quantity's error shows in `getParameterError()` once `getIsValidatingExpression()` is false. A selection cannot be pasted: the person picks it, or `onshape.commit` makes the feature through `partStudio.change`.
- **Two kinds of dialog close two ways.** A feature's or a sketch's dialog closes without its changes on Onshape's own `command:closeAllDialogs` event with Onshape's CANCEL, `0`, which sends `ui.GBTUiCancel`. An operation's dialog, such as Replace instance, ignores that event and closes through its own controller's `onDialogClosed(0)`.
- **A dialog shows before Onshape has finished opening it.** Its add call is still on its way, and a dialog closed then loses its feature from the list at once, only for the late answer to put it back. So `run` answers, and a close counts as done, only once no call waits on the connection and a new feature is out of the list.

## Traps

- **Messages that wedge an element.** Message `859` (`assembly.GBTUniqueMatrixTransformOccurrences`), and `544` sent after a `551` with `measureDuringDragCall: null`, were never answered. Every later call to that element then queued for about two minutes, and a reload did not help. Never send them, and put a timeout on every call.
- **Dropped edits look like success.** An edit for an unregistered element, with no open session, or of a node that is not there, answers cleanly and changes nothing. Read the state back. Only the Part Studio on screen is registered, so a step stops if the tab changes under it.
- **Views animate.** `animateToStandardView` returns at once and turns the camera over the next half second, and it ignores a name it does not know. `view.turnTo` answers only once the canvas reports the view, and fails if it never does.
- **Signed out, a document still loads.** The whole app starts, then the address changes to `/signin` about a second later. "A document is open" means the address starts with `/documents/` and the document controller exists.
- **Module numbers and export names change every build.** Find code by its text, never by number or export name.
- **Watchers run inside Onshape's code.** A selection or version listener is called while Onshape is still changing things. The toolkit hands what it saw to cadflow on a task of its own, so a slow or failing package never holds Onshape up.
- **The selection manager replaces its lists on a reset.** Keep the accessors, never the lists: the toolkit subscribes again whenever the place changes.
- **Client-only changes do not last.** Colours reset on the next model update, and fades reset across tab switches.
