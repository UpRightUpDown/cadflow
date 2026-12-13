// Acme notes: a note on the tab in a floating panel, a button that copies the tab's details, and
// review marks, amber for a question and lilac for a change to make.
const { React, ui } = cadflow.screen;
const h = React.createElement;

let note = '';

function Notes() {
  const [text, setText] = React.useState(note);
  const [copied, setCopied] = React.useState(false);
  const copy = async () => {
    const info = await cadflow.document.info();
    await cadflow.clipboard.writeText([`${info.elementName}, ${info.place}`, `document ${info.documentId}`, `workspace ${info.workspaceId}`, `tab ${info.elementId}`, '', text].join('\n'));
    setCopied(true);
  };
  const change = (event) => {
    note = event.target.value;
    setText(note);
    setCopied(false);
  };
  return h(
    'div',
    { className: 'flex flex-col gap-2' },
    h(ui.Textarea, { value: text, onChange: change, placeholder: 'A note on this tab', 'aria-label': 'Note' }),
    h('div', { className: 'flex items-center justify-end' }, h(ui.Button, { variant: 'outline', size: 'sm', onClick: copy }, copied ? 'Copied' : 'Copy details')),
  );
}

let panel = null;
cadflow.commands.handle('acme.notes.show', () => {
  panel ??= cadflow.screen.show({ place: 'float', title: 'Notes', corner: 'bottom-right', onClose: () => (panel = null) }, h(Notes));
  return { shown: true };
});

// Each colour is a highlight of its own, so the two kinds of mark show together.
cadflow.commands.handle('acme.notes.mark', async ({ question = [], change = [] } = {}) => {
  await cadflow.view.highlight(question, { color: '#e6a23c' });
  await cadflow.view.highlight(change, { color: '#9b6fe6' });
  return { question: question.length, change: change.length };
});
