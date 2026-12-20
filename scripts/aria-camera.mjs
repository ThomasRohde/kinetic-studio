export function photograph() {
  const fit = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)
  const orbit = (centre, radius, yaw, elevation) => {
    const a = (yaw * Math.PI) / 180,
      e = (elevation * Math.PI) / 180,
      h = radius * Math.cos(e)
    return [
      centre[0] + h * Math.sin(a),
      centre[1] - h * Math.cos(a),
      centre[2] + radius * Math.sin(e),
      ...centre,
    ]
  }
  const shots = [
    [3.8, (t) => orbit(fit([0, 2, 56], [8, -4, 63], t), 749 - 100 * t, -19 + 24 * t, 24 + 6 * t)],
    [6.9, (t) => orbit(fit([-86, -42, 64], [125, -42, 61], t), 203 - 14 * t, -61 + 19 * t, 13 + 8 * t)],
    [8.52, (t) => orbit(fit([206, 23, 87], [183, 35, 102], t), 206 + 46 * t, 67 + 11 * t, 19 + 7 * t)],
    [11.36, (t) => orbit(fit([73, 24, 111], [133, 0, 85], t), 265 - 51 * t, 43 - 11 * t, 41 - 18 * t)],
    [14.96, (t) => orbit(fit([121, -39, 67], [80, -40, 64], t), 151 - 20 * t, -22 + 42 * t, 10 + t * 7)],
    [17.71, (t) => orbit(fit([-19, -32, 56], [47, -38, 55], t), 488 - 64 * t, 4 - 13 * t, 78 - 17 * t)],
    [20.36, (t) => orbit(fit([-20, -30, 65], [70, -34, 61], t), 349 - 32 * t, 49 - 11 * t, 15 + 2 * t)],
    [24, (t) => orbit(fit([13, -4, 53], [0, 2, 56], t), 613 + 136 * t, 8 - 27 * t, 35 - 11 * t)],
  ]
  const keys = Array.from({ length: 6 }, () => [])
  let from = 0
  for (const [end, at] of shots) {
    const to = Math.round(end * 60)
    for (let i = from; i < to || i === 1440; i++) {
      if ((i - from) % 3 && i !== to - 1 && i !== 1440) continue
      const t = (i - from) / (to - from)
      const frame = at(t * 0.3 + 0.7 * t * t * (3 - 2 * t))
      frame.forEach((value, k) =>
        keys[k].push({
          time: i / 60,
          value: +value.toFixed(5),
          interpolation: i === to - 1 && to < 1440 ? 'step' : 'linear',
        }),
      )
    }
    from = to
  }
  return keys.map((list, i) => ({
    kind: 'keys',
    id: 'lens-' + i,
    targetId: '$camera',
    property: i < 3 ? 'cameraPosition' : 'cameraTarget',
    axis: 'xyz'[i % 3],
    keys: list,
  }))
}
