import { nativeImage, type NativeImage } from 'electron';
import { OperationError } from '@cadflow/runtime/operations';
import type { ShellWindow } from './shell-window.ts';

// Draws `top` over `bottom` at a point, blending by the top picture's alpha. Both bitmaps hold four
// bytes a pixel with alpha last, whatever the color order.
function blend(bottom: Buffer, width: number, top: Buffer, topWidth: number, topHeight: number, column: number, row: number, opaque: boolean): void {
  const columns = Math.min(width - column, topWidth);
  if (columns <= 0) return;
  const rows = Math.min(topHeight, bottom.length / 4 / width - row);
  for (let y = 0; y < rows; y++) {
    if (opaque) {
      top.copy(bottom, ((y + row) * width + column) * 4, y * topWidth * 4, (y * topWidth + columns) * 4);
      continue;
    }
    for (let x = 0; x < columns; x++) {
      const from = (y * topWidth + x) * 4;
      const to = ((y + row) * width + column + x) * 4;
      const alpha = top[from + 3]! / 255;
      for (let c = 0; c < 3; c++) bottom[to + c] = Math.round(top[from + c]! * alpha + bottom[to + c]! * (1 - alpha));
      bottom[to + 3] = 255;
    }
  }
}

/**
 * Each visible page has its own native view. Put them back at their positions before drawing
 * the palette or another screen over the whole arrangement.
 */
export async function windowPicture(shell: ShellWindow): Promise<{ png: string; width: number; height: number }> {
  // A minimized window draws nothing new: its pages keep their last frame, or none.
  if (shell.window.isMinimized()) throw new OperationError('not-on-screen', 'The window is minimized: restore it first.');
  const parts = await shell.capture().catch((error: unknown) => {
    if (error instanceof OperationError) throw error;
    throw new OperationError('not-on-screen', 'The window is not drawn: it is covered, minimized or on a locked screen.');
  });
  const { width, height } = parts.shell.getSize();
  if (width === 0 || height === 0) throw new OperationError('not-on-screen', 'The window is not drawn.');
  const scale = height / shell.window.getContentBounds().height;
  const canvas = Buffer.from(parts.shell.toBitmap());
  const lay = (image: NativeImage, x: number, y: number, opaque: boolean) => {
    const size = image.getSize();
    blend(canvas, width, image.toBitmap(), size.width, size.height, Math.round(x * scale), Math.round(y * scale), opaque);
  };
  for (const { image, bounds } of parts.pages) lay(image, bounds.x, bounds.y, true);
  if (parts.overlay) lay(parts.overlay.image, parts.overlay.bounds.x, parts.overlay.bounds.y, false);
  const png = nativeImage.createFromBitmap(canvas, { width, height }).toPNG();
  return { png: png.toString('base64'), width, height };
}
