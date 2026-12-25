// cadflow's screen library, as each package's world runs it: React, the shared components and the
// code behind `cadflow.screen`. Every world gets its own copy, so one package's interface shares no
// objects with another's. It runs before the bootstrap, which hands it the world's link to
// cadflow and puts what it makes on `cadflow.screen`.
import * as React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Icon as LucideIcon } from 'lucide-react';
import { Button } from '@cadflow/ui/components/button';
import { Input } from '@cadflow/ui/components/input';
import { Kbd } from '@cadflow/ui/components/kbd';
import { NativeSelect } from '@cadflow/ui/components/native-select';
import { Progress } from '@cadflow/ui/components/progress';
import { Switch } from '@cadflow/ui/components/switch';
import { Textarea } from '@cadflow/ui/components/textarea';
import tokens from '@cadflow/ui/tokens.css?raw';
import type { FunctionAnswer } from '@cadflow/runtime/functions';
import type { DialogShown, PlaceSpec, Point, ScreenInput, ScreenRaw } from '@cadflow/runtime/screen-types';
import css from './screen.css?inline';
import { propertyDefaults, shadowTokens } from './styles.ts';
import { typesText } from './types-text.ts';
import { describe, isPoint, pickRules, placesOf, same, type Item, type Kind } from './items.ts';

type Node = React.ReactNode;

const coded = (code: string, message: string) => Object.assign(new Error(message), { code });
const unwrap = <T,>(answer: FunctionAnswer): T => {
  if ('error' in answer) throw coded(answer.error.code, answer.error.message);
  return answer.value as T;
};
const invalid = (message: string) => coded('invalid-args', message);

function makeScreen(raw: ScreenRaw) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`${css}\n${propertyDefaults(css)}\n${shadowTokens(tokens)}`);
  const roots = new Set<{ root: Root; id: string; shadow: ShadowRoot }>();
  let off: Error | null = null;

  // A component that throws turns off this package's whole interface in this tab, once.
  function fail(error: unknown): void {
    if (off) return;
    off = coded('screen-off', `This package's interface was turned off in this tab: ${String((error as Error)?.message ?? error)}`);
    for (const { root } of roots) queueMicrotask(() => root.unmount());
    roots.clear();
    raw.failed(String((error as Error)?.message ?? error), String((error as Error)?.stack ?? ''));
  }

  class Guard extends React.Component<{ children: Node }, { failed: boolean }> {
    override state = { failed: false };
    static getDerivedStateFromError() {
      return { failed: true };
    }
    override componentDidCatch(error: unknown) {
      fail(error);
    }
    override render() {
      return this.state.failed ? null : this.props.children;
    }
  }

  // Places a host element, gives it a closed shadow root that only this world holds, and draws into it.
  // `through` lets the pointer pass to the view, for a label that stands where the person clicks.
  // `close` is what the person closing a panel or a box does.
  function mount(spec: PlaceSpec, draw: (host: HTMLElement, id: string) => Node, through = false, close?: () => void) {
    if (off) throw off;
    // What of this package's own had the focus, which only this world sees: a box gives it back as it goes.
    const before = spec.place === 'beside' ? [...roots].map((shown) => shown.shadow.activeElement).find((element) => element !== null) : undefined;
    const id = unwrap<string>(raw.place(spec, close));
    const host = document.querySelector<HTMLElement>(`[data-cadflow-screen="${id}"]`);
    if (!host) throw coded('failed', 'cadflow could not find the place it made for this interface.');
    if (through) host.style.pointerEvents = 'none';
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.adoptedStyleSheets = [sheet];
    const container = document.createElement('div');
    container.className = 'contents';
    shadow.append(container);
    // Keys pressed in a text box or a list of the package's own stay there, and so do all keys in a box:
    // cadflow's bindings and Onshape's shortcuts leave them alone. Only this world sees inside the closed
    // root, so it says so.
    const staysHere = (target: EventTarget | null) => spec.place === 'beside' || typesText(target);
    shadow.addEventListener('focusin', (event) => raw.typing(spec.place === 'beside' ? 'box' : typesText(event.target)));
    shadow.addEventListener('focusout', () => raw.typing(false));
    for (const type of ['keydown', 'keyup', 'keypress']) {
      shadow.addEventListener(type, (event) => {
        if (staysHere(event.target)) event.stopPropagation();
      });
    }
    const entry = { root: createRoot(container), id, shadow };
    roots.add(entry);
    const render = () => entry.root.render(<Guard>{draw(host, id)}</Guard>);
    render();
    let open = true;
    return {
      id,
      render,
      close() {
        if (!open) return;
        open = false;
        // The host goes first, while a text box in it still holds the focus, which then goes back.
        const focused = shadow.activeElement !== null;
        raw.remove(id);
        if (focused && before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
        if (roots.delete(entry)) entry.root.unmount();
      },
    };
  }

  function Icon({ name, size = 16, ...props }: { name: string; size?: number } & React.SVGProps<SVGSVGElement>) {
    const node = typeof name === 'string' ? raw.icon(name) : null;
    if (!node) return <span aria-hidden style={{ display: 'inline-block', width: size, height: size }} />;
    return <LucideIcon iconNode={node as never} size={size} strokeWidth={1.75} aria-hidden {...(props as object)} />;
  }

  type Box = { left: number; top: number; width: number; height: number };
  // A floating panel's own smallest size, so its title and close button always fit.
  const smallest = { width: 160, height: 96 };
  // A press that moves less than this is a click, not a drag.
  const dragSlop = 3;

  type Move = { host: HTMLElement; moved: (box: Box, how: { done: boolean; sized: boolean }) => void };
  // The pointer handlers that move a floating panel's host, or size it, by a drag, and tell cadflow
  // where it went. cadflow keeps it inside the view and keeps where the drag ended. The drag lives
  // in a ref, so the package drawing its panel again mid-drag, as a timer does, does not end it.
  function useDrag({ host, moved }: Move, sized: boolean) {
    const ref = React.useRef<{ x: number; y: number; start: Box; box: Box | null } | null>(null);
    const end = (event: React.PointerEvent) => {
      const drag = ref.current;
      if (!drag) return;
      ref.current = null;
      if (drag.box) moved(drag.box, { done: true, sized });
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    };
    return {
      onPointerDown(event: React.PointerEvent) {
        // The title's own buttons, such as close, stay buttons.
        if (event.button !== 0 || (event.target as Element).closest('button')) return;
        event.preventDefault();
        // Pressed, the title takes the focus, so the arrow keys move the panel next.
        (event.currentTarget as HTMLElement).focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        const { left, top, width, height } = host.getBoundingClientRect();
        ref.current = { x: event.clientX, y: event.clientY, start: { left, top, width, height }, box: null };
      },
      onPointerMove(event: React.PointerEvent) {
        const drag = ref.current;
        if (!drag) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!drag.box && Math.hypot(dx, dy) < dragSlop) return;
        const { start } = drag;
        drag.box = sized
          ? { left: start.left, top: start.top, width: Math.max(smallest.width, start.width + dx), height: Math.max(smallest.height, start.height + dy) }
          : { ...start, left: start.left + dx, top: start.top + dy };
        moved(drag.box, { done: false, sized });
      },
      onPointerUp: end,
      onPointerCancel: end,
    };
  }

  // Arrow keys on a focused title move the panel a step, and with Shift size it, for anyone not
  // using a mouse. Onshape gets none of these keys.
  const keyStep = 16;
  const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  // A held arrow key moves the panel at each repeat, and the place is kept once the key is let go.
  function useKeys({ host, moved }: Move) {
    const pending = React.useRef<{ box: Box; sized: boolean } | null>(null);
    const keep = () => {
      const last = pending.current;
      pending.current = null;
      if (last) moved(last.box, { done: true, sized: last.sized });
    };
    return {
      onKeyDown(event: React.KeyboardEvent) {
        const way = arrows[event.key];
        if (!way || event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        event.stopPropagation();
        const { left, top, width, height } = host.getBoundingClientRect();
        const [dx, dy] = [way[0] * keyStep, way[1] * keyStep];
        const sized = event.shiftKey;
        const box = sized
          ? { left, top, width: Math.max(smallest.width, width + dx), height: Math.max(smallest.height, height + dy) }
          : { left: left + dx, top: top + dy, width, height };
        if (pending.current && pending.current.sized !== sized) keep();
        pending.current = { box, sized };
        moved(box, { done: false, sized });
      },
      onKeyUp(event: React.KeyboardEvent) {
        if (arrows[event.key] || event.key === 'Shift') keep();
      },
      onBlur: keep,
    };
  }

  function Frame({ title, onClose, move, children }: { title: string; onClose: () => void; move?: Move | undefined; children: Node }) {
    return move ? (
      <Movable title={title} onClose={onClose} move={move}>
        {children}
      </Movable>
    ) : (
      <Panel title={title} onClose={onClose}>
        {children}
      </Panel>
    );
  }

  function Movable({ move, ...rest }: { title: string; onClose: () => void; move: Move; children: Node }) {
    const drag = useDrag(move, false);
    const grip = useDrag(move, true);
    const keys = useKeys(move);
    const header = { ...drag, ...keys, tabIndex: 0, role: 'group', 'aria-label': `${rest.title}: arrow keys move the panel, Shift and arrow keys size it` };
    return <Panel {...rest} header={header} grip={grip} />;
  }

  function Panel({
    title,
    onClose,
    header,
    grip,
    children,
  }: {
    title: string;
    onClose: () => void;
    header?: React.HTMLAttributes<HTMLElement>;
    grip?: ReturnType<typeof useDrag>;
    children: Node;
  }) {
    return (
      <section className="screen-enter relative flex h-full min-h-0 flex-col overflow-hidden rounded-lg raised">
        <header
          className={`flex h-9 shrink-0 items-center gap-2 border-b border-border pr-1.5 pl-3 ${header ? 'cursor-grab touch-none outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing' : ''}`}
          {...header}
        >
          <h2 className="m-0 min-w-0 flex-1 truncate text-sm font-semibold">{title}</h2>
          {/* oxlint-disable-next-line cadflow/tooltips-from-ui -- this draws in a closed shadow root in Onshape's page, which the shared tooltip's portal cannot reach. */}
          <Button variant="ghost" size="icon-sm" aria-label={`Close ${title}`} title="Close" onClick={onClose}>
            <Icon name="x" size={14} />
          </Button>
        </header>
        <div className="min-h-0 flex-1 overflow-auto p-3">{children}</div>
        {grip ? <Grip {...grip} /> : null}
      </section>
    );
  }

  // The corner a floating panel is sized from: two short diagonal strokes, in the muted color.
  function Grip(handlers: ReturnType<typeof useDrag>) {
    return (
      <span
        aria-hidden
        className="absolute right-0 bottom-0 flex size-4 cursor-nwse-resize touch-none items-end justify-end p-0.5 text-muted-foreground"
        {...handlers}
      >
        <svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round">
          <path d="M7 1 1 7M7 4.5 4.5 7" />
        </svg>
      </span>
    );
  }

  function Label({ children }: { children: Node }) {
    return <div className="screen-enter max-w-64 rounded-md raised px-2 py-1 text-xs">{children}</div>;
  }

  // A point label stands above its point, with a dot on the point itself.
  function Pinned({ children }: { children: Node }) {
    return (
      <div className="flex flex-col items-center">
        <Label>{children}</Label>
        <span aria-hidden className="mt-1 size-2 rounded-full border-2 border-surface bg-primary" />
      </div>
    );
  }

  // What had the focus may go, or turn gray, as a package draws its box again, such as a button while it
  // works. The page would take the focus then, and Esc with it, so the frame takes it instead.
  function keepFocus(frame: HTMLElement): () => void {
    const shadowRoot = frame.getRootNode() as ShadowRoot;
    // autoFocus has put the focus in already.
    let last = shadowRoot.activeElement;
    const check = () => {
      if (!last || shadowRoot.activeElement === last) return;
      const gone = !last.isConnected || last.matches(':disabled') || !last.checkVisibility({ visibilityProperty: true });
      last = shadowRoot.activeElement;
      if (gone && !last) frame.focus({ preventScroll: true });
    };
    frame.addEventListener('focusin', (event) => (last = event.target as Element));
    // Only once it is known whether it left the box or the box lost it.
    frame.addEventListener('focusout', () => queueMicrotask(check));
    const changes = new MutationObserver(check);
    changes.observe(frame, { childList: true, subtree: true });
    return () => changes.disconnect();
  }

  // A box beside something: the package's own content in cadflow's frame. Esc pressed in it closes it,
  // unless something inside kept the key. It appears at once, as a key opens it more often than not.
  function Beside({ label, onEsc, children }: { label: string; onEsc: () => void; children: Node }) {
    const frame = React.useRef<HTMLDivElement>(null);
    React.useEffect(() => keepFocus(frame.current!), []);
    return (
      <div
        ref={frame}
        role="dialog"
        aria-label={label}
        tabIndex={-1}
        className="min-h-0 overflow-auto rounded-lg raised p-3 outline-none"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing && !event.defaultPrevented) onEsc();
        }}
      >
        {children}
      </div>
    );
  }

  type Where = { place: 'point'; at: Point } | { place: 'pointer' } | { place: 'beside'; at: unknown; label: string; onClose?: (() => void) | undefined };
  function show(where: Where, node: Node) {
    if (typeof where !== 'object' || where === null) throw invalid('Give show a place, such as { place: "point", at: [0, 0, 0] }.');
    let spec: PlaceSpec;
    const place = (where as { place: unknown }).place;
    if (place === 'side' || place === 'float') {
      throw invalid(`A ${place} panel is declared in your manifest's panels and drawn with cadflow.screen.panel, so its commands can show and close it.`);
    } else if (where.place === 'point') {
      if (!isPoint(where.at)) throw invalid('A point label needs at: [x, y, z], in millimeters.');
      spec = { place: 'point', at: where.at };
    } else if (where.place === 'pointer') {
      spec = { place: 'pointer' };
    } else if (where.place === 'beside') {
      const at = placesOf(where.at);
      if (!at) throw invalid("A box needs at: a point, [x, y, z] in millimeters, a selected thing, a list of them, or 'pointer'.");
      if (typeof where.label !== 'string' || where.label.trim() === '') throw invalid('A box needs a label, which says what it is for.');
      if (where.onClose !== undefined && typeof where.onClose !== 'function') throw invalid('onClose must be a function.');
      spec = { place: 'beside', at };
    } else {
      throw invalid('place must be point, pointer or beside.');
    }
    let current = node;
    const { label, onClose } = where.place === 'beside' ? where : {};
    const shown = mount(
      spec,
      (_host, id) =>
        label !== undefined ? (
          <Beside label={label} onEsc={() => raw.close(id)}>
            {current}
          </Beside>
        ) : where.place === 'point' ? (
          <Pinned>{current}</Pinned>
        ) : (
          <Label>{current}</Label>
        ),
      false,
      // Closed by the person, or as another tab of the document shows; never by the package's own close.
      () => {
        shown.close();
        onClose?.();
      },
    );
    return Object.freeze({
      render(next: Node) {
        current = next;
        shown.render();
      },
      move(at: Point) {
        if (spec.place !== 'point') throw invalid('Only a point label moves.');
        if (!isPoint(at)) throw invalid('Give move a point: [x, y, z], in millimeters.');
        raw.move(shown.id, at);
      },
      close: () => shown.close(),
    });
  }

  // A panel the manifest declares. Its show command runs `open`; its close command and its close
  // button both reach `byPerson` through cadflow, so the package hears of either through onClose and
  // cadflow logs what onClose throws.
  function panel(id: string, draw: () => Node, options: { onClose?: () => void } = {}) {
    if (typeof draw !== 'function') throw invalid('Give panel a function that answers what to draw.');
    if (options.onClose !== undefined && typeof options.onClose !== 'function') throw invalid('onClose must be a function.');
    let shown: ReturnType<typeof mount> | null = null;
    const take = () => {
      const was = shown;
      shown = null;
      was?.close();
      return was !== null;
    };
    const byPerson = () => {
      if (take()) options.onClose?.();
    };
    // draw runs as a component, so what it throws turns off this package's interface as any component's would.
    const Body = () => draw();
    const open = () => {
      if (shown) return;
      // The person can move and size a float panel, and cadflow keeps where they left it.
      const move = (host: HTMLElement, at: string): Move | undefined =>
        declared.place === 'float' ? { host, moved: (box, how) => raw.moveFloat(at, box, how) } : undefined;
      shown = mount(
        { place: 'panel', id },
        (host, at) => (
          <Frame title={declared.title} onClose={() => shown && raw.close(shown.id)} move={move(host, at)}>
            <Body />
          </Frame>
        ),
        false,
        byPerson,
      );
    };
    const declared = unwrap<{ title: string; place: 'side' | 'float' }>(raw.panel(String(id), open));
    return Object.freeze({
      show: open,
      close: () => void take(),
      render: () => shown?.render(),
      get shown() {
        return shown !== null;
      },
    });
  }

  function ProgressNote({ text, done, onCancel }: { text: string; done: number | undefined; onCancel?: () => void }) {
    return (
      <div role="status" className="screen-enter flex w-80 flex-col gap-2 rounded-lg raised p-3">
        <div className="flex items-center gap-3">
          <p className="m-0 min-w-0 flex-1 truncate text-sm">{text}</p>
          {onCancel && (
            <Button variant="outline" size="sm" onClick={onCancel}>
              Cancel
            </Button>
          )}
        </div>
        {done !== undefined && <Progress value={done} />}
      </div>
    );
  }

  function progress(text: string, options: { onCancel?: () => void } = {}) {
    if (typeof text !== 'string') throw invalid('Give progress the text to show.');
    if (options.onCancel !== undefined && typeof options.onCancel !== 'function') throw invalid('onCancel must be a function.');
    let state = { text, done: undefined as number | undefined };
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      shown.close();
    };
    const cancel =
      options.onCancel &&
      (() => {
        end();
        options.onCancel!();
      });
    const shown = mount({ place: 'message' }, () => <ProgressNote text={state.text} done={state.done} {...(cancel ? { onCancel: cancel } : {})} />);
    return Object.freeze({
      update(next: string, done?: number) {
        if (typeof next !== 'string') throw invalid('Give update the text to show.');
        if (done !== undefined && (typeof done !== 'number' || !Number.isFinite(done))) throw invalid('done is a number from 0 to 1.');
        state = { text: next, done: done === undefined ? undefined : Math.min(1, Math.max(0, done)) };
        if (!ended) shown.render();
      },
      end,
    });
  }

  function Question({ question, choices, answer }: { question: string; choices: string[]; answer: (choice: string | null) => void }) {
    const first = React.useRef<HTMLButtonElement>(null);
    React.useEffect(() => first.current?.focus({ preventScroll: true }), []);
    return (
      <div
        role="alertdialog"
        aria-label={question}
        className="screen-enter flex w-80 flex-col gap-3 rounded-lg raised p-3"
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.stopPropagation();
          answer(null);
        }}
      >
        <p className="m-0 text-sm">{question}</p>
        <div className="flex flex-wrap justify-end gap-2">
          {choices.map((choice, index) => (
            <Button key={choice} ref={index === 0 ? first : undefined} variant={index === 0 ? 'default' : 'outline'} onClick={() => answer(choice)}>
              {choice}
            </Button>
          ))}
        </div>
      </div>
    );
  }

  function ask(question: string, choices: string[]): Promise<string | null> {
    if (typeof question !== 'string' || question.trim() === '') return Promise.reject(invalid('Give ask a question.'));
    if (
      !Array.isArray(choices) ||
      choices.length < 1 ||
      choices.length > 4 ||
      !choices.every((c) => typeof c === 'string' && c.trim() !== '') ||
      new Set(choices).size !== choices.length
    ) {
      return Promise.reject(invalid('Give ask one to four different choices, each a short label that names its action.'));
    }
    // The question holds the keyboard and pointer until it is answered, so Esc always answers it,
    // wherever the focus is. Keys aimed at the question itself still reach its buttons.
    return new Promise((resolve, reject) => {
      let shown: ReturnType<typeof mount> | null = null;
      let release = () => {};
      let done = false;
      const answer = (choice: string | null) => {
        if (done) return;
        done = true;
        release();
        shown?.close();
        resolve(choice);
      };
      try {
        release = take((event) => {
          if (event.type !== 'end') return;
          // Given back because the interface failed: the question was not answered.
          if (off) {
            done = true;
            shown?.close();
            reject(off);
          } else answer(null);
        }, false);
        shown = mount({ place: 'message' }, () => <Question question={question} choices={[...choices]} answer={answer} />);
      } catch (error) {
        done = true;
        release();
        reject(error);
      }
    });
  }

  // Input over the view, for this package. `onEvent` gets each event, and `end` once cadflow ends it.
  function take(onEvent: (event: ScreenInput) => void, overView = true): () => void {
    if (off) throw off;
    let held = true;
    unwrap(
      raw.take((event) => {
        if (!held) return;
        if (event.type === 'end') held = false;
        onEvent(event);
      }, overView),
    );
    return () => {
      if (!held) return;
      held = false;
      raw.release();
    };
  }

  type KeyEvent = { key: string; code: string; shift: boolean; ctrl: boolean; alt: boolean; meta: boolean; repeat: boolean };
  type PointerEvent = { type: 'down' | 'move' | 'up' | 'click'; x: number; y: number; over: string | null; at?: Point | null };
  function takeInput(handlers: { key?: (event: KeyEvent) => unknown; pointer?: (event: PointerEvent) => unknown; end?: () => unknown }) {
    if (typeof handlers !== 'object' || handlers === null) throw invalid('Give takeInput the functions to call: key, pointer and end.');
    for (const name of ['key', 'pointer', 'end'] as const) {
      if (handlers[name] !== undefined && typeof handlers[name] !== 'function') throw invalid(`${name} must be a function.`);
    }
    let over: string | null = null;
    // A handler that throws is the package's own failure; input stays with it until Esc.
    const call = (fn: (() => unknown) | undefined) => {
      if (!fn) return;
      Promise.resolve()
        .then(fn)
        .catch((error: unknown) => console.error(error));
    };
    return take((event) => {
      if (event.type === 'over') over = event.id;
      else if (event.type === 'end') call(handlers.end);
      else if (event.type === 'key') {
        const { type: _, ...key } = event;
        call(handlers.key && (() => handlers.key!(key)));
      } else if (handlers.pointer) {
        const pointer = { type: event.phase, x: event.x, y: event.y, over: event.over === undefined ? over : event.over };
        if (event.phase !== 'click') call(() => handlers.pointer!(pointer));
        else
          void raw
            .pointAt(event.x, event.y)
            .then((answer) => call(() => handlers.pointer!({ ...pointer, at: 'value' in answer ? (answer.value as Point | null) : null })));
      }
    });
  }

  function PromptBar({ text, status, finish }: { text: string; status?: string | undefined; finish?: boolean | undefined }) {
    return (
      <div role="status" className="screen-enter flex items-center gap-3 rounded-lg raised py-1.5 pr-2 pl-3 text-sm">
        <span>{text}</span>
        {status === undefined ? null : <span className="text-muted-foreground tabular-nums">{status}</span>}
        {finish ? (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Kbd keys="Enter" /> to finish
          </span>
        ) : null}
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Kbd keys="Esc" /> to cancel
        </span>
      </div>
    );
  }

  type Picked = Item & { at: Point | null };
  function pick(options: { kind: Kind | Kind[]; prompt: string; filter?: (item: Item) => unknown; count?: unknown }): Promise<Picked | Picked[] | null> {
    let rules: ReturnType<typeof pickRules>;
    try {
      rules = pickRules(options);
    } catch (error) {
      return Promise.reject(error);
    }
    const { kinds, min, max, many } = rules;
    const { prompt, filter } = options;
    const wanted = kinds.join(' or ');
    return new Promise((resolve, reject) => {
      // What is under the pointer: the item and whether it can be picked, once known.
      let hover: { item: Item | null; ok: boolean } | null = null;
      let pending = false;
      let adding = false;
      let enter = false;
      let rereading = false;
      let again = false;
      let asked = 0;
      let done = false;
      let release = () => {};
      // The items picked so far, each with its numbered label where it was clicked.
      const picked: { item: Picked; mark: ReturnType<typeof mount> | null }[] = [];
      const isPicked = (item: Item) => picked.findIndex((entry) => same(entry.item, item));
      // What the item with Onshape's id under the pointer is, and whether it can be picked.
      const itemOf = async (id: string) => {
        const answer = await raw.geometry(id);
        return 'value' in answer ? (answer.value as Item | null) : null;
      };
      const assess = async (item: Item | null) => {
        let ok = item !== null && kinds.includes(item.kind);
        if (ok && filter) ok = Boolean(await filter(item!));
        return { item, ok };
      };
      const judge = async (id: string) => assess(await itemOf(id));
      const hint = () => {
        if (!hover) return null;
        if (!hover.item || !kinds.includes(hover.item.kind))
          return (
            <span className="text-muted-foreground">
              Not {kinds[0] === 'edge' ? 'an' : 'a'} {wanted}
            </span>
          );
        if (isPicked(hover.item) >= 0) return <span className="text-muted-foreground">{describe(hover.item)}, picked: click to take it off</span>;
        return hover.ok ? describe(hover.item) : <span className="text-muted-foreground">{describe(hover.item)} cannot be picked</span>;
      };
      let label: ReturnType<typeof mount> | null = null;
      let bar: ReturnType<typeof mount> | null = null;
      const redraw = () => {
        bar?.render();
        label?.render();
        for (const entry of picked) entry.mark?.render();
      };
      const finish = (settle: () => void) => {
        if (done) return;
        done = true;
        release();
        label?.close();
        bar?.close();
        for (const entry of picked) entry.mark?.close();
        settle();
      };
      // In an Assembly, moving onto the same face of another instance of the part sends no news, as
      // the id under the pointer is the same: while the pointer moves, the item is read again, one
      // read at a time and a task later, once Onshape has had the move, and judged again only when it
      // is another one. A move while the item is being read or judged reads once more after.
      const reread = () => {
        if (pending || rereading) return void (again = true);
        again = false;
        const shown = hover?.item;
        if (!shown?.path) return;
        rereading = true;
        const mine = asked;
        setTimeout(() => {
          if (done) return;
          void (async () => {
            const read = await raw.geometry(shown.id);
            const fresh = 'value' in read ? (read.value as Item | null) : null;
            const now = fresh && !same(fresh, shown) ? await judge(shown.id) : null;
            rereading = false;
            if (done) return;
            if (mine === asked && now?.item && !same(now.item, shown)) {
              hover = now;
              label?.render();
            }
            if (again) reread();
          })().catch((error: unknown) => finish(() => reject(error)));
        }, 0);
      };
      const answer = () => finish(() => resolve(many ? picked.map((entry) => entry.item) : picked[0]!.item));
      // The click takes the item Onshape shows under the pointer as it happens, and the point there,
      // both read at once, for an instance the rereads have not caught up with; it keeps the item
      // only if its filter says yes. It needs no news of the item first, so a click counts as soon
      // as the pick holds the pointer. A click while the one before is still being checked is ignored.
      const click = (event: Extract<ScreenInput, { type: 'pointer' }>) => {
        if (adding || !event.over) return;
        adding = true;
        const before = hover;
        const reading = itemOf(event.over);
        const pointing = raw.pointAt(event.x, event.y);
        pointing.catch(() => {});
        void (async () => {
          const fresh = await reading;
          const now = fresh && before?.item && same(fresh, before.item) ? before : await assess(fresh);
          const item = now.item;
          if (done) return;
          const index = item ? isPicked(item) : -1;
          if (index >= 0) picked.splice(index, 1)[0]!.mark?.close();
          else if (item && now.ok) {
            const point = await pointing;
            if (done) return;
            const entry: (typeof picked)[number] = { item: { ...item, at: 'value' in point ? (point.value as Point | null) : null }, mark: null };
            picked.push(entry);
            if (picked.length >= max) return answer();
            if (entry.item.at) entry.mark = mount({ place: 'point', at: entry.item.at }, () => <Pinned>{picked.indexOf(entry) + 1}</Pinned>, true);
          }
          adding = false;
          if (enter) {
            enter = false;
            if (many && picked.length >= min) return answer();
          }
          redraw();
        })().catch((error: unknown) => finish(() => reject(error)));
      };
      try {
        label = mount({ place: 'pointer' }, () => {
          const shown = hint();
          return shown === null ? null : <Label>{shown}</Label>;
        });
        release = take((event) => {
          if (event.type === 'end') return finish(() => (off ? reject(off) : resolve(null)));
          if (event.type === 'key') {
            // An Enter while a click is still being added counts once that click has settled.
            if (many && event.key === 'Enter') {
              if (adding) enter = true;
              else if (picked.length >= min) answer();
            }
            return;
          }
          if (event.type === 'over') {
            const mine = ++asked;
            pending = event.id !== null;
            hover = null;
            label?.render();
            if (event.id === null) return;
            void judge(event.id)
              .then((judged) => {
                if (mine !== asked || done) return;
                pending = false;
                hover = judged;
                label?.render();
                if (again) reread();
              })
              .catch((error: unknown) => finish(() => reject(error)));
            return;
          }
          if (event.type === 'pointer' && event.phase === 'move') return reread();
          if (event.type === 'pointer' && event.phase === 'click') click(event);
        });
        bar = mount({ place: 'prompt' }, () => {
          if (!many) return <PromptBar text={prompt} />;
          const of = max === Infinity ? '' : ` of ${max === min ? max : `up to ${max}`}`;
          return <PromptBar text={prompt} status={`${picked.length}${of} picked`} finish={picked.length >= min} />;
        });
      } catch (error) {
        finish(() => reject(error));
      }
    });
  }

  // A row in each matching feature dialog that opens: drawn as the dialog's rows show, and gone with
  // the dialog. Its world is the package's, so the package keeps what the person chose there.
  function dialogRow(options: { feature?: unknown; after?: unknown }, draw: (dialog: Omit<DialogShown, 'dialog'>) => Node) {
    if (off) throw off;
    if (typeof draw !== 'function') throw invalid('Give dialogRow a function that answers what to draw.');
    const given = typeof options === 'object' && options !== null ? { feature: options.feature, after: options.after } : options;
    const shown = new Map<string, ReturnType<typeof mount>>();
    const key: string = unwrap(
      raw.dialogRow(given, ({ dialog, ...open }) => {
        if (shown.has(dialog) || off) return;
        // draw runs as a component, so what it throws turns off this package's interface as any component's would.
        const Body = () => draw(open);
        try {
          const entry = mount(
            { place: 'dialog', row: key, dialog },
            () => <Body />,
            false,
            () => {
              shown.delete(dialog);
              entry.close();
            },
          );
          shown.set(dialog, entry);
        } catch (error) {
          // The dialog closed as its row was made: there is nothing to show it in.
          if ((error as { code?: string }).code !== 'gone') throw error;
        }
      }),
    );
    let removed = false;
    return Object.freeze({
      render: () => {
        for (const entry of shown.values()) entry.render();
      },
      remove: () => {
        if (removed) return;
        removed = true;
        for (const entry of shown.values()) entry.close();
        shown.clear();
        raw.dialogRowRemove(key);
      },
    });
  }

  const ui = Object.freeze({ Button, Input, Kbd, NativeSelect, Progress, Switch, Textarea });
  return Object.freeze({
    React,
    ui,
    Icon,
    show,
    panel,
    progress,
    ask,
    pick,
    takeInput,
    topRow: (item: unknown) => {
      unwrap(raw.topRow(item ?? null));
    },
    toolbar: (items: unknown) => {
      unwrap(raw.toolbar(items));
    },
    menu: (items: unknown) => {
      unwrap(raw.menu(items));
    },
    dialogRow,
  });
}

(globalThis as { __cadflowScreen?: unknown }).__cadflowScreen = makeScreen;
