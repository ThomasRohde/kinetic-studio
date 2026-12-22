import { readFile, mkdir, copyFile, writeFile, readdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const target = path.resolve('.test/adapter')
await mkdir(target, { recursive: true })
const staging = await mkdtemp(path.join(target, 'pack-'))
const runtime = path.join(staging, 'runtime')
await mkdir(runtime)
const pkg = JSON.parse(await readFile('adapter/package.json', 'utf8'))
for (const file of ['package.json', 'tsconfig.json', 'README.md', 'CHANGELOG.md', 'NOTICE.md', 'LICENSE'])
  await copyFile(file === 'LICENSE' ? file : 'adapter/' + file, path.join(staging, file))
const modules = new Set(['game', 'physics'])
for (const name of modules) {
  const source = (await readFile('runtime/' + name + '.ts', 'utf8')).replaceAll('\r\n', '\n')
  assert(!source.includes('../') && !source.includes('react') && !source.includes('sculta'), name)
  if (name !== 'physics') assert(!source.includes('rapier3d'))
  const esm = source.replace(/(from\s+['"]\.\/)([\w-]+)(['"])/g, (_, p, id, end) => {
    modules.add(id)
    return p + id + '.js' + end
  })
  await writeFile(path.join(runtime, name + '.ts'), esm)
}
const node = process.execPath
const npm = process.env.npm_execpath ?? path.join(path.dirname(node), 'node_modules/npm/bin/npm-cli.js')
execFileSync(node, ['node_modules/typescript/bin/tsc', '-p', staging], { stdio: 'inherit' })
const out = path.join(staging, 'dist')
assert.equal((await readdir(out)).length, modules.size * 2)
const [packed] = JSON.parse(
  execFileSync(node, [npm, 'pack', '--ignore-scripts', '--json', '--pack-destination', target], {
    cwd: staging,
    encoding: 'utf8',
  }),
)
const bytes = await readFile(path.join(target, packed.filename))
const digest = createHash('sha256').update(bytes).digest('hex')
assert.equal(packed.version, pkg.version)
assert.equal(packed.files.filter((f) => f.path.endsWith('.d.ts')).length, modules.size)
await writeFile(path.join(target, 'SHA256SUMS'), digest + '  ' + packed.filename + '\n')
console.log({
  file: packed.filename,
  bytes: bytes.length,
  unpacked: packed.unpackedSize,
  modules: modules.size,
  sha256: digest,
})
