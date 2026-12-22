// Condense raw, local ladder results without including project content,
// screenshot data or private paths. Input contains instrumentation only.
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
const root = resolve(process.env.KINETIC_REPORTS || '.test/living/ladder')
const out = { measurements: [], scenes: {} }
const round = (n) => +n.toFixed(2)
function stats(seq) {
  if (!seq.length) return null
  const sorted = seq.slice().sort((a, b) => a - b)
  const n = seq.length,
    mean = seq.reduce((x, y) => x + y, 0) / n
  const value = (q) => round(sorted[Math.ceil(q * n) - 1])
  return {
    n,
    p50: value(0.5),
    p95: value(0.95),
    max: value(1),
    mean: round(mean),
    sd: round(Math.sqrt(seq.reduce((s, n) => s + (n - mean) ** 2, 0) / n)),
  }
}
for (const file of (await readdir(root)).sort()) {
  if (!file.endsWith('-final.json')) continue
  const r = JSON.parse(await readFile(join(root, file)))
  if (r.mode === 'witness') continue
  if (r.error || r.errors.length) throw Error('Incomplete run ' + file)
  const { name, profile, input, revision, power, load, gpu, chrome, os, cpu, ram, viewport } = r
  const info = (out.scenes[name] ??= {
    input,
    revision,
    power,
    load,
    gpu,
    chrome,
    os,
    cpu,
    ram,
    viewport,
    bytes: r.bytes,
    nodes: r.nodes,
    shadows: r.shadows,
  })
  if (
    info.input !== input ||
    info.revision !== revision ||
    info.gpu !== gpu ||
    info.os !== os ||
    info.chrome !== chrome
  )
    throw Error('Fixture, version or hardware changed in ' + name)
  if (r.mode === 'tasks') {
    if (
      !r.projectBytes ||
      !['seek', 'translate', 'select'].every((k) => r.actions?.[k]?.length === 6) ||
      r.actions?.cancel?.length !== 3
    )
      throw Error('Incomplete UI actions ' + file)
    info.actions = Object.fromEntries(Object.entries(r.actions).map(([k, v]) => [k, stats(v)]))
    info.projectBytes = r.projectBytes
  } else if (r.mode === 'replay') {
    if (r.probes?.length !== 4) throw Error('Incomplete replay probes ' + file)
    info.probes = r.probes.map(({ time, ms }) => ({ time, ...stats(ms) }))
  } else if (r.mode === 'retention') {
    info.retained = r.cycles
      .filter((c) => c.empty.retained)
      .map((c) => ({ empty: c.empty.retained, loaded: c.loaded.retained }))
    if (info.retained.length !== 3) throw Error('Missing retained type census ' + file)
  } else if (r.mode === 'cycles') {
    if (r.cycles?.length !== 10 || r.loads?.length !== 11) throw Error('Incomplete replacements ' + file)
    info.cycles = r.cycles
    const warm = r.loads.slice(1)
    info.reopen = Object.fromEntries(
      ['draw', 'firstFrame', 'editable', 'saved'].map((k) => [k, stats(warm.map((d) => d[k]))]),
    )
  } else if (r.mode === 'motion') {
    const passes = r.passes.filter((p) => !p.warmup)
    if (passes.length !== 3) throw Error('Incomplete passes ' + file)
    const all = passes.flatMap((p) => p.samples)
    const gaps = passes.flatMap((p) => p.samples.slice(1).map((f, i) => f.sent - p.samples[i].sent))
    const data = {
      name,
      profile,
      buffers: [...new Set(passes.flatMap((p) => p.buffers))],
      fps: stats(passes.map((p) => p.fps)),
      gaps: stats(gaps),
      stalls: gaps.filter((d) => d > 50).length,
      cpu: stats(all.flatMap((f) => (f.callback ? [f.callback.cpu] : []))),
      gpu: stats(all.flatMap((f) => (f.gpuMs > 0 ? [f.gpuMs] : []))),
      draws: stats(all.map((f) => f.draws)),
      triangles: stats(all.map((f) => f.triangles)),
      textures: stats(all.map((f) => f.textures)),
      geometries: stats(all.map((f) => f.geometries)),
    }
    if (r.timer) {
      info.gpuMs = data.gpu
      info.disjoint = passes.at(-1)?.disjoint
    } else {
      out.measurements.push(data)
      if (profile === 'full') {
        if (r.counts?.length !== 3 || r.counts.some((c) => c.invalid))
          throw Error('Missing or invalid census ' + file)
        info.loads = r.loads
        info.counts = r.counts
        info.loaded = r.loaded
        info.end = r.end
      }
    }
  }
}
await writeFile(join(root, 'summary.json'), JSON.stringify(out, null, 2))
for (const row of out.measurements)
  console.log(
    row.name,
    row.profile,
    row.buffers.join(','),
    row.fps.p50,
    row.gaps.p50,
    row.gaps.p95,
    row.gaps.max,
    row.gaps.sd,
    row.stalls,
    row.cpu.p50,
    row.cpu.p95,
    row.draws.p50,
    row.triangles.p50,
  )
