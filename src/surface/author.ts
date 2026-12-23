import { z } from 'zod'
import {
  idSchema,
  isModel,
  isAudio,
  isImage,
  materialSchema,
  mapChannels,
  mappingSchema,
  SceneError,
  type Material,
  type Command,
  type SceneDocument,
  type ProjectAsset,
  type SceneStore,
  type EditOptions,
} from '../core'
import { usedMaterials, usedMaps } from '../core/materials'
import { proceduralSchema } from '../finishes/schema'
import { invalid } from '../core/errors'
import { surfacePatch, solidSelection } from '../core/selection'
import { assertAssetBudget, MAX_ASSET_BYTES, MAX_ASSETS, type AssetPool } from '../assets'
import { MODEL_MAX_BYTES } from '../living/assets/schema'
import { publicAssetSummary } from '../living/assets/rights'
import { receive, sha256 } from '../assets/remote'
import type { Unattended } from '../unattended/session'
import type { MediaSource, ModelSource } from '../living/assets/schema'
import { allDeliveries, catalog } from '../living/assets/catalog'
import { recipes, resolveRecipe, walnut, walnutHash, type Channel } from './recipes'

export const importFields = {
  action: z.enum([
    'catalog',
    'url',
    'choose',
    'walnut',
    'inline',
    'begin',
    'append',
    'finish',
    'cancel',
    'rename',
  ]),
  candidate: idSchema.optional(),
  media: z
    .enum(['image', 'audio', 'model'])
    .optional()
    .describe('WAV/MP3 audio or GLB model. Defaults to image.'),
  name: z.string().trim().min(1).max(128).optional(),
  url: z.string().max(2048).optional().describe('On a permitted site.'),
  source: z.looseObject({}).optional().describe('Licence and evidence for url. See assets.'),
  replaceId: idSchema.optional(),
  data: z
    .string()
    .max(262144)
    .optional()
    .describe(
      'Raw base64. Inline up to 192 KiB. For binary adapters use begin, append at most 48 KiB per chunk, finish.',
    ),
  size: z.int().min(1).max(MODEL_MAX_BYTES).optional(),
  offset: z.int().min(0).max(MODEL_MAX_BYTES).optional(),
  transferId: idSchema.optional(),
}
// Strict fields for a url import. Discovery publishes only a compact object.
const remoteSource = z.strictObject({
  license: z.enum(['CC0-1.0', 'CC-BY-4.0', 'unknown']),
  evidence: z.string().trim().max(1024).optional(),
  creator: z.string().trim().max(512).optional(),
  title: z.string().trim().min(1).max(128).optional(),
  attribution: z.string().trim().max(1200).optional(),
})
export const materialFields = {
  ids: z.array(idSchema).min(1).max(12000).optional(),
  setId: idSchema.optional(),
  preset: z.string().min(1).max(48).optional(),
  patch: z
    .looseObject({})
    .optional()
    .describe('Partial material including maps and mapping. Null channel clears a map.'),
  copyFrom: idSchema.optional(),
  reset: z.boolean().optional(),
  editShared: z.boolean().optional(),
  shareAs: idSchema.optional(),
}
const input = z.strictObject(importFields)
const finishInput = z.strictObject(materialFields)
type ImportRequest = z.output<typeof input>
type LocalFile = { blob: Blob; name: string }
export type FinishInput = z.output<typeof finishInput>
type Transfer = {
  transferId: string
  media: 'image' | 'audio' | 'model'
  projectId: string
  revision: number
  offset: number
  size: number
  name: string
  replaceId?: string
  parts: Blob[]
}
const partial = materialSchema
  .omit({ shared: true })
  .partial()
  .extend({
    maps: z.partialRecord(z.enum(mapChannels), idSchema.nullable()).optional(),
    mapping: mappingSchema.partial().optional(),
    procedural: proceduralSchema.nullable().optional(),
  })
export type SurfaceEdit = z.input<typeof partial>
function unpack(data: string | undefined, limit: number) {
  if (!data || data.length > (limit * 4) / 3 || data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data))
    invalid('Expected padded raw base64, up to ' + limit + ' decoded bytes.')
  const binary = atob(data)
  return new Blob([Uint8Array.from(binary, (ch) => ch.charCodeAt(0))])
}
function decodeName(address: string) {
  const last = address.split('/').at(-1) ?? ''
  try {
    return decodeURIComponent(last).trim().slice(0, 128)
  } catch {
    return last.slice(0, 128)
  }
}
export function uses(d: SceneDocument, id: string) {
  return d.nodes.filter((n) => usedMaps(d, n).has(id))
}
export function targets(doc: SceneDocument, request: FinishInput, options: EditOptions) {
  if (request.ids && request.setId) invalid('Choose IDs or a set, not both.')
  if (!request.setId && !request.ids && options.expectedSelectionRevision === undefined)
    invalid('Selection edits require selectionRevision. Read scene_inspect with detail selection first.')
  const ids = request.setId
    ? doc.selectionSets?.find((s) => s.id === request.setId)?.ids
    : (request.ids ?? doc.selection)
  if (!ids?.length) invalid('Select some objects or provide existing IDs or a named set.')
  if (new Set(ids).size !== ids.length || solidSelection(doc, ids).length !== ids.length)
    invalid('Provide unique solid IDs only. Expand assemblies first.')
  return ids
}

export class Workshop {
  /** Set by the editor. Only its owner can start the session. */
  session?: Unattended
  private transfer?: Transfer
  private expiry?: ReturnType<typeof setTimeout>
  private work?: AbortController
  busy = ''
  constructor(
    readonly pool: AssetPool,
    private store: SceneStore,
    private notify: () => void,
    private choose: () => void,
    readonly chooseAudio?: (assetId?: string) => void,
    readonly chooseModel?: () => void,
  ) {}
  get upload() {
    if (!this.transfer) return
    const { media, name, offset, size } = this.transfer
    return { media, name, offset, size }
  }
  private expire() {
    clearTimeout(this.expiry)
    if (this.transfer)
      this.expiry = setTimeout(() => {
        this.transfer = undefined
        this.notify()
      }, 120000)
    this.notify()
  }
  cancel = () => {
    this.work?.abort()
    this.cancelTransfer()
  }
  cancelTransfer = () => {
    if (!this.transfer) return
    this.transfer = undefined
    this.expire()
  }
  private async task<T>(
    title: string,
    original: EditOptions,
    fn: (options: EditOptions & { signal: AbortSignal }) => Promise<T>,
  ) {
    if (this.work)
      throw new SceneError(
        'conflict',
        'An import or material edit is running. Wait for it to finish or cancel it.',
      )
    const { id, revision } = this.store.getSnapshot()
    const control = (this.work = new AbortController())
    const signal = original.signal ? AbortSignal.any([original.signal, control.signal]) : control.signal
    try {
      this.busy = title
      this.notify()
      signal.throwIfAborted()
      return await fn({ expectedProjectId: id, expectedRevision: revision, ...original, signal })
    } catch (error) {
      if (signal.aborted) throw new SceneError('cancelled', 'Edit cancelled.')
      throw error
    } finally {
      this.busy = ''
      this.work = undefined
      this.notify()
    }
  }

  // The actual bytes never enter the scene store, browser tool responses or history.
  importImages(
    files: LocalFile[],
    options: EditOptions = {},
    replaceId?: string,
    channel?: { ids: string[]; slot: Channel },
    trustedWalnut = false,
    sources?: MediaSource[],
  ) {
    return this.importMedia(
      files,
      options,
      'image',
      isImage,
      (blob, name, opts) => this.pool.register(blob, name, { ...opts, sources }),
      replaceId,
      channel,
      trustedWalnut,
    )
  }
  importAudio(files: LocalFile[], options: EditOptions = {}, replaceId?: string, sources?: MediaSource[]) {
    return this.importMedia(
      files,
      options,
      'recording',
      isAudio,
      (blob, name, opts) => this.pool.registerAudio(blob, name, { ...opts, sources }),
      replaceId,
    )
  }
  private importMedia<A extends ProjectAsset>(
    files: LocalFile[],
    options: EditOptions,
    kind: 'image' | 'recording' | 'model',
    matches: (asset: ProjectAsset) => asset is A,
    register: (input: Blob, name: string, opts: { id?: string; signal: AbortSignal }) => Promise<A>,
    replaceId?: string,
    channel?: { ids: string[]; slot: Channel },
    trustedWalnut = false,
  ) {
    return this.task('Importing ' + kind + 's', options, async (opts) => {
      if (!files.length || files.length > MAX_ASSETS) invalid('Choose 1–64 ' + kind + 's.')
      const doc = this.store.getSnapshot()
      const all = doc.assets ?? []
      const current = all.filter(matches)
      if (replaceId && (files.length !== 1 || !current.some((a) => a.id === replaceId)))
        invalid('Choose one file and an existing ' + kind + ' to replace.')
      const added: A[] = [],
        assets: A[] = []
      for (const file of files) {
        const asset = await register(file.blob, file.name, { id: replaceId, signal: opts.signal })
        if (trustedWalnut && asset.hash !== walnutHash)
          invalid('Unexpected walnut sample. Reopen the current release.')
        const known = [...current, ...added].find((a) => a.hash === asset.hash)
        if (known && replaceId && known.id !== replaceId)
          invalid('This ' + kind + ' is already in your project. Reuse “' + known.name + '” instead.')
        if (!known) {
          added.push(asset)
          assertAssetBudget([...all.filter((a) => a.id !== replaceId), ...added])
        }
        assets.push(known ?? asset)
      }
      const commands: Command[] = added.map((asset) => ({ op: 'asset', asset }))
      if (replaceId && kind === 'model' && added[0] && isModel(added[0])) {
        const old = all.find((a) => a.id === replaceId)
        if (!old || !isModel(old)) invalid('Choose a model to replace.')
        const { proposeReplacement, replacementCommands } = await import('../living/assets/replacement')
        const { map, changes } = proposeReplacement(old, added[0])
        if (changes.some((c) => c.reason !== 'name'))
          invalid(
            'An ambiguous or missing model binding needs a decision. Review Reimport in the model browser.',
          )
        commands.splice(0, 1, ...replacementCommands(doc, added[0], map))
      }
      if (channel) {
        if (files.length !== 1) invalid('Drop a single image on a channel.')
        commands.push(...surfacePatch(doc, channel.ids, { maps: { [channel.slot]: assets[0].id } }))
      }
      if (commands.length)
        await this.store.apply(commands, {
          label: replaceId ? 'Replace ' + kind : 'Import ' + files[0].name,
          ...opts,
        })
      else if (this.store.getSnapshot().id !== doc.id || this.store.getSnapshot().revision !== doc.revision)
        throw new SceneError('stale', 'Project changed during import.')
      // Reusing an existing digest must not disclose its private declaration
      // in an agent's import result. The editor keeps the complete original.
      const result =
        opts.actor === 'agent'
          ? assets.map((asset) => {
              if ('model' in asset) return asset
              const row = { ...asset, ...publicAssetSummary(asset) }
              delete row.sources
              return row
            })
          : assets
      return { assets: result, reused: assets.length - added.length }
    })
  }
  private async importRemote(args: ImportRequest, options: EditOptions) {
    const { session } = this
    if (!session) invalid('Remote import is unavailable in this editor.')
    const { media = 'image', replaceId } = args
    if (!args.url) invalid('Supply the url of a file on a permitted site.')
    const site = session.permit(args.url)
    const run = session.current
    const declared = remoteSource.parse(args.source ?? { license: 'unknown' })
    if (declared.license !== 'unknown' && !declared.evidence)
      invalid('Supply source.evidence, the page that states this licence, or declare the licence unknown.')
    if (declared.license === 'CC-BY-4.0' && (!declared.creator || !declared.attribution))
      invalid('CC BY 4.0 needs source.creator and source.attribution.')
    const opts = {
      ...options,
      signal: options.signal ? AbortSignal.any([options.signal, session.signal]) : session.signal,
    }
    const limit = media === 'model' ? MODEL_MAX_BYTES : MAX_ASSET_BYTES
    const tooLarge = 'The file is larger than ' + limit / 1024 ** 2 + ' MiB. No asset changed.'
    const { bytes, hash } = await this.task('Downloading from ' + site.host, opts, async ({ signal }) => {
      const file = await receive(site.url, {
        limit,
        signal,
        timeoutMs: 120_000,
        messages: {
          unavailable: 'The site did not supply this file. Check the address.',
          declared: tooLarge,
          exceeded: tooLarge,
        },
      }).catch((error) => {
        // fetch gives one opaque error for all of these causes.
        if (error instanceof TypeError)
          invalid(
            'The browser could not read this file. The site can be offline, redirect to another address or not permit downloads from a browser (CORS). Try the final address of the file.',
          )
        throw error
      })
      if (/^text\/html\b/i.test(file.type)) invalid('This address supplies a web page, not a file.')
      return { bytes: file.bytes, hash: await sha256(file.bytes) }
    })
    const fallback = decodeName(site.record) || 'Remote file'
    const name = args.name ?? fallback
    const source: ModelSource = {
      provider: 'local',
      creator: declared.creator ?? '',
      title: (declared.title ?? name).slice(0, 128),
      identifier: site.host.slice(0, 256),
      url: site.record,
      acquired: new Date().toISOString().slice(0, 10),
      license: declared.license,
      evidence: declared.evidence ?? '',
      attribution: declared.attribution ?? '',
      allowed: declared.license === 'unknown' ? [] : [...allDeliveries],
      originalHash: hash,
      derivatives: [],
      changes: [],
    }
    const sources: MediaSource[] = [{ ...source, provider: site.host.slice(0, 128) }]
    const files = [{ blob: new Blob([bytes]), name }]
    const result =
      media === 'model'
        ? await this.importModel(files, opts, replaceId, source)
        : media === 'audio'
          ? await this.importAudio(files, opts, replaceId, sources)
          : await this.importImages(files, opts, replaceId, undefined, false, sources)
    // Known bytes keep their ID. Add this declaration beside the earlier ones,
    // so a new label can never clear a restriction already in the project.
    const known = this.store.getSnapshot().assets?.find((a) => a.hash === hash)
    if (result.reused && known && !catalog.some((c) => c.hash === hash)) {
      const { combineSources } = await import('../living/assets/rights')
      const merged = combineSources<ProjectAsset>(known, {
        ...known,
        sources: isModel(known) ? [source] : sources,
      } as ProjectAsset)
      if ((merged.sources?.length ?? 0) > (known.sources?.length ?? 0))
        await this.store.apply([{ op: 'asset', asset: merged }], { ...opts, label: 'Add source for ' + name })
    }
    const after = this.store.getSnapshot()
    await session.add(
      {
        kind: 'import',
        name,
        project: after.name,
        projectId: after.id,
        revision: after.revision,
        bytes: bytes.length,
        sha256: hash,
        url: site.record,
        license: declared.license,
      },
      run,
    )
    return { ...result, url: site.record, sha256: hash, license: declared.license }
  }
  private async importModel(
    files: LocalFile[],
    options: EditOptions,
    replaceId?: string,
    source?: ModelSource,
  ) {
    const { assets, reused } = await this.importMedia(
      files,
      options,
      'model',
      isModel,
      (blob, name, opts) =>
        source && !catalog.some((c) => c.hash === source.originalHash)
          ? this.pool.registerModel(blob, name, { ...opts, source })
          : this.pool.registerUploadedModel(blob, name, opts),
      replaceId,
    )
    return {
      assets: assets.map((a) => ({
        id: a.id,
        name: a.name,
        hash: a.hash,
        size: a.size,
        dimensions: a.model.dimensions,
        joints: a.model.joints.length,
        clips: a.model.clips.length,
      })),
      reused,
      next: 'Inspect assets for joints, clips and slots. Review rights before export.',
    }
  }
  ingest = async (args: ImportRequest, options: EditOptions) => {
    const doc = this.store.getSnapshot()
    const { action, name, replaceId, media = 'image' } = args
    const signal = options.signal ?? new AbortController().signal
    signal.throwIfAborted()
    if (action === 'catalog') {
      const key = args.candidate
      if (!key || replaceId) invalid('Select a catalog key. Use the model browser for replacement.')
      return this.task('Retrieving model', options, async (opts) => {
        const { fetchModel } = await import('../living/assets/catalog')
        const asset = await fetchModel(this.pool, key, opts.signal)
        const existing = doc.assets?.filter(isModel).find((a) => a.hash === asset.hash)
        const merged = existing
          ? (await import('../living/assets/rights')).combineSources(existing, asset)
          : asset
        if (!existing || merged.sources.length > existing.sources.length)
          await this.store.apply([{ op: 'asset', asset: merged }], {
            ...opts,
            label: 'Acquire ' + asset.name,
          })
        return {
          id: existing?.id ?? asset.id,
          name: asset.name,
          hash: asset.hash,
          dimensions: asset.model.dimensions,
          clips: asset.model.clips.map((c) => c.name),
          reused: !!existing,
        }
      })
    }
    if (action === 'url') return this.importRemote(args, options)
    if (args.url || args.source) invalid('Use url and source only with action url.')
    if (action === 'choose') {
      if (media === 'model') {
        if (!this.chooseModel) invalid('Model browser unavailable.')
        this.chooseModel()
        return {
          pending: true,
          message: 'Choose a model, review it and click Place. Inspect assets for the ID.',
        }
      }
      if (media === 'audio') {
        if (replaceId) invalid('Use Replace in Sound to select a replacement.')
        if (!this.chooseAudio) invalid('The audio picker is unavailable.')
        this.chooseAudio()
        return {
          pending: true,
          message: 'Import a recording in Sound, then inspect assets for its ID and current revision.',
        }
      }
      if (replaceId) invalid('Use Replace in the image browser to select a replacement.')
      this.choose()
      return {
        pending: true,
        message: 'Choose an image in the editor, then inspect assets to get its ID and current revision.',
      }
    }
    if (action === 'rename') {
      const asset = doc.assets?.find((a) => a.id === replaceId)
      if (!asset || !name) invalid('Provide the existing asset as replaceId and a new name.')
      await this.store.apply([{ op: 'asset', asset: { ...asset, name } }], {
        label: isImage(asset) ? 'Rename image' : isModel(asset) ? 'Rename model' : 'Rename recording',
        ...options,
      })
      return { id: asset.id, name }
    }
    if (action === 'walnut' && media !== 'image') invalid('The walnut sample is an image.')
    if (action === 'walnut')
      return this.importImages(
        [{ blob: await walnut(signal), name: name ?? 'Black walnut' }],
        options,
        replaceId,
        undefined,
        true,
      )
    if (action === 'inline' && media === 'model')
      return this.importModel(
        [{ blob: unpack(args.data, 192 * 1024), name: name ?? 'Imported GLB' }],
        options,
        replaceId,
      )
    if (action === 'inline' && media === 'audio')
      return this.importAudio(
        [{ blob: unpack(args.data, 192 * 1024), name: name ?? 'Imported recording' }],
        options,
        replaceId,
      )
    if (action === 'inline')
      return this.importImages(
        [{ blob: unpack(args.data, 192 * 1024), name: name ?? 'Imported image' }],
        options,
        replaceId,
      )
    if (action === 'begin') {
      if (!args.size || !name) invalid('Begin with name and size in bytes.')
      if (args.size > (media === 'model' ? MODEL_MAX_BYTES : MAX_ASSET_BYTES))
        invalid('Choose at most 32 MiB for a model or 8 MiB for an image or recording.')
      if (this.transfer)
        throw new SceneError('conflict', 'An asset transfer is active. Finish or cancel it first.')
      this.transfer = {
        transferId: crypto.randomUUID(),
        media,
        projectId: doc.id,
        revision: doc.revision,
        name,
        replaceId,
        offset: 0,
        size: args.size,
        parts: [],
      }
      this.expire()
      return { transferId: this.transfer.transferId, offset: 0, maxBytes: 49152 }
    }
    const t = this.transfer
    if (!t || t.transferId !== args.transferId || t.projectId !== doc.id)
      invalid('Unknown or expired transfer. Start a new import.')
    if (action === 'cancel') {
      this.transfer = undefined
      this.expire()
      return { cancelled: true }
    }
    if (doc.revision !== t.revision)
      throw new SceneError('stale', 'Project changed. Cancel and restart this transfer.')
    if (args.media && args.media !== t.media) invalid('Use the media type from the start of this transfer.')
    if (action === 'append') {
      if (args.offset !== t.offset) invalid('Send the next chunk at byte ' + t.offset + '.')
      const part = unpack(args.data, 49152)
      if (t.offset + part.size > t.size || t.parts.length >= 2048)
        invalid('Transfer exceeds the declared byte count or 2048 chunks.')
      t.parts.push(part)
      t.offset += part.size
      this.expire()
      return { offset: t.offset, size: t.size }
    }
    if (t.offset !== t.size) invalid('Incomplete file. Send the remaining bytes before finish.')
    this.transfer = undefined
    this.expire()
    const files = [{ blob: new Blob(t.parts), name: t.name }]
    if (t.media === 'model') return this.importModel(files, options, t.replaceId)
    return t.media === 'audio'
      ? this.importAudio(files, options, t.replaceId)
      : this.importImages(files, options, t.replaceId)
  }

  apply = async (request: FinishInput, options: EditOptions = {}) => {
    const doc = this.store.getSnapshot()
    const ids = targets(doc, request, options)
    const { patch, copyFrom, preset, reset, editShared, shareAs } = request
    if ([!!copyFrom, !!preset, !!reset, !!patch].filter(Boolean).length !== 1)
      invalid('Choose one of patch, preset, copyFrom or reset.')
    if ((editShared && !patch) || (shareAs && (patch || reset)))
      invalid('Use editShared with patch. Use shareAs with a preset or copyFrom.')
    const commands: Command[] = []
    return this.task('Preparing finish', options, async (opts) => {
      let label = 'Edit material'
      if (patch) {
        const change = partial.parse(patch)
        commands.push(...surfacePatch(doc, ids, change, editShared))
      } else {
        let material: Material | null = null
        if (copyFrom) {
          const source = solidSelection(doc, [copyFrom])[0]
          if (!source?.material) invalid('Copy from an existing solid with an explicit material.')
          material = { ...source.material }
          delete material.shared
          label = 'Copy finish'
        } else if (preset) {
          const recipe = recipes.find((r) => r.id === preset)
          if (!recipe) invalid('Unknown preset. See studio_describe topic materials.')
          const { material: finish, added } = await resolveRecipe(
            recipe,
            this.pool,
            doc.assets?.filter(isImage) ?? [],
            opts.signal,
          )
          for (const asset of added) commands.push({ op: 'asset', asset })
          material = finish
          label = recipe.name
        } else label = 'Restore source finishes'
        commands.push({
          op: 'finish',
          ids,
          material: shareAs && material ? { ...material, shared: shareAs } : material,
        })
      }
      const updated = await this.store.apply(commands, { label: label + ' · ' + ids.length, ...opts })
      const named = new Set(commands.filter((c) => c.op === 'material').map((c) => c.id))
      const users = new Set(commands.flatMap((c) => (c.op === 'finish' ? c.ids : [])))
      for (const n of updated.nodes)
        if (
          (n.inheritMaterial && n.sourceId && users.has(n.sourceId)) ||
          (named.size && [...usedMaterials(updated, n)].some((id) => named.has(id)))
        )
          users.add(n.id)
      const changed = [...users]
      return {
        changed: changed.slice(0, 40),
        count: changed.length,
        addedImages: commands.filter((c) => c.op === 'asset').map((c) => c.asset.id),
        revision: updated.revision,
        projectId: updated.id,
      }
    })
  }
}
