import { ipcRenderer } from 'electron';
import { channels } from '@cadflow/contracts/channels';
import { typesText } from '../package-screen/types-text.ts';

// Whether typing into the focused element types text, looking inside open shadow roots. A focused
// frame counts, because what is focused inside it cannot be seen from here, and a key typed into a
// text box must type.
function focusTypesText(element: Element | null): boolean {
  let active = element;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return typesText(active) || active instanceof HTMLIFrameElement;
}

/**
 * Tells the main process whether the focus is in a text box, so a key that types text is not
 * taken for a command. It only listens; it never changes the page. It answers the function a package's interface
 * calls when the focus goes in or out of a text box of its own, which only that package's world sees.
 */
export function reportTextFocus(): (typing: boolean) => void {
  let last = false;
  // Focus inside a package's interface is behind a closed shadow root, which only its world can see into.
  let inPackage = false;
  const report = (element: Element | null) => {
    const now = focusTypesText(element) || (inPackage && element !== null && element.closest('[data-cadflow-screen]') !== null);
    if (now !== last) ipcRenderer.send(channels.editable, now);
    last = now;
  };
  window.addEventListener('focusin', () => report(document.activeElement), true);
  window.addEventListener('focusout', (event) => report(event.relatedTarget instanceof Element ? event.relatedTarget : null), true);
  return (typing) => {
    inPackage = typing;
    report(document.activeElement);
  };
}
