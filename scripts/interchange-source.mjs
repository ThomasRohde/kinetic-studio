// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fetchChecked } from './sdt/sources.mjs'

// Three's examples include a separate MIT-licensed library with a packed
// WebAssembly payload. Distribute its C++ and build scripts next to the JS.
const revision = 'dc9d09ed83e1004aef47a1c3c597e0ec64848a37'
const name = 'meshoptimizer-1.1.tar.gz'
const archiveHash = 'caf83572b194c86aac56c28571a8b8cd8048cebbba50c03cbdd79ba8f546d2e1'

export function distributeInterchange(out) {
  const cache = resolve('.test/distribution')
  mkdirSync(cache, { recursive: true })
  const archive = fetchChecked(
    'https://codeload.github.com/zeux/meshoptimizer/tar.gz/' + revision,
    join(cache, name),
    archiveHash,
  )
  const read = (file) =>
    execFileSync('tar', ['-xOf', archive, 'meshoptimizer-' + revision + '/' + file], {
      encoding: 'utf8',
    }).replaceAll('\r\n', '\n')
  // The Three wrapper is formatted differently, but the complete packed
  // module and its unpack lookup table must match this source release.
  const packed = (source) => {
    const data = source.match(/var wasm =([\s\S]+?)\s+if \(typeof WebAssembly/)
    assert(data && data[1].length > 32000, 'Review the meshoptimizer wrapper and update source pin')
    return data[1].replace(/\s/g, '')
  }
  const addon = readFileSync('node_modules/three/examples/jsm/libs/meshopt_simplifier.module.js', 'utf8')
  assert.equal(packed(addon), packed(read('js/meshopt_simplifier.js')), 'Update meshoptimizer source pin')
  // The JS port itself is present, complete with its original notice, inside
  // runtime-packages.tar.gz. Keep that notice available on the site as well.
  const tangent = readFileSync('node_modules/three/examples/jsm/libs/mikktspace.module.js', 'utf8')
    .replaceAll('\r\n', '\n')
    .match(/^\/\*![\s\S]+?\*\//)?.[0]
  assert(
    tangent?.includes('Morten S. Mikkelsen') && tangent.includes('source distribution.'),
    'Review MikkTSpace license',
  )
  if (out) {
    mkdirSync(out, { recursive: true })
    copyFileSync(archive, join(out, name))
  }
  return {
    notices:
      '\n\n=== meshoptimizer 1.1 · MIT · Three.js simplifier ===\n\n' +
      read('LICENSE.md').trimEnd() +
      '\n\n=== MikkTSpace · Three.js JavaScript port · zlib ===\n\n' +
      tangent +
      '\n',
    files: [name],
  }
}
