// Whether a key pressed in an element is the element's own, and so must not run a binding: it types
// text, or it moves a list, where a letter goes to an option and the arrows step through them. The
// tab's preload and each package's world both ask, so they import this one copy; each bundles its own.
const notText = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit']);

export function typesText(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement) return !notText.has(target.type);
  return target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
}
