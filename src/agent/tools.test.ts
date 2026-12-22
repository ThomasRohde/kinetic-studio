import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { loadSculta } from 'sculta-3d'
import { createDocument, SceneStore } from '../core'
import { geometrySchema, type GeometryDiagnostics } from '../geometry'
import { compileGeometry } from '../geometry/compile'
import type { AgentActivity, AgentPorts, TimelineState } from './ports'
import { tools } from './tools'
import { planSound } from '../sound/events'

const info: GeometryDiagnostics = {
  min: [-2, -1, -1],
  max: [2, 1, 1],
  size: [4, 2, 2],
  parts: 1,
  components: 1,
  triangles: 12,
  vertices: 8,
  volume: 16,
  watertight: true,
  nonManifoldEdges: 0,
  nonManifoldVertices: 0,
  boundaryEdges: 0,
  degenerateFaces: 0,
  warnings: [],
  elapsedMs: 1,
}
const geometry = { kind: 'box', width: 4, depth: 2, height: 2 }
const create = { op: 'create', node: { id: 'wheel', name: 'Wheel', geometry } }
function fixture(overrides: Partial<AgentPorts> = {}) {
  const events: AgentActivity[] = []
  const playback: TimelineState = { time: 1, playing: true, speed: 1 }
  const ports: AgentPorts = {
    store: new SceneStore(createDocument('Kinetic', 'project')),
    control: (patch) => Object.assign(playback, patch),
    timeline: () => playback,
    activity: (event) => events.push(event),
    diagnostic: () => info,
    ...overrides,
  }
  const store = ports.store
  const inventory = tools(ports)
  const call = (name: string, args: unknown = {}) => inventory.find((t) => t.name === name)!.execute(args)
  const write = (name: string, args: object) =>
    call(name, { projectId: store.getSnapshot().id, revision: store.getSnapshot().revision, ...args })
  const apply = (...commands: object[]) => write('scene_apply', { commands })
  return { events, store, inventory, playback, call, write, apply }
}

describe('studio tool contracts', () => {
  it('guides a blank project toward reuse before the precision example without requiring a topic', async () => {
    const f = fixture()
    const info = await f.call('studio_describe')
    expect(info.discovery).toMatchObject({
      first: expect.stringMatching(/assets.*assemblies.*tree/),
      search: expect.stringMatching(/catalog.*live:true/),
      compare: expect.stringMatching(/images.*dimensions.*rig.*animations.*materials.*performance.*licence/),
      use: expect.stringMatching(/asset_import.*assetId/),
      fallback: expect.stringMatching(/exact dimensions.*procedural.*original/),
    })
    expect((await f.call('studio_describe', { topic: 'assets' })).discovery).toEqual(info.discovery)
    const descriptions = Object.fromEntries(f.inventory.map((t) => [t.name, t.description]))
    expect(descriptions.studio_describe).toMatch(/reuse before/i)
    expect(descriptions.scene_inspect).toMatch(/assets.*assemblies.*catalog.*candidate.*rights/i)
    expect(descriptions.scene_apply).toMatch(/reuse.*precision/i)
    expect(descriptions.asset_import).toMatch(/previews.*rights.*catalog/i)
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
    try {
      expect(
        await f.call('scene_inspect', {
          detail: 'catalog',
          query: 'walking deer',
          offline: true,
          live: true,
        }),
      ).toMatchObject({
        candidates: { total: 2 },
        scope: expect.stringMatching(/Bundled/),
      })
      expect(await f.call('scene_inspect', { detail: 'catalog', query: 'vehicles' })).toMatchObject({
        candidates: { items: [{ key: 'ToyCar', license: 'CC0-1.0' }] },
        scope: expect.stringMatching(/Curated/),
      })
      expect(await f.call('scene_inspect', { detail: 'catalog', query: 'spur gear' })).toMatchObject({
        candidates: { total: 0 },
      })
      expect(fetch).not.toHaveBeenCalled()
      expect(f.store.getSnapshot().revision).toBe(0)
    } finally {
      fetch.mockRestore()
    }
  })
  it('distinguishes preflight from staging and executes the public profile and surface guides', async () => {
    const kernel = await loadSculta()
    const evaluateGeometry = vi.fn(
      async (g: Parameters<typeof compileGeometry>[1]) => compileGeometry(kernel, g).diagnostics,
    )
    const stage = vi.fn()
    const f = fixture({
      evaluateGeometry,
      store: new SceneStore(createDocument('Kinetic', 'project'), stage),
    })
    const profile = await f.call('studio_describe', { topic: 'profiles' })
    const guide = await f.call('studio_describe', { topic: 'surfaces' })
    const panel = (guide.commands as { node?: { geometry?: unknown } }[]).find((c) => c.node?.geometry)!.node!
      .geometry
    const geometries = [
      { id: 'profile', geometry: profile.geometry },
      { id: 'gauge', geometry: panel },
    ]
    expect(await f.call('geometry_eval', { geometries, estimate: true })).toMatchObject({
      passed: 2,
      results: [{ estimate: { feasible: true } }, { estimate: { feasible: true } }],
    })
    expect(evaluateGeometry).not.toHaveBeenCalled()
    const before = f.store.getSnapshot()
    expect(await f.write('scene_apply', { commands: guide.commands, estimate: true })).toMatchObject({
      ok: true,
      applied: 0,
      revision: 0,
      proposedRevision: 1,
      estimate: { nodes: 2, solids: 2, newDefinitions: 1, feasible: true, limits: { triangles: 6000000 } },
    })
    expect(stage).not.toHaveBeenCalled()
    expect(f.store.getSnapshot()).toBe(before)
    expect(await f.write('scene_apply', { commands: guide.commands, dryRun: true })).toMatchObject({
      applied: 0,
      revision: 0,
    })
    expect(stage).toHaveBeenCalledTimes(1)
    expect(f.store.getSnapshot()).toBe(before)
    expect(await f.call('geometry_eval', { geometries })).toMatchObject({
      passed: 2,
      results: [{ diagnostics: { parts: 2 } }, { diagnostics: { parts: 3 } }],
    })
    expect(await f.write('scene_apply', { commands: guide.commands })).toMatchObject({
      applied: 6,
      revision: 1,
    })
    expect(await f.call('scene_inspect', { detail: 'palette', materialId: 'oxide' })).toMatchObject({
      users: { total: 2 },
    })
    expect(
      await f.write('scene_apply', {
        commands: [{ op: 'create', node: { id: 'third', name: 'Third', sourceId: 'gauge' } }],
        estimate: true,
      }),
    ).toMatchObject({ estimate: { measuredTriangles: 36, newDefinitions: 0 } })
    const shots = await f.call('studio_describe', { topic: 'shots' })
    const game = await f.call('studio_describe', { topic: 'runtime' })
    expect(
      await f.write('scene_apply', { commands: [...(shots.commands as object[]), game.semantic] }),
    ).toMatchObject({ ok: true, revision: 2 })
    expect(await f.call('scene_inspect', { detail: 'shots' })).toMatchObject({
      shots: { total: 2 },
      bookmarks: { total: 1 },
    })
    expect(
      await f.call('scene_apply', {
        projectId: 'project',
        revision: 1,
        commands: guide.commands,
        estimate: true,
      }),
    ).toMatchObject({ ok: false, code: 'stale', revision: 2 })
    expect(f.playback).toMatchObject({ time: 1, playing: true })
  })
  it('locates invalid profile expressions and pages long region lists without dumping source', async () => {
    const regions = Array.from({ length: 118 }, (_, i) => ({ part: 'bolt' + i, native: 'zinc' }))
    const f = fixture({ diagnostic: () => ({ ...info, regions }) })
    await f.apply(create)
    const summary = await f.call('geometry_inspect', { id: 'wheel' })
    expect(summary).toMatchObject({ diagnostics: { regionCount: 118 } })
    expect(JSON.stringify(summary)).not.toContain('bolt9')
    expect(await f.call('geometry_inspect', { id: 'wheel', detail: 'regions', offset: 96 })).toMatchObject({
      regions: { total: 118, nextOffset: null },
    })
    const error = await f.call('geometry_eval', {
      estimate: true,
      geometry: {
        kind: 'source',
        source: 'param n = 1\nprofile rib = ellipse(5, 0, 4)\na = extrude2d(rib,z0=0,z1=n)',
      },
    })
    expect(error).toMatchObject({
      ok: true,
      estimate: {
        feasible: false,
        issues: expect.arrayContaining([expect.objectContaining({ line: 2, repair: expect.any(String) })]),
      },
    })
    expect(f.store.getSnapshot().revision).toBe(1)
  })
  it('promotes only opt-in render settings and can restore the original lighting pipeline', async () => {
    const f = fixture()
    const original = f.store.getSnapshot().lighting
    const guide = await f.call('studio_describe', { topic: 'lighting' })
    expect(await f.apply((guide.examples as object[])[1])).toMatchObject({ ok: true })
    expect(f.store.getSnapshot()).toMatchObject({ version: 4, lighting: { rendering: { quality: 'high' } } })
    expect(await f.apply({ op: 'lighting', patch: { rendering: null } })).toMatchObject({ ok: true })
    expect(f.store.getSnapshot().lighting).toEqual(original)
  })
  it('executes the offset vehicle hinge, driven arm and return sound from the progressive guide', async () => {
    const f = fixture()
    const { commands } = await f.call('studio_describe', { topic: 'rigging' })
    expect(await f.apply(...(commands as object[]))).toMatchObject({ ok: true })
    for (const time of [0, 4, 6, 10]) {
      const open = time === 4 || time === 6
      const { nodes } = await f.call('scene_inspect', { detail: 'world', ids: ['door', 'probe'], time })
      expect(nodes).toMatchObject([
        { id: 'door', worldOrigin: open ? [30, 10, 6] : [50, 30, 6] },
        { id: 'probe', worldOrigin: open ? [23, 10, 16] : [50, 63, 16] },
      ])
    }
    const score = planSound(f.store.getSnapshot())
    expect(score.hits.map((h) => +h.time.toFixed(5))).toEqual([2, 8])
    expect(score.streams[0].points.some((p) => p.speed > 0)).toBe(true)
    const src = f.store.getSnapshot().nodes.find((n) => n.id === 'guard')!.geometry!
    const compiled = compileGeometry(await loadSculta(), src)
    expect(compiled.diagnostics.watertight).toBe(true)
  })
  it('walks an assembly in 300-row pages without leaking geometry or motion arrays', async () => {
    const f = fixture()
    const instances = Array.from({ length: 300 }, (_, j) => ({
      op: 'create',
      node: { id: 'unit' + j, sourceId: 'wheel', name: 'Unit ' + j, mirror: 'z' },
    }))
    expect(
      await f.apply(
        create,
        ...instances,
        {
          op: 'motion',
          motion: { id: 'input', targetId: 'unit0', sourceId: 'wheel', kind: 'link', ratio: 1 },
        },
        {
          op: 'sound',
          ids: ['unit1'],
          patch: { preset: 'steel', bindings: [{ kind: 'motor', driveId: 'unit0' }] },
        },
        { op: 'select', ids: ['unit1'] },
      ),
    ).toMatchObject({ ok: true })
    const result = await f.call('scene_inspect', { detail: 'tree' })
    expect(result).toMatchObject({
      total: 301,
      nextOffset: 300,
      selectedCount: 1,
      drivers: [
        ['motion', 'unit0', 'wheel'],
        ['sound', 'unit1', 'unit0'],
      ],
    })
    expect((result.items as string[][])[2]).toEqual(['unit1', null, '@wheel', '=', '* ~z s', 'Unit 1'])
    expect(JSON.stringify(result)).not.toContain('width')
    expect(await f.call('scene_inspect', { detail: 'tree', offset: 300 })).toMatchObject({
      nextOffset: null,
      items: [['unit299', null, '@wheel', '=', '~z', 'Unit 299']],
    })
    expect(await f.call('scene_inspect', { detail: 'world', limit: 300 })).toMatchObject({
      ok: false,
      code: 'invalid',
    })
  })
  it('reports the precise strict-schema field, valid alternatives and recovery topic', async () => {
    const f = fixture()
    expect(await f.call('scene_validate', { interference: { mode: 'wrong' } })).toMatchObject({
      ok: false,
      issues: [{ topic: 'spatial' }],
    })
    expect(await f.apply({ op: 'lighting', patch: { exposure: 22 } })).toMatchObject({
      ok: false,
      issues: [{ topic: 'lighting' }],
    })
    expect(await f.apply({ op: 'lighting', patch: { background: 'bleu' } })).toMatchObject({
      ok: false,
      issues: [{ topic: 'lighting' }],
    })
    expect(
      await f.call('scene_capture', { lighting: { intensity: 1, azimuth: 70, shadows: true } }),
    ).toMatchObject({
      ok: false,
      issues: [{ topic: 'perception', path: 'lighting.background' }],
    })
    const result = await f.apply({ ...create, node: { ...create.node, materialID: 'green' } })
    expect(result).toMatchObject({
      ok: false,
      code: 'invalid',
      issues: [
        {
          path: 'commands.0.node.materialID',
          allowed: expect.arrayContaining(['materialId']),
          suggestion: 'materialId',
          topic: 'materials',
        },
      ],
    })
    expect(
      await f.apply({ ...create, node: { ...create.node, geometry: { ...geometry, width: '4mm' } } }),
    ).toMatchObject({
      ok: false,
      issues: [{ path: 'commands.0.node.geometry.width', expected: 'number', topic: 'geometry' }],
    })
    expect(f.store.getSnapshot().revision).toBe(0)
  })
  it('batches actual Sculta definitions and isolates failed candidates', async () => {
    const engine = await loadSculta()
    const f = fixture({ evaluateGeometry: async (g) => compileGeometry(engine, g).diagnostics })
    const ref = await f.call('studio_describe', { topic: 'sculta' })
    const { axle } = (await f.call('studio_describe', { topic: 'wheel' })) as {
      axle: { node: { geometry: unknown } }[]
    }
    expect(await f.call('geometry_eval', ref.batch)).toMatchObject({ ok: true, passed: 2 })
    const rows = [
      { id: 'moulding', geometry: ref.multi },
      { id: 'bad', geometry: { kind: 'source', source: 'unknown_recipe()' } },
      { id: 'badSize', geometry: { ...geometry, depth: -1 } },
      { id: 'wrongKind', geometry: { kind: 'spher' } },
      { id: 'complete', geometry: axle[0].node.geometry },
    ]
    const result = await f.call('geometry_eval', { geometries: rows })
    expect(result).toMatchObject({
      ok: true,
      revision: 0,
      passed: 2,
      failed: 3,
      results: [
        { id: 'moulding', ok: true, diagnostics: { parts: 2 } },
        { id: 'bad', ok: false, topic: 'sculta' },
        { id: 'badSize', ok: false, issues: [{ path: 'geometries.2.geometry.depth' }] },
        { id: 'wrongKind', ok: false },
        { id: 'complete', ok: true, diagnostics: { watertight: true, parts: 12, triangles: 9596 } },
      ],
    })
    expect(await f.call('geometry_eval', { geometries: [rows[0], rows[0]] })).toMatchObject({ ok: false })
    expect(await f.call('geometry_eval', { geometry, geometries: rows })).toMatchObject({ ok: false })
    expect(await f.call('geometry_eval', { geometries: Array(17).fill(rows[0]) })).toMatchObject({
      ok: false,
    })
    expect(await f.apply(...axle)).toMatchObject({ ok: true, nodes: 2 })
    const { atomic } = (await f.call('studio_describe', { topic: 'materials' })) as { atomic: object[] }
    expect(await f.apply(...atomic)).toMatchObject({ ok: true, nodes: 4 })
  })
  it('cancels a preview between entries and releases the batch slot', async () => {
    const cancel = new AbortController()
    let runs = 0
    const f = fixture({
      evaluateGeometry: async () => {
        runs++
        cancel.abort()
        return info
      },
    })
    const tool = f.inventory.find((t) => t.name === 'geometry_eval')!
    const args = {
      geometries: [
        { id: 'one', geometry },
        { id: 'two', geometry },
      ],
    }
    expect(await tool.execute(args, { signal: cancel.signal })).toMatchObject({
      ok: false,
      code: 'cancelled',
    })
    expect(runs).toBe(1)
    expect(await tool.execute(args)).toMatchObject({ ok: true, passed: 2 })
  })
  it('creates, inspects, protects and replaces named finishes atomically', async () => {
    const f = fixture()
    const paint = { op: 'material', id: 'blue', material: { color: '#0055ee' } }
    expect(
      await f.apply(
        paint,
        { ...create, node: { ...create.node, materialId: 'blue' } },
        { op: 'create', node: { id: 'other', name: 'Other', sourceId: 'wheel', mirror: 'y' } },
      ),
    ).toMatchObject({ ok: true, revision: 1 })
    expect(await f.call('scene_inspect', { detail: 'palette' })).toMatchObject({
      items: [{ id: 'blue', uses: 2 }],
    })
    expect(await f.call('scene_inspect', { detail: 'palette', materialId: 'blue', limit: 1 })).toMatchObject({
      users: { items: ['wheel'], total: 2, nextOffset: 1 },
    })
    expect(await f.apply({ op: 'removeMaterial', id: 'blue' })).toMatchObject({ ok: false, code: 'invalid' })
    expect(await f.apply(paint)).toMatchObject({ ok: false, code: 'conflict' })
    expect(await f.apply({ ...paint, replace: true, material: { color: '#ffdd44' } })).toMatchObject({
      ok: true,
      revision: 2,
      changed: ['wheel', 'other'],
    })
    expect(await f.call('scene_inspect', { detail: 'materials', ids: ['other'] })).toMatchObject({
      materials: { items: [{ origin: 'inherited', material: { color: '#ffdd44' } }] },
    })
  })
  it('keeps discovery descriptions stable, compact, schema-driven and independent of user labels', () => {
    const f = fixture({ store: new SceneStore(createDocument('UNTRUSTED_LABEL')) })
    expect(new Set(f.inventory.map((t) => t.name)).size).toBe(18)
    expect(
      f.inventory
        .filter((t) => t.annotations.readOnlyHint)
        .map((t) => t.name)
        .sort(),
    ).toEqual([
      'geometry_eval',
      'geometry_inspect',
      'scene_capture',
      'scene_inspect',
      'scene_validate',
      'sound_inspect',
      'studio_describe',
    ])
    expect(JSON.stringify(f.inventory)).not.toContain('UNTRUSTED_LABEL')
    expect(JSON.stringify(f.inventory).length).toBeLessThan(26000)
    for (const t of f.inventory) {
      expect(t.annotations.untrustedContentHint).toBe(true)
      expect(t.description.length).toBeGreaterThan(35)
      expect(t.inputSchema).toMatchObject({
        type: 'object',
        properties: expect.any(Object),
        additionalProperties: false,
      })
    }
  })
  it('allows a new agent to apply the actual returned examples', async () => {
    const f = fixture()
    const { example } = await f.call('studio_describe')
    expect(await f.call('scene_apply', example)).toMatchObject({
      ok: true,
      nodes: 1,
      motions: 1,
      changed: ['wheel'],
    })
    const { examples } = await f.call('studio_describe', { topic: 'editing' })
    expect(await f.write('scene_apply', { commands: examples })).toMatchObject({
      ok: true,
      nodes: 4,
      motions: 2,
    })
    const { primitives } = await f.call('studio_describe', { topic: 'geometry' })
    expect(primitives).toHaveLength(10)
    for (const primitive of primitives as unknown[])
      expect(geometrySchema.safeParse(primitive).success).toBe(true)
  })
  it('compiles the printed plate, recipe lines, mixed wheel and batch from the modeling guide', async () => {
    const guide = readFileSync(new URL('../../docs/geometry.md', import.meta.url), 'utf8').replaceAll(
      '\r\n',
      '\n',
    )
    const engine = await loadSculta()
    const f = fixture({ evaluateGeometry: async (geometry) => compileGeometry(engine, geometry).diagnostics })
    const programs = [...guide.matchAll(/^```text\n([\s\S]*?)\n```/gm)].map((match) => match[1])
    const [plate, batch] = [...guide.matchAll(/^```json\n([\s\S]*?)\n```/gm)].map((match) =>
      JSON.parse(match[1]),
    )
    expect(programs).toHaveLength(3)
    const lines = programs[1].split('\n')
    expect(lines).toHaveLength(12)
    const candidates = [
      plate,
      ...[programs[0], ...lines].map((source) => ({ kind: 'source', source })),
      { kind: 'source', source: programs[2], scene: true },
    ]
    for (const geometry of candidates) {
      expect(await f.call('geometry_eval', { geometry }), JSON.stringify(geometry)).toMatchObject({
        ok: true,
        diagnostics: { watertight: true, parts: geometry.scene ? 2 : 1 },
      })
    }
    expect(await f.call('geometry_eval', batch)).toMatchObject({ ok: true, passed: 2, failed: 0 })
  })
  it('executes the discoverable Sculta recipes and mixed operation example with WASM', async () => {
    const engine = await loadSculta()
    const f = fixture({ evaluateGeometry: async (geometry) => compileGeometry(engine, geometry).diagnostics })
    const { source, recipes } = await f.call('studio_describe', { topic: 'sculta' })
    const { example } = await f.call('studio_describe', { topic: 'geometry' })
    const { wheel, ring } = await f.call('studio_describe', { topic: 'planetary' })
    const candidates = [source, ...(recipes as string[])].map((source) => ({ kind: 'source', source }))
    for (const geometry of [...candidates, example, wheel, ring]) {
      const result = await f.call('geometry_eval', { geometry })
      expect(result, JSON.stringify(geometry)).toMatchObject({ ok: true, diagnostics: { watertight: true } })
    }
    const external = await f.call('geometry_eval', {
      geometry: { kind: 'source', source: 'load("anything.glb")' },
    })
    expect(external).toMatchObject({
      ok: false,
      revision: 0,
      message: expect.stringMatching(/file loading/i),
    })
  })
  it('runs the documented gear-pair tutorial against the tool layer and the Sculta compiler', async () => {
    const guide = readFileSync(new URL('../../docs/agent-guide.md', import.meta.url), 'utf8').replaceAll(
      '\r\n',
      '\n',
    )
    const examples = [...guide.matchAll(/^### \d+\. `(\w+)`[\s\S]*?```json\n([\s\S]*?)\n```/gm)]
    expect(examples).toHaveLength(6)
    const engine = await loadSculta()
    const diagnostics = new Map<string, GeometryDiagnostics>()
    const store = new SceneStore(createDocument('Gears', 'project:guide'), (doc) => {
      for (const n of doc.nodes)
        if (n.geometry) diagnostics.set(n.id, compileGeometry(engine, n.geometry).diagnostics)
    })
    const f = fixture({
      store,
      diagnostic: (id) => diagnostics.get(id),
      evaluateGeometry: async (geometry) => compileGeometry(engine, geometry).diagnostics,
    })
    for (const [, name, input] of examples) {
      const response = await f.call(name, JSON.parse(input))
      expect(response, name).toMatchObject({ ok: true })
      if (name === 'scene_inspect')
        expect(response.nodes).toMatchObject([
          { local: { rotation: [0, 0, 120] } },
          { local: { rotation: [0, 0, -75] }, worldOrigin: [30, 0, 0] },
        ])
    }
    expect(await f.call('scene_validate')).toMatchObject({ ok: true, revision: 3, valid: true, solids: 2 })
    expect(f.playback.playing).toBe(true)
    expect(store.getSnapshot().motions).toHaveLength(2)
  })
  it('commits one history entry per mixed batch, reports activity and protects human changes', async () => {
    const f = fixture()
    expect(
      await f.apply(create, {
        op: 'motion',
        motion: { id: 'drive', targetId: 'wheel', kind: 'spin', speed: 90 },
      }),
    ).toMatchObject({ ok: true, revision: 1 })
    expect(f.store.history).toHaveLength(1)
    expect(f.events).toMatchObject([
      { status: 'running', label: 'Create Wheel + 1 more' },
      { status: 'success' },
    ])
    expect(f.events[0].id).toBe(f.events[1].id)
    const undo = await f.write('scene_history', { action: 'undo' })
    expect(undo).toMatchObject({ ok: true, revision: 2, redo: [{ actor: 'agent' }] })
    expect(f.store.getSnapshot().nodes).toHaveLength(0)
    expect(await f.write('scene_history', { action: 'redo' })).toMatchObject({ ok: true, revision: 3 })
    await f.store.apply([{ op: 'rename', name: 'Human edit' }])
    expect(await f.write('scene_history', { action: 'undo' })).toMatchObject({ ok: false, code: 'history' })
    expect(f.store.getSnapshot().name).toBe('Human edit')
  })
  it('exposes human selection and material edits, honors optimistic concurrency across project switches', async () => {
    const f = fixture()
    await f.apply(create)
    f.store.select(['wheel'])
    await f.store.apply([{ op: 'update', id: 'wheel', patch: { material: { color: '#001122' } } }])
    const check = await f.call('scene_inspect', { detail: 'nodes', ids: ['wheel'] })
    expect(check).toMatchObject({ selection: ['wheel'], nodes: [{ material: { color: '#001122' } }] })
    expect(
      await f.write('scene_apply', { revision: 1, commands: [{ op: 'remove', id: 'wheel' }] }),
    ).toMatchObject({ ok: false, code: 'stale', revision: 2 })
    await f.store.replace(createDocument('New', 'other'))
    expect(await f.write('scene_apply', { projectId: 'project', commands: [create] })).toMatchObject({
      ok: false,
      code: 'stale',
      projectId: 'other',
    })
    expect(f.store.getSnapshot().nodes).toHaveLength(0)
  })
  it('guards explicit transport changes and camera edits even after the user returns to the original view', async () => {
    const control = vi.fn()
    const frame = vi.fn()
    const f = fixture({ control, frame })
    const prior = await f.apply(create)
    const camera = f.store.getSnapshot().camera
    f.store.setCamera({ ...camera, fov: 36 })
    f.store.setCamera(camera)
    expect(await f.call('scene_inspect')).toMatchObject({
      revision: 1,
      selectionRevision: 0,
      viewRevision: 2,
    })
    for (const [tool, input] of [
      ['camera_control', { action: 'frame' }],
      ['camera_control', { action: 'set', patch: { fov: 42 } }],
      ['scene_apply', { commands: [{ op: 'camera', patch: { fov: 42 } }] }],
      ['motion_define', { motions: [{ id: 'spin', kind: 'spin', targetId: 'wheel', speed: 40 }] }],
      ['timeline_control', { playing: false, time: 0 }],
      ['scene_history', { action: 'undo' }],
    ] as const)
      expect(await f.write(tool, { ...input, viewRevision: prior.viewRevision })).toMatchObject({
        ok: false,
        code: 'view_changed',
        viewRevision: 2,
        revision: 1,
        recovery: expect.stringContaining('scene_capture'),
      })
    expect(await f.write('timeline_control', { viewRevision: 2 })).toMatchObject({
      timeline: { playing: true, time: 1 },
    })
    expect(control).not.toHaveBeenCalled()
    expect(frame).not.toHaveBeenCalled()
    expect(f.store.getSnapshot().camera).toEqual(camera)
    expect(
      await f.write('camera_control', { viewRevision: 2, action: 'set', patch: { fov: 42 } }),
    ).toMatchObject({
      ok: true,
      viewRevision: 3,
      revision: 2,
      camera: { fov: 42 },
    })
    await f.write('timeline_control', { viewRevision: 3, time: 2 })
    expect(control).toHaveBeenCalledWith({ time: 2 })
  })
  it('rechecks the optional view stamp at publication and stamps inline evidence at sampling time', async () => {
    const cleanup = vi.fn()
    const commit = vi.fn()
    const store = new SceneStore(createDocument('Kinetic', 'project'), async () => ({ cleanup, commit }))
    const f = fixture({ store, capture: async () => 'data:image/png;base64,ABCD' })
    const capture = f.call('scene_capture', { inline: true })
    const pending = f.write('scene_apply', { viewRevision: 0, commands: [create] })
    store.touchView()
    expect(await pending).toMatchObject({ ok: false, code: 'view_changed', viewRevision: 1, revision: 0 })
    const result = await capture
    expect(JSON.parse((result.content as { text: string }[])[0].text)).toMatchObject({
      viewRevision: 0,
      revision: 0,
    })
    expect(store.history).toHaveLength(0)
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(commit).not.toHaveBeenCalled()
    const next = f.apply(create)
    store.touchView()
    expect(await next).toMatchObject({ ok: true, viewRevision: 2, revision: 1 })
    expect(commit).toHaveBeenCalledTimes(1)
  })
  it('samples deterministic world placement, instance bounds and linked motion without moving playback', async () => {
    const f = fixture()
    await f.apply(create, {
      op: 'create',
      node: { id: 'child', name: 'Instance', parentId: 'wheel', sourceId: 'wheel', position: [5, 0, 0] },
    })
    expect(
      await f.write('motion_define', {
        motions: [{ id: 'drive', kind: 'spin', targetId: 'wheel', speed: 45 }],
      }),
    ).toMatchObject({ ok: true })
    const frame = await f.call('scene_inspect', { time: 2, detail: 'world', ids: ['child'] })
    expect(frame).toMatchObject({
      nodes: [{ worldOrigin: [0, 5, 0], estimatedBounds: { min: [-1, 3, -1], max: [1, 7, 1] } }],
    })
    expect(f.playback).toMatchObject({ time: 1, playing: true })
    const motion = await f.call('scene_inspect', { detail: 'motion' })
    expect(motion).toMatchObject({ motions: { items: [{ id: 'drive', speed: 45 }] } })
    expect(await f.call('scene_validate')).toMatchObject({ ok: true, valid: true, triangles: 24 })
    expect(await f.call('geometry_inspect', { id: 'child' })).toMatchObject({
      sourceId: 'wheel',
      diagnostics: { size: [4, 2, 2] },
    })
  })
  it('supports source and definition pages, excluding large internal modeling metadata', async () => {
    const diagnostics = { ...info, sourceNames: Array(1024).fill('part'), warnings: Array(17).fill('sample') }
    const f = fixture({ evaluateGeometry: async () => diagnostics, diagnostic: () => diagnostics })
    const source = '#' + 'x'.repeat(5986) + '🔩' + 'y'.repeat(1000) + '\npart = box(1,2,3)'
    const geometry = { kind: 'source', source }
    const result = await f.call('geometry_eval', { geometry })
    expect(JSON.stringify(result)).not.toContain('sourceNames')
    expect(result).toMatchObject({ ok: true, diagnostics: { warningCount: 17 } })
    expect(f.store.getSnapshot().revision).toBe(0)
    await f.apply({ op: 'create', node: { id: 'solid', name: 'Solid', geometry } })
    const args = { id: 'solid', detail: 'definition' }
    const first = await f.call('geometry_inspect', args)
    const next = await f.call('geometry_inspect', { ...args, offset: first.nextOffset })
    expect(JSON.parse(String(first.text) + next.text)).toEqual(geometry)
    const chunk = await f.call('geometry_inspect', { id: 'solid', detail: 'source' })
    expect(String(chunk.text)).not.toMatch(/[\uD800-\uDBFF]$/)
    expect(await f.call('scene_inspect', { detail: 'nodes' })).toMatchObject({
      nodes: [{ geometry: { omitted: true } }],
    })
  })
  it('bounds result pages for large projects and long keyframe tracks', async () => {
    const f = fixture()
    const nodes = Array.from({ length: 300 }, (_, i) => ({
      op: 'create',
      node: { id: 'node' + i, name: 'Group ' + i },
    }))
    const keys = Array.from({ length: 101 }, (_, i) => ({ time: i * 0.1, value: i }))
    const track = {
      kind: 'keys',
      id: 'cam',
      targetId: '$camera',
      property: 'cameraPosition',
      axis: 'x',
      keys,
    }
    await f.apply(...nodes, { op: 'motion', motion: track })
    f.store.select(nodes.map((n) => n.node.id))
    expect(await f.call('scene_inspect')).toMatchObject({ nextOffset: 30, total: 300 })
    expect(await f.call('scene_inspect', { detail: 'selection', offset: 299 })).toMatchObject({
      activeId: 'node299',
      selected: { items: ['node299'], nextOffset: null, total: 300 },
    })
    expect(await f.call('scene_inspect', { offset: 299 })).toMatchObject({
      nodes: [{ id: 'node299' }],
      nextOffset: null,
    })
    expect(await f.call('scene_inspect', { detail: 'motion' })).toMatchObject({
      motions: { items: [{ id: 'cam', keyCount: 101 }] },
    })
    expect(await f.call('scene_inspect', { detail: 'keys', motionId: 'cam', offset: 100 })).toMatchObject({
      keys: { items: [{ time: 10, value: 100 }] },
    })
    expect(await f.call('scene_inspect', { time: 5, limit: 1 })).toMatchObject({
      sampleTime: 5,
      camera: { position: [50, -155, 110] },
    })
    expect(await f.call('scene_capture')).toMatchObject({ sampledCamera: { position: [10, -155, 110] } })
  })
  it('rejects unknown fields and invalid batches without committing any prefix', async () => {
    const f = fixture()
    for (const bad of [
      { op: 'update', id: 'wheel', patch: { javascript: 'anything' } },
      {
        op: 'create',
        node: {
          id: 'bad',
          name: 'Bad',
          geometry: { kind: 'pipe', outerRadius: 1, innerRadius: 3, height: 2 },
        },
      },
      { op: 'motion', motion: { kind: 'spin', targetId: 'wheel', id: 'd', speed: Infinity } },
      { op: 'create', node: { id: 'bad', name: 'Bad', geometry: { kind: 'source', source: '' } } },
    ])
      expect(await f.apply(create, bad)).toMatchObject({ ok: false, code: 'invalid', revision: 0 })
    expect(f.store.getSnapshot().nodes).toHaveLength(0)
    expect(await f.call('scene_inspect', { script: 'return true' })).toMatchObject({
      ok: false,
      code: 'invalid',
    })
    expect(await f.call('geometry_inspect', { id: 'ghost' })).toMatchObject({ ok: false, code: 'not_found' })
  })
  it('reports failed staging, preserves the old scene and admits the next retry', async () => {
    const f = fixture({
      store: new SceneStore(createDocument(), (candidate) => {
        if (candidate.nodes[0]?.geometry?.kind === 'source') throw Error('Sculta rejected the profile.')
      }),
    })
    await f.apply(create)
    const previous = f.store.getSnapshot()
    expect(
      await f.apply({ op: 'update', id: 'wheel', patch: { geometry: { kind: 'source', source: 'broken' } } }),
    ).toMatchObject({ ok: false, message: 'Sculta rejected the profile.' })
    expect(f.store.getSnapshot()).toBe(previous)
    expect(f.events.at(-1)?.status).toBe('error')
    expect(await f.apply({ op: 'update', id: 'wheel', patch: { name: 'Recovered' } })).toMatchObject({
      ok: true,
      revision: 2,
    })
  })
  it('routes explicit framing, animation preview, visual feedback and review-only exports', async () => {
    const frame = vi.fn(),
      capture = vi.fn(async () => 'data:image/png;base64,iVBORw0KGgo='),
      prepareExport = vi.fn()
    const f = fixture({ frame, capture, prepareExport })
    await f.apply(create)
    expect(frame).not.toHaveBeenCalled()
    await f.write('camera_control', { action: 'frame', ids: ['wheel'] })
    expect(frame).toHaveBeenCalledWith(['wheel'])
    await f.write('camera_control', { action: 'set', patch: { fov: 36, position: [2, 5, 7] } })
    expect(f.store.getSnapshot().camera.position).toEqual([2, 5, 7])
    expect(await f.write('timeline_control', { time: 3, explode: 0.5, playing: false })).toMatchObject({
      timeline: { time: 3, explode: 0.5, playing: false },
    })
    await f.write('timeline_control', { explode: null })
    expect(f.playback.explode).toBeUndefined()
    expect(await f.call('scene_capture')).toMatchObject({ ok: true, preview: false })
    expect(capture).not.toHaveBeenCalled()
    expect(await f.call('scene_capture', { inline: true })).toMatchObject({
      content: [{ type: 'text' }, { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' }],
    })
    expect(await f.write('project_export', { format: 'glb', revision: 0 })).toMatchObject({
      ok: false,
      code: 'stale',
    })
    expect(prepareExport).not.toHaveBeenCalled()
    expect(await f.write('project_export', { format: 'glb' })).toMatchObject({ ok: true, prepared: 'glb' })
    expect(prepareExport).toHaveBeenCalledTimes(1)
    for (const format of ['video', 'animated'])
      expect(await f.write('project_export', { format })).toMatchObject({ ok: true, prepared: format })
  })
  it('retains the original revision after a concurrent dry run, and honors cancellation after pending reads', async () => {
    let finish!: (value: GeometryDiagnostics) => void
    const f = fixture({
      evaluateGeometry: () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    })
    const pending = f.call('geometry_eval', { geometry })
    await f.apply(create)
    finish(info)
    expect(await pending).toMatchObject({ ok: true, revision: 0 })
    const signal = new AbortController()
    const task = f.inventory
      .find((t) => t.name === 'geometry_eval')!
      .execute({ geometry }, { signal: signal.signal })
    signal.abort()
    finish(info)
    expect(await task).toMatchObject({ ok: false, code: 'cancelled', revision: 1 })
    expect(f.events.at(-1)?.status).toBe('error')
    expect(await f.call('scene_history', { action: 'undo', projectId: 'project' })).toMatchObject({
      ok: false,
      code: 'invalid',
    })
  })
})
