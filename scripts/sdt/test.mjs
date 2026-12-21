// SPDX-License-Identifier: GPL-3.0-or-later
// Exercise the real compiled code without an audio device or browser shims.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const bytes = readFileSync(process.argv[2] || 'src/sound/sdt.wasm')
const module = new WebAssembly.Module(bytes)
assert.deepEqual(WebAssembly.Module.imports(module), [])
assert(bytes.length < 48 * 1024, 'Unexpected SDT module growth')
const voice = new WebAssembly.Instance(module).exports
voice._initialize()
const initial = voice.memory.buffer.byteLength
assert(initial <= 256 * 1024)
const output = new Float32Array(voice.memory.buffer, voice.output(), 128)

function render({
  type = 1,
  count = 10,
  blocks = 150,
  speed = 0.38,
  slip = 0,
  rough = 0.5,
  load = 1,
  seed = 7731,
  mass = 0.008,
} = {}) {
  const result = new Float32Array(128 * blocks)
  voice.init(type, count, speed, 3e10, 0.45, mass, seed)
  // Invalid mode indices must be harmless even on a reused voice.
  voice.mode(-1, NaN, NaN, NaN)
  voice.mode(16, NaN, NaN, NaN)
  for (let i = 0; i < count; i++) voice.mode(i, 155 * (i + 1), 0.7, type ? 0.08 : 0.6)
  voice.start()
  for (let i = 0; i < blocks; i++) {
    voice.texture(rough, slip, load)
    voice.block(speed)
    result.set(output, i * 128)
  }
  voice.drop()
  assert(result.every(Number.isFinite), 'Non-finite SDT output')
  return result
}

const energy = (samples) => samples.reduce((sum, x) => sum + x * x, 0)
const hit = render({ type: 0, speed: 1.55 })
assert(energy(hit) > 0)
assert(energy(hit.subarray(0, 4800)) > 100 * energy(hit.subarray(-4800)))
assert(energy(hit) > energy(render({ type: 0 })))
assert.equal(energy(render({ type: 0, speed: 0 })), 0)
assert.equal(energy(render({ type: 2 })), 0)
assert.equal(energy(render({ count: 0 })), 0)
assert.equal(energy(render({ count: 17 })), 0)
const rolling = render()
const sliding = render({ speed: 0, slip: 0.38 })
assert(energy(rolling) > 0 && energy(sliding) > 0)
assert(!rolling.every((x, i) => x === sliding[i]))
assert(energy(render({ rough: 1 })) > energy(render({ rough: 0 })))
assert(energy(render({ load: 2 })) > energy(render({ load: 0.5 })))
assert.equal(energy(render({ load: 0, slip: 1 })), 0)
assert.equal(energy(render({ speed: 0, slip: 0 })), 0)
const otherSeed = render({ seed: 7732 })
assert(!rolling.every((x, i) => x === otherSeed[i]))

// A servo moves, waits at the stop and starts again. Tiny numerical tails
// must never leak to the pickup or change the next stroke across replays.
function interrupted() {
  const result = []
  voice.init(1, 14, 0, 0, 0, 0.012, 371)
  for (let i = 0; i < 14; i++) voice.mode(i, 156 * (1 + i), 0.7, 0.089)
  voice.start()
  voice.texture(0.61, 0, 1)
  for (const [speed, blocks] of [
    [0, 75],
    [0.35, 75],
    [0, 3000],
    [0.35, 75],
  ]) {
    for (let i = 0; i < blocks; i++) voice.block(speed)
    result.push(output.slice())
  }
  voice.drop()
  return result
}
const stops = interrupted()
assert.deepEqual(
  stops.map((frame) => energy(frame) > 0),
  [false, true, false, true],
)
assert.deepEqual(stops, interrupted())
assert.notDeepEqual(stops[1], stops[3])

for (let i = 0; i < 1000; i++)
  render({ type: i % 2, count: 1 + (i % 16), speed: i % 11, slip: 10, load: 3, rough: 1, mass: 1, blocks: 4 })
for (const extreme of [NaN, Infinity, -Infinity, -1e30, 1e30])
  render({ speed: extreme, slip: extreme, rough: extreme, load: extreme, mass: extreme, blocks: 4 })
const replay = render()
assert(rolling.every((x, i) => x === replay[i]))
voice.drop()
voice.block(1)
assert.equal(energy(output), 0)
assert.equal(voice.memory.buffer.byteLength, initial, 'Linear memory grew during reuse')
console.log(
  'SDT',
  bytes.length,
  'bytes,',
  gzipSync(bytes, { level: 9 }).length,
  'gzipped,',
  initial,
  'heap bytes, SHA-256',
  createHash('sha256').update(bytes).digest('hex'),
)
