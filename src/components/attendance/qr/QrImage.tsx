'use client'

// A QR drawn from a token, as an image (prints cleanly, no canvas on the page).
import React, { useEffect, useState } from 'react'
import QRCode from 'qrcode'

export default function QrImage({ value, size = 168, className = '', label }: { value: string; size?: number; className?: string; label: string }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    QRCode.toDataURL(value, { margin: 1, width: size * 2, errorCorrectionLevel: 'M' }).then(url => { if (live) setSrc(url) })
    return () => { live = false }
  }, [value, size])
  if (!src) return <span className={`inline-block bg-slate-100 ${className}`} style={{ width: size, height: size }} aria-hidden />
  // A data URL drawn here: next/image has nothing to optimise.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} width={size} height={size} alt={label} className={className} style={{ imageRendering: 'pixelated' }} />
}
