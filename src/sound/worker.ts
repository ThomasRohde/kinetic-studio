import { activity, energy } from './metering'
import { planSound, type Score } from './events'
import type { Request, Reply, Summary } from './protocol'
import { generate, mixdown, type Stems } from './mix'
import wasmURL from './sdt.wasm?url'
import type { Mix } from './schema'

const send = (reply: Reply, transfer: Transferable[] = []) => postMessage(reply, { transfer })
let cached: { score: Score; stems: Stems; mix: Mix } | undefined
let wasm: Promise<WebAssembly.Module> | undefined
function load() {
  return (wasm ??= (async () => {
    const r = await fetch(wasmURL, { mode: 'same-origin', redirect: 'error' })
    if (!r.ok) throw Error('Sound engine unavailable. Reload the studio before rendering again.')
    return WebAssembly.compile(await r.arrayBuffer())
  })())
}
function summary(score: Score): Summary {
  return {
    hits: score.hits,
    activity: activity(score),
    warnings: score.warnings,
    dropped: score.dropped,
    duration: score.duration,
    streams: score.streams.map(({ points, ...s }) => {
      let speed = 0,
        slip = 0,
        load = 0
      for (const p of points) {
        speed = Math.max(speed, p.speed)
        slip = Math.max(slip, p.slip)
        load = Math.max(load, p.load)
      }
      return { ...s, peakSpeed: speed, peakSlip: slip, peakLoad: load }
    }),
    voices: Array.from(score.instruments.values()),
  }
}
onmessage = async ({ data: q }: MessageEvent<Request>) => {
  const start = performance.now()
  try {
    let info: Summary | undefined
    if (q.mode !== 'remix') {
      const { doc } = q
      Object.freeze(doc.nodes)
      Object.freeze(doc.motions)
      const score = planSound(doc, q.measures, q)
      info = summary(score)
      if (q.mode === 'events') {
        send({ info, ms: performance.now() - start })
        return
      }
      const mix = doc.sound?.mix ?? {}
      send({ progress: 0.1 })
      const module = await load()
      let last = 0
      const stems = generate(score, module, mix, q.clips, (f) => {
        const t = performance.now()
        if (t - last > 80) {
          last = t
          send({ progress: 0.1 + 0.65 * f })
        }
      })
      cached = { score, stems, mix }
    }
    if (!cached) throw Error('The previous soundtrack has expired.')
    const { stems, score, mix } = cached
    send({ progress: 0.8 })
    const pcm = mixdown(score, stems, mix, q.view, q.mode === 'remix' ? undefined : q)
    pcm.energy = energy(pcm)
    if (q.mode !== 'remix' && !q.cache) cached = undefined
    if (stems.limited && info)
      info.warnings.push(stems.limited + ' voices exceeded the simultaneous or total audio budget.')
    send({ info, pcm, ms: performance.now() - start }, [pcm.left.buffer, pcm.right.buffer])
  } catch (error) {
    send({ error: error instanceof Error ? error.message : 'Could not create the soundtrack.' })
  }
}
