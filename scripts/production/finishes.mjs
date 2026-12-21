// Generate a local, self-contained visual proof with no network or GPU.
// The stamped inspection cover is an original synthetic height chart.
import { runnerImport } from 'vite'
import { PNG } from 'pngjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const {
  values: { out },
} = parseArgs({
  options: { out: { type: 'string', default: '.test/p23/finishes' } },
})
const {
  module: { finishKinds, finishes, finishChannels, synthesizeFinish, heightMasks, previewFinish },
} = await runnerImport(resolve('src/finishes/index.ts'))
const {
  module: { ramp },
} = await runnerImport(resolve('src/finishes/fields.ts'))
await mkdir(out, { recursive: true })

function rounded(x, y, w, h, r) {
  const u = Math.abs(x) - w + r,
    v = Math.abs(y) - h + r
  return Math.hypot(Math.max(0, u), Math.max(0, v)) + Math.min(0, Math.max(u, v)) - r
}
function cover(size) {
  const count = size * size
  const heights = new Float32Array(count)
  const map = () => new Uint8Array(count * 4)
  const baseColor = map(),
    roughness = map(),
    metalness = map(),
    ao = map()
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const x = 384 * ((i + 0.5) / size - 0.5),
        y = 384 * ((j + 0.5) / size - 0.5)
      const p = j * size + i
      const f = rounded(x, y, 158, 153, 18)
      const inset = rounded(x, y - 2, 111, 86, 13)
      let color = f > 0 ? 0x49515b : 0xd99230
      let h = 8 * ramp(1, -5, f) - 4 * ramp(8, 3, Math.abs(f - 2))
      let matte = f > 0 ? 0.49 : 0.38,
        metal = f > 0 ? 0.73 : 0.04
      if (Math.abs(f - 2) < 3.5) color = 0x1e2228
      if (f < 0) {
        // Raised flange surrounding five pressed louvers.
        h += 4.5 * ramp(7, -3, inset) - 8 * ramp(-1, -10, inset)
        if (Math.abs(y) < 67) {
          const d = y - 27 * Math.round(y / 27)
          const slot = rounded(x, d - 2, 91, 9, 7)
          const shape = ramp(1, -4, slot)
          const recessed = ramp(0.5, 5, d)
          h += shape * (5 * ramp(-10, -2, d) - 10 * recessed)
          if (slot < 0 && d > 3) {
            color = d < 7 ? 0x272c2f : 0x555044
            matte = 0.89
          }
        }
        const stripe = x + y + 116 + 76.5
        if (Math.abs(y + 116) < 8 && stripe > 0 && stripe < 153 && Math.floor(stripe / 17) % 2 === 0)
          color = 0x242b2c
        if (rounded(x - 46, y - 117, 47, 10, 2) < 0) {
          color = 0x293030
          h += 0.7
          const tick = Math.abs(x - 10 * Math.round(x / 10))
          if (x > 4 && x < 87 && tick < 0.93 && Math.abs(y - 117) < (x % 20 < 1 ? 6 : 3)) color = 0xbcb8a4
        }
      }
      const bx = Math.abs(x) - 128,
        by = Math.abs(y) - 123
      const r = Math.hypot(bx, by)
      if (r < 17) {
        const theta = Math.atan2(by, bx) + 0.18
        const hex = r * Math.cos(theta - (Math.PI / 3) * Math.round((theta * 3) / Math.PI))
        h += 1.4 * ramp(15, 13, r) + 5 * ramp(10.3, 8.5, hex) - 2.4 * ramp(4.5, 3.2, hex)
        if (r < 14.8) {
          color = hex > 10.2 ? 0x636b71 : hex < 4.2 ? 0x282f34 : 0xb4bec6
          matte = hex > 10 ? 0.61 : 0.3
          metal = 0.96
        }
      }
      heights[p] = h
      baseColor.set([color >> 16, (color >> 8) & 255, color & 255, 255], p * 4)
      roughness.fill(matte * 255, 4 * p, 4 * p + 3)
      roughness[p * 4 + 3] = 255
      metalness.fill(metal * 255, 4 * p, 4 * p + 3)
      metalness[p * 4 + 3] = 255
    }
  const { normal, ...masks } = heightMasks(heights, size, 384, [0, 0.74, 0.67])
  for (let i = 0; i < count; i++) {
    ao.fill(255 - 0.34 * masks.cavity[i] - 0.33 * (255 - masks.exposure[i]), 4 * i, 4 * i + 3)
    ao[i * 4 + 3] = 255
  }
  return {
    size,
    color: '#ffffff',
    roughness: 1,
    metalness: 1,
    maps: { baseColor, roughness, metalness, normal, ao },
    ...masks,
  }
}

const report = { node: process.version, materials: [], weather: [] }
const png = (size, data) => PNG.sync.write({ width: size, height: size, data: Buffer.from(data) })
const hash = (data) => createHash('sha256').update(data).digest('hex')
const dataURI = (bytes) => 'data:image/png;base64,' + bytes.toString('base64')
const stamp = (recipe, input, group) => {
  const t = performance.now()
  const result = synthesizeFinish(recipe, input)
  const elapsed = Math.round(performance.now() - t)
  const hashes = {}
  for (const key of finishChannels) {
    const map = result.maps[key]
    assert.equal(map.length, result.size ** 2 * 4)
    hashes[key] = hash(map)
  }
  group.push({ recipe, size: result.size, elapsed, hashes })
  return result
}
const caps = []
const fixture = cover(512)
for (const [style, name] of [
  ['factory', 'Factory new'],
  ['service', 'In service'],
  ['abandoned', 'Abandoned'],
]) {
  const batch = stamp({ kind: 'paintedSteel', seed: 658, weather: { style } }, fixture, report.weather)
  const bytes = png(batch.size, previewFinish(batch, batch.size))
  await writeFile(resolve(out, style + '.png'), bytes)
  caps.push(
    '<figure><img alt="' +
      name +
      ' inspection cover" src="' +
      dataURI(bytes) +
      '"><figcaption>' +
      name +
      '</figcaption></figure>',
  )
}
const samples = []
for (const kind of finishKinds) {
  if (kind === 'plain') continue
  const { name, tileMm } = finishes[kind]
  const batch = stamp({ kind, seed: 1 }, { size: 256 }, report.materials)
  const bytes = png(256, previewFinish(batch, 256))
  samples.push(
    '<figure><img alt="' +
      name +
      '" src="' +
      dataURI(bytes) +
      '"><figcaption>' +
      name +
      '<span>' +
      tileMm +
      ' mm</span></figcaption></figure>',
  )
}
assert.equal(new Set(report.materials.map((r) => r.hashes.baseColor)).size, 20)
await writeFile(resolve(out, 'metrics.json'), JSON.stringify(report, null, 2))

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Kinetic Studio · Surface studies</title>
<style>
*{box-sizing:border-box}
body{margin:0 auto;padding:2.5% 4%;max-width:1550px;color:#192425;background:#eff0ec;font:14px/1.45 'Segoe UI',sans-serif}
header{display:flex;justify-content:space-between;align-items:end;gap:12px;flex-wrap:wrap}
small,footer,span{font:500 12px/1.3 Consolas,monospace;color:#536266}
small{display:block;color:#a04225;letter-spacing:1.75px;font-weight:bold}
h1,h2,p{margin:0}
h1{font-size:clamp(34px,4vw,62px);font-weight:550;letter-spacing:-.05em;line-height:1.25}
h2{font-size:23px;font-weight:550;letter-spacing:-.028em}
p{max-width:470px;color:#485759;font-size:15px}
section{border-top:1px solid #495654;margin-top:24px;padding-top:15px}
div{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:18px}
.cover{grid-template-columns:repeat(3,minmax(0,1fr));margin-top:11px}
figure{margin:0}
img{width:100%;display:block}
figcaption{display:flex;gap:4px;justify-content:space-between;align-items:baseline;flex-wrap:wrap;font-weight:600;margin-top:6px;letter-spacing:-.015em}
.cover figcaption{font-size:17px}
footer{margin-top:30px}
@media(max-width:900px){div{grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}}
@media(max-width:550px){div{grid-template-columns:repeat(2,minmax(0,1fr))}.cover{grid-template-columns:1fr}}
@media print{body{padding:0}section{break-inside:avoid}div{gap:9px}}
</style></head>
<body>
<header><main><small>KINETIC STUDIO &nbsp; / &nbsp; MATERIALS</small><h1>Surface studies</h1></main>
<p>Twenty finishes under the same light. Each sample spans one repeat at its recommended scale.</p></header>
<section><div>${samples.join('')}</div></section>
<section>
<header><h2>One cover, three conditions</h2><p>The inspection cover uses the same paint and seed in every view. Relief guides wear along the louvers, edges and fasteners.</p></header>
<div class="cover">${caps.join('')}</div></section>
<footer>CPU material proof &nbsp; / &nbsp; 256 px surfaces &nbsp; / &nbsp; 512 px inspection covers &nbsp; / &nbsp; 384 mm panel chart</footer>
</body></html>`
await writeFile(resolve(out, 'gallery.html'), html)
console.log(
  report.materials.length +
    ' procedural finishes and ' +
    report.weather.length +
    ' weathering samples written to ' +
    out,
)
