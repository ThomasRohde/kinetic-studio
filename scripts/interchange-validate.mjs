// SPDX-License-Identifier: GPL-3.0-or-later
// Optional, offline after installing the validator in the ignored scratch
// directory. This independent check adds no editor or player dependency.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { readArchive } from '../runtime/archive.ts'

const scratch = path.resolve('.test/p23/interchange')
const packages = createRequire(path.join(scratch, 'validator/package.json'))
const validator = packages('gltf-validator')
const version = '2.0.0-dev.3.10'
if (validator.version() !== version) throw Error('Use gltf-validator ' + version)
const reports = process.env.KINETIC_VALIDATION_DIR
  ? path.resolve(process.env.KINETIC_VALIDATION_DIR)
  : path.join(scratch, 'validation')
await mkdir(reports, { recursive: true })

async function check(name, bytes) {
  const result = await validator.validateBytes(bytes, { maxIssues: 20000 })
  const { numErrors, numWarnings, numHints, numInfos } = result.issues
  console.log(name, { numErrors, numWarnings, numHints, numInfos })
  await writeFile(path.join(reports, name + '.json'), JSON.stringify(result))
  if (numErrors || numWarnings) process.exitCode = 1
}

for (const file of process.argv.slice(2)) {
  if (file.endsWith('.glb')) await check(path.basename(file), await readFile(file))
  else if (file.endsWith('.zip')) {
    const archive = await readArchive(new Blob([await readFile(file)]))
    for (const [member, blob] of archive)
      if (member.endsWith('.glb'))
        await check(
          path.basename(file) + '-' + path.basename(member),
          new Uint8Array(await blob.arrayBuffer()),
        )
  } else throw Error('Supply GLBs or game ZIP bundles.')
}
const example = await readArchive(new Blob([await readFile('runtime/marlow.zip')]))
for (const [file, blob] of example)
  if (file.endsWith('.glb')) await check('marlow-' + file, new Uint8Array(await blob.arrayBuffer()))
if (process.env.KINETIC_REFERENCE)
  for (const name of ['articulated', 'full', 'medium', 'distant', 'collision']) {
    const file = name + '.glb'
    await check('field-' + file, await readFile(path.join(scratch, 'benchmark', file)))
  }
