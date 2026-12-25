import { execFile } from 'node:child_process';
import { existsSync, globSync, mkdirSync, readFileSync, watch, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { eventsRead, outsideEventName, packageEventName, type OutsideEvent } from '@cadflow/contracts/events';
import {
  appQuit,
  docsRead,
  logsRead,
  tabsClose,
  tabsList,
  tabsMove,
  tabsNavigate,
  tabsOpen,
  tabsReopen,
  tabsScreenshot,
  tabsSwitch,
  type LogLine,
  type Tab,
} from '@cadflow/contracts/operations';
import { type PackageInfo } from '@cadflow/contracts/package';
import { packagesLog, type PackageLogEntry } from '@cadflow/contracts/package-dev';
import { packagesDev, packagesInstall } from '@cadflow/contracts/package-install';
import { windowScreenshot } from '@cadflow/contracts/shell';
import type { Finding } from '@cadflow/featurescript/report';
import { samePath, userFolder as defaultUserFolder } from '@cadflow/runtime/user-folder';
import { BuildError, buildPackage, createProject, isSourceProject, notSource, packProblem, sourceState, type Built } from './build.ts';
import { askToPair, connectIfRunning, ControlClient, ControlError } from './client.ts';
import { readControlFile } from './control-file.ts';
import { applyMerge, copySource, CopyError, reviewMerge, type CopyAnswer, type MergeAnswer, type MergeReview } from './copy.ts';
import { printable } from './three-way.ts';
import { launch, profileFor } from './launch.ts';
import { pack, PackError } from './pack.ts';

interface Output {
  out: (text: string) => void;
  err: (text: string) => void;
}

const usage = `Usage: cadflow <command> [--user-folder <dir>] [--json]

  launch [--url <url>] [--profile <dir>]  Start cadflow and wait until it answers. Run from
         [--show] [--background]         source, it works off screen unless --show is given.
                                         --background starts any cadflow off screen until you
                                         open it, and closes it once no program uses it
  tabs list                               List the open tabs
  tabs open <url> [--background]          Open a page in a new tab. --background
                                          leaves the tab on screen as it is
  tabs switch <id>                        Show a tab
  tabs close <id>                         Close a tab
  tabs navigate <to> [--tab <id>]         Go to an address, or search for words, in the tab on
                                          screen or the one named
  tabs move <id> <index>                  Move a tab to a place in the tab list, from 0
  tabs reopen                             Open the tab closed last again
  screenshot --out <file> [--tab <id>]    Take a picture of a tab,
  screenshot --out <file> --window        or of the whole window
  logs [--follow] [--grep <text>]         Read cadflow's log
  events [--follow] [--name <a,b>]        Read what happened: tabs, commands, documents,
                                          packages, settings, the model and the selection,
                                          and packages' own events.
                                          --name keeps only the events named
  quit                                    Close cadflow by its windows
  docs [file]                             Print the running cadflow's developer docs: llms.txt,
                                          or a file it names
  install <owner/repo | folder>           Get a package ready to install from its latest
                                          GitHub release, or from a folder (./ for a relative
                                          path). It waits for you on cadflow's Packages screen
  new <folder> [--id <id>]                Make a package written in TypeScript, with a command
                                          that needs no document. The id is the folder's name
                                          unless --id names another
  build <folder> [--watch]                Check and build a package written in TypeScript into
                                          its dist folder. It runs the project's code: build only
                                          your own. --watch builds again each time you save
  dev <folder> [--follow]                 Load a package from your working folder where it is and
                                          turn it on. Each build restarts it in every tab. A
                                          package written in TypeScript is built first, which
                                          runs the project's code: build only your own.
                                          --follow prints the package's log as it runs, and
                                          builds a TypeScript package again each time you save
  pack <folder> [--out <dir>]             Write a package's release: its archive and the
                                          cadflow-package.json to attach to a GitHub release.
                                          For one written in TypeScript, what it last built
  copy <source> <to> --id <id>            Copy a package's TypeScript source into a package of your own,
       [--name <name>]                   with a new id. Nothing in it runs, and the original stays as it is
  merge <copy> [--from <source>]          Show what the original changed since you copied it, beside
                                          your own changes. It changes nothing
  merge <copy> --apply <review>           Take the changes that review showed, keeping yours. A file you
        [--resolved <file>]...           both changed in the same lines stays yours until named resolved
  featurescript check <file>...           Find mistakes in FeatureScript files. An error fails it,
                                          and a warning does not. cadflow need not be running
  featurescript mockup <file>             Write the dialog of a file's feature as a page to open in
         --out <file.html>                a browser. --name says which feature, by its constant or
         [--name <feature>]               its Feature Type Name, when the file has several
  call <operation> [<json arguments>]     Run any operation by name
  mcp [--name <name>] [--profile <dir>]   Give an AI agent tools for CAD over MCP, on its standard
                                          input and output. The agent's own settings run this. It
                                          asks to pair the first time, under its own name or the
                                          one given. When cadflow is closed, it starts it off
                                          screen
  pair <name> [--access read|act|full]    Ask cadflow to pair a program, and print its own token
                                          once you approve it on the Programs screen. Read
                                          access is the default

--user-folder picks which cadflow to talk to (default ~/.cadflow). --json prints answers as JSON.
With CADFLOW_TOKEN set to a paired program's token, commands run as that program, at its access.
`;

class UsageError extends Error {}

const options = {
  'user-folder': { type: 'string' },
  json: { type: 'boolean', default: false },
  url: { type: 'string' },
  profile: { type: 'string' },
  out: { type: 'string' },
  tab: { type: 'string' },
  window: { type: 'boolean', default: false },
  show: { type: 'boolean', default: false },
  background: { type: 'boolean', default: false },
  follow: { type: 'boolean', default: false },
  grep: { type: 'string' },
  name: { type: 'string' },
  access: { type: 'string' },
  id: { type: 'string' },
  watch: { type: 'boolean', default: false },
  from: { type: 'string' },
  apply: { type: 'string' },
  resolved: { type: 'string', multiple: true },
  help: { type: 'boolean', short: 'h', default: false },
} as const;

function tabLine(tab: Tab): string {
  return `${tab.active ? '*' : ' '} ${tab.id}\t${tab.title || '(no title)'}\t${tab.url}\n`;
}

function logLine(line: LogLine): string {
  return `${line.time} ${line.level} ${line.source}: ${line.message}\n`;
}

function eventLine(event: OutsideEvent): string {
  const data = Object.keys(event.data).length > 0 ? ` ${JSON.stringify(event.data)}` : '';
  return `${event.time} ${event.name}${event.tab === undefined ? '' : ` tab ${event.tab}`}${data}\n`;
}

function eventNames(text: string | undefined) {
  if (text === undefined) return undefined;
  return text.split(',').map((name) => {
    const parsed = outsideEventName.or(packageEventName).safeParse(name.trim());
    if (!parsed.success)
      throw new UsageError(
        `"${name}" is not an event. The events are ${outsideEventName.options.join(', ')}, and a package's by its id, such as acme.views.turned.`,
      );
    return parsed.data;
  });
}

// What a person reads before agreeing to install a package.
function review(item: PackageInfo): string {
  const from =
    item.source.type === 'github' ? `, from ${item.source.repo} ${item.source.tag}` : item.source.type === 'folder' ? `, from ${item.source.path}` : '';
  const adds = [
    ...item.commands.map((c) => `${c.title}${c.keys[0] ? ` (${c.keys[0]})` : ''}`),
    ...(item.settings.length > 0 ? [item.settings.length === 1 ? '1 setting' : `${item.settings.length} settings`] : []),
  ];
  return [
    `${item.name} ${item.version} by ${item.developer}${from}`,
    ...(item.description ? [item.description] : []),
    `Adds: ${adds.join(', ') || 'nothing you can see'}`,
    `Asks for: ${item.reaches.join(' ') || 'nothing: it does not run in your tabs'}`,
    `It waits for you on cadflow's Packages screen. To install it and turn it on from here: cadflow call packages.agree '${JSON.stringify({ id: item.id, review: item.review })}'`,
    '',
  ].join('\n');
}

// One entry of a package's log, as dev --follow prints it.
function entryLine(entry: PackageLogEntry): string {
  const ms = entry.ms === undefined ? '' : ` ${entry.ms} ms`;
  const failed = entry.error
    ? ` failed: ${entry.error.message}${entry.error.at ? ` at ${entry.error.at}` : ''}${entry.values === undefined ? '' : ` given ${JSON.stringify(entry.values)}`}`
    : '';
  return `${entry.time.slice(11, 23)} ${entry.kind} ${entry.name}${ms}${failed}\n`;
}

const indented = (items: string[]) => items.map((item) => `  ${item}`);

// What a developer reads after copying, before building anything.
function copied(answer: CopyAnswer): string {
  const { from, to } = answer;
  return [
    `Copied ${from.id} ${from.version} by ${from.developer} to ${to.folder}, as ${to.id} ("${to.name}").`,
    'It is not built, installed or on, and nothing in it ran. The original is as it was.',
    `${answer.files.length} files copied.${answer.skipped.length > 0 ? ' Left behind:' : ''}`,
    ...indented(answer.skipped.map((s) => `${s.path} (${s.why})`)),
    ...(answer.commands
      ? ["Its commands, as the original's last build has them, are now:", ...indented(answer.commands.map((c) => `${c.from} -> ${c.to}  ${c.title}`))]
      : []),
    `Asks for: ${answer.asks.join(' ') || 'nothing beyond its own code'}. It gets none of the original's settings, secrets or access.`,
    'Suggested keys are left out of a copy, so the original keeps its keys. Bind the copy on the Keys screen.',
    from.license ? `License: ${from.license}.` : 'License: none given. Copy only source you own or may change and share.',
    ...(answer.names.length > 0
      ? ['These lines still name the original, so they reach it, not the copy:', ...indented(answer.names.map((n) => `${n.file}:${n.line}  ${n.text}`))]
      : []),
    'Read the source before you build it. Building runs it, and npm install runs the scripts in its package.json:',
    `  cd "${to.folder}" && npm install && cadflow build . && cadflow dev .`,
    '',
  ].join('\n');
}

const kinds = {
  take: 'the original changed it; you did not',
  merge: 'you both changed it, in different places',
  same: 'you both changed it the same way',
  conflict: 'you both changed the same lines: it stays yours',
};

// Why a change is what it is, in the developer's words.
function kindOf(c: MergeReview['changes'][number]): string {
  if (c.kind !== 'conflict') return kinds[c.kind];
  if (c.why === 'case') return 'another file has this name in another case, which is one file on Windows and macOS: it stays as it is';
  if (c.why === 'in-the-way')
    return `the original ${c.original === 'added' ? 'added' : 'changed'} it, and something not part of your source is there: it stays as it is`;
  if (c.why === 'you-deleted') return 'you deleted it, and the original changed it: it stays deleted';
  if (c.original === 'deleted') return 'the original deleted it, and you changed it: it stays yours';
  if (c.theirs === null) return 'not text, so it cannot be shown or merged: it stays yours';
  return kinds.conflict;
}

// The original's change to a file as a diff, or what it did when a diff shows nothing.
function theirsOf(c: MergeReview['changes'][number]): string {
  if (c.original === 'deleted') return '(deleted)';
  if (c.theirs === null) return '(not text)';
  return c.theirs.trimEnd() || (c.original === 'added' ? '(new, empty)' : '(only its line endings changed)');
}

// A merge review: what the original changed, beside what the developer changed.
function mergeReview(shown: MergeReview, copy: string, from: string | undefined): string {
  const { version, asks } = shown;
  if (shown.changes.length === 0 && version.copied === version.now) return `${shown.from} has no changes since you copied it or last merged.\n`;
  const lines = [
    `Changes in the original at ${shown.from}${version.copied === version.now ? '' : `, ${version.copied} -> ${version.now}`}:`,
    ...(asks.added.length > 0 ? [`It asks for more: ${asks.added.join(' ')}`] : []),
    ...(asks.removed.length > 0 ? [`It asks for less: ${asks.removed.join(' ')}`] : []),
    ...(shown.changes.length === 0
      ? ['  Only its version changed. Your version stays yours.']
      : shown.changes.map((c) => `  ${c.kind.padEnd(8)} ${c.path}  ${kindOf(c)}`)),
    ...(shown.yoursOnly.length > 0 ? [`Only you changed these, so they stay as they are: ${shown.yoursOnly.join(', ')}`] : []),
  ];
  for (const c of shown.changes) {
    if (c.kind === 'same') continue;
    if (c.yours) lines.push('', `--- ${c.path}, your change`, c.yours.trimEnd());
    lines.push('', `--- ${c.path}, the original's change`, theirsOf(c));
  }
  lines.push(
    '',
    `Review ${shown.review}. To take these changes: cadflow merge "${copy}"${from === undefined ? '' : ` --from "${from}"`} --apply ${shown.review}`,
    '',
  );
  return lines.join('\n');
}

function merged(answer: MergeAnswer, copy: string): string {
  const changed = answer.conflicts.filter((path) => !answer.deleted.includes(path) && !answer.notText.includes(path));
  return [
    answer.taken.length === 0
      ? 'Took no files.'
      : `Took ${answer.taken.length === 1 ? '1 file' : `${answer.taken.length} files`}: ${answer.taken.join(', ')}.${answer.before ? ` As they were before: ${answer.before}` : ''}`,
    ...(answer.resolved.length > 0 ? [`Kept as yours, with the original's change counted as taken: ${answer.resolved.join(', ')}`] : []),
    ...(answer.version ? [`Recorded the original's version, ${answer.version}, in cadflow.copiedFrom.`] : []),
    ...(changed.length > 0
      ? [`Left as they are, in conflict: ${changed.join(', ')}. The review says why. The original's versions are in ${answer.incoming}.`]
      : []),
    ...(answer.deleted.length > 0 ? [`Kept as yours, though the original deleted them: ${answer.deleted.join(', ')}.`] : []),
    ...(answer.notText.length > 0
      ? [`Not taken, because they are not text: ${answer.notText.join(', ')}. The original's versions are in ${answer.incoming}.`]
      : []),
    ...(answer.conflicts.length > 0 ? ['Make each as you want it, then merge again with --resolved <file>.'] : []),
    `Read the result, then build it again to try it: cadflow build "${copy}"`,
    '',
  ].join('\n');
}

// Text quoted from a file, on one line, so a line break in it cannot start a line that looks like cadflow's.
const oneLine = (text: string) => printable(text).replaceAll('\n', String.raw`\n`);

// The place comes first, as compilers print it, so editors and agents can go to it.
const findingLine = (file: string, { line, column, level, rule, message }: Finding) => `${oneLine(`${file}:${line}:${column} ${level} ${rule}  ${message}`)}\n`;

const count = (many: number, what: string) => `${many} ${what}${many === 1 ? '' : 's'}`;

function fileProblem(what: string, error: unknown): Error {
  const { code = '', message } = error as NodeJS.ErrnoException;
  const plain: Record<string, string> = {
    ENOENT: 'there is no such file',
    EISDIR: 'it is a folder',
    EEXIST: 'a file is where its folder would go',
    ENOTDIR: 'a file is where its folder would go',
  };
  return new Error(`${what}: ${plain[code] ?? message}.`, { cause: error });
}

function readText(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    throw fileProblem(`Cannot read ${file}`, error);
  }
}

function writePage(file: string, page: string): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, page);
  } catch (error) {
    throw fileProblem(`Cannot write ${file}`, error);
  }
}

/** The files a name stands for: PowerShell and cmd hand on `*.fs` as it is, where other shells give the files. */
function filesNamed(name: string): string[] {
  const found = existsSync(name) ? [] : globSync(name).sort();
  return found.length > 0 ? found : [name];
}

function index(text: string | undefined): number {
  const value = Number(text);
  if (!text?.trim() || !Number.isInteger(value) || value < 0) throw new UsageError(`"${text ?? ''}" is not a place in the tab list: count from 0.`);
  return value;
}

function id(text: string | undefined): number {
  const value = Number(text);
  if (!Number.isInteger(value) || value < 1) throw new UsageError(`"${text ?? ''}" is not a tab id.`);
  return value;
}

// Builds a package written in TypeScript now and again each time a file of its own changes, one
// build at a time, and prints what each built or what stopped it. `first` tells whether the first
// build worked. It watches until `stop` is called, or until watching fails or the project goes away,
// when `failed` settles.
function rebuildOnSave(folder: string, io: Output, json: boolean): { first: Promise<boolean>; stop: () => void; failed: Promise<void> } {
  let timer: NodeJS.Timeout | undefined;
  let missing: NodeJS.Timeout | undefined;
  let building = Promise.resolve(true);
  let seen: string | undefined;
  const { promise: failed, resolve: ended } = Promise.withResolvers<void>();
  const say = (error: unknown, after: string) =>
    io.err(json ? `${JSON.stringify({ error: { code: 'failed', message: String(error) } })}\n` : `${String(error)}\n${after}\n`);
  const end = (error: unknown) => {
    stop();
    say(error, 'Stopped building on save.');
    ended();
  };
  // An error no build expects stops this build only: the next save builds again.
  const build = () =>
    (building = building
      .then(() => {
        // Windows tells of a file being read as a change, as a build reads it, so build only when a
        // file of the project's own differs from what the last build saw.
        const state = sourceState(folder);
        if (state === seen) return true;
        seen = state;
        return built(buildPackage(folder), io, json);
      })
      .catch((error: unknown) => {
        say(error, 'The build stopped. dist keeps the last build that worked.');
        return false;
      }));
  // Watching starts before the first build, so a save while it runs builds again after it.
  const watcher = watch(folder, { recursive: true }, (_event, name) => {
    // Windows tells of a deleted project folder as endless events, and of no error. An editor that
    // saves package.json by renaming a new copy into place leaves it missing for a moment, so look
    // again after a while that later events do not put off.
    const project = join(folder, 'package.json');
    if (!existsSync(project)) {
      clearTimeout(timer);
      missing ??= setTimeout(() => (existsSync(project) ? (missing = undefined) : end(`${folder} has no package.json any more.`)), 500);
      return;
    }
    if (name === null || notSource.test(name)) return;
    clearTimeout(timer);
    timer = setTimeout(() => void build(), 100);
  });
  const stop = () => {
    clearTimeout(timer);
    clearTimeout(missing);
    watcher.close();
  };
  watcher.on('error', end);
  return { first: build(), stop, failed };
}

// A build's outcome as the command line prints it. A failed build leaves the last good one in dist.
async function built(build: Promise<Built>, io: Output, json: boolean): Promise<boolean> {
  try {
    const { manifest, files, keysLeftOut } = await build;
    const leftOut =
      keysLeftOut.length > 0
        ? `Left out the suggested keys of ${keysLeftOut.join(', ')}: a copy suggests none, so it never takes its original's. Bind them on the Keys screen.\n`
        : '';
    io.out(
      json
        ? `${JSON.stringify({ manifest, files, keysLeftOut })}\n`
        : `Built ${manifest.id} ${manifest.version}: ${manifest.commands.map((c) => c.id).join(', ')}\n${leftOut}`,
    );
    return true;
  } catch (error) {
    if (!(error instanceof BuildError)) throw error;
    io.err(
      json
        ? `${JSON.stringify({ error: { code: 'invalid', message: error.message, problems: error.problems } })}\n`
        : `${printable(error.message)}\nThe build stopped. dist keeps the last build that worked.\n`,
    );
    return false;
  }
}

/**
 * Starts cadflow off screen unless it runs, through a `cadflow launch` of its own. That one ends once
 * cadflow answers, so cadflow is no child of the agent's: an agent that is ended with all it started
 * would otherwise take cadflow with it, and lose the person's session.
 */
async function startInBackground(folder: string, profile: string | undefined): Promise<void> {
  const running = await connectIfRunning(folder);
  if (running) return void running.client.close();
  const args = [process.argv[1]!, 'launch', '--background', '--user-folder', folder, ...(profile ? ['--profile', resolve(profile)] : [])];
  await promisify(execFile)(process.execPath, args, { windowsHide: true }).catch((error: { stderr?: string; message: string }) => {
    throw new Error(error.stderr?.trim() || error.message);
  });
}

/** Runs one command line and answers with the exit code: 0 done, 1 failed, 2 used wrongly. */
export async function main(argv: string[], io: Output, home = homedir()): Promise<number> {
  let json = false;
  let client: ControlClient | null = null;
  try {
    const { values, positionals } = parseArgs({ args: argv, options, allowPositionals: true });
    json = values.json;
    if (values.help || positionals.length === 0) {
      io.out(usage);
      return values.help ? 0 : 2;
    }
    const defaultFolder = defaultUserFolder({}, home);
    const named = values['user-folder'];
    const folder = defaultUserFolder(named ? { CADFLOW_USER_FOLDER: named } : process.env, home);
    // The escapes printable writes are JSON's own, so the answer reads the same.
    const print = (answer: unknown, text: string) => io.out(json ? `${printable(JSON.stringify(answer))}\n` : text);
    const connect = async () => {
      try {
        // A paired program's token, when given, stands in for the control file's.
        const token = process.env.CADFLOW_TOKEN;
        const file = readControlFile(folder);
        client = token && file ? await ControlClient.connectTo({ port: file.port, token }) : await ControlClient.connect(folder);
        return client;
      } catch (error) {
        if (error instanceof ControlError && error.code === 'not-running') {
          throw new ControlError('not-running', 0, `cadflow is not running on ${folder}. Start it with \`cadflow launch\`.`);
        }
        throw error;
      }
    };
    const [command, sub, arg] = positionals;

    if (command === 'launch') {
      if (values.show && values.background) throw new UsageError('Give --show or --background, one of them.');
      const profile = values.profile ? resolve(values.profile) : profileFor(folder, defaultFolder);
      const launched = await launch({ userFolder: folder, profile, detached: true, show: values.show, background: values.background });
      client = launched.client;
      const tab = values.url ? (await client.call(tabsOpen, { url: values.url })).tab : undefined;
      const already = launched.child === null;
      print(
        { userFolder: folder, port: launched.control.port, alreadyRunning: already, ...(tab ? { tab } : {}) },
        `cadflow ${already ? 'was already' : 'is'} running on ${folder}.\n${tab ? tabLine(tab) : ''}`,
      );
    } else if (command === 'tabs' && sub === 'list') {
      const answer = await (await connect()).call(tabsList, {});
      print(answer, answer.tabs.map(tabLine).join('') || 'No tabs are open.\n');
    } else if (command === 'tabs' && sub === 'open' && arg) {
      const answer = await (await connect()).call(tabsOpen, { url: arg, ...(values.background ? { background: true } : {}) });
      print(answer, tabLine(answer.tab));
    } else if (command === 'tabs' && sub === 'switch') {
      const answer = await (await connect()).call(tabsSwitch, { id: id(arg) });
      print(answer, tabLine(answer.tab));
    } else if (command === 'tabs' && sub === 'close') {
      print(await (await connect()).call(tabsClose, { id: id(arg) }), 'Closed.\n');
    } else if (command === 'tabs' && sub === 'navigate' && arg) {
      const answer = await (await connect()).call(tabsNavigate, { to: positionals.slice(2).join(' '), ...(values.tab ? { id: id(values.tab) } : {}) });
      print(answer, tabLine(answer.tab));
    } else if (command === 'tabs' && sub === 'move') {
      const answer = await (await connect()).call(tabsMove, { id: id(arg), index: index(positionals[3]) });
      print(answer, answer.tabs.map(tabLine).join(''));
    } else if (command === 'tabs' && sub === 'reopen') {
      const answer = await (await connect()).call(tabsReopen, {});
      print(answer, tabLine(answer.tab));
    } else if (command === 'screenshot') {
      if (!values.out) throw new UsageError('Say where to save the picture with --out <file.png>.');
      const connected = await connect();
      const answer = values.window
        ? await connected.call(windowScreenshot, {})
        : await connected.call(tabsScreenshot, values.tab ? { id: id(values.tab) } : {});
      const out = resolve(values.out);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, Buffer.from(answer.png, 'base64'));
      print({ out, width: answer.width, height: answer.height }, `${out}\n`);
    } else if (command === 'logs') {
      const connected = await connect();
      let answer = await connected.call(logsRead, { grep: values.grep });
      for (const line of answer.lines) print(line, logLine(line));
      // Following asks for the lines after the last one seen and waits for them on the server, so
      // nothing here sleeps. It ends when cadflow closes.
      while (values.follow) {
        answer = await connected.call(logsRead, { after: answer.next, grep: values.grep, wait: true });
        for (const line of answer.lines) print(line, logLine(line));
      }
    } else if (command === 'events') {
      const names = eventNames(values.name);
      const connected = await connect();
      let answer = await connected.call(eventsRead, { names });
      for (const event of answer.events) print(event, eventLine(event));
      // As logs --follow: the server waits for the next events, so nothing here sleeps.
      while (values.follow) {
        answer = await connected.call(eventsRead, { after: answer.next, names, wait: true });
        for (const event of answer.events) print(event, eventLine(event));
      }
    } else if (command === 'quit') {
      const connected = await connect();
      // The person can close the window while this asks: cadflow closed all the same.
      await connected.call(appQuit, {}).catch((error: unknown) => {
        if (!(error instanceof ControlError && error.code === 'closed')) throw error;
      });
      await connected.closed;
      print({}, 'cadflow closed.\n');
    } else if (command === 'docs') {
      const file = sub ?? 'llms.txt';
      const answer = await (await connect()).call(docsRead, { file });
      print(answer, answer.text);
    } else if (command === 'install' && sub) {
      // A folder is a full path, or one starting with a dot; anything else names a repository.
      const local = isAbsolute(sub) || sub.startsWith('.') || sub.includes('\\');
      const answer = await (await connect()).call(packagesInstall, { from: local ? resolve(sub) : sub });
      print(answer, review(answer.package));
    } else if (command === 'new' && sub) {
      const path = resolve(sub);
      await createProject(path, values.id ?? basename(path));
      print({ folder: path }, `Made a package in ${path}. Next, in that folder:\n  npm install\n  cadflow dev .\n`);
    } else if (command === 'build' && sub) {
      const path = resolve(sub);
      // With no project to watch, the build says why.
      if (!values.watch || !existsSync(join(path, 'package.json'))) return (await built(buildPackage(path), io, json)) ? 0 : 1;
      await rebuildOnSave(path, io, json).failed;
      return 1;
    } else if (command === 'dev' && sub) {
      const source = isSourceProject(sub);
      const path = source ? join(resolve(sub), 'dist') : resolve(sub);
      // With --json, the answer is the package alone, so what the build says goes to stderr.
      const report = json ? { ...io, out: io.err } : io;
      const watching = source && values.follow ? rebuildOnSave(resolve(sub), report, json) : null;
      try {
        if (source && !(await (watching?.first ?? built(buildPackage(resolve(sub)), report, json)))) return 1;
        const connected = await connect();
        const { package: item, logAfter } = await connected.call(packagesDev, { folder: path });
        let after = logAfter;
        print(
          item,
          `${item.name} ${item.version} runs from ${path}: ${item.state}${item.problem ? `. ${item.problem}` : ''}\ncadflow reads it again each time you build it.\n`,
        );
        // As logs --follow: the server waits for the next entries, so nothing here sleeps.
        while (values.follow) {
          const read = await connected.call(packagesLog, { id: item.id, after, wait: true });
          for (const entry of read.entries) print(entry, entryLine(entry));
          after = read.next;
        }
      } finally {
        watching?.stop();
      }
    } else if (command === 'pack' && sub) {
      // Packing never builds, so it never runs code from a folder that was only downloaded.
      const source = isSourceProject(sub);
      const unready = source ? packProblem(sub) : null;
      if (unready) throw new PackError(`${unready} Build it with \`cadflow build ${sub}\` first.`);
      const written = pack(source ? join(sub, 'dist') : sub, values.out ?? 'release');
      const next = `Attach both to a GitHub release, such as: gh release create v1.0.0 "${written.archive}" "${written.release}"`;
      print(written, `${written.archive}\n${written.release}\n${next}\n`);
    } else if (command === 'pair' && sub) {
      const access = values.access ?? 'read';
      if (access !== 'read' && access !== 'act' && access !== 'full') throw new UsageError(`"${access}" is not an access level: use read, act or full.`);
      const file = readControlFile(folder);
      if (!file) throw new ControlError('not-running', 0, `cadflow is not running on ${folder}. Start it with \`cadflow launch\`.`);
      io.err(`Approve "${sub}" on cadflow's Programs screen.\n`);
      const answer = await askToPair(file.port, { name: sub, access });
      if (!answer.approved) throw new ControlError('declined', 0, answer.reason);
      print(answer, `${answer.token}\n`);
    } else if (command === 'mcp') {
      // Loaded only here: no other command needs the MCP code, which is slow to load.
      const [{ StdioServerTransport }, { serveAgent }] = await Promise.all([
        import('@modelcontextprotocol/sdk/server/stdio.js'),
        import('@cadflow/agent/server'),
      ]);
      const transport = new StdioServerTransport();
      // An agent that ends closes this program's input, which the transport does not take as its end.
      process.stdin.once('end', () => void transport.close());
      const token = process.env.CADFLOW_TOKEN;
      const start = () => startInBackground(folder, values.profile);
      await serveAgent(transport, { userFolder: folder, start, ...(values.name ? { name: values.name } : {}), ...(token ? { token } : {}) });
    } else if (command === 'copy' && sub && arg) {
      if (!values.id) throw new UsageError('Give the copy an id of its own with --id, such as --id mine.edges.');
      const answer = copySource({ from: sub, to: arg, id: values.id, ...(values.name ? { name: values.name } : {}), userFolder: folder });
      print(answer, printable(copied(answer)));
    } else if (command === 'merge' && sub) {
      const from = values.from === undefined ? {} : { from: values.from };
      if (values.apply === undefined) {
        if (values.resolved) throw new UsageError('--resolved goes with --apply <review>.');
        const answer = reviewMerge(sub, { ...from, userFolder: folder });
        print(answer, printable(mergeReview(answer, sub, values.from)));
      } else {
        const answer = applyMerge(sub, values.apply, { ...from, userFolder: folder, resolved: values.resolved ?? [] });
        print(answer, printable(merged(answer, sub)));
      }
    } else if (command === 'featurescript' && sub === 'check' && arg) {
      // Loaded only here and for the mockup: the index of Onshape's standard library is large.
      const { check } = await import('@cadflow/featurescript/check');
      const texts = positionals
        .slice(2)
        .flatMap(filesNamed)
        .map((file) => ({ file, text: readText(file) }));
      const files = texts.map(({ file, text }) => ({ file, findings: check(text) }));
      const all = files.flatMap(({ findings }) => findings);
      const errors = all.filter(({ level }) => level === 'error').length;
      const warnings = all.length - errors;
      const lines = files.flatMap(({ file, findings }) => findings.map((finding) => findingLine(file, finding)));
      const total = `${count(errors, 'error')} and ${count(warnings, 'warning')} in ${count(files.length, 'file')}.\n`;
      print({ errors, warnings, files }, `${lines.join('')}${total}`);
      return errors > 0 ? 1 : 0;
    } else if (command === 'featurescript' && sub === 'mockup' && arg) {
      if (positionals.length > 3) throw new UsageError('Name one file: a page shows the dialog of one feature.');
      if (!values.out) throw new UsageError('Say where to write the page with --out <file.html>.');
      const [{ dialog }, { mockup }] = await Promise.all([import('@cadflow/featurescript/dialog'), import('@cadflow/featurescript/mockup')]);
      const read = dialog(readText(arg), values.name);
      const out = resolve(values.out);
      if (samePath(out, resolve(arg))) throw new UsageError('--out names the FeatureScript file itself. Give the page another name.');
      writePage(out, mockup(read));
      print({ out, feature: read.feature, notes: read.notes }, `${out}\n${read.notes.map((note) => `Note: ${oneLine(note)}\n`).join('')}`);
    } else if (command === 'call' && sub) {
      let args: unknown = {};
      try {
        args = arg === undefined ? {} : JSON.parse(arg);
      } catch {
        throw new UsageError('The arguments must be JSON, such as \'{"url":"https://example.com"}\'.');
      }
      const answer = await (await connect()).callByName(sub, args);
      print(answer, `${JSON.stringify(answer, null, 2)}\n`);
    } else {
      throw new UsageError(`Unknown command: ${positionals.join(' ')}`);
    }
    return 0;
  } catch (error) {
    if (error instanceof UsageError || (error instanceof TypeError && 'code' in error)) {
      io.err(`${error.message}\n\n${usage}`);
      return 2;
    }
    const code =
      error instanceof ControlError
        ? error.code
        : error instanceof PackError || error instanceof BuildError || error instanceof CopyError
          ? 'invalid'
          : 'failed';
    const message = error instanceof Error ? error.message : String(error);
    if (code === 'closed' && argv.includes('--follow')) return 0;
    const fields = error instanceof ControlError ? error.fields : undefined;
    // A message can quote a source's package.json or FeatureScript, so the terminal gets it escaped.
    io.err(`${printable(json ? JSON.stringify({ error: { code, message, ...(fields ? { fields } : {}) } }) : message)}\n`);
    return 1;
  } finally {
    await (client as ControlClient | null)?.close();
  }
}
