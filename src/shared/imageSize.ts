export type PixelSize = { width: number; height: number }

/** Reads the pixel size from a GIF or WebP header. Null for anything else. */
export function headerImageSize(bytes: Uint8Array): PixelSize | null {
  const text = (start: number, length: number): string => String.fromCharCode(...bytes.subarray(start, start + length))
  const byte = (index: number): number => bytes[index] ?? 0
  const two = (index: number): number => byte(index) | (byte(index + 1) << 8)
  const three = (index: number): number => two(index) | (byte(index + 2) << 16)
  if (bytes.length >= 10 && (text(0, 6) === 'GIF87a' || text(0, 6) === 'GIF89a')) return sized(two(6), two(8))
  if (bytes.length < 30 || text(0, 4) !== 'RIFF' || text(8, 4) !== 'WEBP') return null
  const chunk = text(12, 4)
  if (chunk === 'VP8X') return sized(three(24) + 1, three(27) + 1)
  if (chunk === 'VP8L' && byte(20) === 0x2f) {
    const bits = byte(21) + byte(22) * 0x100 + byte(23) * 0x10000 + byte(24) * 0x1000000
    return sized((bits & 0x3fff) + 1, (Math.floor(bits / 0x4000) & 0x3fff) + 1)
  }
  if (chunk === 'VP8 ' && byte(23) === 0x9d && byte(24) === 0x01 && byte(25) === 0x2a) return sized(two(26) & 0x3fff, two(28) & 0x3fff)
  return null
}

function sized(width: number, height: number): PixelSize | null {
  return width > 0 && height > 0 ? { width, height } : null
}
