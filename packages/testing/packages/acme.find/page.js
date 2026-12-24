// Acme find, an example package that is typed into. Its box takes the cursor as the panel opens, so
// the person types at once; the arrow keys move through the matches and Enter chooses one. A list
// beside the box keeps to one kind of feature.
const { React, ui } = cadflow.screen;
const h = React.createElement;

// What the person chose last, for a check to read. A real package would act on it.
globalThis.chosen = null;
function choose(feature) {
  globalThis.chosen = feature.name;
  cadflow.notify(`Chose ${feature.name}.`);
  panel.close();
}

function Find() {
  const [text, setText] = React.useState('');
  const [features, setFeatures] = React.useState([]);
  const [at, setAt] = React.useState(0);
  const [kind, setKind] = React.useState('');
  React.useEffect(() => {
    cadflow.partStudio.features().then(setFeatures, () => setFeatures([]));
  }, []);
  const matches = features.filter((feature) => (!kind || feature.type === kind) && feature.name.toLowerCase().includes(text.toLowerCase()));
  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (matches.length) setAt((at + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
    } else if (event.key === 'Enter' && matches[at]) {
      event.preventDefault();
      choose(matches[at]);
    } else if (event.key === 'Escape') {
      panel.close();
    }
  };
  return h(
    'div',
    { className: 'flex flex-col gap-2' },
    h(ui.Input, {
      'aria-label': 'Feature name',
      placeholder: 'Type part of a name',
      value: text,
      autoFocus: true,
      onKeyDown,
      onChange: (event) => (setText(event.target.value), setAt(0)),
    }),
    h(
      ui.NativeSelect,
      { 'aria-label': 'Kind of feature', value: kind, onChange: (event) => (setKind(event.target.value), setAt(0)) },
      h('option', { value: '' }, 'Any kind'),
      h('option', { value: 'newSketch' }, 'Sketches'),
      h('option', { value: 'extrude' }, 'Extrudes'),
    ),
    matches.length === 0
      ? h('p', { className: 'text-muted-foreground', role: 'status' }, 'No feature matches that.')
      : h(
          'div',
          { className: 'flex flex-col gap-1', 'aria-label': 'Matching features' },
          // The match Enter would choose is drawn as the main button, so the highlight needs no styles of its own.
          matches.map((feature, index) =>
            h(ui.Button, { key: feature.id, variant: index === at ? 'default' : 'ghost', size: 'sm', onClick: () => choose(feature) }, feature.name),
          ),
        ),
  );
}

const panel = cadflow.screen.panel('acme.find.panel', () => h(Find));
