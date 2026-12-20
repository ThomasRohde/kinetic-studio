/**
 * SPDX-License-Identifier: GPL-3.0-or-later
 * Run with --notices to refresh checked-in notices. With no arguments this
 * stages the corresponding source for the built page at the current commit.
 * Only source archives are fetched. Nothing from them is executed.
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const sourceRev = '72f85d57e766fcaab7cf7d23e638c77cd653566a'
const cache = resolve('.test/distribution')
const crates = join(cache, 'crates')
const out = resolve('dist/source')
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

function fetchChecked(url, file, sha) {
  if (!existsSync(file))
    run(process.platform === 'win32' ? 'curl.exe' : 'curl', [
      '--fail',
      '--silent',
      '--show-error',
      '--location',
      '--retry',
      '3',
      '--proto',
      '=https',
      '--output',
      file,
      url,
    ])
  const actual = createHash('sha256').update(readFileSync(file)).digest('hex')
  assert.equal(
    actual,
    sha,
    'Unexpected archive for ' + url + '. Review upstream before updating the checksum.',
  )
  return file
}

const sculta = fetchChecked(
  'https://codeload.github.com/wrong-nebula/sculta/tar.gz/' + sourceRev,
  resolve('.test/sculta-0.4.7.tar.gz'),
  '06f8baa3286a70f9725044515f0a2c5fd2a63d56eae41952fa6f244cdcbf29d8',
)
const rust = run('tar', ['-xOf', sculta, 'sculta-' + sourceRev + '/Cargo.lock'])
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
const noticeFile = 'public/third-party.txt'
const gpl = 'public/LICENSE.txt'
notices = notices.replace(/[ \t]+$/gm, '')
if (noticesOnly) {
  copyFileSync('LICENSE', gpl)
  writeFileSync(noticeFile, notices)
  console.log(
    'Recorded licenses for',
    packages.length,
    'runtime packages and',
    files.length,
    'Rust packages.',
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
  const page = 'dist/licenses.html'
  assert(read(page).includes('<!-- source-archives -->'))
  writeFileSync(
    page,
    read(page).replace(
      '<!-- source-archives -->',
      '<h2>Source downloads for this deployment</h2><p>Studio commit <code>' +
        commit +
        '</code></p><ul>' +
        ['kinetic-studio', 'sculta-0.4.7', 'rust-crates', 'runtime-packages']
          .map((id) => '<li><a href="./source/' + id + '.tar.gz">' + id + '.tar.gz</a></li>')
          .join('') +
        '</ul>',
    ),
  )
  console.log('Packaged sources for', commit)
}
