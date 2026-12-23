import { measureAt } from '../production/tracking'
import { catalogFilterFields } from '../living/assets/schema'
import { projectFiles } from '../assets/inventory'
import { publicAssetSummary, reviewRights } from '../living/assets/rights'
import { z } from 'zod'
import {
  resolvedMaterial,
  palette,
  resolvedShading,
  resolvedRegions,
  regionMaterial,
  usedMaterials,
  usedMaps,
} from '../core/materials'
import { solidWork } from '../production/edits'
import { evaluate, worldMatrices } from '../core'
import { dependencies, effectiveGeometry } from '../core/graph'
import { assemblyBounds, dimensions } from '../core/bounds'
import { descendants, spatialPin } from '../core/selection'
import { idSchema, MAX_TIME, type SceneDocument } from '../core/schema'
import { geometrySource } from '../geometry/source'
import { sourceIndex } from '../geometry/patches'
import { impact, type Reference } from '../core/impact'
import { inspectMechanics, linkageFaults } from '../mechanics/guide'
import type { GeometryDiagnostics } from '../geometry/protocol'
import type { AgentPorts, Result } from './ports'

export const ids = z.array(idSchema).min(1).max(100)
const offset = z.int().min(0).max(16_777_216).optional()
export const inspection = z.strictObject({
  ids: ids.optional().describe('Limit results to these nodes, or to tracks targeting these nodes.'),
  detail: z
    .enum([
      'summary',
      'living',
      'catalog',
      'rights',
      'tree',
      'selection',
      'nodes',
      'world',
      'motion',
      'motionSummary',
      'keys',
      'sets',
      'pins',
      'assets',
      'materials',
      'palette',
      'physics',
      'colliders',
      'instances',
      'mechanics',
      'assemblies',
      'dependencies',
      'shots',
    ])
    .optional()
    .describe(
      'Default summary. nodes for editable fields, world for bounds, motionSummary for compact tracks, keys with motionId for keyframes.',
    ),
  recipe: z.enum(['person', 'mechanism', 'tree', 'animal', 'terrain', 'herd', 'model']).optional(),
  query: z.string().max(120).optional(),
  candidate: idSchema.optional(),
  live: z.boolean().optional(),
  clip: z.int().min(-1).max(127).optional(),
  ...catalogFilterFields,
  license: z.enum(['CC0-1.0', 'CC-BY-4.0']).optional(),
  maxBytes: z.int().positive().optional(),
  bones: z.boolean().optional(),
  end: z.number().min(0).max(MAX_TIME).optional(),
  hz: z.int().min(1).max(120).optional(),
  delivery: z.enum(['render', 'project', 'model', 'animation', 'game', 'app']).optional(),
  motionId: idSchema.optional(),
  resource: z
    .strictObject({
      kind: z.enum([
        'node',
        'motion',
        'constraint',
        'attachment',
        'assembly',
        'material',
        'asset',
        'sound',
        'pin',
        'fit',
        'set',
        'body',
        'joint',
      ]),
      id: idSchema,
    })
    .optional(),
  deep: z.boolean().optional(),
  setId: idSchema.optional(),
  materialId: idSchema.optional(),
  assetId: idSchema.optional(),
  time: z
    .number()
    .min(0)
    .max(MAX_TIME)
    .optional()
    .describe('Sample time in seconds, up to timeline duration.'),
  explode: z.number().min(0).max(1).optional(),
  offset,
  limit: z
    .int()
    .min(1)
    .max(300)
    .optional()
    .describe('Tree defaults to 300. Others default to 30 and accept up to 100.'),
})

export const diagnostic = z.strictObject({
  id: idSchema,
  detail: z
    .enum([
      'summary',
      'source',
      'definition',
      'index',
      'editable',
      'regions',
      'profiles',
      'parameters',
      'issues',
      'namedParts',
      'estimate',
    ])
    .default('summary')
    .describe('Local solid measurements. source and definition return up to 6000 characters per call.'),
  offset,
})

function page<T>(values: readonly T[], start = 0, limit = 30) {
  const part = values.slice(start, start + limit)
  return {
    items: part,
    total: values.length,
    nextOffset: start + part.length < values.length ? start + part.length : null,
  }
}
function compact(value: unknown) {
  const text = JSON.stringify(value)
  if (text.length < 1600) return value
  return {
    omitted: true,
    characters: text.length,
    tip: 'Use geometry_inspect with detail:definition and offset.',
  }
}
export function topology(info: GeometryDiagnostics, max = 8) {
  const { sourceNames, lastPart, warnings, issues, profiles, parameters, namedParts, regions, ...rest } = info
  return {
    ...rest,
    issues: issues?.slice(0, max),
    issueCount: issues?.length,
    profiles: profiles?.slice(0, max),
    profileCount: profiles?.length,
    parameters: parameters?.slice(0, max),
    parameterCount: parameters?.length,
    namedParts: namedParts?.slice(0, max),
    namedPartCount: namedParts?.length,
    regions: regions?.slice(0, max),
    regionCount: regions?.length,
    warningCount: warnings.length,
    warnings: warnings.slice(0, max).map((w) => w.slice(0, 250)),
  }
}

export function checkIds(d: SceneDocument, requested?: string[]) {
  if (!requested) return
  const known = new Set(d.nodes.map((n) => n.id))
  const missing = requested.filter((id) => !known.has(id))
  if (missing.length)
    return {
      ok: false,
      code: 'not_found',
      ids: missing,
      message: 'Unknown nodes. Check scene_inspect first.',
    }
}
export function inspect(ports: AgentPorts, args: z.output<typeof inspection>): Result {
  const d = ports.preview?.() ?? ports.store.getSnapshot()
  const missing = checkIds(d, args.ids)
  if (missing) return missing
  if (args.ids && args.setId) return { ok: false, code: 'invalid', message: 'Use either ids or setId.' }
  const set = args.setId ? d.selectionSets?.find((s) => s.id === args.setId) : undefined
  if (args.setId && !set)
    return { ok: false, code: 'not_found', message: 'Unknown selection set. Inspect detail sets.' }
  const filter = set ? new Set(set.ids) : args.ids ? new Set(args.ids) : undefined
  const { offset } = args
  const limit = args.limit ?? (args.detail === 'tree' ? 300 : 30)
  if (limit > 100 && args.detail !== 'tree')
    return {
      ok: false,
      code: 'invalid',
      message: 'Use limit 1–100, or detail tree for up to 300 compact rows.',
    }
  const detail =
    args.detail ??
    (args.motionId ? 'motion' : args.time !== undefined || args.explode !== undefined ? 'world' : 'summary')
  if (detail === 'mechanics')
    return inspectMechanics(d, {
      ids: filter,
      time: args.time ?? ports.timeline?.().time ?? 0,
      explode: args.explode ?? ports.timeline?.().explode,
      offset,
      limit,
    })
  if (detail === 'shots')
    return {
      shots: page(d.shots ?? [], offset, limit),
      bookmarks: page(d.bookmarks ?? [], offset, limit),
      duration: d.timeline.duration,
    }
  if (detail === 'assemblies') {
    const definitions = d.assemblies ?? [],
      instances = d.occurrences ?? []
    const byId = new Map(definitions.map((a) => [a.id, a.rootId]))
    return {
      definitions: page(
        definitions
          .filter((a) => !filter || filter.has(a.rootId))
          .map((a) => ({ ...a, uses: instances.filter((o) => o.definitionId === a.id).length })),
        offset,
        limit,
      ),
      occurrences: page(
        instances
          .filter((o) => !filter || filter.has(o.id) || filter.has(byId.get(o.definitionId)!))
          .map((o) => ({
            ...o,
            parameters: compact(o.parameters ?? {}),
            materials: compact(o.materials ?? {}),
            regions: o.regions && compact(o.regions),
            visibility: compact(o.visibility ?? {}),
            drivers: compact(o.drivers ?? {}),
          })),
        offset,
        limit,
      ),
    }
  }
  if (detail === 'dependencies') {
    const query: Reference[] = args.resource
      ? [args.resource]
      : [...(filter ?? d.selection)].map((id) => ({ kind: 'node' as const, id }))
    if (!query.length)
      return {
        ok: false,
        code: 'invalid',
        message: 'Supply ids or resource {kind,id}, or select an object first.',
      }
    const { inputs, uses, direct, affected } = impact(d, query, args.deep ?? true)
    return {
      direct,
      affected,
      inputs: page(inputs, offset, limit),
      uses: page(uses, offset, limit),
      scope: args.deep === false ? 'direct' : 'transitive',
    }
  }
  if (detail === 'sets')
    return set
      ? { id: set.id, name: set.name, ids: page(set.ids, offset, limit) }
      : {
          sets: page(
            (d.selectionSets ?? []).map((s) => ({ id: s.id, name: s.name, count: s.ids.length })),
            offset,
            limit,
          ),
        }
  if (detail === 'instances') {
    const sources = filter && new Set(d.nodes.filter((n) => filter.has(n.id)).map((n) => n.sourceId ?? n.id))
    return {
      instances: page(
        d.nodes
          .filter((n) => n.sourceId && (!sources || sources.has(n.sourceId)))
          .map((n) => ({
            id: n.id,
            sourceId: n.sourceId,
            name: n.name,
            mirror: n.mirror,
            inheritMaterial: n.inheritMaterial,
            materialId: n.materialId,
          })),
        offset,
        limit,
      ),
    }
  }
  if (detail === 'assets' && args.assetId) {
    const asset = d.assets?.find((a) => a.id === args.assetId)
    if (!asset) return { ok: false, code: 'not_found', message: 'Unknown asset. Inspect detail assets.' }
    const uses = d.nodes.flatMap((n) => {
      if (filter && !filter.has(n.id)) return []
      const channels = [
        ...new Set(
          [resolvedMaterial(d, n), ...[...usedMaterials(d, n)].map((id) => palette(d).get(id))].flatMap((m) =>
            Object.entries(m?.maps ?? {})
              .filter(([, id]) => id === asset.id)
              .map(([channel]) => channel),
          ),
        ),
      ]
      if (d.sound?.sources.some((s) => s.targetId === n.id && s.clip?.assetId === asset.id))
        channels.push('audio')
      if (n.living?.kind === 'model' && n.living.options.assetId === asset.id) channels.push('model')
      return channels.length ? [{ id: n.id, name: n.name, channels }] : []
    })
    const publicRecord = reviewRights([asset], 'project').manifest.assets[0]
    const sources = page(publicRecord.sources, offset, Math.min(limit, 2))
    if ('model' in asset) {
      const { joints, clips, sockets, slots, files, extensions, warnings, scenes, ...metadata } = asset.model
      const n = Math.min(20, limit ?? 12)
      return {
        asset: {
          ...asset,
          name: publicRecord.title,
          sources,
          model: {
            ...metadata,
            joints: page(joints, offset, n),
            scenes: page(scenes, offset, n),
            clips: page(clips, offset, n),
            sockets: page(sockets ?? [], offset, n),
            slots: page(slots, offset, n),
            files: page(files, offset, n),
            extensions: page(extensions, offset, n),
            warnings: page(warnings, offset, Math.min(n, 6)),
          },
        },
        uses: page(uses, offset, n),
      }
    }
    // Match the import receipt for projects with no recorded provenance.
    // Never echo private evidence from a local declaration.
    const media = { ...asset, ...publicAssetSummary(asset) }
    delete media.sources
    return {
      asset: sources.total ? { ...media, sources } : media,
      uses: page(uses, offset, limit),
    }
  }
  if (detail === 'assets') {
    const { rows, summary } = projectFiles(d, ports.workshop?.pool)
    return {
      package: summary,
      assets: page(
        (d.assets ?? []).map((a, i) => {
          const uses = d.nodes.filter(
            (n) =>
              (n.living?.kind === 'model' && n.living.options.assetId === a.id) ||
              usedMaps(d, n).has(a.id) ||
              d.sound?.sources.some((s) => s.targetId === n.id && s.clip?.assetId === a.id),
          )
          if ('model' in a) {
            const { triangles, dimensions, bones, skins, morphs, clips, materials, memory } = a.model
            return {
              id: a.id,
              package: rows[i],
              ...publicAssetSummary(a),
              hash: a.hash,
              mime: a.mime,
              size: a.size,
              model: { triangles, dimensions, bones, skins, morphs, clips: clips.length, materials, memory },
              uses: uses.slice(0, 20).map((n) => n.id),
              useCount: uses.length,
              tip: 'Use detail assets with assetId and offset for rig, clips, slots and credits.',
            }
          }
          const row = { ...a, ...publicAssetSummary(a) }
          delete row.sources
          return { ...row, package: rows[i], uses: uses.slice(0, 20).map((n) => n.id), useCount: uses.length }
        }),
        offset,
        limit,
      ),
    }
  }
  if (detail === 'palette') {
    const catalog = palette(d)
    if (args.materialId && !catalog.has(args.materialId))
      return {
        ok: false,
        code: 'not_found',
        message: 'Unknown material. Inspect palette without materialId.',
      }
    const users = new Map<string, string[]>()
    for (const n of d.nodes) {
      if (filter && !filter.has(n.id)) continue
      for (const id of usedMaterials(d, n)) {
        const list = users.get(id) ?? []
        list.push(n.id)
        users.set(id, list)
      }
    }
    if (args.materialId)
      return {
        material: catalog.get(args.materialId),
        users: page(users.get(args.materialId) ?? [], offset, limit),
      }
    return page(
      [...catalog]
        .filter(([id]) => !filter || users.has(id))
        .map(([id, m]) => ({
          id,
          color: m.color,
          procedural: m.procedural?.kind,
          uses: users.get(id)?.length ?? 0,
        })),
      offset,
      limit,
    )
  }
  if (detail === 'materials')
    return {
      materials: page(
        d.nodes
          .filter((n) => (!filter || filter.has(n.id)) && (n.geometry || n.sourceId))
          .map((n) => ({
            id: n.id,
            name: n.name,
            origin: n.inheritMaterial
              ? 'inherited'
              : n.materialId || n.material?.shared
                ? 'shared'
                : n.material
                  ? 'local'
                  : 'geometry',
            materialId: n.materialId,
            sourceId: n.sourceId,
            material: resolvedMaterial(d, n),
            ...surfaceSummary(d, n),
          })),
        offset,
        limit,
      ),
    }
  if (detail === 'colliders') {
    const bodies = d.physics?.bodies.filter((b) => !filter || filter.has(b.targetId)) ?? []
    return {
      colliders: page(
        bodies.flatMap((b) => b.colliders.map((shape, index) => ({ targetId: b.targetId, index, shape }))),
        offset,
        limit,
      ),
    }
  }
  if (detail === 'physics') {
    const p = d.physics
    return {
      enabled: !!p?.enabled,
      gravity: p?.gravity,
      hz: p?.hz,
      recordedSteps: ports.store.getSnapshot().physics?.bake?.steps ?? 0,
      simulation: ports.simulation?.inspect({
        ids: filter ? [...filter] : undefined,
        limit: Math.min(limit, 12),
        offset,
      }),
      bodies: page(
        p?.bodies
          .filter((b) => !filter || filter.has(b.targetId))
          .map((b) =>
            b.colliders.length <= 8
              ? b
              : {
                  ...b,
                  colliders: undefined,
                  colliderCount: b.colliders.length,
                  tip: 'Inspect detail colliders with this target in ids.',
                },
          ) ?? [],
        offset,
        Math.min(limit, 16),
      ),
      joints: page(
        p?.joints.filter((j) => !filter || filter.has(j.a) || filter.has(j.b)) ?? [],
        offset,
        limit,
      ),
    }
  }
  if (detail === 'motion' || detail === 'motionSummary' || detail === 'keys') {
    const tracks = d.motions.filter(
      (m) => (!filter || filter.has(m.targetId)) && (!args.motionId || m.id === args.motionId),
    )
    if (args.motionId && !tracks.length)
      return { ok: false, code: 'not_found', message: 'Unknown motion. Inspect motion without filters.' }
    if (detail === 'keys') {
      const m = tracks[0]
      if (!args.motionId || m?.kind !== 'keys')
        return { ok: false, code: 'invalid', message: 'Specify the motionId of a keys track.' }
      return { id: m.id, keys: page(m.keys, offset, limit) }
    }
    const p = page(tracks, offset, limit)
    if (detail === 'motionSummary') {
      const items = p.items.map((m) => {
        if (m.kind !== 'keys')
          return {
            ...m,
            dependencies: dependencies(m),
            range:
              m.kind === 'explode' && m.start !== undefined ? [m.start, m.end] : [0, d.timeline.duration],
          }
        const { keys, ...track } = m
        return {
          ...track,
          keyCount: keys.length,
          axis: m.axis ?? 'xyz',
          range: [keys[0].time, m.pingPong?.returnEnd ?? keys.at(-1)!.time],
          easing: [...new Set(keys.slice(0, -1).map((k) => k.interpolation))],
        }
      })
      return {
        motions: { ...p, items },
        tip: 'Use detail keys with motionId. Axis xyz denotes a vector without an axis field.',
      }
    }
    return {
      motions: {
        ...p,
        items: p.items.map((m) =>
          m.kind === 'keys' && m.keys.length > 12
            ? {
                ...m,
                keys: undefined,
                keyCount: m.keys.length,
                tip: 'Inspect detail keys with this motionId.',
              }
            : m,
        ),
      },
    }
  }
  const timeline = { ...d.timeline, ...ports.timeline?.() }
  const time = args.time ?? timeline.time ?? 0
  if (time > d.timeline.duration)
    return { ok: false, code: 'invalid', message: 'Sample time must be within 0..' + d.timeline.duration }
  const frame =
    detail === 'world' || detail === 'pins' || detail === 'selection' || detail === 'tree'
      ? evaluate(d, time, args.explode ?? timeline.explode)
      : undefined
  const matrices = frame ? worldMatrices(d, frame) : undefined
  const bounds =
    matrices && detail !== 'pins'
      ? assemblyBounds(d, matrices, measureAt(d, time, matrices, ports.diagnostic))
      : undefined
  if (detail === 'tree') {
    const p = page(filter ? d.nodes.filter((n) => filter.has(n.id)) : d.nodes, offset, limit)
    const listed = new Set(p.items.map((n) => n.id))
    const selection = new Set(d.selection)
    const counts = new Map<string, number>(),
      sources = new Set<string>(),
      bodies = new Set(d.physics?.bodies.map((b) => b.targetId))
    const drivers: string[][] = []
    for (const m of d.motions)
      if (listed.has(m.targetId)) {
        counts.set(m.targetId, (counts.get(m.targetId) ?? 0) + 1)
        for (const driver of dependencies(m)) drivers.push(['motion', m.targetId, driver])
      }
    for (const v of d.sound?.sources ?? [])
      if (listed.has(v.targetId)) {
        sources.add(v.targetId)
        for (const b of v.bindings ?? [])
          for (const driver of [b.driveId, b.otherId])
            if (driver && driver !== v.targetId) drivers.push(['sound', v.targetId, driver])
      }
    const items = p.items.map((n) => {
      const flags = [
        selection.has(n.id) ? '*' : '',
        n.visible ? '' : '!',
        n.mirror ? '~' + n.mirror : '',
        counts.has(n.id) ? 't' + counts.get(n.id) : '',
        sources.has(n.id) ? 's' : '',
        bodies.has(n.id) ? 'p' : '',
      ]
        .filter(Boolean)
        .join(' ')
      const row = [
        n.id,
        n.parentId,
        n.sourceId ? '@' + n.sourceId : (n.geometry?.kind ?? 'group'),
        n.inheritMaterial ? '=' : (n.materialId ?? n.material?.shared ?? (n.material ? '+' : null)),
        flags || null,
        n.name === n.id ? null : n.name,
      ]
      while (row.length > 3 && row.at(-1) === null) row.pop()
      return row
    })
    return {
      ...p,
      items,
      columns: ['id', 'parent', 'shape or @source', 'finish', 'flags', 'name if different'],
      key: '= follows source, + local, null native. * selected, ! hidden locally, ~axis mirrored, tN tracks, s sound, p body. Drivers [type,target,input].',
      drivers: drivers.slice(0, 64),
      driverCount: drivers.length,
      selectedCount: d.selection.length,
      activeId: d.selection.at(-1) ?? null,
      sampleTime: time,
      estimatedBounds: dimensions(bounds?.combined(filter)),
      missingBounds: bounds?.unavailable,
      tracks: d.motions.length,
      sources: d.sound?.sources.length ?? 0,
      materials: palette(d).size,
    }
  }
  if (detail === 'pins' && matrices) {
    const pins = page(
      (d.pins ?? []).filter((pin) => !filter || filter.has(pin.targetId)),
      offset,
      limit,
    )
    return {
      time,
      pins: { ...pins, items: pins.items.map((pin) => spatialPin(pin, matrices.get(pin.targetId)!)) },
    }
  }
  if (detail === 'selection' && matrices && frame) {
    const selected = page(
      filter ? d.selection.filter((id) => filter.has(id)) : d.selection,
      offset,
      Math.min(limit, 16),
    )
    const index = new Map(d.nodes.map((n) => [n.id, n]))
    return {
      selected,
      activeId: d.selection.at(-1) ?? null,
      estimatedBounds: dimensions(
        bounds?.combined(filter ? d.selection.filter((id) => filter.has(id)) : d.selection),
      ),
      sampleTime: time,
      items: selected.items.map((id) => {
        const n = index.get(id)!,
          source = n.sourceId ?? id,
          info = ports.diagnostic?.(id) ?? ports.diagnostic?.(source),
          matrix = matrices.get(id)!.elements
        const instances = d.nodes.filter((n) => n.sourceId === source)
        const body = d.physics?.bodies.find((b) => b.targetId === id)
        const joints = d.physics?.joints.filter((j) => j.a === id || j.b === id).map((j) => j.id)
        const pins = d.pins?.filter((p) => p.targetId === id).map((p) => p.id)
        const sets = d.selectionSets?.filter((s) => s.ids.includes(id)).map((s) => s.id)
        const links = d.motions.filter(
          (m) =>
            m.targetId === id ||
            ('sourceId' in m && m.sourceId === id) ||
            (m.kind === 'gear' && m.carrierId === id),
        )
        return {
          id,
          name: n.name,
          parentId: n.parentId,
          kind: n.sourceId ? 'instance' : (n.geometry?.kind ?? 'group'),
          sourceId: n.sourceId,
          linked: instances.slice(0, 24).map((o) => o.id),
          linkedCount: instances.length,
          local: frame.transforms.get(id),
          worldMatrix: matrix.map((x) => +x.toFixed(7)),
          estimatedBounds: dimensions(bounds?.solids.get(id) ?? bounds?.boxes.get(id)),
          subtreeBounds: dimensions(bounds?.boxes.get(id)),
          localSize: info?.size,
          geometry: compact(effectiveGeometry(d, n)),
          material: resolvedMaterial(d, n),
          ...surfaceSummary(d, n),
          materialId: n.materialId,
          inheritMaterial: n.inheritMaterial,
          mirror: n.mirror,
          motions: links
            .slice(0, 12)
            .map((m) => (m.kind === 'keys' ? { ...m, keys: undefined, keyCount: m.keys.length } : m)),
          motionCount: links.length,
          body: body && { type: body.type, colliderCount: body.colliders.length },
          joints: joints?.slice(0, 12),
          jointCount: joints?.length,
          sets: sets?.slice(0, 12),
          setCount: sets?.length,
          pins: pins?.slice(0, 12),
          pinCount: pins?.length,
        }
      }),
    }
  }
  const p = page(filter ? d.nodes.filter((n) => filter.has(n.id)) : d.nodes, offset, limit)
  const nodes = p.items.map((n) => {
    const { id, name, parentId, visible, geometry, sourceId } = n
    const base = {
      id,
      name,
      parentId,
      visible,
      kind: n.living?.kind ?? geometry?.kind ?? (sourceId ? 'instance' : 'group'),
      mirror: n.mirror,
      sourceId,
    }
    if (detail === 'nodes')
      return {
        ...n,
        living:
          n.living && 'bake' in n.living.options && n.living.options.bake
            ? {
                ...n.living,
                options: { ...n.living.options, bake: undefined },
                bakedFrames: n.living.options.bake.frames,
              }
            : n.living,
        regions: n.regions && compact(n.regions),
        geometry: compact(geometry),
      }
    if (frame && matrices) {
      const elements = matrices.get(id)!.elements
      const world = elements.map((x) => +x.toFixed(7))
      return {
        ...base,
        local: frame.transforms.get(id),
        worldMatrix: world,
        worldOrigin: world.slice(12, 15),
        estimatedBounds: dimensions(bounds?.solids.get(id) ?? bounds?.boxes.get(id)),
        subtreeBounds:
          bounds?.solids.has(id) && d.nodes.some((n) => n.parentId === id)
            ? dimensions(bounds.boxes.get(id))
            : undefined,
      }
    }
    return base
  })
  return {
    name: d.name,
    selection: d.selection.slice(0, 100),
    selectedCount: d.selection.length,
    activeId: d.selection.at(-1) ?? null,
    timeline,
    camera: frame?.camera ?? d.camera,
    lighting: d.lighting,
    motionCount: d.motions.length,
    imageCount: d.assets?.filter((a) => 'width' in a).length ?? 0,
    audioCount: d.assets?.filter((a) => 'duration' in a).length ?? 0,
    soundSources: d.sound?.sources.length ?? 0,
    selectionSetCount: d.selectionSets?.length ?? 0,
    pinCount: d.pins?.length ?? 0,
    physicsEnabled: !!d.physics?.enabled,
    bodyCount: d.physics?.bodies.length ?? 0,
    ...(frame && {
      sampleTime: time,
      matrixLayout: '4x4 column-major, translation in mm',
      estimatedBounds: dimensions(bounds?.combined(filter)),
      sceneBounds: dimensions(bounds?.scene),
      missingBounds: bounds?.unavailable,
    }),
    nodes,
    total: p.total,
    nextOffset: p.nextOffset,
  }
}
function surfaceSummary(d: SceneDocument, n: SceneDocument['nodes'][number]) {
  const overrides = resolvedRegions(d, n)
  const materials = [...usedMaterials(d, n)]
  return {
    shading: resolvedShading(d, n),
    overrides: overrides && compact(overrides),
    materialIds: materials.slice(0, 16),
    materialCount: materials.length,
  }
}
export function inspectGeometry(ports: AgentPorts, args: z.output<typeof diagnostic>): Result {
  const d = ports.store.getSnapshot()
  const node = d.nodes.find((n) => n.id === args.id)
  if (!node) return { ok: false, code: 'not_found', message: 'Unknown node. Inspect the active scene.' }
  const geometry = effectiveGeometry(d, node)
  if (!geometry) return { ok: false, code: 'invalid', message: 'A group has no solid. Inspect a child ID.' }
  const scope = {
    id: node.id,
    sourceId: node.sourceId,
    mirror: node.mirror,
    units: 'mm in local space, before node transforms',
  }
  if (args.detail === 'estimate') return { ...scope, estimate: solidWork(geometry) }
  const info = ports.diagnostic?.(node.id) ?? ports.diagnostic?.(node.sourceId ?? node.id)
  if (args.detail === 'regions' && info) {
    const overrides = resolvedRegions(d, node)
    const rows = page(info.regions ?? [], args.offset, 32)
    return {
      ...scope,
      shading: resolvedShading(d, node) ?? { mode: 'source' },
      regions: {
        ...rows,
        items: rows.items.map((r) => {
          const finish = regionMaterial(d, node, r.part, r.materialId)
          return {
            ...r,
            override: overrides && Object.hasOwn(overrides, r.part) ? overrides[r.part] : undefined,
            effective: finish?.shared ?? (finish ? 'local' : 'native'),
            color: finish?.color,
            procedural: finish?.procedural?.kind,
          }
        }),
      },
    }
  }
  if (
    info &&
    (args.detail === 'profiles' ||
      args.detail === 'parameters' ||
      args.detail === 'issues' ||
      args.detail === 'namedParts')
  )
    return {
      ...scope,
      [args.detail]: page<unknown>(info[args.detail] ?? [], args.offset, 32),
      offsetUnits: 'UTF-16 in editable text',
    }
  if (['summary', 'regions', 'profiles', 'parameters', 'issues', 'namedParts'].includes(args.detail)) {
    return info
      ? { ...scope, diagnostics: topology(info) }
      : {
          ok: false,
          code: 'unavailable',
          message: 'Solid diagnostics are unavailable. Try geometry_eval on this definition.',
        }
  }
  if ((args.detail === 'index' || args.detail === 'editable') && geometry.kind !== 'source')
    return {
      ok: false,
      code: 'invalid',
      message: 'This is a primitive. Use detail definition to read dimensions.',
    }
  if (args.detail === 'index' && geometry.kind === 'source')
    return {
      ...scope,
      definitions: page(sourceIndex(geometry.source), args.offset, 60),
      offsetUnits: 'UTF-16 in editable text',
    }
  const text =
    args.detail === 'editable' && geometry.kind === 'source'
      ? geometry.source
      : args.detail === 'source'
        ? geometrySource(geometry)
        : JSON.stringify(geometry)
  const start = args.offset ?? 0
  let end = start + 6000
  // Keep each chunk valid even in hosts that transcode JSON strings to UTF-8.
  if (/[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--
  return {
    ...scope,
    detail: args.detail,
    text: text.slice(start, end),
    length: text.length,
    nextOffset: end < text.length ? end : null,
  }
}

/** Reports local mesh health separately from assembly and timeline checks. */
export function validate(ports: AgentPorts, requested?: string[], times?: number[]): Result {
  const d = ports.preview?.() ?? ports.store.getSnapshot()
  const missing = checkIds(d, requested)
  if (missing) return missing
  const ids = requested ? new Set(requested) : undefined
  if (ids) {
    const groups = d.nodes
      .filter((n) => ids.has(n.id) && !n.geometry && !n.sourceId && !n.living)
      .map((n) => n.id)
    if (groups.length) for (const id of descendants(d, groups)) ids.add(id)
  }
  let livingSurfaces = 0,
    livingTriangles = 0
  let solids = 0,
    triangles = 0,
    unavailable = 0,
    invalid = 0,
    warnings = 0
  const issues: { id: string; message: string }[] = []
  const report = (id: string, message: string) => {
    if (issues.length < 20) issues.push({ id, message: message.slice(0, 300) })
  }
  for (const n of d.nodes) {
    if (ids && !ids.has(n.id)) continue
    if (n.living) {
      const base = ports.diagnostic?.(n.id)
      livingSurfaces++
      if (base) livingTriangles += base.triangles
      else if (ports.diagnostic) {
        unavailable++
        report(n.id, 'No living surface diagnostics yet.')
      }
      continue
    }
    if (!n.geometry && !n.sourceId) continue
    solids++
    const diag = ports.diagnostic?.(n.id) ?? ports.diagnostic?.(n.sourceId ?? n.id)
    if (!diag) {
      unavailable++
      report(n.id, 'No solid diagnostics yet.')
      continue
    }
    if (
      !diag.watertight ||
      diag.nonManifoldEdges ||
      diag.nonManifoldVertices ||
      diag.boundaryEdges ||
      diag.degenerateFaces
    ) {
      invalid++
      report(n.id, 'Inspect this solid for invalid topology.')
    }
    triangles += diag.triangles
    warnings += diag.warnings.length
    for (const w of diag.warnings) report(n.id, w)
  }
  const timeline = ports.timeline?.()
  const frame = evaluate(d, timeline?.time ?? 0, timeline?.explode)
  if (!ids && frame.camera.position.every((x, i) => x === frame.camera.target[i])) {
    invalid++
    report('$camera', 'The sampled camera and target coincide. Check camera animation.')
  }
  for (const [id, matrix] of worldMatrices(d, frame)) {
    if (ids && !ids.has(id)) continue
    if (!matrix.elements.every(Number.isFinite)) {
      invalid++
      report(id, 'Non-finite world transform. Check scale and driven motion.')
    }
  }
  const bodies = d.physics?.bodies.filter((b) => !ids || ids.has(b.targetId)) ?? []
  const assets = new Set((d.assets ?? []).map((a) => a.id))
  const used = new Set<string>()
  for (const n of d.nodes)
    if (!ids || ids.has(n.id)) {
      for (const asset of usedMaps(d, n)) {
        if (!asset) continue
        used.add(asset)
        if (!assets.has(asset)) {
          invalid++
          report(n.id, 'Missing image ' + asset)
        }
      }
    }
  for (const pin of d.pins ?? [])
    if (pin.invalidated && (!ids || ids.has(pin.targetId))) {
      warnings++
      report(pin.targetId, 'Replace invalidated pin ' + pin.id + ' after geometry changes.')
    }
  const linkages = linkageFaults(
    d,
    times ?? [timeline?.time ?? 0],
    timeline?.explode,
    ids && ((id) => ids.has(id)),
  )
  for (const l of linkages) {
    warnings++
    report(l.id, `Linkage at ${+l.time.toFixed(4)} s: ${l.message}`)
  }
  return {
    ...(linkages.length ? { linkages: linkages.slice(0, 24), linkageCount: linkages.length } : {}),
    ...(livingSurfaces
      ? {
          livingSurfaces,
          livingTriangles,
          topology:
            'Living initial surfaces have no certified volume. Request a spatial sample for their evaluated pose.',
        }
      : {}),
    usedImages: used.size,
    bodyCount: bodies.length,
    colliderCount: bodies.reduce((sum, b) => sum + b.colliders.length, 0),
    sampledSteps: d.physics?.bake?.steps ?? 0,
    valid: !invalid && !unavailable,
    solids,
    triangles,
    unavailable,
    invalid,
    warnings,
    issues,
    scope:
      'Per-solid topology, image references, pins and finite transforms at the current frame. Linkages are checked at each sample time. No interference, loading, or fabrication analysis.',
  }
}
