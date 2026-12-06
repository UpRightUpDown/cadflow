// Names that belong to Onshape's page (PRD S1). Only packages/toolkit may say them. The patterns
// catch Onshape's prefixed classes; the list holds the other internals the research notes name.
// When the toolkit relies on a new internal name, add it here.
const known = [
  'webpackChunkNewton',
  'btTs',
  'bt.model.main',
  'allSerializableMessagesObservable',
  'shortcutSequenceActionMap',
  'getOpenDocumentController',
  'getOpenDocumentModel',
  'getActiveViewer',
  'getCommandDispatcher',
  'TaskBeeperManagerGetSingleton',
  'assemblyTreeController',
  'FeatureSpecManager',
  'DocumentResource',
  'AssemblyService',
  'CompatibilityChecksService',
  'ConfigurationsService',
  'CustomKeyboardShortcutsService',
  'DelayedRegenerationService',
  'DocumentConnectionService',
  'DocumentHistoryService',
  'DocumentInsertableService',
  'DocumentService',
  'ElementService',
  'ElementToolbarService',
  'ExternalReferenceService',
  'KeyboardShortcutsService',
  'MessageBubbleService',
  'MiniToolbarService',
  'PartStudioService',
  'SelectionService',
  'StateService',
  'ThemeService',
  'UserSettingsService',
  'VersionsAndHistoryService',
];

const escape = (name: string) => name.replaceAll('.', '\\.');
const pattern = new RegExp(`(?<![\\w$])(G?BT[A-Z][A-Za-z0-9]+|${known.map(escape).join('|')})(?![\\w$])`);

export function onshapeNameIn(text: string): string | null {
  return pattern.exec(text)?.[1] ?? null;
}
