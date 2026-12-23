import { baseRate } from './schema'
import { character, reviewCharacter, type Character, type checkMix, type Fault } from './check'
import type { Score } from './events'
import type { Stems } from './voices'

export type SourceReport = Character & { id: string; kind: string }
export type Review = ReturnType<typeof checkMix> & { sources: SourceReport[]; picture?: ArrayBuffer }

/** Hits that a listener expects to sound like a mechanism. Other triggers
 * often play a tune, where equal pitched notes are intended. */
const mechanical = new Set(['gear', 'tick', 'turn', 'ratchet', 'latch', 'hook'])
const sampled = 16

/** Listen to a few dry hits of each source, spread over the range. The dry
 * signal keeps music and room out of the measurement. */
export function reviewSources(score: Score, stems: Stems, range: { start: number; duration: number }) {
  const from = range.start * baseRate,
    to = from + range.duration * baseRate
  const groups = new Map<
    string,
    { id: string; kind: string; pitched: boolean; clip: boolean; rows: Stems['parts'] }
  >()
  for (const part of stems.parts) {
    if (!part.hit || part.offset < from || part.offset >= to) continue
    const { kind, pitched, clip } = part.hit
    const key = part.id + '/' + kind + '/' + clip
    const group = groups.get(key) ?? { id: part.id, kind, pitched, clip, rows: [] }
    group.rows.push(part)
    groups.set(key, group)
  }
  const sources: SourceReport[] = [],
    faults: Fault[] = []
  for (const { id, kind, pitched, rows } of groups.values()) {
    // Neighbours matter for repetition, so take short runs of three.
    const runs = Math.ceil(sampled / 3),
      picks = new Set<number>()
    for (let r = 0; r < runs; r++) {
      const at = Math.floor((r * Math.max(0, rows.length - 3)) / Math.max(1, runs - 1))
      for (let k = 0; k < 3; k++) if (at + k < rows.length) picks.add(at + k)
    }
    const c = character(
      (function* () {
        for (const i of picks) yield rows[i].data
      })(),
      baseRate,
    )
    if (!c) continue
    sources.push({ id, kind, ...c, hits: rows.length })
    if (mechanical.has(kind) && !pitched && score.instruments.has(id))
      faults.push(...reviewCharacter(id, { ...c, hits: rows.length }))
  }
  return { sources, faults }
}
