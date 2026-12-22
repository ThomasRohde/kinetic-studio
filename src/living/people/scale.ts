import { applyCommands, createDocument, type Command, type SceneDocument } from '../../core'
import { operatorMechanism, operatorPerson, personSchema, type Person, type Point } from './schema'

// One common industrial bay. The clearance profiles use the same camera,
// light, placement and valve geometry, down to the last millimetre.
export const scaleBodies = [
  personSchema.parse({
    ...operatorPerson,
    height: 1580,
    suit: '#268785',
    nose: 0.94,
    jaw: 0.92,
    hairstyle: 'ponytail',
    hair: '#673e27',
    skin: '#9b5941',
    seed: 25,
  }),
  operatorPerson,
  personSchema.parse({
    ...operatorPerson,
    height: 1950,
    suit: '#d38d18',
    jaw: 1.13,
    face: 1.07,
    hair: '#272624',
    skin: '#8e5135',
    seed: 31,
  }),
]
const paint = {
  wall: '#193344',
  seam: '#0e202e',
  mat: '#405766',
  rim: '#70848c',
  tick: '#a2bbc5',
  ink: '#dde9ea',
  signal: '#fdb64b',
  deck: '#314b5d',
}
const digits: Record<string, string> = {
  0: 'abcdef',
  1: 'bc',
  5: 'afgcd',
  7: 'abc',
  8: 'abcdefg',
  9: 'abcdfg',
}
function view(position: Point, target: Point, fov: number): SceneDocument['camera'] {
  return { position, target, fov, projection: 'perspective' }
}
function stage(id: string, title: string, camera: SceneDocument['camera'], duration: number) {
  const commands: Command[] = [
    { op: 'timeline', patch: { fps: 24, duration, loop: false } },
    {
      op: 'lighting',
      patch: {
        azimuth: 52,
        background: '#92afc3',
        elevation: 36,
        envIntensity: 0.74,
        environment: 'showroom',
        exposure: 1.05,
        intensity: 1,
        shadows: true,
      },
    },
    { op: 'camera', patch: camera },
    { op: 'bookmark', bookmark: { id: 'master', name: 'Fixed comparison', camera } },
    {
      op: 'shot',
      shot: {
        id: 'entry',
        name: 'Reference',
        start: 0,
        end: id === 'scale' ? 2 : 8,
        from: id === 'scale' ? camera : view([5030, -2580, 1610], [0, -595, 1165], 34),
        transition: 'cut',
      },
    },
    {
      op: 'shot',
      shot: {
        id: 'pose',
        name: 'Compare fit',
        start: id === 'scale' ? 2 : 8,
        end: id === 'scale' ? 3 : 26,
        from: id === 'scale' ? view([2140, 1890, 1750], [1250, 0, 1240], 30) : camera,
        transition: 'cut',
      },
    },
    {
      op: 'shot',
      shot: {
        id: 'exit',
        name: 'Review',
        start: id === 'scale' ? 3 : 26,
        end: duration,
        from:
          id === 'scale'
            ? view([-2040, 1870, 1660], [-1240, 0, 1530], 31)
            : view([3190, 1150, 2010], [0, 20, 1610], 32),
        transition: 'cut',
      },
    },
  ]
  function box(name: string, position: Point, size: Point, color: string) {
    const [width, depth, height] = size
    commands.push({
      op: 'create',
      node: {
        id: 'part-' + commands.length,
        name,
        position,
        geometry: { kind: 'box', width, depth, height },
        material: { color, roughness: 0.72, metalness: 0.18 },
      },
    })
  }
  function label(x: number, y: number, z: number, number: number) {
    const text = number.toString()
    const strips: [number, number, number, number][] = [
      [0, 42, 37, 8],
      [21, 21, 8, 36],
      [21, -21, 8, 36],
      [0, -42, 37, 8],
      [-21, -21, 8, 36],
      [-21, 21, 8, 36],
      [0, 0, 37, 8],
    ]
    box('Scale label', [x, y - 6, z], [366, 10, 135], paint.seam)
    for (const [i, d] of Array.from(text).entries()) {
      for (const segment of digits[d]) {
        const [dx, dz, w, h] = strips[segment.charCodeAt(0) - 97]
        box('Millimetres', [x - (i - 1.5) * 75 - dx, y + 1, z + dz], [w, 4, h], paint.ink)
      }
    }
  }
  return { commands, box, label, done: () => applyCommands(createDocument(title, id), commands) }
}
function inspectionPose() {
  const pose: NonNullable<Person['pose']> = []
  for (const name of ['Left', 'Right']) {
    const sign = name === 'Right' ? 1 : -1
    pose.push(
      { bone: name + 'UpperArm', rotation: [-4, -11 * sign, 0] },
      { bone: name + 'LowerArm', rotation: [9, 3 * sign, 0] },
      { bone: name + 'Hand', rotation: [0, -2 * sign, 8 * sign] },
      { bone: name + 'Thumb1', rotation: [-9, 3 * sign, 0] },
      { bone: name + 'Thumb3', rotation: [0, -14 * sign, 0] },
    )
    for (const [i, digit] of ['Index', 'Middle', 'Ring', 'Little'].entries()) {
      for (const [j, angle] of [5, 17, 14].entries())
        pose.push({
          bone: name + digit + (j + 1),
          rotation: [0, sign * angle * (1 + 0.14 * i), 0],
        })
    }
  }
  return pose
}
export function lineUp() {
  const { commands, box, label, done } = stage(
    'scale',
    'STATURE    /    MILLIMETRES',
    view([0, 4400, 1020], [0, 0, 943], 33.2),
    4,
  )
  box('Gauge wall', [0, -475, 1100], [6300, 40, 3600], paint.wall)
  box('Plinth', [0, -62, -139], [6100, 910, 278], paint.deck)
  for (let i = 0; i < scaleBodies.length; i++) {
    const source = scaleBodies[i],
      x = (1 - i) * 1240
    const options = personSchema.parse({
      ...source,
      helmet: false,
      action: 'rest',
      variation: false,
      pose: inspectionPose(),
    })
    commands.push({
      op: 'create',
      node: {
        id: 'person-' + options.height,
        name: 'Reference ' + options.height + ' mm',
        position: [x, 0, 0],
        living: { kind: 'person', options },
      },
    })
    box('Panel joint', [x + 620, -450, 1120], [12, 10, 2450], paint.seam)
    box('Floor strip', [x, 397, -10], [1180, 12, 16], options.suit)
    box('Datum', [x + 437, -16, 1015], [6, 14, 2030], paint.tick)
    for (let n = 0; n <= 20; n++)
      box(
        'Scale ' + n * 100,
        [x + 403 + (n % 5 ? 16 : 0), -8, n * 100],
        [n % 5 ? 36 : 68, 14, n % 5 ? 4 : 8],
        n % 5 ? paint.rim : paint.ink,
      )
    box('Crown gauge', [x + 241, 2, options.height], [406, 14, 7], paint.signal)
    box('Reference mark', [x + 445, 5, options.height], [24, 18, 24], paint.signal)
    label(x, 408, -111, options.height)
  }
  return done()
}
export function cabin(person: Person) {
  const { commands, box, done } = stage(
    'bay-' + person.height,
    'OPERATOR    /    ' + person.height + ' MM',
    view([4330, -740, 1725], [0, 105, 1430], 30.8),
    32,
  )
  commands.push(
    {
      op: 'create',
      node: { id: 'wheel', name: 'Service deck', living: { kind: 'mechanism', options: operatorMechanism } },
    },
    {
      op: 'create',
      node: {
        id: 'operator',
        name: 'Operator ' + person.height + ' mm',
        living: { kind: 'person', options: person, mechanismId: 'wheel' },
      },
    },
  )
  commands.push({
    op: 'bookmark',
    bookmark: {
      id: 'contact',
      name: 'Wrist and collar',
      camera: view([1580, 358, 1800], [170, 444, 1750], 23),
    },
  })
  box('Service floor', [0, 0, -40], [11000, 9500, 80], paint.deck)
  box('Cabin lining', [-928, 0, 1710], [54, 9700, 3960], paint.wall)
  for (let i = -5; i <= 5; i++) {
    box('Backing joint', [-890, i * 482, 1860], [23, 14, 3700], paint.seam)
    box('Vent', [-857, 965, i * 29 + 1790], [51, 391, 13], paint.mat)
  }
  for (const y of [-697, 1250]) {
    box('Column', [-800, y, 1310], [118, 108, 2620], paint.mat)
    box('Column edge', [-734, y, 1310], [21, 123, 2620], paint.rim)
    box('Canopy rail', [0, y, 2640], [1700, 121, 94], paint.mat)
  }
  for (const z of [540, 1540, 2540]) box('Metric datum', [-878, 98, z], [15, 2035, 5], paint.tick)
  box('Cabin roof', [0, 277, 2711], [1830, 2090, 64], paint.mat)
  box('Trim', [881, 277, 2660], [37, 2080, 31], paint.signal)
  box('Upper rail', [-786, 277, 2500], [105, 1960, 78], paint.deck)
  box('Task lamp', [-735, -150, 2460], [22, 575, 35], paint.ink)
  return done()
}
