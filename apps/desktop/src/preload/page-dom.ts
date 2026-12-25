// Where packages' interfaces sit in a tab's page, and the input they take. The page
// runtime decides what goes where from what the toolkit reads of Onshape's page; this only moves
// cadflow's own elements and listens. Each host element gets a shadow root from its package's world.
import type { PanelPlace } from '@cadflow/contracts/page';
import type { Bounds, DomInput, PageDom, Slot, Theme } from '@cadflow/runtime/page-screen';
import { sideWidth, standBeside, type Side } from '@cadflow/runtime/page-screen';

const attribute = 'data-cadflow-screen';

function box(element: HTMLElement, style: Partial<CSSStyleDeclaration>): HTMLElement {
  Object.assign(element.style, style);
  return element;
}

// A floating panel in its corner's stack: a column that gives up height once the stack fills the
// view, so the frame inside shrinks with it and its body scrolls. It keeps its first 200 pixels, so
// a tall panel does not squeeze a short one beside it down to its title.
const stacked: Partial<CSSStyleDeclaration> = { display: 'flex', flexDirection: 'column', minHeight: 'calc-size(max-content, min(size, 200px))' };
const isCorner = (slot: Slot) => slot.startsWith('top-') || slot.startsWith('bottom-');

export function pageDom(tell: { typing: (on: boolean) => void; holding: (on: boolean) => void }): PageDom {
  const make = (style: Partial<CSSStyleDeclaration>) => box(document.createElement('div'), { position: 'absolute', pointerEvents: 'none', ...style });
  const stack = (style: Partial<CSSStyleDeclaration>) =>
    make({ display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px', maxWidth: '50%', maxHeight: '100%', boxSizing: 'border-box', ...style });
  // One fixed layer over the page, made when the first host is, holding every slot. The toolkit
  // moves it to where it stacks in Onshape's page.
  let root: HTMLElement | null = null;
  const slots = {} as Record<Slot | 'view', HTMLElement>;
  function ensure(): void {
    // The toolkit moves the layer into Onshape's page, which can take it away with its own
    // elements: it comes back to the end of the page, holding its hosts, until moved again.
    if (root) {
      if (!root.isConnected) document.documentElement.append(root);
      return;
    }
    root = box(document.createElement('div'), { position: 'fixed', inset: '0', pointerEvents: 'none', contain: 'layout style' });
    root.setAttribute('data-cadflow-screens', '');
    slots.side = box(
      make({ display: 'flex', flexDirection: 'column', gap: '8px', padding: '8px', right: '0', bottom: '0', width: `${sideWidth}px`, boxSizing: 'border-box' }),
      { position: 'fixed' },
    );
    // Not `hidden`, which a text box focused past the edge would scroll, and everything in the view with it.
    slots.view = make({ overflow: 'clip' });
    slots['top-left'] = stack({ top: '0', left: '0' });
    slots['top-right'] = stack({ top: '0', right: '0', alignItems: 'flex-end' });
    slots['bottom-left'] = stack({ bottom: '0', left: '0', flexDirection: 'column-reverse' });
    slots['bottom-right'] = stack({ bottom: '0', right: '0', alignItems: 'flex-end', flexDirection: 'column-reverse' });
    slots.prompt = stack({ top: '0', left: '50%', transform: 'translateX(-50%)', alignItems: 'center' });
    slots.message = stack({ bottom: '0', left: '50%', transform: 'translateX(-50%)', alignItems: 'center', flexDirection: 'column-reverse', padding: '16px' });
    slots.point = make({ inset: '0' });
    slots.pointer = make({ inset: '0' });
    slots.beside = make({ inset: '0' });
    // A row for one of Onshape's dialogs waits here, unseen, until the toolkit moves it into the dialog.
    slots.dialog = make({ display: 'none' });
    slots.view.append(
      slots.point,
      slots.pointer,
      slots['top-left'],
      slots['top-right'],
      slots['bottom-left'],
      slots['bottom-right'],
      slots.prompt,
      slots.message,
      // Last, over the rest: the person has just opened it.
      slots.beside,
    );
    root.append(slots.side, slots.view, slots.dialog);
    document.documentElement.append(root);
  }

  let theme: Theme = 'light';
  let next = 1;
  const nonce = Math.random().toString(36).slice(2);
  interface Placed {
    element: HTMLElement;
    slot: Slot;
    place?: PanelPlace;
    /** For a box: what it stands beside, and what had the focus as it opened, which gets it back. */
    beside?: Bounds | null;
    /** For a box: the side it stands at, kept from when its content was first drawn. */
    side?: Side;
    before?: Element | null;
  }
  const hosts = new Map<string, Placed>();

  // Measured again whenever its content makes it taller, so it stays inside the view as it grows.
  function standBox(host: Placed): void {
    const { element, beside } = host;
    if (beside === undefined) return;
    const room = { width: slots.view.clientWidth, height: slots.view.clientHeight };
    const middle = { left: room.width / 2, top: room.height / 2, right: room.width / 2, bottom: room.height / 2 };
    const size = { width: element.offsetWidth, height: element.offsetHeight };
    const { x, y, side } = standBeside(room, beside ?? middle, size, host.side);
    if (size.height > 0) host.side = side;
    Object.assign(element.style, { left: `${x}px`, top: `${y}px` });
  }
  const grown = new ResizeObserver((entries) => {
    for (const { target } of entries) for (const host of hosts.values()) if (host.element === target) standBox(host);
  });

  // A floating panel the person moved stands in the view, its distance kept from the corner it is
  // nearest; it moves in from the edges when the view is too small for it there. It stays in its
  // corner's stack, where a drag's pointer capture keeps working, and is placed against the layer
  // over the page, which holds fixed elements as the window does.
  function stand(element: HTMLElement, place: PanelPlace): void {
    const [vertical, horizontal] = place.corner.split('-') as ['top' | 'bottom', 'left' | 'right'];
    const room = slots.view.getBoundingClientRect();
    // A panel the person has not sized stays as wide as its corner's stack lets it, half the view.
    // It is measured at the layer's top left, where nothing squeezes it, and then put in place.
    Object.assign(element.style, {
      position: 'fixed',
      left: '0',
      right: '',
      top: '0',
      bottom: '',
      width: place.width === undefined ? '' : `${Math.min(place.width, room.width)}px`,
      height: place.height === undefined ? '' : `${Math.min(place.height, room.height)}px`,
      maxWidth: `${place.width === undefined ? room.width / 2 : room.width}px`,
      maxHeight: `${room.height}px`,
      // A column, so the frame inside shrinks to the cap and its body scrolls.
      display: 'flex',
      flexDirection: 'column',
    });
    // So a panel kept from a wider window still fits in this one.
    const x = Math.max(0, Math.min(place.x, room.width - element.offsetWidth));
    const y = Math.max(0, Math.min(place.y, room.height - element.offsetHeight));
    Object.assign(element.style, {
      left: '',
      top: '',
      [horizontal]: `${(horizontal === 'left' ? room.left : window.innerWidth - room.right) + x}px`,
      [vertical]: `${(vertical === 'top' ? room.top : window.innerHeight - room.bottom) + y}px`,
    });
  }

  // The listeners go on before Onshape's code runs, so they hear input first; they pass everything
  // on while no package holds input.
  let taking: ((event: DomInput) => boolean) | null = null;
  const onHost = (target: EventTarget | null) => target instanceof Element && target.closest(`[${attribute}]`) !== null;
  const hear = (kind: DomInput['kind']) => (event: Event) => {
    if (!taking) return;
    const key = event as KeyboardEvent;
    const pointer = event as PointerEvent;
    const input: DomInput = {
      kind,
      key: key.key ?? '',
      code: key.code ?? '',
      shift: key.shiftKey,
      ctrl: key.ctrlKey,
      alt: key.altKey,
      meta: key.metaKey,
      repeat: key.repeat ?? false,
      x: pointer.clientX ?? 0,
      y: pointer.clientY ?? 0,
      button: pointer.button ?? 0,
      buttons: pointer.buttons ?? 0,
      onHost: onHost(event.target),
    };
    if (!taking(input)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const kinds: [string, DomInput['kind']][] = [
    ['keydown', 'keydown'],
    ['keyup', 'keyup'],
    ['pointerdown', 'pointerdown'],
    ['pointermove', 'pointermove'],
    ['pointerup', 'pointerup'],
    ['mousedown', 'mousedown'],
    ['mouseup', 'mouseup'],
    ['click', 'click'],
    ['dblclick', 'click'],
  ];
  for (const [type, kind] of kinds) window.addEventListener(type, hear(kind), true);

  return {
    host(slot) {
      ensure();
      const id = `${nonce}-${next++}`;
      const element = box(document.createElement('div'), {
        pointerEvents: 'auto',
        ...(slot === 'side' ? { flex: '1 1 0', minHeight: '0' } : {}),
        ...(slot === 'point' || slot === 'pointer' ? { position: 'absolute', left: '0', top: '0', visibility: 'hidden' } : {}),
        ...(isCorner(slot) ? stacked : {}),
        // A box as wide as the side column, in a view with the room; taller than the view, it scrolls.
        ...(slot === 'beside'
          ? {
              position: 'absolute',
              boxSizing: 'border-box',
              width: `min(${sideWidth}px, calc(100% - 16px))`,
              maxHeight: 'calc(100% - 16px)',
              display: 'flex',
              flexDirection: 'column',
            }
          : {}),
        // A row in a dialog: the host's stylesheet resets `display` to `inline`, so it is set here.
        ...(slot === 'dialog' ? { display: 'block' } : {}),
      });
      element.setAttribute(attribute, id);
      element.setAttribute('data-theme', theme);
      slots[slot].append(element);
      hosts.set(id, { element, slot, ...(slot === 'beside' ? { before: document.activeElement } : {}) });
      return id;
    },
    remove(id) {
      const host = hosts.get(id);
      if (!host) return;
      const { element, before } = host;
      // A text box that goes with its host takes the focus with it, and no focusout may come.
      const focused = element === document.activeElement || element.contains(document.activeElement);
      if (focused) tell.typing(false);
      grown.unobserve(element);
      element.remove();
      hosts.delete(id);
      if (focused && before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    },
    layout(view, top) {
      if (!root) return;
      ensure();
      const area = view ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
      Object.assign(slots.view.style, { left: `${area.left}px`, top: `${area.top}px`, width: `${area.width}px`, height: `${area.height}px` });
      slots.side.style.top = `${top}px`;
      for (const host of hosts.values()) {
        if (host.place) stand(host.element, host.place);
        standBox(host);
      }
    },
    beside(id, what) {
      const host = hosts.get(id);
      if (!host) return;
      host.beside = what;
      standBox(host);
      grown.observe(host.element);
    },
    at(id, x, y, shown) {
      const host = hosts.get(id);
      if (!host) return;
      // A point label stands centered above its point, with its dot on it; a pointer label sits below and right of the pointer.
      const anchor = host.slot === 'point' ? ' translate(-50%, calc(-100% + 4px))' : '';
      host.element.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)${anchor}`;
      host.element.style.visibility = shown ? 'visible' : 'hidden';
    },
    float(id, place) {
      const host = hosts.get(id);
      if (!host) return;
      if (place) {
        host.place = place;
        stand(host.element, place);
        return;
      }
      if (!host.place) return;
      delete host.place;
      for (const name of ['position', 'left', 'right', 'top', 'bottom', 'width', 'height', 'maxWidth', 'maxHeight', 'display', 'flexDirection'] as const)
        host.element.style[name] = '';
      box(host.element, stacked);
    },
    theme(next) {
      theme = next;
      for (const { element } of hosts.values()) element.setAttribute('data-theme', theme);
    },
    input(fn) {
      taking = fn;
      tell.holding(true);
      return () => {
        if (taking !== fn) return;
        taking = null;
        tell.holding(false);
      };
    },
    typing: (on) => tell.typing(on),
    pointer(fn) {
      const moved = (event: PointerEvent) => fn(event.clientX, event.clientY);
      window.addEventListener('pointermove', moved, { capture: true, passive: true });
      return () => window.removeEventListener('pointermove', moved, { capture: true });
    },
    resized(fn) {
      window.addEventListener('resize', fn);
      return () => window.removeEventListener('resize', fn);
    },
  };
}
