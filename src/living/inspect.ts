import * as T from 'three'
import { z } from 'zod'
import { poseReader } from './poseReader'
import { invalid } from '../core/errors'
import { definitions, identityFields } from './characters'
import { recipes, windAt } from './schema'
import type { AgentPorts, Result } from '../agent/ports'
import type { inspection } from '../agent/inspection'
import { sourceFor, buildOccurrence, disposeOccurrence } from './runtime'

type Request = z.output<typeof inspection>
export async function inspectLiving(ports: AgentPorts, req: Request, signal: AbortSignal): Promise<Result> {
  const doc = ports.store.getSnapshot()
  const start = req.time ?? ports.timeline?.().time ?? 0
  const offset = req.offset ?? 0,
    limit = Math.min(12, req.limit ?? 6)
  const page = <T>(rows: T[]) => ({
    total: rows.length,
    items: rows.slice(offset, offset + limit),
    next: offset + limit < rows.length ? offset + limit : undefined,
  })
  const pool = ports.workshop?.pool
  if (req.detail === 'rights') {
    const { deliveryReview } = await import('./delivery')
    return { review: deliveryReview(doc, req.delivery ?? 'game') }
  }
  if (req.detail === 'catalog') {
    const { filterCatalog, searchProvider, providerLeads, fetchModel, matchingCandidates } =
      await import('./assets/catalog')
    const online = req.live && !req.offline ? await searchProvider(req.query, signal, true) : undefined
    const rows = matchingCandidates(online?.candidates ?? filterCatalog(req.query), req)
    if (!req.candidate) {
      const leads = online ? providerLeads(online.available, req.query ?? '', req) : []
      return {
        scope: online
          ? 'Curated catalogue checked against the pinned Khronos index. Additional links cover reviewed listings only. No general web search.'
          : req.offline
            ? 'Bundled models only. No provider request.'
            : 'Curated bundled and online models. Use live:true with a noun to check the pinned Khronos index for additional listings. Broader web discovery requires host tools.',
        candidates: page(rows),
        ...(online
          ? {
              providerLeads: page(leads),
              review:
                'Links only for text and licence searches. No automatic import. Review the source, suitability and rights before using an authorized local file.',
            }
          : {}),
        preview:
          'Pass a candidate key with optional clip and time for a measured 420×300 preview. Compare images and costs before asset_import. Preview caches the file without editing the project.',
      }
    }
    const item = rows.find((c) => c.key === req.candidate)
    if (!item || !pool) invalid('Choose a listed model key from the catalog.')
    const asset = await fetchModel(pool, item.key, signal)
    const { previewModel } = await import('./assets/preview')
    const url = await previewModel(
      pool,
      asset,
      { assetId: asset.id, scale: item.scale, clip: req.clip },
      420,
      300,
      start,
      signal,
    )
    const { joints, ...info } = asset.model
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            candidate: item,
            info,
            dimensionsMm: info.dimensions.map((x) => x * item.scale),
            joints: page(joints),
          }),
        },
        { type: 'image', mimeType: 'image/png', data: url.split(',')[1] },
      ],
    }
  }
  if (req.recipe)
    return {
      kind: req.recipe,
      ...(req.recipe === 'person'
        ? {
            definition: {
              placement: 'living.definition',
              shared: identityFields,
              names: Array.from(definitions(doc).keys()),
            },
          }
        : {}),
      options: z.toJSONSchema(recipes[req.recipe], { io: 'input', target: 'draft-7' }),
    }
  const selected = doc.nodes.filter((n) => n.living && (!req.ids || req.ids.includes(n.id)))
  if (!selected.length)
    return { total: 0, help: 'Use studio_describe living and scene_apply create with a living recipe.' }
  const rows = req.bones
      ? { total: selected.length, items: selected.slice(0, 1), next: undefined }
      : page(selected),
    items = []
  const end = req.end ?? start,
    hz = req.hz ?? 60
  if (
    end < start ||
    end > doc.timeline.duration ||
    Math.ceil((end - start) * hz + 1) * rows.items.length > 7200
  )
    invalid('Sample within the timeline in ascending order. Limit each request to 7200 actor samples.')
  for (const n of rows.items) {
    const recipe = n.living!
    const o = await buildOccurrence(sourceFor(doc, n.id, recipe, pool), signal)
    try {
      const measure = poseReader(doc, o)
      const first = measure(start)
      const range = end > start ? await contacts(measure, start, end, hz, signal) : undefined
      const bones: { name: string; parent?: string; semantic?: string }[] = []
      o.frame.traverse((b) => {
        if (b instanceof T.Bone)
          bones.push({ name: b.name, semantic: b.userData.semantic, parent: b.parent?.name })
      })
      items.push({
        id: n.id,
        name: n.name,
        kind: recipe.kind,
        ...(recipe.kind === 'person' && recipe.definition
          ? {
              definition: recipe.definition,
              linked: definitions(doc)
                .get(recipe.definition)
                ?.map((x) => x.id),
            }
          : {}),
        diagnostics: o.diagnostic,
        rig: req.bones ? page(bones) : bones.length,
        pose: first,
        range,
      })
    } finally {
      disposeOccurrence(o)
    }
  }
  return {
    ...rows,
    items,
    time: start,
    units: 'mm, degrees, seconds, m/s',
    climate: doc.climate,
    wind: doc.climate ? windAt(doc.climate, start) : 0,
  }
}

export async function contacts(
  measure: (time: number) => unknown,
  start: number,
  end: number,
  hz: number,
  signal: AbortSignal,
) {
  let samples = 0,
    active = 0,
    firstFailure: number | undefined,
    worst = 0,
    worstAngle = 0,
    worstTime = start,
    joint = ''
  for (let i = 0; i <= Math.ceil((end - start) * hz); i++) {
    if (i % 64 === 0) {
      await new Promise((r) => setTimeout(r, 0))
      signal.throwIfAborted()
    }
    const t = Math.min(end, start + i / hz)
    const data = measure(t) as { contacts?: { active: boolean; joint: string; gap: number; angle: number }[] }
    for (const c of data.contacts ?? []) {
      if (!c.active) continue
      active++
      if (c.gap > 5 || c.angle > 5) firstFailure ??= t
      if (active === 1 || c.gap > worst) {
        worst = c.gap
        worstTime = t
        joint = c.joint
      }
      worstAngle = Math.max(worstAngle, c.angle)
    }
    samples++
  }
  return {
    method: 'sampled active actor-local anchor residuals',
    start,
    end,
    hz,
    samples,
    active,
    firstFailure,
    worstMm: active ? worst : null,
    worstAngle: active ? worstAngle : null,
    worstTime: active ? worstTime : null,
    joint,
    repair:
      firstFailure === undefined
        ? undefined
        : 'Move the stance toward the target or adjust the support and rerun the same interval.',
  }
}
