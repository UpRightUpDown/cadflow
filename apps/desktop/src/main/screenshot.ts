import { nativeImage, type NativeImage } from 'electron';
import { OperationError } from '@cadflow/runtime/operations';
import type { ShellWindow } from './shell-window.ts';

// Draws `top` over `bottom` at a row, blending by the top picture's alpha. Both bitmaps hold four
// bytes a pixel with alpha last, whatever the colour order.
function blend(bottom: Buffer, width: number, top: Buffer, topWidth: number, topHeight: number, row: number, opaque: boolean): void {
  const columns = Math.min(width, topWidth);
  const rows = Math.min(topHeight, bottom.length / 4 / width - row);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const from = (y * topWidth + x) * 4;
      const to = ((y + row) * width + x) * 4;
      const alpha = opaque ? 1 : top[from + 3]! / 255;
      for (let c = 0; c < 3; c++) bottom[to + c] = Math.round(top[from + c]! * alpha + bottom[to + c]! * (1 - alpha));
      bottom[to + 3] = 255;
    }
  }
}

/**
 * A picture of the window as a person sees it: the shell, the tab below it and any open screen
 * over both. Each is its own page, so they are pictured apart and put together here.
 */
export async function windowPicture(shell: ShellWindow): Promise<{ png: string; width: number; height: number }> {
  // A minimised window draws nothing new: its pages keep their last frame, or none.
  if (shell.window.isMinimized()) throw new OperationError('not-on-screen', 'The window is minimised: restore it first.');
  const parts = await shell.capture().catch((error: unknown) => {
    if (error instanceof OperationError) throw error;
    throw new OperationError('not-on-screen', 'The window is not drawn: it is covered, minimised or on a locked screen.');
  });
  const { width, height } = parts.shell.getSize();
  if (width === 0 || height === 0) throw new OperationError('not-on-screen', 'The window is not drawn.');
  const scale = height / shell.window.getContentBounds().height;
  const canvas = Buffer.from(parts.shell.toBitmap());
  const lay = (image: NativeImage | null, top: number, opaque: boolean) => {
    if (!image) return;
    const size = image.getSize();
    blend(canvas, width, image.toBitmap(), size.width, size.height, Math.round(top * scale), opaque);
  };
  lay(parts.tab, parts.top, true);
  lay(parts.overlay, shell.overlayTop(), false);
  const png = nativeImage.createFromBitmap(canvas, { width, height }).toPNG();
  return { png: png.toString('base64'), width, height };
}
