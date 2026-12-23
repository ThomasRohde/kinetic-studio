// Recompute the published C/D measurements without needing any production assets.
// Input is either a sanitized JSON gzip or local same-build run directories.
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
const [target = '.test/adapter/stats', ...dirs] = process.argv.slice(2)
const scenes = ['station', 'panel', 'forest', 'crane', 'sights', 'four']
const lanes = ['C', 'D']
const columns = ['intervalMs', 'submitMs', 'cpuMs', 'calls', 'triangles']
const json = async (file) => JSON.parse(await readFile(file, 'utf8'))
const safe = async () => {
  const records = []
  let machine, sha, chrome
  for (const dir of dirs) {
    for (const lane of lanes) {
      for (const file of (await readdir(path.join(dir, lane))).sort()) {
        if (!/^[a-z]+-\d+\.json$/.test(file)) continue
        const r = await json(path.join(dir, lane, file))
        machine ??= r.machine
        sha ??= r.trace
        chrome ??= r.chrome
        assert.deepEqual(r.machine, machine)
        assert(r.chrome === chrome && r.trace === sha && r.lane === lane)
        assert(!r.hidden && !r.dead && scenes.includes(r.name))
        if (r.name === 'four') assert.equal(r.units, 4)
        const { peak, frames, name, memory: m } = r
        const run = 1 + records.filter((v) => v.name === name && v.lane === lane).length
        records.push({
          name,
          lane,
          run,
          peak,
          sceneBytes: m.sceneGeometryBytes,
          textureRgbaEstimate: m.textureRgbaEstimate,
          frames,
        })
      }
    }
  }
  return { columns, records }
}
const data = dirs.length
  ? await safe()
  : JSON.parse(gunzipSync(await readFile('docs/game-ready/frames.json.gz')))
assert.deepEqual(data.columns, columns)
const { records } = data
const round = (n) => +n.toFixed(3)
const sorted = (values) => values.toSorted((a, b) => a - b)
const p = (list, q = 0.5) => list[Math.floor(list.length * q)]
const runs = []
const comparisons = []
for (const name of scenes) {
  const counts = []
  const center = []
  for (const lane of lanes) {
    const cases = records.filter((r) => r.lane === lane && r.name === name)
    assert(cases.length >= 3, name + ' needs at least 3 pairs')
    counts.push(cases.length)
    const rows = cases.map(({ run, peak, sceneBytes, textureRgbaEstimate, frames }) => {
      assert(frames.every((a) => a.length === 5 && a.every((v) => Number.isFinite(v) && v >= 0)))
      const seconds = frames.reduce((n, f) => n + f[0], 0) / 1000
      assert(seconds >= 29.99, name + ' trace too short')
      const row = {
        name,
        lane,
        run,
        samples: frames.length,
        seconds: round(seconds),
        fps: round(frames.length / seconds),
        long33: frames.filter((f) => f[0] > 1000 / 30).length,
        long50: frames.filter((f) => f[0] > 50).length,
        peakHeap: peak,
        sceneBytes,
        textureRgbaEstimate,
      }
      columns.forEach((key, i) => {
        const values = sorted(frames.map((f) => f[i]))
        for (const q of [50, 95, 99]) row[key + 'P' + q] = p(values, q / 100)
        row[key + 'Max'] = values.at(-1)
      })
      return row
    })
    runs.push(...rows)
    center.push(
      Object.fromEntries(
        Object.keys(rows[0])
          .slice(3)
          .map((k) => [k, p(sorted(rows.map((r) => r[k])))]),
      ),
    )
  }
  assert.equal(counts[0], counts[1])
  for (const key of Object.keys(center[0])) {
    const [c, d] = center.map((row) => row[key])
    comparisons.push({
      name,
      pairs: counts[0],
      metric: key,
      C: c,
      D: d,
      delta: round(d - c),
      percent: c ? round((100 * (d - c)) / c) : '',
    })
  }
}
const csv = (rows) =>
  [Object.keys(rows[0]), ...rows.map((r) => Object.values(r))].map((a) => a.join(',')).join('\n') + '\n'
await mkdir(target, { recursive: true })
for (const [file, body] of [
  ['runs.csv', csv(runs)],
  ['comparisons.csv', csv(comparisons)],
  ['frames.json.gz', gzipSync(JSON.stringify(data), { level: 9 })],
])
  await writeFile(path.join(target, file), body)
const gates = comparisons.filter((r) => r.metric === 'intervalMsP95')
for (const { name, pairs, C, D, percent } of gates)
  console.log(name, pairs, 'pairs, p95 ms', C, 'to', D, percent + '%')
assert.equal(records.length, runs.length)
assert(
  gates.every((r) => r.C > 0 && r.D <= r.C * 1.1),
  'Frame-time regression above 10 percent',
)
console.log(
  records.length,
  'traces and',
  runs.reduce((sum, r) => sum + r.samples, 0),
  'frames checked',
)
