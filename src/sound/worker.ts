import { activity, energy, energyMeter } from './metering'
import { planSound, type Score } from './events'
import type { Request, Reply, Summary } from './protocol'
import { generate, mixBlocks, mixdown, type Stems } from './mix'
import { controls } from './curves'
import wasmURL from './sdt.wasm?url'
import type { Mix } from './schema'

const send = (reply: Reply, transfer: Transferable[] = []) => postMessage(reply, { transfer })
let cached: { score: Score; stems: Stems; mix: Mix } | undefined
let production: ReturnType<typeof mixBlocks> | undefined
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
    streams: score.streams.map((stream) => {
      const { points, motion, ...s } = stream
      let speed = 0,
        slip = 0,
        load = 0
      for (const p of controls(stream)) {
        speed = Math.max(speed, p.speed)
        slip = Math.max(slip, p.slip)
        load = Math.max(load, p.load)
      }
      return { ...s, peakSpeed: speed, peakSlip: slip, peakLoad: load }
    }),
    voices: Array.from(score.instruments.values()),
  }
}
function pull(start: number) {
  if (!production) throw Error('This audio render has finished. Start a new take.')
  const result = production.next()
  const ms = performance.now() - start
  if (result.done) {
    production = undefined
    send({ ms })
  } else {
    const block = result.value
    send({ block, ms }, [block.left.buffer, block.right.buffer])
  }
}
onmessage = async ({ data: q }: MessageEvent<Request>) => {
  const start = performance.now()
  try {
    if (q.mode === 'next') {
      pull(start)
      return
    }
    let last = 0
    const notify = (progress: number) => {
      const t = performance.now()
      if (t - last > 80) {
        last = t
        send({ progress })
      }
    }
    const control = { strict: true, progress: (f: number) => notify(0.1 + 0.9 * f) }
    let info: Summary | undefined
    if (q.mode !== 'remix') {
      const { doc } = q
      cached = undefined
      Object.freeze(doc.nodes)
      Object.freeze(doc.motions)
      const score = planSound(doc, q.measures, { ...q, production: true, progress: (f) => notify(0.08 * f) })
      if (q.mode === 'events' || q.mode === 'render') info = summary(score)
      if (q.mode === 'events') {
        send({ info, ms: performance.now() - start })
        return
      }
      if (score.dropped)
        throw Error('The soundtrack exceeded the event budget. Thin dense triggers or shorten this range.')
      if (!q.audition && doc.physics?.enabled && doc.physics.bake?.acoustic?.overflow)
        throw Error(
          'The recording is missing pressure samples. Shorten it and bake again before exporting sound.',
        )
      const mix = doc.sound?.mix ?? {}
      send({ progress: 0.1 })
      const module = await load()
      const stems = generate(score, module, mix, q.clips, q.cache)
      if (q.mode === 'measure') {
        const samples = Math.round(q.rate * q.duration)
        const meter = energyMeter(q.rate, samples)
        const render = mixBlocks(score, stems, mix, q.view, q, control)
        let next = render.next()
        while (!next.done) {
          meter.add(next.value)
          next = render.next()
        }
        send({
          measured: { ...next.value, samples, rate: q.rate, energy: meter.finish() },
          ms: performance.now() - start,
        })
        return
      }
      if (q.mode === 'stream') {
        production = mixBlocks(score, stems, mix, q.view, q, control)
        pull(start)
        return
      }
      cached = { score, stems, mix }
    }
    if (!cached) throw Error('The previous soundtrack has expired.')
    const { stems, score, mix } = cached
    const pcm = mixdown(score, stems, mix, q.view, q.mode === 'remix' ? undefined : q, control)
    pcm.energy = energy(pcm)
    if (q.mode !== 'remix' && !q.cache) cached = undefined
    send({ info, pcm, ms: performance.now() - start }, [pcm.left.buffer, pcm.right.buffer])
  } catch (error) {
    production = undefined
    send({ error: error instanceof Error ? error.message : 'Could not create the soundtrack.' })
  }
}
