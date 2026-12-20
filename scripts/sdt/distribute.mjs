// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { archives, source, withScratch } from './sources.mjs'

const adapter = 'scripts/sdt/wrapper.c'
const modulePath = 'src/sound/sdt.wasm'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const text = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n')

// Keep the runtime and headers corresponding to Zig's WASI target available
// to recipients, without including a compiler binary in the deployment.
const runtime = [
  'LICENSE',
  'lib/compiler_rt.zig',
  'lib/compiler_rt',
  'lib/libc/wasi',
  'lib/libc/musl',
  'lib/libc/include/generic-musl',
  'lib/libc/include/wasm-wasi-musl',
]
const runtimeFiles = runtime.map((name) => archives.zig.root + '/' + name)

/** Source downloads and notices are produced from the same verified inputs.
 * The ordinary Studio and CI builds consume the checked-in module directly. */
export function distributeSdt(out) {
  assert.equal(
    hash(text(adapter)),
    '29222a18318d51909cbe0cf40c944f88044d88eeb2a50634b5308fb7317b946f',
    'Verify the rebuilt SDT adapter and update its source checksum.',
  )
  assert.equal(
    hash(readFileSync(modulePath)),
    '6f688988a390b441114168b03f6372c5445f2bba48c0577d773c2888f67a333c',
    'Verify the rebuilt SDT module and update its binary checksum.',
  )
  execFileSync(process.execPath, ['scripts/sdt/test.mjs'], { stdio: 'inherit' })
  return withScratch((work) => {
    const files = []
    if (out) mkdirSync(out, { recursive: true })
    for (const archive of [archives.sdt, archives.builder, archives.parser]) {
      const input = source(archive)
      execFileSync('tar', ['-xf', input, '-C', work])
      if (out) copyFileSync(input, join(out, archive.file))
      files.push(archive.file)
    }
    execFileSync('tar', ['-xf', source(archives.zig), '-C', work, ...runtimeFiles])
    if (out) {
      execFileSync('tar', ['-czf', join(out, 'wasm32-wasi-runtime.tar.gz'), '-C', work, ...runtimeFiles])
      execFileSync('tar', [
        '-czf',
        join(out, 'sdt-adapter.tar.gz'),
        'scripts/sdt',
        'docs/sdt.md',
        'public/third-party.txt',
        modulePath,
        'LICENSE',
      ])
    }
    files.push('wasm32-wasi-runtime.tar.gz', 'sdt-adapter.tar.gz')

    let notices = '\n\n=== Sound Design Toolkit 83.0.0 · GPL-3.0-or-later ===\n'
    const read = (key, path) => text(join(work, archives[key].root, path)).trim()
    const add = (name, body) => {
      notices += '\n=== ' + name + ' ===\n\n' + body + '\n'
    }
    for (const path of ['LICENSE.txt', 'AUTHORS.txt']) add('SDT/' + path, read('sdt', path))
    for (const [key, path] of [
      ['builder', 'json-builder.h'],
      ['parser', 'json.h'],
    ]) {
      const block = read(key, path).match(/^\/\*[\s\S]*?\*\//)?.[0]
      assert(block?.includes('Redistribution and use'))
      add(path + ' · BSD-2-Clause', block)
    }
    const wasi = 'lib/libc/wasi/'
    for (const path of [
      'LICENSE',
      wasi + 'LICENSE',
      wasi + 'LICENSE-APACHE',
      wasi + 'LICENSE-APACHE-LLVM',
      wasi + 'LICENSE-MIT',
      wasi + 'libc-bottom-half/cloudlibc/LICENSE',
      wasi + 'libc-top-half/musl/COPYRIGHT',
      'lib/libc/musl/COPYRIGHT',
    ]) {
      add('Zig 0.14.1 · ' + path, read('zig', path))
    }
    add(
      'emmalloc · MIT',
      read('zig', wasi + 'emmalloc/emmalloc.c')
        .split('\n')
        .slice(0, 5)
        .join('\n') +
        '\n */\n' +
        read('zig', wasi + 'LICENSE-MIT'),
    )
    // musl math routines carry additional notices specific to their authors.
    for (const name of ['cos', '__sin', 'pow']) {
      const lines = read('zig', 'lib/libc/musl/src/math/' + name + '.c').split('\n')
      const end = lines.findIndex((line) => line.trim() === '*/')
      assert(end > 0)
      add('musl · ' + name + '.c', lines.slice(0, end + 1).join('\n'))
    }
    return { files, notices }
  })
}
