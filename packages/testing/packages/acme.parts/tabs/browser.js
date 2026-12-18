// The parts browser: the parts list the host reads, in a tab of the package's own.
// The folder by its name; the whole path shows on hover.
async function showFolder() {
  const folder = await cadflow.settings.read('acme.parts.folder');
  const name = folder ? folder.split(/[\\/]/).findLast(Boolean) : '';
  const where = document.querySelector('#folder');
  where.textContent = folder ? `From ${name}` : 'No parts folder is chosen. Choose one on the Settings screen.';
  if (folder) where.title = folder;
  cadflow.log(`acme.parts browser: read the folder setting: ${name || 'none'}`);
}

async function show() {
  try {
    const parts = await cadflow.functions.call('acme.parts.list', {});
    const rows = parts.map(({ name, count }) => {
      const row = document.createElement('tr');
      for (const [text, wide] of [
        [name, false],
        [String(count), true],
      ]) {
        const cell = document.createElement('td');
        cell.textContent = text;
        if (wide) cell.className = 'count';
        row.append(cell);
      }
      return row;
    });
    document.querySelector('#parts').replaceChildren(...rows);
    document.querySelector('#total').textContent = String(parts.reduce((sum, part) => sum + part.count, 0));
    document.querySelector('table').hidden = false;
    document.title = `Parts browser (${parts.length} parts)`;
    // Once it is drawn, so a picture taken after the line shows the list.
    requestAnimationFrame(() => requestAnimationFrame(() => cadflow.log(`acme.parts browser: showed ${parts.length} parts`)));
  } catch (error) {
    const problem = document.querySelector('#problem');
    problem.textContent = error.message;
    problem.hidden = false;
    document.title = `Parts browser (${error.code})`;
    cadflow.log(`acme.parts browser: failed with ${error.code}`);
  }
}

// The tab has no network of its own: this is refused, and says so in the log.
async function tryTheNetwork() {
  try {
    await fetch('https://example.com/');
    cadflow.log('acme.parts browser: the network answered');
  } catch {
    cadflow.log('acme.parts browser: the network was refused');
  }
}

// The synchronous get is for page code and host code: in a tab it refuses, and says so in the log.
function tryGet() {
  try {
    cadflow.settings.get('acme.parts.folder');
    cadflow.log('acme.parts browser: settings.get answered');
  } catch (error) {
    cadflow.log(`acme.parts browser: settings.get refused with ${error.code}: ${error.message}`);
  }
}

void showFolder();
tryGet();
void show();
void tryTheNetwork();
// The page's own inline script would leave a mark if it ran: the tab refuses scripts written in the page.
cadflow.log(`acme.parts browser: the inline script ${document.documentElement.dataset.inline ? 'ran' : 'did not run'}`);
