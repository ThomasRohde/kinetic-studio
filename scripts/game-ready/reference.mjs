// Opt-in verification. No source project or generated files belong in Git.
import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

export const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const dest = path.resolve('.test/gr')
export async function verify() {
  const { LAST_SHIFT_ROOT: input, GAME_REFERENCE: file } = process.env
  if (!input || !file)
    throw Error('SKIPPED: supply LAST_SHIFT_ROOT and GAME_REFERENCE to verify the private production')
  const root = path.resolve(input)
  const manifest = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(manifest.schema, 'game-ready-baseline/1')
  assert.equal(manifest.assets.length, 7)
  const check = async (name, hash) => {
    const source = path.resolve(root, name)
    assert(source.startsWith(root + path.sep))
    const bytes = await readFile(source)
    assert.equal(sha(bytes), hash, 'Reference changed: ' + name)
    return bytes
  }
  for (const entry of manifest.referenceFiles) await check(entry.path, entry.sha256)
  const rows = []
  for (const a of manifest.assets) {
    await check(a.source, a.sourceSHA256)
    const glb = await check(a.file, a.sha256)
    assert.equal(glb.readUInt32LE(8), a.bytes)
    const json = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)))
    const model = json.scenes[json.scene ?? 0].extras.kinetic
    assert.equal(model.parts.length, a.parts)
    assert.equal(json.animations?.length ?? 0, a.animations)
    assert.deepEqual(
      model.parts
        .filter((p) => p.semantic?.interactionId)
        .map((p) => ({ owner: p.id, id: p.semantic.interactionId })),
      a.interactions,
    )
    rows.push({
      id: a.id,
      parts: a.parts,
      bytes: a.bytes,
      reportedDraws: a.reportedDraws,
      triangles: a.triangles,
    })
  }
  await mkdir(dest, { recursive: true })
  await writeFile(path.join(dest, 'reference.json'), JSON.stringify(rows, null, 2))
  return { root, manifest }
}
if (path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.env.LAST_SHIFT_ROOT || !process.env.GAME_REFERENCE) {
    console.log('SKIPPED: private production unavailable. Set LAST_SHIFT_ROOT and GAME_REFERENCE.')
    process.exitCode = 2
  } else
    console.table(
      (await verify()).manifest.assets.map(({ id, parts, bytes, reportedDraws }) => ({
        id,
        parts,
        bytes,
        reportedDraws,
      })),
    )
}
