// Acme import's host code. It reaches no file of its own: only one you pick in its dialog.

let opened = null;

cadflow.commands.handle('acme.import.open', async () => {
  opened = await cadflow.files.pick({ title: 'Choose a parts list', filters: [{ name: 'Parts lists', extensions: ['csv'] }] });
  if (!opened) return { picked: false };
  const text = await cadflow.files.read(opened);
  cadflow.notify(`${opened.name} starts with ${text.split(/\r?\n/)[0]}.`);
  return { picked: true, name: opened.name, lines: text.split(/\r?\n/).filter(Boolean).length };
});

cadflow.commands.handle('acme.import.save', async () => {
  if (!opened) throw Object.assign(new Error('Open a parts list first.'), { code: 'nothing-open' });
  const text = await cadflow.files.read(opened);
  const copy = await cadflow.files.pick({ save: true, title: 'Save a copy' });
  if (!copy) return { saved: false };
  await cadflow.files.write(copy, text.toUpperCase());
  return { saved: true, name: copy.name, text: await cadflow.files.read(copy) };
});

// What the host may not do: read a file it was not given, or change the one you opened.
cadflow.functions.handle('acme.import.reach', async (args) => {
  const tried = async (work) => {
    try {
      await work();
      return { ok: true };
    } catch (error) {
      return { ok: false, code: error.code, message: error.message };
    }
  };
  return {
    byPath: await tried(() => cadflow.files.read(args.path)),
    changeOpened: await tried(() => cadflow.files.write(opened, 'changed')),
  };
});

cadflow.commands.handle('acme.import.count', () => {
  let stopped = false;
  const note = cadflow.screen.progress('Counting', { onCancel: () => (stopped = true) });
  return new Promise((resolve) => {
    let n = 0;
    const tick = setInterval(() => {
      if (stopped) {
        clearInterval(tick);
        return resolve({ cancelled: true, at: n });
      }
      n += 1;
      note.update(`Counting ${n} of 20`, n / 20);
      cadflow.log(`Counted ${n} of 20`);
      if (n === 20) {
        clearInterval(tick);
        note.end();
        resolve({ cancelled: false, at: n });
      }
    }, 400);
  });
});
