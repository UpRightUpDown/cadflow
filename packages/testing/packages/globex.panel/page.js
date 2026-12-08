// Globex panel, an example package whose component throws when asked to.
const { React, ui } = cadflow.screen;
const h = React.createElement;

let broken = false;
const redraws = new Set();

function Panel() {
  const [, redraw] = React.useState(0);
  React.useEffect(() => {
    const again = () => redraw((n) => n + 1);
    redraws.add(again);
    return () => redraws.delete(again);
  }, []);
  if (broken) throw new Error('The Globex panel broke on purpose');
  return h('div', { className: 'flex flex-col gap-2' }, h('p', null, 'Globex is watching.'), h(ui.Button, { variant: 'outline', onClick: () => breakIt() }, 'Break this panel'));
}

function breakIt() {
  broken = true;
  for (const again of redraws) again();
  return { broken: true };
}

let panel = null;
cadflow.commands.handle('globex.panel.show', () => {
  panel ??= cadflow.screen.show({ place: 'float', title: 'Globex', corner: 'bottom-left', onClose: () => (panel = null) }, h(Panel));
  return { shown: true };
});
cadflow.commands.handle('globex.panel.break', breakIt);
cadflow.commands.handle('globex.panel.ping', () => ({ running: true }));
cadflow.screen.toolbar([{ command: 'globex.panel.show', icon: 'panel-bottom' }]);
