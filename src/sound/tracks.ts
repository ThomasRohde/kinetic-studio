import { sampleIndex } from './sdt'
import { baseRate as R, type SoundTrack } from './schema'

export type Stereo = { left: Float32Array; right: Float32Array }
/** Decoded recordings by asset, with both original channels. */
export type Recordings = Map<string, Stereo>
export type PlacedTrack = SoundTrack & Stereo

/** Unmuted recordings of the timeline, in document order. */
export function placeTracks(tracks: SoundTrack[] | undefined, bank: Recordings): PlacedTrack[] {
  return (tracks ?? []).filter((t) => !t.mute).map((t) => ({ ...t, ...bank.get(t.assetId)! }))
}

const db = (n: number) => 10 ** (n / 20)

/** Lay finished stereo recordings under or over the machine. They keep their
 * own stereo picture: no panning, no room and no camera. Blocks must arrive
 * in order, because ducking follows the machine that came before. */
export function trackStage(tracks: PlacedTrack[]) {
  const rows = tracks.map((t) => {
    const from = sampleIndex(t.start ?? 0),
      to = Math.min(t.left.length, t.end === undefined ? t.left.length : sampleIndex(t.end))
    return {
      ...t,
      from,
      frames: Math.max(0, to - from),
      at: sampleIndex(t.at ?? 0),
      level: db(t.gain ?? 0),
      // A cut in the middle of a wave clicks, so even no fade takes 3 ms.
      rise: Math.max(144, sampleIndex(t.fadeIn ?? 0)),
      fall: Math.max(144, sampleIndex(t.fadeOut ?? 0)),
    }
  })
  const release = Math.exp(-1 / (0.22 * R)),
    attack = 1 - Math.exp(-1 / (0.006 * R))
  let envelope = 0,
    held = 0
  return (base: number, machine: Stereo, out: Stereo) => {
    const n = machine.left.length
    const depth = new Float32Array(rows.some((t) => t.duck) ? n : 0)
    for (let i = 0; i < depth.length; i++) {
      held = Math.max(held * release, Math.abs(machine.left[i]), Math.abs(machine.right[i]))
      envelope += attack * (held - envelope)
      // From no change at −42 dBFS to the full amount at −18 dBFS.
      const u = Math.max(0, Math.min(1, (20 * Math.log10(envelope + 1e-9) + 42) / 24))
      depth[i] = u * u * (3 - 2 * u)
    }
    for (const t of rows) {
      const first = Math.max(0, t.at - base),
        last = Math.min(n, t.at + t.frames - base)
      const cut = t.duck ? (-t.duck * Math.LN10) / 20 : 0
      for (let i = first; i < last; i++) {
        const k = base + i - t.at
        const edge = Math.min(1, k / t.rise, (t.frames - 1 - k) / t.fall)
        // Equal power. Two recordings can cross-fade without a dip.
        const gain = t.level * Math.sin((Math.PI / 2) * edge) * (cut ? Math.exp(cut * depth[i]) : 1)
        out.left[i] += t.left[t.from + k] * gain
        out.right[i] += t.right[t.from + k] * gain
      }
    }
  }
}
