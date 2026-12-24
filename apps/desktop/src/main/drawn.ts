import { once } from 'node:events';
import type { NativeImage, WebContents } from 'electron';
import { OperationError } from '@cadflow/runtime/operations';

export const windowNotDrawn = 'The window is not drawn: it is covered, minimized or on a locked screen, or its page is busy.';

// A page draws its next frame within a screen refresh, or as soon as it is shown. One that draws
// none in this long is not drawn: its window is covered, minimized or on a locked screen, or the
// page is busy, as while it loads a large document or moves to another address.
const frameWait = 5000;

// Runs in the page. It answers after the page has drawn a frame of what it holds now: two animation
// frames, as the first comes before the frame is drawn. A page not yet shown waits to be shown.
// With `motion`, motion that ends and is running a frame later, once the page has drawn its latest
// state, finishes first, so a card growing in is pictured whole.
// The page gives up after the same wait as the picture and takes back its listener and frame
// requests, so a picture that times out leaves nothing in the page, which may be Onshape's.
const frameScript = (motion: boolean) => `(async () => {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ${frameWait});
  const until = (start) => new Promise((done, fail) => {
    const undo = start(done);
    stop.signal.addEventListener('abort', () => { undo(); fail(); }, { once: true });
  });
  const frame = () => until((done) => { const id = requestAnimationFrame(done); return () => cancelAnimationFrame(id); });
  try {
    if (document.visibilityState !== 'visible') await until((shown) => { document.addEventListener('visibilitychange', shown, { once: true }); return () => document.removeEventListener('visibilitychange', shown); });
    ${motion ? "await frame(); await until((done) => { Promise.all(document.getAnimations().filter((each) => each.playState === 'running' && each.effect?.getComputedTiming().endTime !== Infinity).map((each) => each.finished.catch(() => {}))).then(done); return () => {}; });" : ''}
    await frame();
    await frame();
  } finally {
    clearTimeout(timer);
  }
})()`;

/**
 * A picture of a page, taken once it has drawn a frame of what it holds now. A page that draws no
 * frame, or gives an empty picture, fails with `notDrawn`.
 */
export async function picture(contents: WebContents, notDrawn: string, { motion = false } = {}): Promise<NativeImage> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(reject, frameWait);
  });
  // A page that moves to another address draws no more, and drops the script it was running, as
  // Onshape's start page does when it sends you to sign in. The wait starts again in the next page.
  const stop = new AbortController();
  // The main frame runs the script at once. The page's own executeJavaScript first waits for loading
  // to end, and a page still loading is drawn all the same.
  const take = async (): Promise<NativeImage> => {
    const moved = once(contents, 'did-navigate', { signal: stop.signal }).then(() => false);
    // Reached in a promise, so a page gone before this try fails it rather than throwing past `moved`.
    const drawn = Promise.resolve()
      .then(() => contents.mainFrame.executeJavaScript(frameScript(motion)))
      .then(
        () => true,
        (error: unknown) => {
          if (contents.isDestroyed()) throw error;
          return moved;
        },
      );
    return (await Promise.race([drawn, moved])) ? contents.capturePage() : take();
  };
  let image: NativeImage;
  try {
    image = await Promise.race([take(), late]);
  } catch {
    throw new OperationError('not-on-screen', notDrawn);
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
  if (image.isEmpty()) throw new OperationError('not-on-screen', notDrawn);
  return image;
}
