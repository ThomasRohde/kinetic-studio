// A continuous camera for the editor and a separate, closer cut for 16:9.
// Each row holds seconds, aim x/y/z, distance, bearing and elevation. The
// non-uniform Hermite curve follows the lift without overshooting its stops.
const reveal = [
  [0, 0, 69, 45, 649, 36, 16],
  [1.25, 0, 71, 41, 666, 46, 9],
  [2.83, 0, 78, 42, 730, 59, 10],
  [3.7, 0, 79, 51, 751, 64, 13],
  [4.52, 0, 68, 95, 708, 64, 14],
  [5.4, 0, 19, 132, 723, 56, 11],
  [6.45, 0, -6, 148, 739, 41, 6],
  [7.64, 1, -11, 156, 736, 24, 2],
  [9, 1, -15, 157, 724, 7, 0],
  [10.8, 5, -18, 157, 731, -18, 4],
  [12.9, 1, -11, 155, 761, -40, 14],
  [14.5, 0, -4, 150, 766, -61, 18],
  [16, 0, 1, 142, 759, -80, 17],
  [16.8, 0, 29, 133, 725, -84, 14],
  [17.6, 0, 72, 86, 762, -79, 19],
  [18.5, 0, 76, 51, 784, -62, 26],
  [19.42, 0, 76, 42, 709, -34, 24],
  [20.6, 0, 69, 44, 577, 5, 16],
  [22, 0, 69, 45, 649, 36, 16],
]
const cut = [
  // The return stroke ends with this same view so the take can loop.
  [
    [0, 0, 70, 44, 423, 47, 17],
    [1.12, 0, 63, 38, 373, 38, 8],
  ],
  [
    [1.12, 37, -8, 32, 188, 61, -4],
    [2.7, 31, -8, 35, 213, 27, 0],
  ],
  // One uninterrupted crane move shows what the linkage actually does.
  [
    [2.7, 0, 67, 41, 455, 67, 11],
    [3.58, 0, 70, 50, 451, 72, 12],
    [4.36, 0, 70, 83, 552, 69, 13],
    [5.16, 0, 42, 130, 703, 56, 10],
    [6.36, 0, -9, 145, 732, 37, 5],
    [7.87, 0, -9, 157, 744, 20, 1],
    [9.12, 0, -9, 157, 737, 5, -2],
  ],
  [
    [9.12, 0, -15, 268, 248, -28, 4],
    [9.99, 0, -23, 273, 217, -5, 2],
  ],
  [
    [9.99, 94, -70, 127, 107, 68, -7],
    [10.8, 93, -87, 141, 96, 55, 1],
    [11.68, 89, -88, 143, 101, 31, 6],
  ],
  [
    [11.68, 0, -20, 256, 340, 43, -5],
    [12.98, 0, -14, 269, 290, 15, -3],
  ],
  [
    [12.98, 0, -10, 157, 742, -16, -4],
    [14.5, 0, -6, 155, 742, -43, 9],
  ],
  [
    [14.5, 0, 7, 247, 386, -147, 35],
    [15.35, 0, 11, 237, 390, -127, 29],
    [16.18, 0, 32, 226, 392, -109, 24],
  ],
  [
    [16.18, 0, 0, 143, 755, -55, 19],
    [16.95, 0, 36, 120, 760, -41, 24],
    [17.71, 0, 60, 65, 677, -27, 33],
    [18.86, 0, 61, 32, 570, -9, 37],
    [20.65, 0, 70, 45, 502, 34, 24],
    [22, 0, 70, 44, 423, 47, 17],
  ],
]
function sampler(rows) {
  function tangent(i, col) {
    const slope = (j) => (rows[j + 1][col] - rows[j][col]) / (rows[j + 1][0] - rows[j][0])
    if (i === 0) return slope(i) * 0.45
    if (i === rows.length - 1) return slope(i - 1) * 0.45
    const a = slope(i - 1),
      b = slope(i)
    return a * b > 0 ? (2 * a * b) / (a + b) : 0
  }
  return (time) => {
    const i = Math.max(0, rows.findIndex((r) => r[0] >= time) - 1)
    const a = rows[i],
      b = rows[i + 1],
      d = b[0] - a[0],
      u = (time - a[0]) / d
    const [, x, y, z, r, yaw, elev] = a.map(
      (v, k) =>
        v +
        (b[k] - v) * u * u * (3 - 2 * u) +
        d * (tangent(i, k) * u * (1 - u) ** 2 - tangent(i + 1, k) * u * u * (1 - u)),
    )
    const bearing = (yaw * Math.PI) / 180,
      angle = (elev * Math.PI) / 180
    return [
      [
        x + r * Math.cos(angle) * Math.sin(bearing),
        y - r * Math.cos(angle) * Math.cos(bearing),
        z + r * Math.sin(angle),
      ],
      [x, y, z],
    ]
  }
}
export function camera(film = false) {
  const paths = [[], []]
  const sections = film ? cut : [reveal]
  let start = 0
  for (const rows of sections) {
    const sample = sampler(rows)
    const end = Math.round(rows.at(-1)[0] * 60)
    const last = end === 22 * 60
    const stop = last ? end : end - 1
    for (let i = start; i <= stop; i++) {
      if ((i - start) % (film ? 5 : 12) && i !== stop) continue
      const time = i / 60
      sample(time).forEach((value, j) =>
        paths[j].push({
          time,
          value: value.map((v) => +v.toFixed(5)),
          interpolation: !last && i === stop ? 'step' : 'linear',
        }),
      )
    }
    start = end
  }
  return [
    { op: 'camera', patch: { position: paths[0][0].value, target: paths[1][0].value, fov: 29 } },
    ...paths.map((keys, i) => ({
      op: 'motion',
      motion: {
        kind: 'keys',
        id: i ? 'sightline' : 'dolly',
        targetId: '$camera',
        property: i ? 'cameraTarget' : 'cameraPosition',
        keys,
      },
    })),
  ]
}
