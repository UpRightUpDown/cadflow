// Acme notes: a note on the tab in a floating panel, a button that copies the tab's details, a note
// on a point of the model, written in a box beside it, and review marks, amber for a question and lilac for a change to make.
const { React, ui } = cadflow.screen;
const h = React.createElement;

let note = '';

// The tab's details and the note, for a bug report: from the panel's button, or the command.
async function copyDetails() {
  const info = await cadflow.document.info();
  await cadflow.clipboard.writeText(
    [`${info.elementName}, ${info.place}`, `document ${info.documentId}`, `workspace ${info.workspaceId}`, `tab ${info.elementId}`, '', note].join('\n'),
  );
  return { copied: true };
}
cadflow.commands.handle('acme.notes.copy', copyDetails);

function Notes() {
  const [text, setText] = React.useState(note);
  // null, 'copied', or what went wrong.
  const [copied, setCopied] = React.useState(null);
  const copy = async () => {
    try {
      await copyDetails();
      setCopied('copied');
    } catch (error) {
      setCopied(`Could not copy: ${error.message}`);
    }
  };
  const change = (event) => {
    note = event.target.value;
    setText(note);
    setCopied(null);
  };
  return h(
    'div',
    { className: 'flex flex-col gap-2' },
    h(ui.Textarea, { value: text, onChange: change, placeholder: 'A note on this tab', 'aria-label': 'Note' }),
    h(
      'div',
      { className: 'flex items-center justify-end gap-2' },
      copied && copied !== 'copied' ? h('p', { role: 'alert', className: 'm-0 min-w-0 flex-1 text-xs text-destructive' }, copied) : null,
      h(ui.Button, { variant: 'outline', size: 'sm', onClick: copy }, copied === 'copied' ? 'Copied' : 'Copy details'),
    ),
  );
}

cadflow.screen.panel('acme.notes.panel', () => h(Notes));

// What the person typed and has not kept, for the next box.
let draft = '';
let box = null;

const Kept = ({ text }) => h('div', { className: 'flex flex-col' }, ...text.split('\n').map((line, n) => h('span', { key: n }, line)));

function NoteBox({ keep }) {
  const [text, setText] = React.useState(draft);
  return h(ui.Textarea, {
    value: text,
    autoFocus: true,
    placeholder: 'A note here. Enter keeps it.',
    'aria-label': 'Note',
    onChange: (event) => setText((draft = event.target.value)),
    onKeyDown: (event) => {
      if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
      event.preventDefault();
      if (text.trim()) keep(text.trim());
    },
  });
}

// Opens the box beside the selection, or by the pointer with nothing selected. Enter pins the note there, Shift+Enter starts a new line, and Esc closes the box and keeps the words.
cadflow.commands.handle('acme.notes.here', async () => {
  const items = await cadflow.selection.items();
  const [first] = items;
  const at = first?.from ?? first?.center ?? first?.point ?? (await cadflow.selection.pointer()).at;
  box?.close();
  const keep = (text) => {
    box.close();
    if (!at) return cadflow.notify('The note has no place yet, so its words are kept. Point at the model, then press the key again.');
    draft = '';
    cadflow.screen.show({ place: 'point', at }, h(Kept, { text }));
  };
  box = cadflow.screen.show({ place: 'beside', at: items, label: 'Note' }, h(NoteBox, { keep }));
});

// Both kinds of mark in one call, since each call replaces the package's whole highlight.
cadflow.commands.handle('acme.notes.mark', async ({ question = [], change = [] } = {}) => {
  await cadflow.view.highlight([
    { items: question, color: '#e6a23c' },
    { items: change, color: '#9b6fe6' },
  ]);
  return { question: question.length, change: change.length };
});
