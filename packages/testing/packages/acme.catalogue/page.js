// Acme catalogue's page code. It asks its host for a part's picture and shows it in a panel,
// answering once the picture has drawn, or failed to.
const { React } = cadflow.screen;
const h = React.createElement;

let panel = null;
cadflow.commands.handle('acme.catalogue.show', async ({ url, name }) => {
  const picture = await cadflow.functions.call('acme.catalogue.picture', { url });
  panel?.close();
  return new Promise((done) => {
    const image = h('img', {
      src: `data:image/png;base64,${picture}`,
      alt: name,
      style: { width: 96, height: 96, imageRendering: 'pixelated' },
      onLoad: (event) => done({ shown: true, width: event.currentTarget.naturalWidth }),
      onError: () => done({ shown: false }),
    });
    panel = cadflow.screen.show({ place: 'float', title: 'Acme catalogue', corner: 'bottom-left', onClose: () => (panel = null) }, h('div', { className: 'flex flex-col gap-2' }, image, h('p', null, name)));
  });
});
