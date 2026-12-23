// SPDX-License-Identifier: GPL-3.0-or-later
/** Verify a fresh local bundle. Pass --served with STUDIO_URL for byte parity
 * under the Pages base path. Add --browser to collect actual archive downloads
 * in a disposable browser. This script never edits the build or the index. */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { unzipSync } from 'three/addons/libs/fflate.module.js'
import { archives } from './sdt/sources.mjs'
import { decoders } from './decoder-source.mjs'

const root = resolve(process.env.KINETIC_DIST || 'dist')
const command = (cmd, ...args) =>
  execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 8 << 20 })
    .trim()
    .replaceAll('\r\n', '\n')
const head = command('git', 'rev-parse', 'HEAD')
const read = (file) => readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n')
const licence = read('licenses.html')
assert(licence.includes('<code>' + head + '</code>'), 'Rebuild source for HEAD')
assert(!licence.includes('<!-- source-archives -->'))
for (const name of ['LICENSE.txt', 'third-party.txt']) {
  assert.equal(read(name), readFileSync('public/' + name, 'utf8').replaceAll('\r\n', '\n'), name)
}
const notices = read('third-party.txt')
for (const subject of [
  'meshoptimizer 1.1',
  'meshoptimizer 1.1.1',
  'MikkTSpace',
  'Sound Design Toolkit',
  'Google Draco glTF decoder',
  'Basis Universal KTX2 transcoder',
  '@dimforge/rapier3d-compat',
  'sculta-3d',
])
  assert(notices.includes(subject), 'Missing notice for ' + subject)

const names = [
  'kinetic-studio.tar.gz',
  'sculta-0.4.7.tar.gz',
  'rust-crates.tar.gz',
  'rapier-0.21.0.tar.gz',
  'runtime-packages.tar.gz',
  'meshoptimizer-1.1.tar.gz',
  'meshoptimizer-1.1.1.tar.gz',
  ...decoders.map((pin) => pin.tag + '.tar.gz'),
  archives.sdt.file,
  archives.builder.file,
  archives.parser.file,
  'wasm32-wasi-runtime.tar.gz',
  'sdt-adapter.tar.gz',
].sort()
const manifest = new Map()
for (const line of read('source/SHA256SUMS').trimEnd().split('\n')) {
  const match = /^([a-f0-9]{64})  ([a-z0-9.-]+\.tar\.gz)$/.exec(line)
  assert(match && !manifest.has(match[2]), 'Malformed or repeated checksum ' + line)
  manifest.set(match[2], match[1])
}
assert.deepEqual([...manifest.keys()].sort(), names)
const downloads = [...names, 'SHA256SUMS'].sort()
assert.deepEqual(readdirSync(join(root, 'source')).sort(), downloads)
assert.deepEqual([...licence.matchAll(/href="\.\/source\/([^"]+)"/g)].map((m) => m[1]).sort(), downloads)

async function digest(stream) {
  const hash = createHash('sha256')
  let bytes = 0
  for await (const chunk of stream) {
    hash.update(chunk)
    bytes += chunk.length
  }
  return { bytes, sha256: hash.digest('hex') }
}
const files = []
function walk(dir) {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = dir + entry.name
    assert(!entry.isSymbolicLink() && !entry.name.startsWith('.'), path)
    if (entry.isDirectory()) walk(path + '/')
    else {
      assert(entry.isFile(), path)
      files.push(path)
    }
  }
}
walk('')
for (const file of [
  'index.html',
  'listen/index.html',
  'runtime/index.html',
  'examples/field-unit.kinetic',
  'examples/field-unit.webp',
  'examples/rigger.webp',
  ...['operator', 'field', 'highline', 'herd'].flatMap((id) =>
    ['.kinetic.json', '.webp'].map((ext) => 'examples/' + id + ext),
  ),
  'living/Deer.glb',
  'living/Stag.glb',
  'living/Wolf.glb',
  'living/CREDITS.md',
  'living/DECODER-NOTICES.txt',
  'examples/foundry.webp',
  'examples/aria.mp4',
  'examples/metamorphosis.mp4',
  'examples/cascade.mp4',
])
  assert(files.includes(file), file)
for (const extension of ['.wasm', '.js', '.css', '.woff2', '.zip'])
  assert(
    files.some((path) => path.startsWith('assets/') && path.endsWith(extension)),
    extension,
  )
// The downloadable plugin must hold the committed plugin files, and the catalog
// must name that exact zip.
const plugin = readFileSync(join(root, 'plugin/kinetic-studio-plugin.zip'))
const packed = unzipSync(plugin)
const pluginFiles = command('git', 'ls-tree', '-r', '--name-only', head, 'plugin/').split('\n')
assert.deepEqual(
  Object.keys(packed).sort(),
  pluginFiles.map((file) => file.replace('plugin/', 'kinetic-studio/')).sort(),
)
for (const file of pluginFiles)
  assert.equal(
    Buffer.from(packed[file.replace('plugin/', 'kinetic-studio/')]).toString('utf8'),
    execFileSync('git', ['show', head + ':' + file], { encoding: 'utf8', maxBuffer: 8 << 20 }),
    file,
  )
const [listing] = JSON.parse(read('plugin/marketplace.json')).plugins
assert.equal(listing.source.sha256, createHash('sha256').update(plugin).digest('hex'))
const browserCheck = process.argv.includes('--browser')
const site =
  process.argv.includes('--served') || browserCheck
    ? new URL(process.env.STUDIO_URL || 'http://127.0.0.1:4173/kinetic-studio/')
    : null
if (site) {
  assert(site.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname))
  assert(!site.search && !site.hash && !site.username && !site.password && site.pathname.endsWith('/'))
}
let total = 0
for (const path of files.sort()) {
  if (path.startsWith('assets/') && path.endsWith('.js'))
    assert(!read(path).includes('_collector/'), 'Private collector bootstrap in public bundle: ' + path)
  const local = await digest(createReadStream(join(root, path)))
  assert(local.bytes > 0, path)
  total += local.bytes
  if (path.startsWith('source/') && path.endsWith('.tar.gz')) {
    const name = path.slice(7)
    assert.equal(local.sha256, manifest.get(name), path)
    const contents = command('tar', '-tf', join(root, path)).split('\n')
    assert(contents.length, path)
    const pin = decoders.find((d) => name === d.tag + '.tar.gz')
    if (pin) {
      for (const src of pin.files)
        assert(
          contents.some((c) => c.endsWith('/' + src) || c.endsWith('/' + src + '/')),
          src,
        )
      assert(!contents.some((c) => /\.(glb|gltf|jpg|webp|mp4|wasm)$/i.test(c)), name)
    }
    if (name === 'runtime-packages.tar.gz') {
      for (const [file] of decoders.flatMap((pin) => pin.pairs))
        assert(contents.includes('node_modules/three/examples/jsm/libs/' + file), file)
      for (const module of [
        'mikktspace.module.js',
        'meshopt_simplifier.module.js',
        'meshopt_decoder.module.js',
      ])
        assert(contents.includes('node_modules/three/examples/jsm/libs/' + module), module)
    }
    if (name === 'sdt-adapter.tar.gz')
      for (const src of ['scripts/sdt/wrapper.c', 'src/sound/sdt.wasm']) assert(contents.includes(src), src)
    if (name === 'kinetic-studio.tar.gz') {
      const tracked = command('git', 'ls-tree', '-r', '--name-only', head).split('\n')
      for (const file of [
        'runtime/game.ts',
        'adapter/package.json',
        'adapter/NOTICE.md',
        'adapter/consumer/main.ts',
        'scripts/game-ready/collect.mjs',
        'src/examples/gantry.ts',
      ])
        assert(contents.includes(file), 'Missing game source: ' + file)
      assert(
        !contents.some((file) =>
          /(^|\/)\.(?:env(?:\.|$)|here-now(?:\/|$))|(?:^|\/)(?:grove|sentinel|flight|works|kit|plant|grid)\.(?:glb|kinetic(?:\.json)?)$/i.test(
            file,
          ),
        ),
        'Unexpected private material in source archive',
      )
      assert.deepEqual(contents.filter((file) => !file.endsWith('/')).sort(), tracked.sort())
      assert(
        !contents.some((file) =>
          /^(?:\.test|dist|node_modules)\/|(?:^|\/)leviathan\.kinetic(?:\.json)?$/i.test(file),
        ),
      )
      // Compare with the byte stream produced from HEAD by this same Git.
      const git = spawn('git', ['archive', '--format=tar.gz', head], { stdio: ['ignore', 'pipe', 'inherit'] })
      const [copy, [status]] = await Promise.all([digest(git.stdout), once(git, 'close')])
      assert.equal(status, 0)
      assert.deepEqual(local, copy, 'Application source differs from git archive HEAD')
      console.log('Verified', tracked.length, 'committed files', head)
    }
  }
  if (site) {
    const target = new URL(path.split('/').map(encodeURIComponent).join('/'), site)
    const response = await fetch(target, { redirect: 'error', signal: AbortSignal.timeout(60000) })
    assert.equal(response.status, 200, path)
    if (path.endsWith('.tar.gz')) {
      assert.equal(response.headers.get('content-type'), 'application/gzip', path)
      assert.equal(response.headers.get('content-encoding'), null, path)
    }
    assert.deepEqual(await digest(response.body), local, path)
  }
}
console.log(
  'Verified',
  manifest.size,
  'source archives and',
  files.length,
  'static files,',
  total,
  'bytes',
  site?.href || 'on disk',
)

if (browserCheck) {
  const { chromium } = await import('@playwright/test')
  const browser = await chromium.launch({ channel: process.env.STUDIO_CHROME || undefined })
  try {
    const page = await browser.newPage({ acceptDownloads: true })
    await page.goto(new URL('licenses.html', site).href)
    for (const [name, expected] of manifest) {
      const link = page.getByRole('link', { name, exact: true })
      assert.equal(await link.getAttribute('href'), './source/' + name)
      const pending = page.waitForEvent('download', { timeout: 30000 })
      await link.click()
      const download = await pending
      assert.equal(download.suggestedFilename(), name)
      const file = await digest(await download.createReadStream())
      assert.equal(file.sha256, expected, name)
      console.log('Downloaded', name, file.bytes)
    }
    console.log('Browser downloads verified', browser.version())
  } finally {
    await browser.close()
  }
}
