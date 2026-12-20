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
