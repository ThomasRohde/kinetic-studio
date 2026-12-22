import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { Quaternion, Vector3 } from 'three'
import { PNG } from 'pngjs'
import { load } from './sets/kit.mjs'
import assert from 'node:assert/strict'

// Compare two *received* projects after a single circular exclusion. Derive
// the geometric expectation for each centre independently of the scatterer.
const [a, b, id, out, left, right] = process.argv.slice(2)
const { parseDocument } = await load('core/index')
const { scatterPlan, plantingBasis } = await load('living/nature/scatter')
const { GroundField } = await load('living/nature/ground')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const analyse = async (path) => {
  const bytes = await readFile(path)
  const doc = parseDocument(JSON.parse(bytes.toString()))
  const node = doc.nodes.find((n) => n.id === id)
  assert.equal(node?.living?.kind, 'terrain')
  const o = node.living.options
  const field = new GroundField(o)
  const plan = scatterPlan(o, field)
  const items = new Map()
  const counts = {}
  const q = new Quaternion(),
    n = new Vector3(),
    s = new Quaternion()
  for (const item of plan.items) {
    assert(!items.has(item.id))
    const rotation = plantingBasis(field, item, q, n, s).toArray()
    assert(rotation.every(Number.isFinite))
    items.set(item.id, { ...item, rotation })
    counts[item.species] = (counts[item.species] ?? 0) + 1
  }
  assert.equal(plan.failed.length, 0)
  return {
    o,
    items,
    summary: {
      revision: doc.revision,
      sha256: hash(bytes),
      count: items.size,
      counts,
      removed: plan.removed,
      missing: plan.missing,
      transforms: hash(JSON.stringify([...items.values()])),
    },
  }
}
const before = await analyse(a),
  after = await analyse(b)
assert.deepEqual((await analyse(a)).summary, before.summary)
assert.deepEqual((await analyse(b)).summary, after.summary)
const masks = after.o.exclusions
assert.deepEqual({ ...after.o, exclusions: before.o.exclusions }, before.o)
assert.equal(masks.length, before.o.exclusions.length + 1)
assert.deepEqual(masks.slice(0, -1), before.o.exclusions)
const disk = masks.at(-1)
assert(!disk.to)
const report = {
  before: before.summary,
  after: after.summary,
  mask: disk,
  removed: 0,
  identical: 0,
  unexplained: 0,
  repeatedSeeds: true,
}
for (const [key, item] of before.items) {
  const expected =
    (disk.layer === 'all' || item.layer === disk.layer) &&
    Math.hypot(item.x - disk.center[0], item.y - disk.center[1]) < disk.radius
  const found = after.items.get(key)
  if (expected) {
    if (found) report.unexplained++
    else report.removed++
  } else if (!found) report.unexplained++
  else {
    assert.deepEqual(found, item)
    report.identical++
  }
}
assert.equal(report.unexplained, 0)
assert.equal(report.identical, after.items.size)
if (left && right) {
  const images = await Promise.all([left, right].map(async (p) => PNG.sync.read(await readFile(p))))
  const [first, second] = images
  assert.equal(first.width, second.width)
  assert.equal(first.height, second.height)
  const changed = [0, 0],
    max = [0, 0]
  for (let i = 0; i < first.width * first.height; i++) {
    const h = i % first.width < first.width / 2 ? 0 : 1
    const diff = Math.max(...[0, 1, 2].map((c) => Math.abs(first.data[i * 4 + c] - second.data[i * 4 + c])))
    if (diff > 0) changed[h]++
    max[h] = Math.max(max[h], diff)
  }
  report.pixelComparison = { width: first.width / 2, height: first.height, changed, max }
}
await writeFile(out, JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report))
