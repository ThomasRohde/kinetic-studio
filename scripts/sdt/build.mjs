// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { archives, cache, source, withScratch } from './sources.mjs'

const zig = process.env.ZIG || 'zig'
assert.equal(execFileSync(zig, ['version'], { encoding: 'utf8' }).trim(), '0.14.1', 'Use Zig 0.14.1')
withScratch((work) => {
  for (const archive of [archives.sdt, archives.builder, archives.parser]) {
    execFileSync('tar', ['-xf', source(archive), '-C', work])
  }
  const core = join(work, archives.sdt.root, 'src', 'SDT')
  const modules = ['Common', 'Resonators', 'Interactors', 'Control', 'Filters', 'Oscillators', 'Complex']
  const wasm = join(work, 'sdt.wasm')
  const env = {
    ...process.env,
    ZIG_GLOBAL_CACHE_DIR: join(cache, 'zig-cache'),
    ZIG_LOCAL_CACHE_DIR: join(cache, 'zig-local'),
    TMP: work,
    TEMP: work,
    TMPDIR: work,
  }
  execFileSync(
    zig,
    [
      'cc',
      '-target',
      'wasm32-wasi',
      '-O3',
      '-fno-lto',
      '-DNDEBUG',
      '-DSDT_ERROR',
      '-ffunction-sections',
      '-fdata-sections',
      '-mexec-model=reactor',
      '-Wl,-z,stack-size=131072',
      '-Wl,--gc-sections',
      '-Wl,--strip-all',
      '-I' + core,
      '-I' + join(work, archives.builder.root),
      '-I' + join(work, archives.parser.root),
      resolve('scripts/sdt/wrapper.c'),
      ...modules.map((id) => join(core, 'SDT' + id + '.c')),
      '-o',
      wasm,
    ],
    { env, stdio: 'inherit' },
  )
  const bytes = readFileSync(wasm)
  execFileSync(process.execPath, ['scripts/sdt/test.mjs', wasm], { stdio: 'inherit' })
  const shipped = 'src/sound/sdt.wasm'
  if (process.argv.includes('--check'))
    assert(bytes.equals(readFileSync(shipped)), 'WASM differs from repository')
  else writeFileSync(shipped, bytes)
})
