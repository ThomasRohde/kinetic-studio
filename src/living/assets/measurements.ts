// Measurements from the same preflight as local imports. The registry only
// covers reviewed hashes. The optional KINETIC_MODEL_CORPUS test checks them.
export type Measurements = {
  rig: 'humanoid' | 'quadruped' | 'rigid' | 'morph'
  triangles: number
  joints: number
  materials: number
  textures: number
  resolution: [number, number]
  clips: string[]
  decodedBytes: number
  sourceMm: [number, number, number]
}
const models = {
  Stag: {
    rig: 'quadruped',
    triangles: 3670,
    joints: 38,
    materials: 5,
    textures: 0,
    resolution: [0, 0],
    clips: ['Walk', 'Idle', 'Eating', 'Gallop'],
    decodedBytes: 1149008,
    sourceMm: [2536.086, 4837.318, 5378.247],
  },
  Deer: {
    rig: 'quadruped',
    triangles: 2098,
    joints: 46,
    materials: 7,
    textures: 0,
    resolution: [0, 0],
    clips: ['Walk', 'Idle', 'Eating', 'Gallop'],
    decodedBytes: 953876,
    sourceMm: [1458.981, 4397.316, 4274.085],
  },
  Wolf: {
    rig: 'quadruped',
    triangles: 1962,
    joints: 51,
    materials: 4,
    textures: 0,
    resolution: [0, 0],
    clips: ['Walk', 'Idle', 'Eating', 'Gallop'],
    decodedBytes: 718548,
    sourceMm: [1056.011, 5274.368, 2673.936],
  },
  Fox: {
    rig: 'quadruped',
    triangles: 576,
    joints: 24,
    materials: 1,
    textures: 1,
    resolution: [1024, 1024],
    clips: ['Survey', 'Walk', 'Run'],
    decodedBytes: 5726134,
    sourceMm: [25185.436, 154719.866, 79028.942],
  },
  RiggedFigure: {
    rig: 'humanoid',
    triangles: 256,
    joints: 19,
    materials: 1,
    textures: 0,
    resolution: [0, 0],
    clips: ['Clip 1'],
    decodedBytes: 26680,
    sourceMm: [1178.922, 325.896, 1449.92],
  },
  Lantern: {
    rig: 'rigid',
    triangles: 5394,
    joints: 0,
    materials: 1,
    textures: 4,
    resolution: [2048, 2048],
    clips: [],
    decodedBytes: 89742174,
    sourceMm: [15491.199, 4631.42, 25664.219],
  },
  WaterBottle: {
    rig: 'rigid',
    triangles: 4510,
    joints: 0,
    materials: 1,
    textures: 4,
    resolution: [2048, 2048],
    clips: [],
    decodedBytes: 89654958,
    sourceMm: [108.9, 108.9, 260.441],
  },
  AnimatedMorphCube: {
    rig: 'morph',
    triangles: 12,
    joints: 0,
    materials: 1,
    textures: 0,
    resolution: [0, 0],
    clips: ['Square'],
    decodedBytes: 4356,
    sourceMm: [2000, 2000, 2000],
  },
  DiffuseTransmissionPlant: {
    rig: 'rigid',
    triangles: 68409,
    joints: 0,
    materials: 3,
    textures: 7,
    resolution: [1024, 1024],
    clips: ['Clip 1'],
    decodedBytes: 37519974,
    sourceMm: [701.157, 657.387, 841.179],
  },
  ToyCar: {
    rig: 'rigid',
    triangles: 108936,
    joints: 0,
    materials: 3,
    textures: 8,
    resolution: [1024, 1024],
    clips: [],
    decodedBytes: 40135595,
    sourceMm: [73.443, 73.962, 28.823],
  },
  BarramundiFish: {
    rig: 'rigid',
    triangles: 3864,
    joints: 0,
    materials: 1,
    textures: 3,
    resolution: [2048, 2048],
    clips: [],
    decodedBytes: 67260256,
    sourceMm: [142.904, 643.111, 287.507],
  },
  Avocado: {
    rig: 'rigid',
    triangles: 682,
    joints: 0,
    materials: 1,
    textures: 3,
    resolution: [2048, 2048],
    clips: [],
    decodedBytes: 67136536,
    sourceMm: [42.562, 27.618, 62.896],
  },
} satisfies Record<string, Measurements>
export type ModelKey = keyof typeof models
export function measurements(key: ModelKey, scale: number) {
  const values = models[key]
  return { ...values, dimensionsMm: values.sourceMm.map((v) => Math.round(v * scale * 100) / 100) }
}
