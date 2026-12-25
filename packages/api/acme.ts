/**
 * The made-up package acme, as every example in the docs uses it. The docs show it as the whole
 * manifest and check their examples against its types, and the api-examples scenario runs them in it.
 */
export const acmeManifest = {
  $schema: './manifest.schema.json',
  id: 'acme',
  name: 'Acme',
  version: '1.0.0',
  developer: 'Acme',
  description: 'Counts the features in a Part Studio, turns the model to a chosen view, and reads a parts list.',
  page: 'page.js',
  host: 'host.js',
  asks: { browser: ['example.com'], data: true, network: ['example.com'], programs: ['git'] },
  commands: [
    { id: 'acme.count', title: 'Count the features', places: ['partStudio'], keys: ['Alt+Shift+C'] },
    { id: 'acme.turn', title: 'Turn to the chosen view', places: ['partStudio', 'assembly'], keys: ['Alt+Shift+V'] },
    { id: 'acme.tally', title: 'Tally the parts list', places: ['app'] },
    { id: 'acme.round', title: 'Round the selected edges', places: ['partStudio'] },
  ],
  panels: [
    { id: 'acme.panel', title: 'Acme', place: 'side' },
    { id: 'acme.bolt', title: 'Bolt', place: 'side' },
  ],
  settings: [
    {
      id: 'acme.view',
      title: 'View to turn to',
      description: 'The standard view that Turn to the chosen view shows.',
      type: 'choice',
      options: [
        { value: 'isometric', label: 'Isometric' },
        { value: 'top', label: 'Top' },
        { value: 'front', label: 'Front' },
        { value: 'right', label: 'Right' },
      ],
      default: 'isometric',
    },
    { id: 'acme.announce', title: 'Say what was counted', type: 'boolean', default: true },
    { id: 'acme.prefix', title: 'Notice prefix', description: 'Put before each notice.', type: 'text', default: 'Acme' },
    { id: 'acme.folder', title: 'Parts folder', description: 'The folder that holds parts.csv.', type: 'folder' },
    { id: 'acme.token', title: 'Acme token', description: "Your token for Acme's site.", type: 'secret' },
  ],
  functions: [
    {
      id: 'acme.features',
      description: 'Answers how many features the Part Studio on screen has.',
      args: { type: 'object', properties: { failing: { type: 'boolean', description: 'Count only the features that failed' } } },
      result: { type: 'object', properties: { features: { type: 'integer' } }, required: ['features'] },
      errors: { 'wrong-place': 'The tab on screen is not a Part Studio.' },
    },
    {
      id: 'acme.parts',
      description: 'Answers the lines of parts.csv, in the parts folder.',
      host: true,
      result: { type: 'array', items: { type: 'string' } },
      errors: { 'no-folder': 'No parts folder is chosen.' },
    },
    { id: 'acme.picture', description: "Answers a bolt's picture from example.com, as base64.", host: true, result: { type: 'string' } },
  ],
  events: [
    {
      id: 'acme.turning',
      kind: 'before',
      description: 'Acme is about to turn the view. Pass on another view, or stop the turn.',
      data: { type: 'object', properties: { view: { type: 'string' } }, required: ['view'] },
    },
    {
      id: 'acme.turned',
      kind: 'after',
      description: 'Acme turned the view.',
      data: { type: 'object', properties: { view: { type: 'string' } }, required: ['view'] },
    },
  ],
  proposes: ['fillet'],
};
