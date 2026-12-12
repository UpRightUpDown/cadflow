declare const contents: { sendInputEvent(event: object): void };
contents.sendInputEvent({ type: 'mouseDown', x: 1, y: 1 });
