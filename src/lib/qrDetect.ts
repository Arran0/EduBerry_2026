/**
 * Reads a QR from a camera frame or a picture: the browser's BarcodeDetector
 * where there is one, and jsQR (loaded only then) where there isn't, as on
 * iPhones. Used by the QR scanner sheet (components/attendance/qr/ScanSheet) on the
 * class register and the staff report (ported from EdZee).
 */

export type QrDetector = (source: CanvasImageSource, w: number, h: number) => Promise<string | null>

interface BarcodeDetectorLike { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> }

export async function makeQrDetector(canvas: HTMLCanvasElement): Promise<QrDetector> {
  const BD = (globalThis as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => BarcodeDetectorLike }).BarcodeDetector
  if (BD) {
    try {
      const d = new BD({ formats: ['qr_code'] })
      return async (source) => (await d.detect(source))[0]?.rawValue ?? null
    } catch { /* not for QR on this browser: fall through */ }
  }
  const jsQR = (await import('jsqr')).default
  return async (source, w, h) => {
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx || !w || !h) return null
    canvas.width = w; canvas.height = h
    ctx.drawImage(source, 0, 0, w, h)
    const img = ctx.getImageData(0, 0, w, h)
    return jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' })?.data ?? null
  }
}

/** Whether this browser can open a camera at all (the decoding works everywhere). */
export function hasCamera(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
}
