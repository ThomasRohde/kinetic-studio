// Build and exercise the packed adapter in an independent temporary project.
import { mkdtemp, cp, copyFile, mkdir, readFile, rm, realpath } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const root = await realpath(tmpdir())
const dest = await mkdtemp(path.join(root, 'kinetic-consumer-'))
const pkg = JSON.parse(await readFile('adapter/package.json', 'utf8'))
const input = process.argv[2] ?? '.test/adapter/gantry.zip'
const npm =
  process.env.npm_execpath ?? path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')
const run = (...args) => execFileSync(process.execPath, [npm, ...args], { cwd: dest, stdio: 'inherit' })
try {
  await cp('adapter/consumer', dest, {
    recursive: true,
    filter: (f) => !['node_modules', 'public', 'dist', 'adapter.tgz'].includes(path.basename(f)),
  })
  await mkdir(path.join(dest, 'public'))
  await copyFile(input, path.join(dest, 'public/gantry.zip'))
  await copyFile('.test/adapter/' + pkg.name + '-' + pkg.version + '.tgz', path.join(dest, 'adapter.tgz'))
  run(
    'install',
    '--no-fund',
    '--no-audit',
    '--ignore-scripts',
    process.env.KINETIC_INSTALL_ONLINE ? '--prefer-offline' : '--offline',
  )
  const lock = JSON.parse(await readFile(path.join(dest, 'package-lock.json'), 'utf8'))
  assert.equal(
    Object.keys(lock.packages).filter((p) => p.endsWith('/three') && !p.includes('@types')).length,
    1,
  )
  // Three's declaration package brings its own dev-only Rapier types.
  for (const [name, info] of Object.entries(lock.packages))
    if (/@dimforge|react|sculta/.test(name))
      console.log(name, info.version, {
        dev: info.dev,
        optional: info.optional,
        devOptional: info.devOptional,
      })
  assert(
    !Object.keys(lock.packages).some(
      (p) =>
        !lock.packages[p].dev &&
        !lock.packages[p].devOptional &&
        /node_modules\/(react|sculta-3d|@dimforge)/.test(p),
    ),
  )
  run('run', 'build')
  const b = await chromium.launch({
    channel: process.env.KINETIC_BROWSER || 'chrome',
    args: ['--enable-unsafe-swiftshader'],
  })
  try {
    const p = await b.newPage({ viewport: { width: 1100, height: 720 }, serviceWorkers: 'block' })
    const errors = []
    p.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    const base = 'http://127.0.0.1:49157/'
    await p.route('**/*', async (r) => {
      const url = r.request().url()
      const name = url.slice(base.length) || 'index.html'
      if (!url.startsWith(base) || name.includes('..') || !/^[a-zA-Z0-9._/-]+$/.test(name)) return r.abort()
      try {
        await r.fulfill({ path: path.join(dest, 'dist', name) })
      } catch {
        await r.abort()
      }
    })
    await p.goto(base)
    const output = p.locator('output')
    await output.filter({ hasText: 'Box half extents' }).waitFor({ timeout: 15000 })
    for (const [id, value] of [
      ['travel', '86'],
      ['lift', '12'],
      ['gate', '95'],
    ])
      await p.locator('#' + id).fill(value)
    for (const level of ['medium', 'distant', 'collision', 'full']) {
      await p.locator('select').selectOption(level)
      assert((await output.innerText()).includes(level + ' · '))
    }
    assert.deepEqual(errors, [])
    console.log('Offline consumer', b.version(), await output.innerText())
    await p.screenshot({ path: '.test/adapter/consumer.png' })
  } finally {
    await b.close()
  }
  if (process.argv.includes('--physics')) {
    run(
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      process.env.KINETIC_INSTALL_ONLINE ? '--prefer-offline' : '--offline',
      '@dimforge/rapier3d-compat@0.21.0',
    )
    await copyFile('scripts/game-ready/physics.mjs', path.join(dest, 'physics.mjs'))
    execFileSync(process.execPath, ['physics.mjs'], { cwd: dest, stdio: 'inherit' })
  }
} finally {
  if (
    path.dirname(dest) === root &&
    path.basename(dest).startsWith('kinetic-consumer-') &&
    (await realpath(dest)) === dest
  )
    await rm(dest, { recursive: true, force: true, maxRetries: 3 })
}
