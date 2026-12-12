declare const button: HTMLElement;
declare const contents: { sendInputEvent(event: object): void };
button.click();
button.dispatchEvent(new MouseEvent('click'));
contents.sendInputEvent({ type: 'keyDown', keyCode: 'A' });
button.dispatchEvent(new CustomEvent('cadflow-ready'));
