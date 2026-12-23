import type { Model } from './format'
import { readArchive, type EntryName } from './archive'
import { capabilities } from './checks'
export type Level = NonNullable<Model['level']>
export const levels: Level[] = ['full', 'medium', 'distant', 'collision']

export async function unpackGame(blob: Blob, signal?: AbortSignal) {
  const all = await readArchive(blob, signal)
  const manifest = all.get('manifest.json')!
  if (manifest.size > 4 * 1024 ** 2) throw Error('The bundle manifest is too large.')
  const record = JSON.parse(await manifest.text())
  if (
    record?.format !== 'kinetic-runtime' ||
    record.version !== 1 ||
    !/^sha256:[a-f0-9]{64}$/.test(record.fingerprint) ||
    record.frame !== 'Z-up-mm/XYZ-deg' ||
    record.camera !== 'Y-up-m' ||
    !Array.isArray(record.levels) ||
    !Array.isArray(record.files)
  )
    throw Error('Unsupported runtime package. Open an individual GLB.')
  capabilities(record.capabilities)
  if (record.levels.some((r: { level: Level }) => !r || !levels.includes(r.level)))
    throw Error('Unknown detail level in bundle manifest.')
  if (record.files.some((x: unknown) => !x || typeof x !== 'object')) throw Error('Invalid manifest entry.')
  const variants = new Map<Level, Blob>(),
    recommendations = new Map<Level, number>(),
    errors = new Map<Level, number>()
  const files = new Set<EntryName>()
  const protectedArchive = record.files.some((x: { sha256?: string }) => x.sha256 !== undefined)
  for (const entry of record.files) {
    signal?.throwIfAborted()
    const data = all.get(entry.file)
    if (!data || entry.bytes !== data.size || files.has(entry.file) || entry.file === 'manifest.json')
      throw Error('Invalid manifest entry or length.')
    files.add(entry.file)
    if (protectedArchive) {
      const hash = await crypto.subtle.digest('SHA-256', await data.arrayBuffer())
      const value = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')
      if (entry.sha256 !== value)
        throw Error('Digest mismatch for ' + entry.file + '. Retrieve the original bundle.')
    }
  }
  for (const name of all.keys())
    if (name !== 'manifest.json' && (protectedArchive || name !== 'README.txt') && !files.has(name))
      throw Error('Unlisted bundle entry ' + name)
  for (const level of levels) {
    const file = all.get((level + '.glb') as EntryName)
    const rows = record.levels.filter((x: { level: string }) => x.level === level)
    if ((file ? 1 : 0) !== rows.length) throw Error('Missing or duplicate ' + level + ' level.')
    if (!file) continue
    variants.set(level, file)
    const { distanceM, errorMm } = rows[0]
    if (Number.isFinite(distanceM) && distanceM > 0) recommendations.set(level, distanceM)
    if (Number.isFinite(errorMm) && errorMm >= 0) errors.set(level, errorMm)
  }
  signal?.throwIfAborted()
  return {
    variants,
    recommendations,
    errors,
    fingerprint: record.fingerprint as string,
    record,
    verified: protectedArchive,
  }
}
