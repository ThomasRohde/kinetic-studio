// Tiny 3×2 canvas fixtures, drawn locally in two solid colors. Browser ICC
// profiles were removed from the JPEG/WebP fixtures to keep these bytes small.
const encoded = {
  png: 'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAYAAACddGYaAAAAGUlEQVR4AWKS9Ov4D8NMDECwynEGkGRgAAAAAP//Ubt//gAAAAZJREFUAwB3kAdSd73tpAAAAABJRU5ErkJggg==',
  jpeg: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAACAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAcEAEAAgIDAQAAAAAAAAAAAAABAgMABQQGQSH/xAAUAQEAAAAAAAAAAAAAAAAAAAAH/8QAHREAAAUFAAAAAAAAAAAAAAAAAAECA7EEMzRxcv/aAAwDAQACEQMRAD8AnjtFFPH2VNdFMK4uu182MIgMpcSqUn56qq+quMYxdo8ZvkoBk/dVs5H/2Q==',
  webp: 'UklGRkwAAABXRUJQVlA4IEAAAAAQAgCdASoDAAIAAUAmJagCdLoAAzv7+nQAAP70qyPc//0+LRY/LNk/f/Eu4z2v0Q8fBZ8oX//+hRLezysY1dAA',
}
export function fixture(format: keyof typeof encoded = 'png') {
  return new Blob([Uint8Array.from(Buffer.from(encoded[format], 'base64'))], { type: 'image/' + format })
}
export const bitmap = () => ({ width: 3, height: 2, close() {} })

// A short struck tone generated locally. No recorded sample or codec is
// required to exercise PCM transport in a fresh browser profile.
export function waveFixture({ frames = 12000, channels = 2, rate = 48000, pitch = 740 } = {}) {
  const length = frames * channels * 2
  const data = new Uint8Array(44 + length)
  const v = new DataView(data.buffer)
  const tag = (at: number, value: string) => data.set(new TextEncoder().encode(value), at)
  tag(0, 'RIFF')
  v.setUint32(4, 36 + length, true)
  tag(8, 'WAVEfmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, channels, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * channels * 2, true)
  v.setUint16(32, channels * 2, true)
  v.setUint16(34, 16, true)
  tag(36, 'data')
  v.setUint32(40, length, true)
  for (let i = 0; i < frames; i++) {
    const time = i / rate
    const x = Math.sin(2 * Math.PI * pitch * time) * (1 - Math.exp(-time * 900)) * Math.exp(-time * 18)
    for (let c = 0; c < channels; c++)
      v.setInt16(44 + (i * channels + c) * 2, Math.round((c ? 15000 : 25000) * x), true)
  }
  return data
}
