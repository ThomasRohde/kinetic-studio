/** A reproducible listening fixture, separate from the published gallery.
 * Eight exchangeable shoes. Test the same short pull, pause, fast return
 * and reversal under load. Every pair occupies exactly three seconds. */
export function benchCommands() {
  const finishes = [
    ['fabric', '#8cb5bc', 0.69],
    ['nylon', '#ffa25b', 0.42],
    ['leather', '#a96543', 0.65],
    ['rubber', '#424754', 0.77],
    ['slidingMetal', '#b1c8cc', 0.43],
    ['cable', '#f3c59a', 0.67],
    ['scrape', '#bf8165', 0.89],
    ['belt', '#75919a', 0.57],
  ]
  const commands = [
    { op: 'timeline', patch: { duration: 24, fps: 24, loop: false } },
    { op: 'camera', patch: { position: [63, -210, 386], target: [0, 0, 9], fov: 43 } },
    { op: 'mix', patch: { seed: 32744, room: 0.09, spatial: 0.55, gain: 2.5 } },
  ]
  const box = (width, depth, height) => ({ kind: 'box', width, depth, height })
  const pin = (radius, height) => ({ kind: 'cylinder', radius, height, segments: 32 })
  const add = (id, name, position, geometry, color, parentId = null, metalness = 0.5, roughness = 0.38) => {
    commands.push({
      op: 'create',
      node: { id, name, parentId, position, geometry, material: { color, metalness, roughness } },
    })
  }
  add('base', 'Anodized test bed', [0, 0, -6], box(236, 232, 12), '#263343')
  for (const x of [-111, 111])
    for (const y of [-109, 109])
      add('foot.' + x + '.' + y, 'Countersunk screw', [x, y, 0.6], pin(3.4, 1.2), '#8698aa')
  finishes.forEach(([id, paint, roughness], i) => {
    const y = 94.5 - 27 * i
    const name = id === 'slidingMetal' ? 'Sliding metal' : id[0].toUpperCase() + id.slice(1)
    const rail = 'rail-' + id
    const metal = i === 4 || i === 5 || i === 6
    add(
      rail,
      name + ' · fixed contact',
      [0, y, 1.8],
      box(185, 15, 3.6),
      paint,
      null,
      metal ? 0.73 : 0.09,
      roughness,
    )
    for (const x of [-96, 96]) {
      add(id + '.end.' + x, 'Guide cap', [x, y, 4.2], box(7, 18, 8.4), '#17212b')
      add(id + '.pin.' + x, 'Clamp', [x, y, 9], pin(1.7, 1.2), '#a6b0bd')
    }
    add(id, name + ' · moving shoe', [-68, y, 6.6], box(25, 17, 6), '#dae1e2')
    add(id + '.handle', 'Grip', [0, 0, 6], pin(6.7, 6), paint, id, 0.27, 0.54)
    add(id + '.mark', 'Pointer', [8, 0, 3.4], box(1.2, 15, 0.8), '#233444', id)
    const keys = [
      [0, -68],
      [0.075, -68],
      [0.73, -26],
      [0.94, -26],
      [1.56, 68],
      [2.11, -38],
      [2.7, -68],
      [3, -68],
    ].map(([time, value]) => ({ time: i * 3 + time, value, interpolation: 'smooth' }))
    commands.push(
      {
        op: 'motion',
        motion: { kind: 'keys', id: id + '.pull', targetId: id, property: 'position', axis: 'x', keys },
      },
      {
        op: 'sound',
        ids: [id],
        patch: {
          preset: metal ? 'steel' : 'felt',
          impact: 0,
          roughness,
          bindings: [
            {
              kind: 'friction',
              material: id,
              otherId: rail,
              axis: 'x',
              property: 'position',
              pressure: 1,
              reference: 223,
            },
          ],
        },
      },
    )
  })
  return commands
}
