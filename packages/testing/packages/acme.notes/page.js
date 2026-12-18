// Acme notes: a note on the tab in a floating panel, a button that copies the tab's details, and
// review marks, amber for a question and lilac for a change to make.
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

// Both kinds of mark in one call, since each call replaces the package's whole highlight.
cadflow.commands.handle('acme.notes.mark', async ({ question = [], change = [] } = {}) => {
  await cadflow.view.highlight([
    { items: question, color: '#e6a23c' },
    { items: change, color: '#9b6fe6' },
  ]);
  return { question: question.length, change: change.length };
});
