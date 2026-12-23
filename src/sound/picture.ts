import type { StereoPcm } from '../render/audio'
import type { Hit } from './events'
import type { Review } from './review'
import { hann, Spectrum } from './spectrum'

const width = 1200,
  height = 640,
  left = 120,
  right = 16,
  plot = width - left - right
const lowest = 60,
  highest = 16000

/** Dark violet to warm white. Lightness rises evenly with level. */
const stops = [
  [8, 7, 20],
  [63, 20, 88],
  [146, 38, 105],
  [221, 81, 74],
  [250, 156, 70],
  [252, 244, 190],
]
function shade(u: number) {
  const p = Math.max(0, Math.min(0.9999, u)) * (stops.length - 1),
    i = Math.floor(p)
  return stops[i].map((v, k) => v + (stops[i + 1][k] - v) * (p - i))
}

/** Level in dB relative to the loudest cell. Row 0 is the highest pitch. */
export function spectrogram(pcm: Pick<StereoPcm, 'left' | 'right' | 'rate'>, columns: number, rows: number) {
  const size = 4096,
    tool = new Spectrum(size),
    window = hann(size)
  const n = pcm.left.length,
    grid = new Float32Array(columns * rows),
    top = Math.min(highest, pcm.rate / 2)
  const edges = Array.from({ length: rows + 1 }, (_, i) =>
    Math.min(tool.bins - 1, (lowest * (top / lowest) ** (i / rows) * size) / pcm.rate),
  )
  let peak = 1e-12
  for (let x = 0; x < columns; x++) {
    const start = Math.round(((x + 0.5) * n) / columns - size / 2)
    const at = (i: number) => {
      const j = start + i
      return j >= 0 && j < n ? (pcm.left[j] + pcm.right[j]) / 2 : 0
    }
    const power = tool.measure(at, window)
    for (let r = 0; r < rows; r++) {
      let v = 0
      for (let i = Math.floor(edges[r]); i <= Math.floor(edges[r + 1]); i++) v = Math.max(v, power[i])
      grid[(rows - 1 - r) * columns + x] = v
      peak = Math.max(peak, v)
    }
  }
  return grid.map((v) => 10 * Math.log10(v / peak + 1e-12))
}

/** One time axis for pitch, triggers, faults and loudness, as a PNG. An
 * agent that cannot listen can still see where the soundtrack goes wrong. */
export async function soundPicture(
  pcm: Pick<StereoPcm, 'left' | 'right' | 'rate'>,
  review: Pick<Review, 'faults' | 'trace'>,
  score: { hits: Hit[]; start: number } = { hits: [], start: 0 },
) {
  if (typeof OffscreenCanvas === 'undefined') return
  const canvas = new OffscreenCanvas(width, height),
    g = canvas.getContext('2d')
  if (!g) return
  const seconds = pcm.left.length / pcm.rate,
    x = (t: number) => left + ((t - score.start) / seconds) * plot
  g.fillStyle = '#fff'
  g.fillRect(0, 0, width, height)
  const rows = 330,
    head = 14
  const levels = spectrogram(pcm, plot, rows),
    image = g.createImageData(plot, rows)
  levels.forEach((v, i) => {
    const [r, green, b] = shade((v + 75) / 75)
    image.data.set([r, green, b, 255], i * 4)
  })
  g.putImageData(image, left, head)
  g.font = '13px sans-serif'
  g.textBaseline = 'middle'
  const label = (text: string, y: number) => {
    g.fillStyle = '#222'
    g.textAlign = 'right'
    g.fillText(text.length > 17 ? text.slice(0, 16) + '…' : text, left - 8, y)
  }
  const top = Math.min(highest, pcm.rate / 2)
  for (const hz of [100, 300, 1000, 3000, 10000])
    if (hz < top)
      label(
        hz < 1000 ? hz + ' Hz' : hz / 1000 + ' kHz',
        head + rows * (1 - Math.log(hz / lowest) / Math.log(top / lowest)),
      )
  let y = head + rows + 16
  // The busiest sources first. The report lists all of them.
  const times = new Map<string, number[]>()
  for (const hit of score.hits)
    if (hit.time >= score.start && hit.time < score.start + seconds)
      for (const s of hit.strikes) times.set(s.sourceId, [...(times.get(s.sourceId) ?? []), hit.time])
  const lanes = [...times].sort((a, b) => b[1].length - a[1].length)
  for (const [id, list] of lanes.slice(0, 6)) {
    label(id, y)
    g.fillStyle = '#2b5c8a'
    for (const t of list) g.fillRect(x(t), y - 6, 1.2, 12)
    y += 17
  }
  for (const kind of new Set(review.faults.filter((f) => f.from !== undefined).map((f) => f.kind))) {
    label(kind, y)
    g.fillStyle = '#c23b22'
    for (const f of review.faults)
      if (f.kind === kind && f.from !== undefined)
        g.fillRect(x(f.from), y - 5, Math.max(3, x(f.to!) - x(f.from)), 10)
    y += 17
  }
  const base = height - 28,
    roof = y + 4
  const level = (v: number) => base - ((Math.max(-50, Math.min(-6, v)) + 50) / 44) * (base - roof)
  g.strokeStyle = '#ddd'
  g.lineWidth = 1
  for (const v of [-40, -20]) {
    label(v + ' LUFS', level(v))
    g.beginPath()
    g.moveTo(left, level(v))
    g.lineTo(width - right, level(v))
    g.stroke()
  }
  g.strokeStyle = '#2b5c8a'
  g.lineWidth = 2
  g.beginPath()
  review.trace.forEach((v, i) => g.lineTo(x(score.start + i / 10 + 0.5), level(v)))
  g.stroke()
  const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20].find((s) => seconds / s <= 14) ?? 60
  g.textAlign = 'center'
  g.fillStyle = '#222'
  for (let t = Math.ceil(score.start / step) * step; t <= score.start + seconds + 1e-6; t += step)
    g.fillText(+t.toFixed(2) + ' s', Math.min(width - right - 16, x(t)), height - 12)
  return (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer()
}
