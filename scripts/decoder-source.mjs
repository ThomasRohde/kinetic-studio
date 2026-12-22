// SPDX-License-Identifier: GPL-3.0-or-later
// Ship just the relevant upstream source trees and build instructions. The
// runtime-packages archive already contains Three's decoder JS and WASM.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fetchChecked, withScratch } from './sdt/sources.mjs'
export const decoders = [
  {
    tag: 'draco-1.5.6',
    repo: 'google/draco',
    sha: '9f856abaafb4b39f1f013763ff061522e0261c6f',
    hash: '14a017f86aaa8acf809cb302ffa3e0eee7cb4796a794b49823f815f273dcfb8a',
    files: ['LICENSE', 'AUTHORS', 'BUILDING.md', 'CMAKE.md', 'CMakeLists.txt', 'README.md', 'cmake', 'src'],
    pairs: [
      ['draco/gltf/draco_decoder.wasm', 'javascript/draco_decoder_gltf.wasm'],
      ['draco/gltf/draco_wasm_wrapper.js', 'javascript/draco_wasm_wrapper_gltf.js'],
    ],
  },
  {
    tag: 'basis-1.50.0',
    repo: 'BinomialLLC/basis_universal',
    sha: '051ad6d8a64bb95a79e8601c317055fd1782ad3e',
    hash: '67b4f194883c7c55daace7c935910c5478a3e96c442b629b1f880c3879850d6e',
    files: [
      'LICENSE',
      'LICENSES',
      'README.md',
      'transcoder',
      'zstd',
      'webgl/transcoder/CMakeLists.txt',
      'webgl/transcoder/basis_wrappers.cpp',
      'webgl/transcoder/README.md',
    ],
    pairs: [
      ['basis/basis_transcoder.wasm', 'webgl/transcoder/build/basis_transcoder.wasm'],
      ['basis/basis_transcoder.js', 'webgl/transcoder/build/basis_transcoder.js'],
    ],
  },
]
export function distributeDecoders(out) {
  const cache = resolve('.test/distribution')
  mkdirSync(cache, { recursive: true })
  const files = []
  if (out) mkdirSync(out, { recursive: true })
  for (const pin of decoders) {
    const file = pin.tag + '.tar.gz'
    const archive = fetchChecked(
      'https://codeload.github.com/' + pin.repo + '/tar.gz/' + pin.sha,
      join(cache, file),
      pin.hash,
    )
    const prefix = pin.repo.split('/')[1] + '-' + pin.sha + '/'
    withScratch((work) => {
      // Extract known paths only from a hash-checked source archive. Do not
      // run any downloaded code or include upstream sample art or videos.
      const inputs = pin.files.map((f) => prefix + f)
      const compare = pin.pairs.map(([, path]) => prefix + path)
      execFileSync('tar', ['-xf', archive, '-C', work, ...inputs, ...compare])
      for (const [local, remote] of pin.pairs) {
        const a = readFileSync(join('node_modules/three/examples/jsm/libs', local))
        const b = readFileSync(join(work, prefix, remote))
        assert(a.equals(b), 'Review ' + local + ' and update source pin')
      }
      if (out) execFileSync('tar', ['-czf', join(out, file), '-C', work, ...inputs])
    })
    files.push(file)
  }
  const original = readFileSync('public/living/DECODER-NOTICES.txt', 'utf8').replaceAll('\r\n', '\n')
  for (const marker of [
    'Google Draco',
    'Basis Universal',
    'Zstandard',
    'Apache License',
    'END OF TERMS AND CONDITIONS',
  ])
    assert(original.includes(marker), marker)
  return { files, notices: '\n\n' + original.trimEnd() + '\n' }
}
