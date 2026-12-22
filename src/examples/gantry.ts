import type { Command, Vec3 } from '../core'

// Original redistribution fixture. Millimetres, Z up. Named parts and
// independent dimensions also serve as the public adapter smoke test.
export function gantry() {
  const commands: Command[] = []
  const paint = {
    navy: '#294254',
    rail: '#bacbd1',
    orange: '#ef8735',
    white: '#e9eadb',
    teal: '#17bdaa',
    dark: '#14252f',
  }
  for (const [id, color] of Object.entries(paint))
    commands.push({
      op: 'material',
      id,
      material: { color, roughness: 0.43, metalness: id === 'rail' ? 0.82 : 0.25 },
    })
  type Node = Extract<Command, { op: 'create' }>['node']
  function add(
    id: string,
    parentId: string | null,
    position: Vec3,
    size: Vec3 | null,
    materialId: keyof typeof paint = 'navy',
    semantic?: Node['semantic'],
  ) {
    commands.push({
      op: 'create',
      node: {
        id,
        name: id.replaceAll('_', ' '),
        parentId,
        position,
        semantic,
        ...(size
          ? { geometry: { kind: 'box', width: size[0], depth: size[1], height: size[2] }, materialId }
          : {}),
      },
    })
  }
  add('gantry', null, [0, 0, 0], null, 'navy', {
    role: 'Bridge crane',
    interactionId: 'hoist',
    point: [-2240, -950, 1200],
  })
  add('bed', 'gantry', [0, 0, 95], [6400, 2800, 190])
  add('deck', 'gantry', [0, 0, 205], [6260, 2660, 30], 'rail')
  for (const sign of [-1, 1]) {
    const x = sign * 2800
    for (const side of [-1, 1]) {
      const id = (sign < 0 ? 'west' : 'east') + (side < 0 ? '_near' : '_far')
      add(id + '_foot', 'gantry', [x, side * 870, 340], [520, 540, 240])
      add(id + '_post', 'gantry', [x, side * 870, 2050], [234, 234, 3300], 'orange')
      add(id + '_collar', 'gantry', [x, side * 870, 3350], [316, 316, 230])
      add(id + '_lamp', 'gantry', [x, side * 870, 3850], [184, 184, 200], 'teal')
    }
    add('head_' + sign, 'gantry', [x, 0, 3660], [380, 2300, 180])
    add('rail_' + sign, 'gantry', [0, sign * 420, 3540], [5500, 160, 260], 'orange')
    add('lip_' + sign, 'gantry', [0, sign * 420, 3700], [5650, 215, 60], 'dark')
    add('edge_' + sign, 'gantry', [0, sign * 1160, 231], [5000, 44, 20], 'orange')
  }
  add('power_box', 'gantry', [-1730, -850, 1145], [1580, 440, 1850], 'navy', {
    collision: 'manual',
    proxies: [{ kind: 'box', size: [1580, 440, 1850] }],
    role: 'Service cabinet',
    interactionId: 'power',
    point: [0, -220, 0],
  })
  add('door', 'power_box', [0, -230, 0], [1420, 40, 1690], 'white')
  add('fascia', 'power_box', [0, -256, 410], [1190, 28, 420], 'dark')
  for (let i = 0; i < 5; i++)
    add('key_' + i, 'power_box', [-440 + i * 220, -290, 410], [112, 52, 134], i === 3 ? 'orange' : 'teal')
  add('handle', 'power_box', [535, -280, -115], [76, 90, 365], 'dark')
  add('truck', 'gantry', [-1090, 0, 3810], [950, 1300, 220], 'teal', { jointAxis: [1, 0, 0] })
  add('motor', 'truck', [0, 0, 230], [760, 810, 290])
  add('cable', 'truck', [0, 0, -1030], [48, 48, 2060], 'dark')
  add('load', 'truck', [0, 0, -2340], [520, 470, 470], 'orange', { jointAxis: [0, 0, 1] })
  add('stripe', 'load', [0, 0, -65], [540, 485, 84], 'dark')
  add('loadCase', 'load', [0, 0, -525], [1000, 825, 595], 'teal', { role: 'Cargo', lod: 'preserve' })
  for (const x of [-347, 347]) add('band_' + x, 'load', [x, 0, -525], [90, 847, 616], 'navy')
  for (const sign of [-1, 1]) {
    const id = sign < 0 ? 'gate0' : 'gate2'
    add(id, 'gantry', [sign * 535, 1190, 885], [1040, 100, 1330], 'orange', {
      collision: 'box',
      independent: true,
      role: 'Safety gate',
    })
    add(id + '_window', id, [0, -55, 0], [860, 40, 820])
  }
  commands.push({
    op: 'attachment',
    attachment: { id: 'sling', targetId: 'load', position: [0, 0, -820], axis: [0, 0, -1] },
  })
  function slide(targetId: string, axis: 'x' | 'z', from: number, to: number) {
    commands.push({
      op: 'motion',
      motion: {
        kind: 'keys',
        targetId,
        id: 'move_' + targetId,
        property: 'position',
        axis,
        keys: [
          { time: 0, value: from },
          { time: 4, value: to },
        ],
      },
    })
  }
  slide('truck', 'x', -1090, 1780)
  slide('load', 'z', -2340, -1170)
  slide('gate0', 'x', -535, -1950)
  slide('gate2', 'x', 535, 1950)
  commands.push(
    {
      op: 'motion',
      motion: {
        kind: 'keys',
        targetId: 'cable',
        id: 'reeve',
        property: 'scale',
        axis: 'z',
        keys: [
          { time: 0, value: 1 },
          { time: 4, value: 890 / 2060 },
        ],
      },
    },
    { op: 'update', id: 'cable', patch: { pivot: [0, 0, 1030] } },
    {
      op: 'timeline',
      patch: {
        duration: 4,
        fps: 24,
        loop: true,
        actions: [
          {
            id: 'crane.travel',
            name: 'Trolley travel',
            rangeSeconds: [0, 4],
            playback: 'normalized',
            bindings: [{ partId: 'truck', property: 'position' }],
          },
          {
            id: 'crane.lift',
            name: 'Lift and reeve',
            rangeSeconds: [0, 4],
            playback: 'normalized',
            bindings: [
              { partId: 'load', property: 'position' },
              { partId: 'cable', property: 'scale' },
            ],
          },
          {
            id: 'gate.open',
            name: 'Open safety gate',
            rangeSeconds: [0, 4],
            bindings: [
              { partId: 'gate0', property: 'position' },
              { partId: 'gate2', property: 'position' },
            ],
          },
        ],
      },
    },
    { op: 'camera', patch: { position: [5620, -10100, 6350], target: [0, 0, 1950], fov: 36 } },
  )
  return [{ label: 'Gantry', commands }]
}
