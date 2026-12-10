// Acme parts' host code. It runs in Acme's host, a process of its own, with only what the
// manifest asks for: its data folder, the folder you choose, example.com and whoami.

async function parts() {
  const folder = cadflow.settings.get('acme.parts.folder');
  if (!folder) throw Object.assign(new Error('Choose a parts folder in Settings first.'), { code: 'no-folder' });
  let text;
  try {
    text = await cadflow.files.read(`${folder}/parts.csv`);
  } catch (error) {
    if (error.code === 'file-not-found') throw Object.assign(new Error(`There is no parts.csv in ${folder}.`), { code: 'no-list' });
    throw error;
  }
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => {
      const [name, count] = line.split(',');
      return { name: name.trim(), count: Number.parseInt(count, 10) || 0 };
    });
}

cadflow.functions.handle('acme.parts.list', parts);

cadflow.commands.handle('acme.parts.count', async () => {
  const list = await parts();
  const total = list.reduce((sum, part) => sum + part.count, 0);
  // Kept in its own data folder, which stays when the package updates.
  await cadflow.files.write('last-count.json', JSON.stringify({ total, at: new Date().toISOString() }));
  cadflow.notify(`The parts list has ${list.length} parts, ${total} in all.`);
  return { parts: list.length, total };
});

// What happens when the host reaches for something, granted or not.
cadflow.functions.handle('acme.parts.reach', async (args) => {
  try {
    if (args.file) return { ok: true, text: (await cadflow.files.read(args.file)).slice(0, 80) };
    if (args.url) return { ok: true, status: (await cadflow.net.fetch(args.url)).status };
    if (args.program) return { ok: true, output: (await cadflow.programs.run(args.program, [])).stdout.trim() };
    return { ok: false };
  } catch (error) {
    return { ok: false, code: error.code, message: error.message };
  }
});
