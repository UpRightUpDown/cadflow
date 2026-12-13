import { spawn } from 'node:child_process';
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createContext, constants, Script } from 'node:vm';
import { z } from 'zod';
import { largestHostFile, pickFilters, type HostGrants, type HostMessage, type HostPackage, type MainToHost } from '@cadflow/contracts/host';
import { noticeOptions, packageRequest } from '@cadflow/contracts/page';
import { OperationError } from './operations.ts';

// The part of cadflow in a package's host. It runs the package's host
// code in a vm context of its own, which holds JavaScript itself and `cadflow` and nothing else: no
// require, process, fetch or import. Files, the network and programs are reached only through
// `cadflow`, which checks each path, address and program against what the manifest asked for and
// the person agreed to. This is the inner wall: the process itself runs under Node's
// permission model, which host-process.ts sets from the same grant, so code that got out of the
// context would still reach only the grant's files, unless the grant names a program. The network,
// and which programs, are checked only here.
//
// Every object made outside the context leads back out of it: its constructor's constructor is
// this realm's Function, which can reach `process`. So nothing made here ever crosses in. The
// context's code gets one function, `send`, which it keeps out of the package's reach, and both
// sides pass only strings of JSON, parsed by each side's own JSON. A stack trace could also hand out
// the functions of the frames below the package's code, but V8 hides every frame below one in
// strict mode, and this module, which is strict, is always below it.

/** What the host runtime needs from its process; a test gives its own. */
interface HostPort {
  post(message: HostMessage): void;
  onMessage(listener: (message: MainToHost) => void): void;
  /** The memory the process uses, in bytes, sent with each pong. */
  memory?: () => number;
}

/**
 * Host code as its host runs it: a function that runs the code as the body of a function, so its own
 * directives apply, guarded, with its first line still its first line.
 */
export function guardHostCode(code: string): string {
  return `(() => {try{(function(){${code}\n}).call(globalThis)}catch(error){__cadflowFailed(error)}})`;
}

// The word import, then anything a script may put before its "(": spaces, line breaks and
// comments, including the <!-- and --> ones. Only a longer name, such as reimport, does not count:
// a dot before it may be a spread, as in ...import(x).
const dynamicImport = /(?<![\w$])import(?:\s|\/\*[\s\S]*?\*\/|(?:\/\/|<!--|-->).*)*\(/;

/**
 * Why host code cannot run, or null. Node answers an import() in a vm context with an error made
 * outside the context, which leads back to `process`, and a utility process cannot be given the
 * flag that would let cadflow answer it instead. The context makes no code from text, so an import()
 * can only be written in the code itself, where this finds it. A text that holds "import(" is
 * refused too, which costs little.
 */
export function hostCodeProblem(code: string): { message: string; line: number } | null {
  const found = dynamicImport.exec(code);
  if (!found) return null;
  return { message: 'Host code cannot use import(). Bundle what it needs into the one file.', line: code.slice(0, found.index).split('\n').length };
}

// Runs first in the context, in strict mode, so no function in it can be reached through a caller.
// Its value is `install`, which takes `send` and the package and answers `deliver`, which takes a
// message, and `begin`, which starts the host code.
const bootstrap = `'use strict';
(() => {
  const { parse, stringify } = JSON;
  const freeze = Object.freeze;
  const P = Promise;
  const M = Map;
  const E = Error;
  const S = String;
  const describe = (error) => { try { return S(error && typeof error === 'object' && 'message' in error ? error.message : error); } catch { return 'It failed.'; } };
  const codeOf = (error) => { try { return error && typeof error.code === 'string' ? error.code : 'failed'; } catch { return 'failed'; } };
  const fail = (code, message) => { const error = new E(message); error.code = code; return error; };
  // UTF-8 text to bytes and back, as the web's TextEncoder and TextDecoder do. They are made here,
  // in the context, so no object from outside it reaches the package's code.
  const U8 = Uint8Array;
  const AB = ArrayBuffer;
  // Writes the UTF-8 of whole characters of text into out while they fit, and answers how many
  // code units it read and bytes it wrote. A lone surrogate becomes U+FFFD.
  const utf8Into = (text, out) => {
    let read = 0;
    let n = 0;
    while (read < text.length) {
      let c = text.charCodeAt(read);
      let units = 1;
      if (c >= 0xd800 && c <= 0xdfff) {
        const d = c <= 0xdbff && read + 1 < text.length ? text.charCodeAt(read + 1) : 0;
        if (d >= 0xdc00 && d <= 0xdfff) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); units = 2; } else c = 0xfffd;
      }
      const size = c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
      if (n + size > out.length) break;
      if (size === 1) out[n++] = c;
      else if (size === 2) { out[n++] = 0xc0 | (c >> 6); out[n++] = 0x80 | (c & 63); }
      else if (size === 3) { out[n++] = 0xe0 | (c >> 12); out[n++] = 0x80 | ((c >> 6) & 63); out[n++] = 0x80 | (c & 63); }
      else { out[n++] = 0xf0 | (c >> 18); out[n++] = 0x80 | ((c >> 12) & 63); out[n++] = 0x80 | ((c >> 6) & 63); out[n++] = 0x80 | (c & 63); }
      read += units;
    }
    return { read, written: n };
  };
  class TextEncoder {
    get [Symbol.toStringTag]() { return 'TextEncoder'; }
    get encoding() { return 'utf-8'; }
    encode(input = '') {
      const text = S(input);
      const out = new U8(text.length * 3);
      return out.slice(0, utf8Into(text, out).written);
    }
    encodeInto(source, destination) {
      if (!(destination instanceof U8)) throw new TypeError('Give it a Uint8Array to write into.');
      return utf8Into(S(source), destination);
    }
  }
  const utf8 = ['unicode-1-1-utf-8', 'unicode11utf8', 'unicode20utf8', 'utf-8', 'utf8', 'x-unicode20utf8'];
  class TextDecoder {
    #fatal;
    #ignoreBOM;
    constructor(label = 'utf-8', options) {
      if (!utf8.includes(S(label).trim().toLowerCase())) throw new RangeError('Host code decodes UTF-8 only.');
      this.#fatal = Boolean(options && options.fatal);
      this.#ignoreBOM = Boolean(options && options.ignoreBOM);
    }
    get [Symbol.toStringTag]() { return 'TextDecoder'; }
    get encoding() { return 'utf-8'; }
    get fatal() { return this.#fatal; }
    get ignoreBOM() { return this.#ignoreBOM; }
    decode(input, options) {
      if (options && options.stream) throw new TypeError('Host code decodes the whole of its bytes at once.');
      let bytes;
      if (input === undefined) bytes = new U8(0);
      else if (input instanceof AB) bytes = new U8(input);
      else if (AB.isView(input)) bytes = new U8(input.buffer, input.byteOffset, input.byteLength);
      else throw new TypeError('Give it an ArrayBuffer, a typed array or a DataView.');
      let i = !this.#ignoreBOM && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
      const units = new Uint16Array(bytes.length);
      let n = 0;
      let need = 0;
      let point = 0;
      let lower = 0x80;
      let upper = 0xbf;
      const bad = () => {
        if (this.#fatal) throw new TypeError('That is not UTF-8.');
        units[n++] = 0xfffd;
      };
      // The web's UTF-8 decoder: each broken sequence becomes one U+FFFD, and the byte that broke it
      // starts again.
      for (; i < bytes.length; i++) {
        const b = bytes[i];
        if (need === 0) {
          if (b <= 0x7f) units[n++] = b;
          else if (b >= 0xc2 && b <= 0xdf) { need = 1; point = b & 0x1f; }
          else if (b >= 0xe0 && b <= 0xef) { if (b === 0xe0) lower = 0xa0; if (b === 0xed) upper = 0x9f; need = 2; point = b & 0xf; }
          else if (b >= 0xf0 && b <= 0xf4) { if (b === 0xf0) lower = 0x90; if (b === 0xf4) upper = 0x8f; need = 3; point = b & 7; }
          else bad();
          continue;
        }
        if (b < lower || b > upper) {
          need = 0; lower = 0x80; upper = 0xbf;
          bad();
          i--;
          continue;
        }
        lower = 0x80; upper = 0xbf;
        point = (point << 6) | (b & 0x3f);
        if (--need === 0) {
          if (point > 0xffff) { point -= 0x10000; units[n++] = 0xd800 + (point >> 10); units[n++] = 0xdc00 + (point & 0x3ff); }
          else units[n++] = point;
        }
      }
      if (need !== 0) bad();
      let text = '';
      for (let k = 0; k < n; k += 8192) text += S.fromCharCode.apply(null, units.subarray(k, Math.min(k + 8192, n)));
      return text;
    }
  }
  return (outerSend, startText) => {
    const start = parse(startText);
    // Answers whether the message could be written as JSON. What send throws never reaches the package.
    const send = (message) => {
      let text;
      try { text = stringify(message); } catch { return false; }
      try { outerSend(text); } catch {}
      return true;
    };
    let settings = start.settings;
    let nextAsk = 1;
    const asked = new M();
    const ask = (op, fields) => new P((resolve, reject) => {
      const id = nextAsk++;
      asked.set(id, { resolve, reject });
      if (!send({ ...fields, op, id })) { asked.delete(id); reject(fail('invalid-args', 'Give it values that can be written as JSON.')); }
    });
    const own = (id) => typeof id === 'string' && id.startsWith(start.id + '.');
    // A file the person picked, as files.pick answered it, in place of a path.
    const picked = (path) => path !== null && typeof path === 'object' && typeof path.picked === 'number';
    const noticeOf = (options) => {
      if (options === undefined) return {};
      const wrong = () => fail('invalid-args', 'notify takes { system, sound }: system is true or false, and sound is the path of a sound file in your package.');
      if (typeof options !== 'object' || options === null) throw wrong();
      const { system, sound, ...rest } = options;
      if (Object.keys(rest).length > 0 || (system !== undefined && typeof system !== 'boolean') || (sound !== undefined && (typeof sound !== 'string' || sound.length === 0 || sound.length > 200))) throw wrong();
      return { ...(system === undefined ? {} : { system }), ...(sound === undefined ? {} : { sound }) };
    };
    const commands = new M();
    const functions = new M();
    const timers = new M();
    let nextTimer = 1;
    // The progress notes shown, by number, with what their Cancel calls.
    const notes = new M();
    let nextNote = 1;
    const progress = (text, options) => {
      const { onCancel } = options || {};
      if (typeof text !== 'string') throw fail('invalid-args', 'Give progress the text to show.');
      if (onCancel !== undefined && typeof onCancel !== 'function') throw fail('invalid-args', 'onCancel must be a function.');
      const task = nextNote++;
      notes.set(task, onCancel);
      const cancellable = onCancel !== undefined;
      send({ op: 'progress', task, text, cancellable });
      return freeze({
        update: (next, done) => {
          if (typeof next !== 'string') throw fail('invalid-args', 'Give update the text to show.');
          if (done !== undefined && (typeof done !== 'number' || !Number.isFinite(done))) throw fail('invalid-args', 'done is a number from 0 to 1.');
          if (notes.has(task)) send({ op: 'progress', task, text: next, cancellable, ...(done === undefined ? {} : { done: Math.min(1, Math.max(0, done)) }) });
        },
        end: () => { if (notes.delete(task)) send({ op: 'progressEnd', task }); },
      });
    };
    const timer = (repeat) => (fn, ms, ...args) => {
      if (typeof fn !== 'function') return 0;
      const id = nextTimer++;
      timers.set(id, { fn, args, repeat });
      send({ op: 'timer', id, ms: Number(ms) || 0, repeat });
      return id;
    };
    const clear = (id) => { if (timers.delete(id)) send({ op: 'untimer', id }); };
    const log = (level) => (...parts) => { send({ op: 'log', level, message: parts.map(describe).join(' ') }); };
    const pageOnly = (name) => () => { throw fail('not-available', 'cadflow.' + name + ' works in page code, in a document tab, not in the host.'); };
    const pageOnlyAsync = (name) => () => P.reject(fail('not-available', 'cadflow.' + name + ' works in page code, in a document tab, not in the host.'));
    const handle = (map, kind, declared) => (id, fn) => {
      if (!own(id)) throw fail('not-yours', S(id) + ' is not one of ' + start.id + "'s " + kind + 's.');
      if (!declared.includes(id)) throw fail(kind === 'function' ? 'function-not-found' : 'command-not-found', start.id + "'s manifest declares no host " + kind + ' named ' + id + '.');
      if (typeof fn !== 'function') throw fail('invalid-args', 'Give it a function.');
      map.set(id, fn);
    };
    globalThis.cadflow = freeze({
      assembly: freeze({
        alongLine: pageOnlyAsync('assembly.alongLine'),
        billOfMaterials: pageOnlyAsync('assembly.billOfMaterials'),
        change: pageOnlyAsync('assembly.change'),
        configuration: pageOnlyAsync('assembly.configuration'),
        connector: pageOnlyAsync('assembly.connector'),
        export: pageOnlyAsync('assembly.export'),
        geometry: pageOnlyAsync('assembly.geometry'),
        massProperties: pageOnlyAsync('assembly.massProperties'),
        mate: pageOnlyAsync('assembly.mate'),
        mateValues: pageOnlyAsync('assembly.mateValues'),
        measure: pageOnlyAsync('assembly.measure'),
        partGeometry: pageOnlyAsync('assembly.partGeometry'),
        setPartNumber: pageOnlyAsync('assembly.setPartNumber'),
        tree: pageOnlyAsync('assembly.tree'),
      }),
      clipboard: freeze({
        writeText: pageOnlyAsync('clipboard.writeText'),
      }),
      commands: freeze({
        handle: handle(commands, 'command', start.commands),
        run: () => P.reject(fail('not-available', "cadflow.commands.run works in your package's own tab, not in the host.")),
      }),
      document: freeze({
        addVariableStudio: pageOnlyAsync('document.addVariableStudio'),
        featureStudios: pageOnlyAsync('document.featureStudios'),
        import: pageOnlyAsync('document.import'),
        info: pageOnlyAsync('document.info'),
        name: pageOnlyAsync('document.name'),
        setUnits: pageOnlyAsync('document.setUnits'),
        switchWorkspace: pageOnlyAsync('document.switchWorkspace'),
        tabs: pageOnlyAsync('document.tabs'),
        units: pageOnlyAsync('document.units'),
        workspaces: pageOnlyAsync('document.workspaces'),
      }),
      documents: freeze({
        contents: pageOnlyAsync('documents.contents'),
        find: pageOnlyAsync('documents.find'),
        versions: pageOnlyAsync('documents.versions'),
      }),
      drawing: freeze({
        entities: pageOnlyAsync('drawing.entities'),
        selection: pageOnlyAsync('drawing.selection'),
      }),
      events: freeze({
        emit: pageOnlyAsync('events.emit'),
        on: pageOnly('events.on'),
      }),
      files: freeze({
        dataFolder: () => start.grants.data,
        list: (path) => ask('files.list', { path: path === undefined ? '' : path }),
        pick: (options) => {
          const { save, title, filters } = options || {};
          return ask('files.pick', { save: save === true, title: title === undefined ? '' : S(title), filters: filters === undefined ? [] : filters });
        },
        read: (path, options) => {
          const as = options && options.as !== undefined ? { as: S(options.as) } : {};
          return picked(path) ? ask('files.readPicked', { picked: path.picked, ...as }) : ask('files.read', { path, ...as });
        },
        remove: (path) => ask('files.remove', { path }),
        write: (path, text, options) => {
          const as = options && options.as !== undefined ? { as: S(options.as) } : {};
          return picked(path) ? ask('files.writePicked', { picked: path.picked, text: S(text), ...as }) : ask('files.write', { path, text: S(text), ...as });
        },
      }),
      functions: freeze({
        call: (id, args) => ask('call', { function: S(id), args: args === undefined ? {} : args }),
        handle: handle(functions, 'function', start.functions),
      }),
      log: log('info'),
      net: freeze({
        fetch: (url, init) => {
          const { method, headers, body, as } = init || {};
          return ask('fetch', { url: S(url), method: method === undefined ? 'GET' : S(method), headers: headers || {}, ...(body === undefined ? {} : { body: S(body) }), ...(as === undefined ? {} : { as: S(as) }) });
        },
      }),
      notify: (text, options) => { send({ op: 'notice', text: S(text), ...noticeOf(options) }); },
      onshape: freeze({
        closeDialog: pageOnlyAsync('onshape.closeDialog'),
        commands: pageOnlyAsync('onshape.commands'),
        redo: pageOnlyAsync('onshape.redo'),
        run: pageOnlyAsync('onshape.run'),
        undo: pageOnlyAsync('onshape.undo'),
      }),
      partStudio: freeze({
        alongLine: pageOnlyAsync('partStudio.alongLine'),
        change: pageOnlyAsync('partStudio.change'),
        configuration: pageOnlyAsync('partStudio.configuration'),
        export: pageOnlyAsync('partStudio.export'),
        feature: pageOnlyAsync('partStudio.feature'),
        featureTypes: pageOnlyAsync('partStudio.featureTypes'),
        features: pageOnlyAsync('partStudio.features'),
        folders: pageOnlyAsync('partStudio.folders'),
        geometry: pageOnlyAsync('partStudio.geometry'),
        massProperties: pageOnlyAsync('partStudio.massProperties'),
        measure: pageOnlyAsync('partStudio.measure'),
        partGeometry: pageOnlyAsync('partStudio.partGeometry'),
        parts: pageOnlyAsync('partStudio.parts'),
        sketch: pageOnlyAsync('partStudio.sketch'),
        variables: pageOnlyAsync('partStudio.variables'),
      }),
      programs: freeze({
        run: (name, args, options) => ask('run', { name: S(name), args: args === undefined ? [] : args, ...(options && options.input !== undefined ? { input: S(options.input) } : {}) }),
      }),
      screen: freeze({
        ask: pageOnlyAsync('screen.ask'),
        css: pageOnly('screen.css'),
        menu: pageOnly('screen.menu'),
        panel: pageOnly('screen.panel'),
        pick: pageOnlyAsync('screen.pick'),
        progress,
        show: pageOnly('screen.show'),
        takeInput: pageOnly('screen.takeInput'),
        toolbar: pageOnly('screen.toolbar'),
        topRow: pageOnly('screen.topRow'),
      }),
      secrets: freeze({
        get: (id) => ask('service', { request: { name: 'secrets.get', id: S(id) } }),
        set: (id, value) => ask('service', { request: { name: 'secrets.set', id: S(id), value } }),
      }),
      selection: freeze({
        items: pageOnlyAsync('selection.items'),
        pointer: pageOnlyAsync('selection.pointer'),
        set: pageOnlyAsync('selection.set'),
      }),
      settings: freeze({
        get: (id) => {
          if (start.secrets.includes(id)) throw fail('not-available', S(id) + ' is a secret: read it with cadflow.secrets.get.');
          if (!Object.hasOwn(settings, id)) throw fail('setting-not-found', start.id + ' has no setting named ' + S(id) + '.');
          return settings[id];
        },
        set: (id, value) => ask('service', { request: { name: 'settings.set', id: S(id), value } }),
      }),
      tabs: freeze({
        open: (url) => ask('service', { request: { name: 'tabs.open', url: S(url) } }),
      }),
      variableStudio: freeze({
        addVariable: pageOnlyAsync('variableStudio.addVariable'),
        deleteVariable: pageOnlyAsync('variableStudio.deleteVariable'),
        setVariable: pageOnlyAsync('variableStudio.setVariable'),
        variables: pageOnlyAsync('variableStudio.variables'),
      }),
      view: freeze({
        addShapes: pageOnlyAsync('view.addShapes'),
        camera: pageOnlyAsync('view.camera'),
        fit: pageOnlyAsync('view.fit'),
        graphics: pageOnlyAsync('view.graphics'),
        highlight: pageOnlyAsync('view.highlight'),
        isolate: pageOnlyAsync('view.isolate'),
        moveShapes: pageOnlyAsync('view.moveShapes'),
        namedViews: pageOnlyAsync('view.namedViews'),
        picture: pageOnlyAsync('view.picture'),
        removeShapes: pageOnlyAsync('view.removeShapes'),
        renderMode: pageOnlyAsync('view.renderMode'),
        section: pageOnlyAsync('view.section'),
        setCamera: pageOnlyAsync('view.setCamera'),
        setGraphics: pageOnlyAsync('view.setGraphics'),
        setPartLook: pageOnlyAsync('view.setPartLook'),
        setRenderMode: pageOnlyAsync('view.setRenderMode'),
        setSection: pageOnlyAsync('view.setSection'),
        showNamedView: pageOnlyAsync('view.showNamedView'),
        turnTo: pageOnlyAsync('view.turnTo'),
        updateShapes: pageOnlyAsync('view.updateShapes'),
      }),
    });
    globalThis.console = freeze({ log: log('info'), info: log('info'), debug: log('info'), warn: log('warn'), error: log('error') });
    globalThis.setTimeout = timer(false);
    globalThis.setInterval = timer(true);
    globalThis.clearTimeout = clear;
    globalThis.clearInterval = clear;
    globalThis.TextEncoder = TextEncoder;
    globalThis.TextDecoder = TextDecoder;
    let failed = false;
    globalThis.__cadflowFailed = (error) => { failed = true; send({ op: 'failed', message: describe(error), stack: (() => { try { return S(error && error.stack || ''); } catch { return ''; } })() }); };
    const answer = (call, run) => {
      P.resolve().then(run).then(
        (value) => { if (!send({ op: 'result', call, value })) send({ op: 'error', call, code: 'failed', message: 'Its answer cannot be written as JSON.' }); },
        (error) => { send({ op: 'error', call, code: codeOf(error), message: describe(error) }); },
      );
    };
    const begin = (run) => {
      run();
      if (!failed) send({ op: 'started' });
    };
    const deliver = (text) => {
      const m = parse(text);
      if (m.kind === 'reply') {
        const waiting = asked.get(m.id);
        if (!waiting) return;
        asked.delete(m.id);
        if (m.error) waiting.reject(fail(m.error.code, m.error.message));
        else waiting.resolve(m.value);
      } else if (m.kind === 'timer') {
        const t = timers.get(m.id);
        if (!t) return;
        if (!t.repeat) timers.delete(m.id);
        try { t.fn(...t.args); } catch (error) { send({ op: 'log', level: 'error', message: 'A timer failed: ' + describe(error) }); }
      } else if (m.kind === 'cancel') {
        if (!notes.has(m.task)) return;
        const onCancel = notes.get(m.task);
        notes.delete(m.task);
        try { onCancel(); } catch (error) { send({ op: 'log', level: 'error', message: 'The onCancel of a progress note failed: ' + describe(error) }); }
      } else if (m.kind === 'settings') {
        settings = m.values;
      } else if (m.kind === 'call' || m.kind === 'run') {
        const fn = (m.kind === 'call' ? functions : commands).get(m.name);
        if (!fn) return void send({ op: 'error', call: m.call, code: 'no-handler', message: m.name + ' has no code in the host: the host code did not hand it to cadflow.' });
        answer(m.call, () => (m.kind === 'call' ? fn(m.args, freeze({ caller: m.caller })) : fn(m.args)));
      }
    };
    return [deliver, begin];
  };
})()`;

// What the context's code sends, checked here, since the package's code could send anything.
const id = z.number().int().positive();
const fromContext = z.discriminatedUnion('op', [
  z.object({ op: z.literal('started') }),
  z.object({ op: z.literal('failed'), message: z.string(), stack: z.string() }),
  z.object({ op: z.literal('result'), call: z.number().int(), value: z.json().optional() }),
  z.object({ op: z.literal('error'), call: z.number().int(), code: z.string(), message: z.string() }),
  z.object({ op: z.literal('log'), level: z.enum(['info', 'warn', 'error']), message: z.string() }),
  z.object({ op: z.literal('notice'), text: z.string(), ...noticeOptions.shape }),
  z.object({ op: z.literal('service'), id, request: z.unknown() }),
  z.object({ op: z.literal('timer'), id, ms: z.number(), repeat: z.boolean() }),
  z.object({ op: z.literal('untimer'), id }),
  z.object({ op: z.literal('progress'), task: id, text: z.string(), done: z.number().optional(), cancellable: z.boolean() }),
  z.object({ op: z.literal('progressEnd'), task: id }),
  z.object({ op: z.literal('call'), id, function: z.string(), args: z.unknown() }),
  z.object({ op: z.literal('files.read'), id, path: z.unknown(), as: z.string().optional() }),
  z.object({ op: z.literal('files.list'), id, path: z.unknown() }),
  z.object({ op: z.literal('files.remove'), id, path: z.unknown() }),
  z.object({ op: z.literal('files.write'), id, path: z.unknown(), text: z.string(), as: z.string().optional() }),
  z.object({ op: z.literal('files.pick'), id, save: z.boolean(), title: z.string(), filters: z.unknown() }),
  z.object({ op: z.literal('files.readPicked'), id, picked: z.number(), as: z.string().optional() }),
  z.object({ op: z.literal('files.writePicked'), id, picked: z.number(), text: z.string(), as: z.string().optional() }),
  z.object({ op: z.literal('fetch'), id, url: z.string(), method: z.string(), headers: z.unknown(), body: z.string().optional(), as: z.string().optional() }),
  z.object({ op: z.literal('run'), id, name: z.string(), args: z.unknown(), input: z.string().optional() }),
]);
type FromContext = z.infer<typeof fromContext>;

// A message from the context larger than this is dropped: a file or request body of up to 50 MB
// fits, and so does an answer of up to 50 MB as base64.
const largestMessage = 80 * 1024 * 1024;
const largestOutput = 10 * 1024 * 1024;
const requestLimit = 60_000;
const programLimit = 10 * 60_000;
const mostRedirects = 5;

const refuse = (message: string) => new OperationError('not-allowed', message);

/**
 * Starts the host runtime in a host's process: it waits for its package, runs the package's host
 * code, and passes calls and answers between cadflow and that code.
 */
export function startHost(port: HostPort): void {
  let deliver: ((text: string) => void) | null = null;
  let pkg: HostPackage | null = null;
  let roots: Root[] = [];
  const timers = new Map<number, NodeJS.Timeout>();
  // Calls the host's code made, by cadflow's number, with the context's own number.
  const calls = new Map<number, number>();
  let nextCall = 1;

  const toContext = (message: object) => {
    try {
      deliver?.(JSON.stringify(message));
    } catch {
      // The package's code failed while it took the message; it answers for itself.
    }
  };
  const reply = (asked: number, work: () => unknown) => {
    void Promise.resolve()
      .then(work)
      .then(
        (value) => toContext({ kind: 'reply', id: asked, value }),
        (error: unknown) => {
          const known = error instanceof OperationError ? error : null;
          toContext({ kind: 'reply', id: asked, error: { code: known?.code ?? 'failed', message: known?.message ?? (error instanceof Error ? error.message : String(error)) } });
        },
      );
  };

  // Asks the main process on the context's behalf; its `answer` goes back as the reply.
  const toMain = (asked: number, message: (call: number) => HostMessage) => {
    const call = nextCall++;
    calls.set(call, asked);
    port.post(message(call));
  };

  function handle(m: FromContext): void {
    const grants = pkg!.grants;
    switch (m.op) {
      case 'started':
        return port.post({ type: 'started' });
      case 'failed': {
        const line = lineIn(m.stack, pkg!.file);
        return port.post({ type: 'failed', message: m.message, ...(line > 0 ? { line } : {}) });
      }
      case 'result':
        return port.post({ type: 'result', call: m.call, ...(m.value === undefined ? {} : { value: m.value }) });
      case 'error':
        return port.post({ type: 'error', call: m.call, code: m.code, message: m.message });
      case 'log':
        return port.post({ type: 'log', level: m.level, message: m.message });
      case 'notice':
        return port.post({ type: 'notice', text: m.text, ...(m.system === undefined ? {} : { system: m.system }), ...(m.sound === undefined ? {} : { sound: m.sound }) });
      case 'service': {
        const asked = packageRequest.safeParse(m.request);
        if (!asked.success) return reply(m.id, () => Promise.reject(new OperationError('invalid-args', `It cannot take these arguments: ${asked.error.issues[0]?.message ?? 'they do not fit'}.`)));
        const call = nextCall++;
        calls.set(call, m.id);
        return port.post({ type: 'service', call, request: asked.data });
      }
      case 'timer': {
        const fire = () => {
          if (!m.repeat) timers.delete(m.id);
          toContext({ kind: 'timer', id: m.id });
        };
        timers.set(m.id, m.repeat ? setInterval(fire, Math.max(m.ms, 1)) : setTimeout(fire, m.ms));
        return;
      }
      case 'progress':
        return port.post({ type: 'progress', task: m.task, text: m.text.slice(0, 300), ...(m.done === undefined ? {} : { done: m.done }), cancellable: m.cancellable });
      case 'progressEnd':
        return port.post({ type: 'progressEnd', task: m.task });
      case 'untimer':
        clearTimeout(timers.get(m.id));
        timers.delete(m.id);
        return;
      case 'call': {
        const args = m.args;
        if (typeof args !== 'object' || args === null || Array.isArray(args)) return reply(m.id, () => Promise.reject(new OperationError('invalid-args', 'Give a function its arguments as an object.')));
        return toMain(m.id, (call) => ({ type: 'call', call, function: m.function, args: args as never }));
      }
      // The main process shows the dialog and keeps the path: the host's own process may not reach it.
      case 'files.pick': {
        const filters = pickFilters.safeParse(m.filters);
        if (!filters.success) return reply(m.id, () => Promise.reject(new OperationError('invalid-args', "Give filters as a list of { name, extensions }, such as { name: 'Lists', extensions: ['csv'] }.")));
        return toMain(m.id, (call) => ({ type: 'pick', call, save: m.save, title: m.title.slice(0, 200), filters: filters.data }));
      }
      case 'files.readPicked':
      case 'files.writePicked': {
        let as: 'utf8' | 'base64';
        try {
          as = encodingOf(m.as, 'as');
          if (m.op === 'files.writePicked' && bytesOf(m.text, as).length > largestHostFile) throw new OperationError('too-large', 'The file would be larger than 50 MB.');
        } catch (error) {
          return reply(m.id, () => Promise.reject(error));
        }
        return m.op === 'files.readPicked'
          ? toMain(m.id, (call) => ({ type: 'readPicked', call, picked: Math.trunc(m.picked), as }))
          : toMain(m.id, (call) => ({ type: 'writePicked', call, picked: Math.trunc(m.picked), text: m.text, as }));
      }
      case 'files.read':
        return reply(m.id, () => {
          const path = place(roots, grants, m.path, false);
          const as = encodingOf(m.as, 'as');
          if (statSync(path).size > largestHostFile) throw new OperationError('too-large', 'The file is larger than 50 MB.');
          return readFileSync(path, as);
        });
      case 'files.list':
        return reply(m.id, () =>
          readdirSync(place(roots, grants, m.path, false), { withFileTypes: true })
            .map((entry) => ({ name: entry.name, folder: entry.isDirectory() }))
            .toSorted((a, b) => (a.name < b.name ? -1 : 1)),
        );
      case 'files.write':
        return reply(m.id, () => {
          const bytes = bytesOf(m.text, encodingOf(m.as, 'as'));
          if (bytes.length > largestHostFile) throw new OperationError('too-large', 'The file would be larger than 50 MB.');
          const path = place(roots, grants, m.path, true);
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, bytes);
        });
      case 'files.remove':
        return reply(m.id, () => {
          const path = place(roots, grants, m.path, true);
          if (roots.some((root) => relative(root.real, path) === '')) throw refuse('A folder you were given cannot itself be removed.');
          try {
            rmSync(path, { recursive: true });
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new OperationError('file-not-found', `There is no ${m.path}.`, { cause: error });
            throw error;
          }
        });
      case 'fetch':
        return reply(m.id, () => request(pkg!, m));
      case 'run':
        return reply(m.id, () => run(pkg!, m));
    }
  }

  // The context's one way out. It never throws, and gives back nothing, so nothing of this realm
  // reaches the package.
  const fromPackage = (text: unknown): void => {
    try {
      if (typeof text !== 'string' || text.length > largestMessage) return;
      const parsed = fromContext.safeParse(JSON.parse(text));
      if (parsed.success) handle(parsed.data);
    } catch {
      // A message that cannot be read is dropped.
    }
  };

  port.onMessage((message) => {
    switch (message.type) {
      case 'start': {
        if (pkg) return;
        pkg = message.package;
        const refused = hostCodeProblem(pkg.code);
        if (refused) return port.post({ type: 'failed', message: refused.message, line: refused.line });
        roots = rootsOf(pkg.grants);
        // No code from text, so every import() is in the code hostCodeProblem read.
        const context = createContext(constants.DONT_CONTEXTIFY, { name: pkg.id, codeGeneration: { strings: false, wasm: true } });
        try {
          const install = new Script(bootstrap, { filename: 'cadflow-host:///bootstrap.js' }).runInContext(context) as (send: unknown, start: string) => [(text: string) => void, (run: unknown) => void];
          const [take, begin] = install(fromPackage, JSON.stringify({ id: pkg.id, settings: pkg.settings, secrets: pkg.secrets, functions: pkg.functions, commands: pkg.commands, grants: { data: pkg.grants.data } }));
          // Compiling runs none of the package's code; begin runs it, from the strict bootstrap.
          const code: unknown = new Script(guardHostCode(pkg.code), { filename: pkg.file }).runInContext(context);
          deliver = take;
          begin(code);
        } catch (error) {
          port.post({ type: 'failed', message: error instanceof Error ? error.message : 'The host code could not start.' });
        }
        return;
      }
      case 'call':
        return toContext({ kind: 'call', call: message.call, name: message.function, args: message.args, caller: message.caller });
      case 'run':
        return toContext({ kind: 'run', call: message.call, name: message.command, args: message.args });
      case 'settings':
        return toContext({ kind: 'settings', values: message.values });
      case 'cancel':
        return toContext({ kind: 'cancel', task: message.task });
      case 'ping':
        return port.post({ type: 'pong', ...(port.memory ? { memory: port.memory() } : {}) });
      case 'answer': {
        const asked = calls.get(message.call);
        if (asked === undefined) return;
        calls.delete(message.call);
        return toContext({ kind: 'reply', id: asked, ...(message.error ? { error: message.error } : { value: message.value }) });
      }
    }
  });
}

/** The line of `file` that a stack names first, or NaN. */
export function lineIn(stack: string, file: string): number {
  return Number(new RegExp(`${file.replaceAll(/[.*+?^${}()|[\]\\/]/g, '\\$&')}:(\\d+)`).exec(stack)?.[1]);
}

/** A folder the host may reach: its real path, so a link inside it cannot lead out. */
interface Root {
  real: string;
  write: boolean;
}

/** The folders a grant gives, by real path. Makes the data folder if it is not there yet. */
export function rootsOf(grants: HostGrants): Root[] {
  const roots: Root[] = [];
  const add = (path: string, write: boolean) => {
    try {
      roots.push({ real: realpathSync.native(path), write });
    } catch {
      // A chosen folder that is gone gives nothing.
    }
  };
  if (grants.data) {
    mkdirSync(grants.data, { recursive: true });
    add(grants.data, true);
  }
  for (const folder of grants.folders) add(folder.path, folder.write);
  return roots;
}

/** Whether `path` is `root` or inside it. */
export const within = (root: string, path: string) => {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

/**
 * The real path of a file the host asked for, if one of its folders holds it and allows the access.
 * The nearest part of the path that exists is followed through any link, so a link cannot lead out;
 * a link that leads nowhere is refused.
 */
function place(roots: Root[], grants: HostGrants, path: unknown, write: boolean): string {
  if (typeof path !== 'string') throw new OperationError('invalid-args', 'Give a path as text.');
  if (!isAbsolute(path) && !grants.data) throw refuse(`${path} is not a full path, and there is no data folder to read it in: the manifest does not ask for data.`);
  const full = isAbsolute(path) ? resolve(path) : resolve(grants.data!, path);
  let existing = full;
  for (;;) {
    try {
      lstatSync(existing);
      break;
    } catch {
      const up = dirname(existing);
      if (up === existing) throw refuse(`${path} is outside the folders it was given.`);
      existing = up;
    }
  }
  let real: string;
  try {
    real = join(realpathSync.native(existing), relative(existing, full));
  } catch {
    throw refuse(`${path} leads somewhere that does not exist.`);
  }
  // Two settings may give the same folder, one to read and one to change.
  const holding = roots.filter((r) => within(r.real, real));
  if (holding.length === 0) throw refuse(`${path} is outside the folders it was given.`);
  if (write && !holding.some((r) => r.write)) throw refuse(`${path} is in a folder it may only read.`);
  if (!write && existing !== full) throw new OperationError('file-not-found', `There is no ${path}.`);
  return real;
}

const headersOf = z.record(z.string(), z.string());

// Every string that may hold bytes takes an option of 'text', the default, or 'base64'.
function encodingOf(as: string | undefined, name: string): 'utf8' | 'base64' {
  if (as === undefined || as === 'text') return 'utf8';
  if (as === 'base64') return 'base64';
  throw new OperationError('invalid-args', `Give ${name} as 'text' or 'base64'.`);
}

// Node skips what is not base64 and keeps going, which would send or write other bytes than meant.
export function bytesOf(text: string, encoding: 'utf8' | 'base64'): Buffer {
  if (encoding === 'base64' && (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text))) throw new OperationError('invalid-args', 'That is not base64.');
  return Buffer.from(text, encoding);
}

/** Sends a request to a host the manifest named, and follows redirects only to hosts it named. */
async function request(pkg: HostPackage, m: Extract<FromContext, { op: 'fetch' }>): Promise<{ status: number; ok: boolean; headers: Record<string, string> } & ({ text: string } | { data: string })> {
  const headers = headersOf.safeParse(m.headers);
  if (!headers.success) throw new OperationError('invalid-args', 'Give headers as an object of texts.');
  // One option says both the body and the answer are base64. A text body stays a string, so fetch
  // still marks it text/plain when no header says otherwise.
  const as = encodingOf(m.as, 'as');
  const sent = m.body === undefined || as === 'utf8' ? m.body : bytesOf(m.body, as);
  let url: URL;
  try {
    url = new URL(m.url);
  } catch {
    throw new OperationError('invalid-args', `${m.url} is not an address.`);
  }
  let method = m.method.toUpperCase();
  let body = sent;
  for (let hop = 0; hop <= mostRedirects; hop++) {
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !(pkg.grants.network.includes('*') || pkg.grants.network.includes(url.hostname))) {
      throw refuse(`${pkg.name} did not name ${url.protocol === 'https:' || url.protocol === 'http:' ? url.hostname : url.protocol} in its manifest, so it cannot reach it.`);
    }
    const response = await fetch(url, { method, headers: headers.data, ...(body === undefined ? {} : { body }), redirect: 'manual', signal: AbortSignal.timeout(requestLimit) });
    const location = response.headers.get('location');
    if ([301, 302, 303, 307, 308].includes(response.status) && location) {
      await response.body?.cancel();
      url = new URL(location, url);
      if (response.status === 303 || (response.status !== 307 && response.status !== 308 && method === 'POST')) {
        method = 'GET';
        body = undefined;
      }
      continue;
    }
    const bytes = await capped(response);
    return { status: response.status, ok: response.ok, headers: Object.fromEntries(response.headers), ...(as === 'utf8' ? { text: bytes.toString('utf8') } : { data: bytes.toString('base64') }) };
  }
  throw new OperationError('failed', `${m.url} redirected more than ${mostRedirects} times.`);
}

async function capped(response: Response): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > largestHostFile) {
      await reader.cancel();
      throw new OperationError('too-large', 'The answer is larger than 50 MB.');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/**
 * Where each program a grant names was found. The main process looks, since the host may not read
 * the PATH's folders; a program not found is left out, and the host says it is not installed.
 */
export function programPathsOf(grants: HostGrants): Record<string, string> {
  const roots = rootsOf(grants);
  return Object.fromEntries(grants.programs.flatMap((name) => {
    const path = findProgram(name, roots);
    return path ? [[name, path]] : [];
  }));
}

/**
 * Finds a program by name in the folders the PATH names, never the current folder, and never a
 * folder the host can write to, so the host cannot run a program of its own under a granted name.
 */
function findProgram(name: string, roots: Root[]): string | null {
  const windows = process.platform === 'win32';
  // A batch file runs only through a shell, which would read its arguments as commands.
  const names = windows && extname(name) === '' ? [`${name}.exe`, `${name}.com`] : [name];
  for (const dir of (process.env.PATH ?? process.env.Path ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    for (const each of names) {
      const path = join(dir, each);
      try {
        if (!statSync(path).isFile()) continue;
        const real = realpathSync.native(path);
        if (roots.some((root) => root.write && within(root.real, real))) continue;
        return path;
      } catch {
        // Not here.
      }
    }
  }
  return null;
}

const programArgs = z.array(z.string().max(32_768)).max(200);

/** Runs a program the manifest named, without a shell, and answers its exit code and output. */
function run(pkg: HostPackage, m: Extract<FromContext, { op: 'run' }>): Promise<{ code: number | null; stdout: string; stderr: string }> {
  if (!pkg.grants.programs.includes(m.name)) throw refuse(`${pkg.name} did not name the program ${m.name} in its manifest, so it cannot run it.`);
  const args = programArgs.safeParse(m.args);
  if (!args.success) throw new OperationError('invalid-args', "Give a program's arguments as a list of texts.");
  const path = Object.hasOwn(pkg.programPaths, m.name) ? pkg.programPaths[m.name] : undefined;
  if (!path) throw new OperationError('program-not-found', `${m.name} is not installed, or not in a folder the PATH names.`);
  return new Promise((done, reject) => {
    const child = spawn(path, args.data, { shell: false, windowsHide: true, cwd: pkg.grants.data ?? homedir(), stdio: ['pipe', 'pipe', 'pipe'] });
    const out = { stdout: [] as Buffer[], stderr: [] as Buffer[], size: 0 };
    const take = (into: Buffer[]) => (chunk: Buffer) => {
      out.size += chunk.length;
      if (out.size <= largestOutput) into.push(chunk);
    };
    child.stdout.on('data', take(out.stdout));
    child.stderr.on('data', take(out.stderr));
    const timer = setTimeout(() => child.kill(), programLimit);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(new OperationError('failed', `${m.name} could not run: ${error.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      done({ code, stdout: Buffer.concat(out.stdout).toString('utf8'), stderr: Buffer.concat(out.stderr).toString('utf8') });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(m.input ?? '');
  });
}
