import { cam, load } from './kit.mjs'
const { industrialWoodland, flight, groundRecipe } = await load('living/nature/schema')
const { animalView } = await load('living/nature/paths')
export function surround(set, perch, orientation, exclusions = [], season = 'summer') {
  const { d, actor, audio, mark } = set
  d.climate = {
    sky: 'uplands',
    clouds: 0.49,
    direction: 225,
    gust: 0.31,
    mist: 0.132,
    speed: 1.55,
    keys: [
      [6, 2.4],
      [13, 3.8],
      [17, 2.8],
      [23, 0.18],
      [30, 0.05],
      [34, 1.08],
      [40, 4.8],
      [44, 6.65],
      [47, 7.5],
      [53, 3.3],
      [57, 1.9],
      [62, 1.4],
      [69, 0.37],
      [76, 2.6],
      [78, 1.5],
    ].map(([time, speed]) => ({ time, speed })),
  }
  Object.assign(d.lighting, {
    environment: 'showroom',
    envIntensity: 0.42,
    azimuth: 119,
    elevation: 36,
    intensity: 1.45,
    exposure: 0.98,
    background: '#8faabc',
    bloom: { enabled: true, strength: 0.09, threshold: 1.85 },
    rendering: { quality: 'high', toneMapping: 'aces', contactShadows: 0.5, occlusion: 0.83 },
  })
  const options = { ...industrialWoodland, season, windResponse: 1.14, exclusions }
  actor('glade', 'Forest  /  The returning birch', 'terrain', options)
  actor('rook', 'Raven  /  First flight', 'animal', { ...flight, scale: 1.08 }, perch, [0, 0, orientation])
  const fallow = {
    motion: 'walk',
    species: 'elk',
    distance: 20400,
    duration: 78,
    seed: 236,
    terrain: groundRecipe(options),
    path: [
      [41000, -24800],
      [49700, -22100],
      [61200, -23500],
    ],
  }
  actor('visitor', 'Bull elk  /  East crossing', 'animal', fallow)
  audio('glade', -2, 'felt')
  audio('rook', 0, 'felt')
  audio('visitor', -6, 'felt')
  d.sound.mix = { seed: 6311, room: 0.07, spatial: 0.82 }
  const focus = (t, z = 220) => {
    const [x, y, h] = animalView(flight, t).position
    const theta = (orientation * Math.PI) / 180
    return [
      Math.round(perch[0] + x * Math.cos(theta) - y * Math.sin(theta)),
      Math.round(perch[1] + y * Math.cos(theta) + x * Math.sin(theta)),
      Math.round(perch[2] + h + z),
    ]
  }
  const flightCam = (t, off, fov = 31, z = 220) => {
    const target = focus(t, z)
    return cam(
      target.map((v, i) => v + off[i]),
      target,
      fov,
    )
  }
  mark('perch', 'Perch  /  43 s', flightCam(43, [812, -1160, 415], 29))
  mark('glade', 'Grasses  /  15 s', cam([18500, -24700, 370], [23100, -22500, 800], 38))
  mark('top', 'Forest plan', cam([4170, -2100, 304000], [0, 0, 0], 49))
  return { focus, flightCam }
}
