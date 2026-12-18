// Acme measure, an example package with an interface. It runs in each Onshape document tab while
// it is on, and builds its screens from cadflow's components with plain React calls.
const { React, ui, Icon } = cadflow.screen;
const h = React.createElement;

const names = { plane: 'Flat face', cylinder: 'Cylindrical face', cone: 'Conical face', sphere: 'Spherical face', torus: 'Toroidal face', other: 'Face' };
const nameOf = (face) => names[face.surface] ?? 'Face';
const across = (face) => (face.radius === undefined ? '' : `${(face.radius * 2).toFixed(1)} mm across`);

// The faces picked so far, each with the label pinned where it was clicked, and the screens that show them.
const picked = [];
const watchers = new Set();
function changed() {
  for (const redraw of watchers) redraw();
  const count = `${picked.length} ${picked.length === 1 ? 'face' : 'faces'}`;
  cadflow.screen.topRow({ text: count, icon: 'ruler', command: 'acme.measure.panel.show', title: 'Show Measure' });
}
function usePicked() {
  const [, redraw] = React.useState(0);
  React.useEffect(() => {
    const watcher = () => redraw((n) => n + 1);
    watchers.add(watcher);
    return () => watchers.delete(watcher);
  }, []);
  return picked;
}

// What each new label says before its number, which the person can change in the panel.
let prefix = 'Face';

function Panel() {
  const faces = usePicked();
  const [text, setText] = React.useState(prefix);
  return h(
    'div',
    { className: 'flex flex-col gap-3' },
    h(ui.Input, { 'aria-label': 'Label text', value: text, onChange: (event) => setText((prefix = event.target.value)) }),
    h(
      'div',
      { className: 'flex gap-2' },
      h(ui.Button, { onClick: () => void pick() }, h(Icon, { name: 'mouse-pointer-click' }), 'Pick a face'),
      h(ui.Button, { variant: 'outline', disabled: faces.length === 0, onClick: () => void clear() }, 'Clear labels'),
    ),
    faces.length === 0
      ? h('p', { className: 'text-muted-foreground' }, 'The faces you pick show here, each labeled in the model where you clicked it.')
      : h(
          'div',
          { className: 'flex flex-col gap-1' },
          faces.map((face, index) =>
            h(
              'div',
              { key: index, className: 'flex justify-between gap-2' },
              h('span', null, `${index + 1}. ${nameOf(face)}`),
              h('span', { className: 'text-muted-foreground tabular-nums' }, across(face)),
            ),
          ),
        ),
  );
}

// Its show and close commands come from the manifest; closing it by either way logs once. A run
// sets globalThis.failClose to see an onClose that throws logged as an error.
cadflow.screen.panel('acme.measure.panel', () => h(Panel), {
  onClose: () => {
    cadflow.log('The measure panel closed.');
    if (globalThis.failClose) throw new Error(globalThis.failClose);
  },
});

async function pick() {
  const face = await cadflow.screen.pick({ kind: 'face', prompt: 'Pick a face to measure' });
  if (face === null) return { canceled: true };
  const label = face.at ? cadflow.screen.show({ place: 'point', at: face.at }, `${prefix} ${picked.length + 1}: ${nameOf(face)}`) : null;
  picked.push({ ...face, label });
  changed();
  return { surface: face.surface, at: face.at };
}

async function clear() {
  if (picked.length === 0) return { cleared: 0 };
  const labels = picked.length === 1 ? 'the label' : `the ${picked.length} labels`;
  const choice = await cadflow.screen.ask(`Clear ${labels} in the model?`, ['Clear labels', 'Keep them']);
  if (choice !== 'Clear labels') return { cleared: 0 };
  const cleared = picked.splice(0);
  for (const face of cleared) face.label?.close();
  changed();
  return { cleared: cleared.length };
}

// A long task with a progress note: the person can cancel it part way.
async function survey() {
  const features = await cadflow.partStudio.features();
  if (features.length === 0) {
    cadflow.notify('This Part Studio has no features to survey.');
    return { surveyed: 0 };
  }
  let canceled = false;
  const note = cadflow.screen.progress(`Surveying ${features.length} features`, { onCancel: () => (canceled = true) });
  let surveyed = 0;
  for (const feature of features) {
    if (canceled) break;
    note.update(`Surveying ${feature.name}`, surveyed / features.length);
    await new Promise((resolve) => setTimeout(resolve, 700));
    surveyed += 1;
  }
  note.end();
  return { surveyed, canceled };
}

// Takes the keyboard and pointer over the view until Esc, and shows what reached it.
// Closing its panel gives the keyboard and pointer back too.
let seen = [];
let release = null;
const keys = cadflow.screen.panel(
  'acme.measure.keyboard',
  () =>
    h(
      'div',
      { className: 'flex flex-col gap-2' },
      h(
        'p',
        { className: 'text-muted-foreground' },
        release ? 'Keys and clicks over the model come here until you press Esc.' : 'The keys and clicks seen last.',
      ),
      h('p', { className: 'font-mono' }, seen.length === 0 ? 'Nothing yet' : seen.slice(-8).join(' ')),
    ),
  {
    onClose: () => {
      release?.();
      release = null;
    },
  },
);
function showKeys() {
  if (release) return { holding: true };
  seen = [];
  release = cadflow.screen.takeInput({
    key: (event) => {
      seen.push(event.key);
      keys.render();
    },
    pointer: (event) => {
      if (event.type !== 'click') return;
      seen.push('click');
      keys.render();
    },
    end: () => {
      release = null;
      keys.close();
      cadflow.log(`Keys seen before Esc: ${seen.join(' ')}`);
    },
  });
  keys.show();
  // It may have been open already, with the text for no hold: draw it again.
  keys.render();
  return { holding: true };
}

cadflow.commands.handle('acme.measure.pick', pick);
cadflow.commands.handle('acme.measure.clear', clear);
cadflow.commands.handle('acme.measure.survey', survey);
cadflow.commands.handle('acme.measure.keys', showKeys);

cadflow.screen.toolbar([
  { command: 'acme.measure.pick', icon: 'ruler' },
  { command: 'acme.measure.panel.show', icon: 'panel-right' },
]);
cadflow.screen.menu([{ command: 'acme.measure.pick' }]);
changed();
