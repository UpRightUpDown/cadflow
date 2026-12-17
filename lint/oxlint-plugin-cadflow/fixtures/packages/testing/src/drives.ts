declare const contents: { sendInputEvent(event: object): void };
contents.sendInputEvent({ type: 'mouseDown', x: 1, y: 1 });
declare const page: { send(method: string, params?: object): Promise<unknown> };
void page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 1, y: 1 });
