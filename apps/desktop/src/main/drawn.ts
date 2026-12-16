import type { NativeImage, WebContents } from 'electron';
import { OperationError } from '@cadflow/runtime/operations';

// A page draws its next frame within a screen refresh, or as soon as it is shown. One that draws
// none in this long is not drawn: its window is covered, minimized or on a locked screen, or the
// page is stuck.
const frameWait = 5000;

// Runs in the page. It answers after the page has drawn a frame of what it holds now: two animation
// frames, as the first comes before the frame is drawn. A page not yet shown waits to be shown.
// With `motion`, motion that is running and ends finishes first, so a card growing in is pictured whole.
const frameScript = (motion: boolean) => `(async () => {
  if (document.visibilityState !== 'visible') await new Promise((shown) => document.addEventListener('visibilitychange', shown, { once: true }));
  ${motion ? "await Promise.all(document.getAnimations().filter((each) => each.playState === 'running' && each.effect?.getComputedTiming().endTime !== Infinity).map((each) => each.finished.catch(() => {})));" : ''}
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
})()`;

/**
 * A picture of a page, taken once it has drawn a frame of what it holds now. A page that draws no
 * frame, or gives an empty picture, fails with `notDrawn`.
 */
export async function picture(contents: WebContents, notDrawn: string, { motion = false } = {}): Promise<NativeImage> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new OperationError('not-on-screen', notDrawn)), frameWait);
  });
  try {
    await Promise.race([contents.executeJavaScript(frameScript(motion)), late]);
  } catch (error) {
    if (error instanceof OperationError) throw error;
    throw new OperationError('not-on-screen', notDrawn);
  } finally {
    clearTimeout(timer);
  }
  const image = await contents.capturePage().catch(() => null);
  if (!image || image.isEmpty()) throw new OperationError('not-on-screen', notDrawn);
  return image;
}
