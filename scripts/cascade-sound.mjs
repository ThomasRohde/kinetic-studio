// Original stereo sound design for the example film. Read only the
// portable recording. No samples, network services or plug-ins needed.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const folder = process.env.STUDIO_OUT || '.preview/cascade'
const bytes = readFileSync(join(folder, 'cascade.kinetic'))
const project = JSON.parse(bytes.toString('utf8', 16, 16 + bytes.readUInt32LE(12)))
const { tracks, hz, steps } = project.physics.bake
const rate = 48_000,
  count = Math.round((steps * rate) / hz)
const signal = new Float64Array(2 * count)
let seed = 52381
function noise() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 2147483648 - 1
}
const tau = 2 * Math.PI
function place(i, pan, x) {
  const offset = (i % count) * 2
  signal[offset] += x * Math.sqrt(0.5 - 0.5 * pan)
  signal[offset + 1] += x * Math.sqrt(0.5 + 0.5 * pan)
}
// Damped partials with a short, band-limited impact at the leading edge.
function tap(t, pan, level, partials, click) {
  const first = Math.round(t * rate)
  let colored = 0
  for (let i = 0; i < rate * 0.03; i++) {
    const bright = noise()
    colored += 0.37 * (bright - colored)
    place(first + i, pan, level * click * (colored - 0.48 * bright) * Math.exp(-i / (rate * 0.004)))
  }
  for (const [hz, amp, decay] of partials) {
    const step = (tau * hz) / rate
    let gain = level * amp
    const fall = Math.exp(-1 / (decay * rate))
    for (let i = 0; i < rate * decay * 6; i++) {
      place(first + i, pan, Math.sin(i * step) * gain * Math.min(1, i / 31))
      gain *= fall
    }
  }
}

const notes = { cherry: 659.26, jade: 880, gold: 987.77, blue: 587.33, pearl: 783.99 }
let hits = 0
for (const { values: v, targetId } of tracks) {
  const note = notes[targetId]
  let last = -1,
    rolling = 0,
    previous = 0
  for (let k = 1; k <= steps; k++) {
    const p = k * 7,
      x = v[p],
      y = v[p + 1],
      z = v[p + 2],
      t = k / hz
    const pan = x / 282
    const speed = Math.hypot(x - v[p - 7], y - v[p - 6], z - v[p - 5]) * hz
    // Each marble gives the escapement a slightly different voice.
    if (z > 160 && z < 170 && x >= 49.6 && x < 52.1 && t - last > 0.8) {
      last = t
      hits++
      tap(
        t,
        pan,
        0.32,
        [
          [note, 1, 0.16],
          [note * 2.013, 0.35, 0.09],
          [note * 2.79, 0.4, 0.06],
          [note * 4.12, 0.25, 0.033],
          [265, 0.64, 0.028],
        ],
        2.6,
      )
      tap(
        t + 0.114,
        pan,
        0.15,
        [
          [981, 0.43, 0.026],
          [2250, 0.38, 0.018],
          [472, 0.77, 0.033],
        ],
        1,
      )
    }
    if (v[p - 7] > -105 && x <= -105 && z < 45)
      tap(
        t,
        pan,
        0.34,
        [
          [214, 0.69, 0.032],
          [413, 0.45, 0.027],
          [1123, 0.26, 0.022],
          [1269, 0.28, 0.017],
        ],
        1.55,
      )
    if (v[p - 7] > -130 && x <= -130 && z < 45)
      tap(
        t,
        pan,
        0.28,
        [
          [325, 0.72, 0.027],
          [568, 0.53, 0.024],
          [1551, 0.39, 0.023],
        ],
        1.7,
      )
    for (const [a, b, f] of [
      [126, 0, 1244],
      [126, -86, 988],
      [8, -86, 928],
      [8, 0, 1203],
      [126, 86, 1396],
      [55, 86, 1154],
      [-31, 0, 1670],
    ]) {
      if ((x - a) * (v[p - 7] - a) < 0 && Math.abs(y - b) < 3)
        tap(
          t,
          pan,
          0.078 * (1 + noise() * 0.3),
          [
            [f, 0.4, 0.022],
            [2.46 * f, 0.21, 0.014],
            [241, 0.8, 0.013],
          ],
          2.4,
        )
    }
    const gain = 0.11 * Math.min(1, speed / 386) ** 1.35
    for (let j = ((k - 1) * rate) / hz; j < (k * rate) / hz; j++) {
      rolling += 0.098 * (noise() - rolling)
      previous += 0.026 * (rolling - previous)
      const beat = 0.81 + 0.18 * Math.sin((tau * k) / 24)
      place(j, pan, gain * beat * (rolling - previous))
    }
  }
}
// 48 teeth at 72 degrees/second. Mix this quiet pulse underneath the
// rolling noise, with a weightier stroke for each shutter cycle.
for (let i = 0; i < (count * 9.6) / rate; i++)
  tap(
    (i + 0.3) / 9.6,
    -0.46,
    0.073 * (1 + noise() * 0.32),
    [
      [223, 0.67, 0.015],
      [524, 0.36, 0.009],
      [2591, 0.17, 0.008],
    ],
    1.7,
  )
for (let i = 0; i < (count * 0.8) / rate; i++) {
  tap(
    i * 1.25 + 0.64,
    0.24,
    0.14,
    [
      [279, 0.92, 0.041],
      [386, 0.59, 0.047],
      [2020, 0.34, 0.015],
    ],
    1,
  )
}
const out = new Float32Array(signal.length)
let peak = 0,
  sum = 0
for (let i = 0; i < signal.length; i++) {
  let value = signal[i]
  for (const [delay, gain] of [
    [0.013, 0.16],
    [0.029, 0.13],
    [0.044, 0.1],
    [0.075, 0.068],
    [0.108, 0.052],
    [0.151, 0.027],
    [0.201, 0.024],
    [0.269, 0.014],
  ])
    value += gain * signal[((i ^ 1) + signal.length - 2 * Math.round(delay * rate)) % signal.length]
  out[i] = Math.tanh(value * 1.89)
  peak = Math.max(peak, Math.abs(out[i]))
  sum += out[i] * out[i]
}
for (let i = 0; i < out.length; i++) out[i] *= 0.84 / peak
if (hits !== 10) throw Error('Regenerate the gallery project before scoring its ten gate contacts.')
writeFileSync(join(folder, 'mechanism.f32le'), Buffer.from(out.buffer))
console.log(
  'Shutter notes',
  hits,
  'RMS',
  20 * Math.log10((Math.sqrt(sum / out.length) * 0.84) / peak),
  'dBFS',
)
