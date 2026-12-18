// Acme catalog's page code. It asks its host for a part's picture and shows it in a panel,
// answering once the picture has drawn, or failed to.
const { React } = cadflow.screen;
const h = React.createElement;

// The part on show, and how to answer once its picture has drawn or failed to.
let shown = null;
const panel = cadflow.screen.panel(
  'acme.catalog.panel',
  () =>
    shown &&
    h(
      'div',
      { className: 'flex flex-col gap-2' },
      h('img', {
        src: `data:image/png;base64,${shown.picture}`,
        alt: shown.name,
        style: { width: 96, height: 96, imageRendering: 'pixelated' },
        onLoad: (event) => shown.done({ shown: true, width: event.currentTarget.naturalWidth }),
        onError: () => shown.done({ shown: false }),
      }),
      h('p', null, shown.name),
    ),
);
cadflow.commands.handle('acme.catalog.show', async ({ url, name }) => {
  const picture = await cadflow.functions.call('acme.catalog.picture', { url });
  return new Promise((done) => {
    shown = { picture, name, done };
    if (panel.shown) panel.render();
    else panel.show();
  });
});
