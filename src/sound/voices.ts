import { foleyHit, foleyLayer, type Cue } from './foley'
import type { Hit, Score, Stream } from './events'
import type { Mix } from './schema'
import type { PlacedTrack } from './tracks'
import type { Vec3 } from '../core/schema'
import { controls, type Curve } from './curves'
import { Pickup, motor, sampleVoice, sampleIndex, type MonoReader } from './sdt'
import { friction } from './friction'
import { contact, contactLead, contactOf } from './contact'

export type Bank = Map<string, Float32Array>
export interface Segment {
  offset: number
  id: string
  point: Vec3
  path?: Curve
  /** Additional distance roll-off for small, quiet contacts (mm). */
  closeRange?: number
  /** Set on a discrete hit. Reviews compare hits of one kind. */
  hit?: { kind: Hit['kind']; pitched: boolean; clip: boolean }
  open: () => MonoReader
  /** Inspection of an individual dry source. The mixer uses open(). */
  readonly data: Float32Array
}
export type Stems = { parts: Segment[]; tracks?: PlacedTrack[] }
function buffered(data: Float32Array): MonoReader {
  let i = 0
  return {
    length: data.length,
    read(out) {
      out.set(data.subarray(i, i + out.length))
      i += out.length
    },
  }
}
function collect(voice: MonoReader) {
  const data = new Float32Array(voice.length)
  voice.read(data)
  return data
}

/** Schedule small voice factories in canonical summation order. A voice is
 * instantiated only when the mixer reaches its first sample. Only the live
 * listener can opt into a bounded dry cache for immediate camera remixes.
 * Crossing the cache budget always falls back to fresh synthesis. */
export function generate(
  score: Score,
  module: WebAssembly.Module,
  mix: Mix,
  bank: Bank = new Map(),
  cache = false,
): Stems {
  const free: Pickup[] = []
  let strikes: Pickup | undefined
  let cacheBytes = cache ? 96 * 1024 ** 2 : 0
  const parts: Segment[] = []
  const cues: ({ time: number; hit: Hit } | { time: number; stream: Stream })[] = [
    ...score.hits.map((hit) => ({ time: hit.time, hit })),
    ...score.streams.map((stream) => ({ time: stream.time, stream })),
  ]
  cues.sort((a, b) => a.time - b.time)
  for (const cue of cues) {
    const { time } = cue
    const put = (
      id: string,
      point: Vec3,
      render: () => MonoReader,
      path?: Curve,
      closeRange?: number,
      hit?: Segment['hit'],
      start = time,
    ) => {
      let dry: Float32Array | undefined
      const open = () => {
        if (dry) return buffered(dry)
        const voice = render()
        if (!cacheBytes || voice.length * 4 > cacheBytes) return voice
        cacheBytes -= voice.length * 4
        dry = collect(voice)
        return buffered(dry)
      }
      parts.push({
        offset: sampleIndex(start),
        id,
        point,
        path,
        ...(closeRange ? { closeRange } : {}),
        ...(hit ? { hit } : {}),
        open,
        get data() {
          return dry ?? collect(render())
        },
      })
    }
    const seed = (mix.seed ?? 45985) ^ Math.imul(Math.round(time * 1000000), 2654435761)
    if ('hit' in cue) {
      const { hit } = cue
      for (const v of hit.strikes) {
        const id = v.sourceId,
          inst = score.instruments.get(id)!,
          clip = inst.settings.clip
        const info = (clip = false) => ({ kind: hit.kind, pitched: v.pitched, clip })
        if (clip)
          put(
            id,
            hit.point,
            () => sampleVoice(bank.get(clip.assetId)!, inst, v.strength, score.duration - time),
            undefined,
            undefined,
            info(true),
          )
        // A single, finite SDT strike measures its own peak before playback.
        // Its ringing tail is released when the voice ends.
        if ((!clip || clip.layer) && hit.marker)
          put(
            id,
            hit.point,
            () => foleyHit(hit.kind as Cue, v.hz, v.strength, seed),
            undefined,
            hit.kind === 'hoof' || hit.kind === 'grassStep' ? 14000 : undefined,
            info(),
          )
        else if ((!clip || clip.layer) && v.voice) {
          // The slide comes first, so that the impact meets the tooth.
          const lead = Math.min(contactLead(v.voice), time)
          put(
            id,
            hit.point,
            () => contact(contactOf(v, inst, seed, lead)),
            undefined,
            undefined,
            info(),
            time - lead,
          )
        } else if (!clip || clip.layer)
          put(
            id,
            hit.point,
            () => buffered((strikes ??= new Pickup(module)).strike(hit, v, inst, seed)),
            undefined,
            undefined,
            info(),
          )
      }
      continue
    }
    const { stream: s } = cue
    const inst = score.instruments.get(s.sourceId)!,
      clip = inst.settings.clip
    const path = controls(s)
    const add = (fn: () => MonoReader) => put(s.sourceId, path.at(0)!.point, fn, path)
    const driven = s.kind === 'motor' || s.kind === 'travel' || s.kind === 'friction'
    if (driven) {
      let moving = false
      for (const p of path)
        if (p.speed > 0 && p.load > 0) {
          moving = true
          break
        }
      if (!moving) continue
    }
    if (clip && s.kind !== 'surface')
      add(() => sampleVoice(bank.get(clip.assetId)!, inst, s.gain, s.end - s.time, driven ? s : undefined))
    if (!clip || clip.layer || s.kind === 'surface') {
      if (s.kind === 'motor' || s.kind === 'bed') add(() => motor(s, seed))
      else if (s.kind === 'friction') add(() => friction(s, seed))
      else if (s.kind !== 'surface' && s.kind !== 'travel') add(() => foleyLayer(s, seed))
      else
        add(() => {
          const pickup = free.pop() ?? new Pickup(module)
          return pickup.surface(s, inst, seed, () => free.push(pickup))
        })
    }
  }
  // The mixer starts voices in order of offset. A slide can move one ahead.
  if (score.hits.some((h) => h.strikes.some((v) => v.voice))) parts.sort((a, b) => a.offset - b.offset)
  return { parts }
}
