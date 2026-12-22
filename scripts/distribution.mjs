/**
 * SPDX-License-Identifier: GPL-3.0-or-later
 * Run with --notices to refresh checked-in notices. With no arguments this
 * stages the corresponding source for the built page at the current commit.
 * Only source archives are fetched. Nothing from them is executed.
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { fetchChecked } from './sdt/sources.mjs'
import { distributeSdt } from './sdt/distribute.mjs'
import { distributeInterchange } from './interchange-source.mjs'
import { distributeDecoders } from './decoder-source.mjs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const sourceRev = '72f85d57e766fcaab7cf7d23e638c77cd653566a'
// npm's gitHead for @dimforge/rapier3d-compat. The bindings are in the
// same source tree as the Rust engine, with a different version number.
const rapierRev = 'b716d375efc0201003f0cd9ef7168eee0b62c177'
const cache = resolve('.test/distribution')
const crates = join(cache, 'crates')
const site = resolve(process.env.KINETIC_DIST || 'dist')
const out = join(site, 'source')
const noticesOnly = process.argv.includes('--notices')
const read = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
const run = (file, args) =>
  execFileSync(file, args, { encoding: 'utf8', maxBuffer: 10485760 }).replaceAll('\r\n', '\n')
mkdirSync(crates, { recursive: true })
const lock = JSON.parse(read('package-lock.json'))
const packages = Object.entries(lock.packages).filter(
  ([key, info]) =>
    key && !info.dev && !key.startsWith('node_modules/@types/') && key !== 'node_modules/csstype',
)
assert.equal(lock.packages['node_modules/sculta-3d'].version, '0.4.7', 'Update the pinned source coordinates')
assert.equal(
  lock.packages['node_modules/@dimforge/rapier3d-compat'].version,
  '0.21.0',
  'Update the Rapier source coordinates',
)
let notices =
  'Kinetic Studio · third-party software\n\nSee licenses.html for source and build instructions.\n'
for (const [folder, pkg] of packages) {
  assert.match(folder, /^node_modules\/[a-zA-Z0-9@_/-]+$/)
  notices +=
    '\n\n=== ' +
    folder.slice(13) +
    ' ' +
    pkg.version +
    ' · ' +
    pkg.license +
    ' ===\n\n' +
    read(join(folder, 'LICENSE')).trimEnd() +
    '\n'
}

const sculta = fetchChecked(
  'https://codeload.github.com/wrong-nebula/sculta/tar.gz/' + sourceRev,
  resolve('.test/sculta-0.4.7.tar.gz'),
  '06f8baa3286a70f9725044515f0a2c5fd2a63d56eae41952fa6f244cdcbf29d8',
)
const rust = run('tar', ['-xOf', sculta, 'sculta-' + sourceRev + '/Cargo.lock'])
const rapier = fetchChecked(
  'https://codeload.github.com/dimforge/rapier/tar.gz/' + rapierRev,
  resolve('.test/rapier-0.21.0.tar.gz'),
  '67825e5487ff84582777132f1ede42e8b865984246825ba9de6ff07ed2a8fdb1',
)
const rapierManifest = run('tar', [
  '-xOf',
  rapier,
  'rapier-' + rapierRev + '/bindings/typescript/builds/prepare_builds/templates/Cargo.toml.tera',
])
assert(rapierManifest.includes('version = "0.21.0"'))
const registry = rust.split('[[package]]').filter((p) => p.includes('source = "registry+'))
assert(registry.length > 0)
notices += '\n\n=== Crates pinned by the upstream Sculta workspace ===\n'
const files = []
for (const pkg of registry) {
  const name = pkg.match(/name = "([a-z0-9_-]+)"/)[1]
  const version = pkg.match(/version = "([0-9.]+)"/)[1]
  const sha = pkg.match(/checksum = "([0-9a-f]{64})"/)[1]
  const id = name + '-' + version
  const file = fetchChecked(
    'https://static.crates.io/crates/' + name + '/' + id + '.crate',
    join(crates, id + '.crate'),
    sha,
  )
  files.push(id + '.crate')
  const licenses = run('tar', ['-tf', file])
    .split('\n')
    .filter((f) => /^LICEN[CS]E|^COPYING/.test(f.slice(id.length + 1)))
  assert(licenses.length, 'No license for ' + id)
  for (const entry of licenses.sort())
    notices += '\n=== ' + entry + ' ===\n\n' + run('tar', ['-xOf', file, entry]).trimEnd() + '\n'
}
// Upstream does not ship a Cargo.lock for this binding. Include the
// identifiable registry dependencies as well as the entire upstream tree.
// Refuse to silently carry that list over to a different precompiled WASM.
const dist = 'node_modules/@dimforge/rapier3d-compat/dist/'
const wasm = readFileSync(dist + 'rapier_wasm3d_bg.wasm')
assert.equal(
  createHash('sha256').update(wasm).digest('hex'),
  '17cfa80eebd8de0291b948496dbffba724b98b489687f8272ca236a7bbf1dd4b',
)
assert(read(dist + 'rapier.mjs').includes(wasm.toString('base64')))
const rapierCrates = JSON.parse(read('scripts/rapier-crates.json'))
const markers = [
  ...new Set(wasm.toString('latin1').match(/(?:[a-z0-9_]+-)*[a-z0-9_]+-\d+\.\d+\.\d+(?=[/\\])/g)),
].sort()
assert.deepEqual(rapierCrates.map((pkg) => pkg.name + '-' + pkg.version).sort(), markers)
notices += '\n\n=== Registry crates identified by version in the Rapier WASM ===\n'
for (const { name, version, sha256 } of rapierCrates) {
  const id = name + '-' + version
  assert.match(id, /^[a-z0-9_-]+-\d+\.\d+\.\d+$/)
  const file = fetchChecked(
    'https://static.crates.io/crates/' + name + '/' + id + '.crate',
    join(crates, id + '.crate'),
    sha256,
  )
  if (!files.includes(id + '.crate')) files.push(id + '.crate')
  const manifest = run('tar', ['-xOf', file, id + '/Cargo.toml'])
  const license = manifest.match(/^license = "(.+)"/m)?.[1]
  assert(license?.includes('Apache-2.0'))
  notices += '\n=== ' + id + ' · ' + license + ' ===\n'
  const entries = run('tar', ['-tf', file])
    .split('\n')
    .filter((f) => /^(?:LICEN[CS]E|COPYING|NOTICE)/.test(f.slice(id.length + 1)))
  if (id === 'parry3d-0.31.1' && !entries.length) {
    // Published crate has an SPDX declaration in Cargo.toml, no separate license.
    notices +=
      'Sébastien Crozet and contributors · https://github.com/dimforge/parry\nApache License 2.0 (full text under @dimforge/rapier3d-compat above).\n'
  } else {
    assert(entries.length, 'No license for ' + id)
    for (const entry of entries.sort())
      notices += '\n=== ' + entry + ' ===\n\n' + run('tar', ['-xOf', file, entry]).trimEnd() + '\n'
  }
}
const noticeFile = 'public/third-party.txt'
const gpl = 'public/LICENSE.txt'
const sdt = distributeSdt(noticesOnly ? undefined : out)
notices += sdt.notices
const interchange = distributeInterchange(noticesOnly?undefined:out)
notices += interchange.notices
const decoderSource = distributeDecoders(noticesOnly ? undefined : out)
notices += decoderSource.notices
notices = notices.replace(/[ \t]+$/gm, '')
if (noticesOnly) {
  copyFileSync('LICENSE', gpl)
  writeFileSync(noticeFile, notices)
  console.log(
    'Recorded licenses for',
    packages.length,
    'runtime packages and',
    files.length,
    'Rust packages, SDT and the WASI runtime.',
  )
} else {
  assert(
    read(noticeFile) === notices && read(gpl) === read('LICENSE'),
    'Notices need an update. Run npm run notices, review and commit.',
  )
  mkdirSync(out, { recursive: true })
  const commit = run('git', ['rev-parse', 'HEAD']).trim()
  run('git', ['archive', '--format=tar.gz', '--output=' + join(out, 'kinetic-studio.tar.gz'), commit])
  run('tar', ['-czf', join(out, 'runtime-packages.tar.gz'), ...packages.map(([folder]) => folder)])
  run('tar', ['-czf', join(out, 'rust-crates.tar.gz'), '-C', crates, ...files])
  copyFileSync(sculta, join(out, 'sculta-0.4.7.tar.gz'))
  copyFileSync(rapier, join(out, 'rapier-0.21.0.tar.gz'))
  const downloads = [
    'kinetic-studio.tar.gz',
    'sculta-0.4.7.tar.gz',
    'rust-crates.tar.gz',
    'rapier-0.21.0.tar.gz',
    'runtime-packages.tar.gz',
    ...sdt.files,
    ...interchange.files,
    ...decoderSource.files,
  ]
  const sums = downloads.map(
    (name) =>
      createHash('sha256')
        .update(readFileSync(join(out, name)))
        .digest('hex') +
      '  ' +
      name +
      '\n',
  )
  writeFileSync(join(out, 'SHA256SUMS'), sums.join(''))
  const page = join(site, 'licenses.html')
  assert(read(page).includes('<!-- source-archives -->'))
  writeFileSync(
    page,
    read(page).replace(
      '<!-- source-archives -->',
      '<h2>Source downloads for this deployment</h2><p>Studio commit <code>' +
        commit +
        '</code></p><ul>' +
        [...downloads, 'SHA256SUMS']
          .map((file) => '<li><a href="./source/' + file + '">' + file + '</a></li>')
          .join('') +
        '</ul>',
    ),
  )
  console.log('Packaged sources for', commit)
}
