import demoUrl from './marlow.zip?url'
import serviceUrl from './service.kinetic.clip.json?url'
import { archiveLimit, entryLimit, readArchive } from './archive'
import { readMotion } from './motion'
import type { Model, MotionFile } from './format'

export type Level = NonNullable<Model['level']>
export const levels: Level[] = ['full', 'medium', 'distant', 'collision']
export type Files = {
  variants: Map<Level, Blob>
  clips: MotionFile[]
  recommendations: Map<Level, number>
  demo?: boolean
  fingerprint?: string
}

export async function example(signal: AbortSignal) {
  const load = async (url: string) => {
    const response = await fetch(url, { signal })
    if (!response.ok) throw Error('Could not open the example. Choose a local Studio GLB or ZIP.')
    return response.blob()
  }
  const asset = await unpack(await load(demoUrl), signal)
  asset.demo = true
  asset.clips.push(await readMotion(await load(serviceUrl)))
  return asset
}

export async function unpack(blob: Blob, signal: AbortSignal): Promise<Files> {
  const all = await readArchive(blob, signal)
  const manifest = all.get('manifest.json')!
  if (manifest.size > 1024 * 1024) throw Error('The bundle manifest is too large.')
  const record = JSON.parse(await manifest.text())
  if (record?.format !== 'kinetic-runtime' || record.version !== 1)
    throw Error('Unsupported runtime package. Open an individual GLB.')
  const variants = new Map<Level, Blob>(),
    recommendations = new Map<Level, number>()
  for (const level of levels) {
    const file = all.get(`${level}.glb`)
    if (file) variants.set(level, file)
    const metres = record.levels?.find((x: { level: string }) => x.level === level)?.distanceM
    if (Number.isFinite(metres) && metres > 0) recommendations.set(level, metres)
  }
  return { variants, recommendations, clips: [], fingerprint: record.fingerprint }
}

export async function collect(files: File[], signal: AbortSignal): Promise<Files> {
  if (files.length > 12 || files.reduce((n, f) => n + f.size, 0) > archiveLimit)
    throw Error('Open up to 12 files and 512 MiB at a time.')
  if (files.reduce((n, f) => n + (/\.json$/i.test(f.name) ? f.size : 0), 0) > 128 * 1024 * 1024)
    throw Error('Choose motion files totalling at most 128 MiB.')
  const packageFiles = files.filter((f) => /\.zip$/i.test(f.name))
  if (packageFiles.length > 1) throw Error('Open one bundle at a time.')
  const result: Files = packageFiles.length
    ? await unpack(packageFiles[0], signal)
    : { variants: new Map(), recommendations: new Map(), clips: [] }
  for (const f of files) {
    signal.throwIfAborted()
    if (f === packageFiles[0]) continue
    if (/\.json$/i.test(f.name)) {
      if (f.name !== 'manifest.json') result.clips.push(await readMotion(f))
      continue
    }
    if (!/\.glb$/i.test(f.name) || f.size > entryLimit || f.size < 24)
      throw Error('Open a Studio ZIP, GLB or motion JSON file.')
    const header = new DataView(await f.slice(0, 20).arrayBuffer())
    const length = header.getUint32(12, true)
    if (length > 64 * 1024 * 1024 || length + 20 > f.size) throw Error('Invalid GLB header.')
    const json = JSON.parse(await f.slice(20, 20 + length).text())
    const model: Model = json.scenes?.[json.scene ?? 0]?.extras?.kinetic
    if (model?.format !== 'kinetic-model' || !model.level || !levels.includes(model.level))
      throw Error('Choose a model exported from Studio 2.3.')
    if (result.fingerprint && model.fingerprint !== result.fingerprint)
      throw Error('All detail levels must use the same Studio rig.')
    if (result.variants.has(model.level)) throw Error('Choose one GLB for each detail level.')
    result.fingerprint = model.fingerprint
    result.variants.set(model.level, f)
  }
  if (!result.variants.size && !result.clips.length)
    throw Error('Choose at least one GLB, bundle or compatible clip.')
  return result
}
