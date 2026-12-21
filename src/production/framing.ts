/** The same even-pixel gate drives the monitor aspect and manual export defaults.
 * This preference lasts for the active project only. It never changes a saved lens. */
export const frames = [
  ['1920', 1920, 1080, 'Full HD', '16:9'],
  ['portrait', 1080, 1920, 'Portrait', '9:16'],
  ['square', 1080, 1080, 'Square', '1:1'],
  ['fourThree', 1440, 1080, '4:3', '4:3'],
  ['vertical', 1080, 1350, '4:5', '4:5'],
  ['photo', 1620, 1080, '3:2', '3:2'],
  ['flat', 1998, 1080, '1.85:1', '1.85:1'],
  ['scope', 1912, 800, '2.39:1', '2.39:1'],
] as const

export function shotSize(gate: string) {
  const [, width, height] = frames.find((entry) => entry[4] === gate) ?? frames[0]
  return { width, height }
}

export function defaultGuides() {
  return { gate: '16:9', safe: false, thirds: false }
}
