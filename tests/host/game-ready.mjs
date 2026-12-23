// Fresh, deterministic WebMCP contract journeys. Prompts are test cases, not a model score.
// No page state injection, UI commands, credentials or binary strings in the evidence.
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { driver } from './phase2.mjs'

const rebuild =
  'Rebuild the approved assets into my designated test output and verify the result. Resume if the transfer is interrupted.'
export const cases = {
  crane:
    'I need this overhead crane in my browser game. I should be able to move the trolley and raise the hook at the same time. Show me where the player stands to operate it.',
  yard: 'The yard gets slow when I look towards the trees. Make it cheaper to draw, but keep the red switches clickable and the signs readable. Show me what changed.',
  cabinet:
    'The player gets caught on the cabinet. Check the collision shape against the visible model and give me its dimensions for my game.',
  drone:
    'I want four copies of this inspection drone. Give them different rotor phases and let one flash when it takes damage. Prepare the files for my local build.',
  default: rebuild,
  refused: rebuild,
  stale: rebuild,
}
const close = (values, expected) => {
  assert.equal(values.length, expected.length)
  for (const [i, v] of values.entries()) assert(Math.abs(v - expected[i]) < 1e-5, JSON.stringify(values))
}
function box(id, position, materialId, width = 27, depth = 30, height = 40, semantic) {
  return {
    op: 'create',
    node: { id, name: id, position, geometry: { kind: 'box', width, depth, height }, materialId, semantic },
  }
}
export async function journey(host, scenario) {
  const tools = await host.tools()
  const descriptions = Object.fromEntries(
    tools
      .filter((t) =>
        ['studio_describe', 'project_export', 'scene_apply', 'timeline_control'].includes(t.name),
      )
      .map((t) => [t.name, t.description]),
  )
  assert.equal(Object.keys(descriptions).length, 4)
  const operations = new Set()
  const send = async (tool, args = {}) => {
    operations.add([tool, args.action || args.topic || args.detail].filter(Boolean).join('.'))
    return host.callTool(tool, args)
  }
  const { call, inspect, stamp } = driver({ ...host, callTool: send })
  let d = await call('studio_describe')
  assert(d.gameReady && d.discovery)
  const result = {
    scenario,
    request: cases[scenario],
    version: d.version,
    project: d.name,
    toolCount: tools.length,
    descriptions,
    jobs: [],
    revisions: [d.revision],
  }
  const guide = await call('studio_describe', { topic: 'runtime' })
  assert(guide.gantry && guide.inspect.includes('colliders'))
  await inspect('assemblies')
  await inspect('assets')
  const before = await inspect('nodes', { limit: 100 })
  assert(before.nodes.some((n) => n.id === 'gantry'))
  const timeline = (await call('timeline_control', stamp(d))).timeline
  const edit = async (commands) => {
    d = await call('scene_apply', { ...stamp(d), commands })
    result.revisions.push(d.revision)
  }
  const exp = (action, args) => call('project_export', { ...stamp(d), action, ...args })
  const build = async (options) => {
    const req = { format: 'game', options }
    const { estimate } = await exp('estimate', req)
    assert(estimate.feasible)
    const { jobId } = await exp('start', req)
    for (let i = 0; i < 1200; i++) {
      const job = await exp('status', { jobId })
      if (job.status === 'complete') break
      assert(!['failed', 'partial', 'cancelled'].includes(job.status), JSON.stringify(job.error))
      await delay(120)
    }
    const r = await exp('result', { jobId })
    const { sha256, resultId, totalBytes } = r.artifact
    assert(!('data' in r) && sha256.length === 64 && r.bytes === totalBytes)
    const { draws, triangles, geometryBytes, choices, requiredExtensions } = r.summary.levels[0]
    result.jobs.push({
      profile: options.profile,
      revision: r.source.revision,
      bytes: r.bytes,
      sha256,
      draws,
      triangles,
      geometryBytes,
      instances: choices?.instances,
      requiredExtensions,
      warnings: r.summary.warnings ?? [],
    })
    const query = async (section, fields = {}) => {
      const { inspection: p } = await exp('inspect', { jobId, resultId, section, ...fields })
      assert.equal(p.sha256, sha256)
      assert(p.items.length <= 24)
      return p.items
    }
    return { jobId, resultId, query }
  }
  const options = guide.gantry.build.options
  if (scenario === 'crane') {
    const { query } = await build(options)
    const { poses, owner } = guide.gantry.playback
    const [load] = await query('owners', { owner, poses })
    close(load.origin.slice(0, 2), [0.632, 1.7625])
    const [control] = await query('owners', { query: 'hoist' })
    close(control.point, [-2.24, 1.2, 0.95])
    result.readback = {
      origin: load.origin,
      point: control.point,
      actions: (await query('actions')).map((a) => a.id),
    }
  } else if (scenario === 'yard') {
    const keys = ['key_0', 'key_1', 'key_2', 'key_3', 'key_4']
    await edit([
      ...keys.map((id, i) => ({
        op: 'update',
        id,
        patch: {
          materialId: 'orange',
          semantic: { independent: true, interactionId: 'switch_' + i, lod: 'preserve' },
        },
      })),
      { op: 'update', id: 'fascia', patch: { semantic: { lod: 'preserve', role: 'Instruction sign' } } },
      ...Array.from({ length: 100 }, (_, i) => {
        const beacon = box('beacon_' + i, [-2000 + i * 40, 1850, 90], 'rail')
        beacon.node.parentId = 'gantry'
        return beacon
      }),
      ...Array.from({ length: 3 }, (_, i) => ({
        op: 'create',
        node: {
          id: 'birch_' + i,
          name: 'Birch ' + i,
          position: [i * 4400 - 4000, 4300, 0],
          living: { kind: 'tree', options: { species: 'birch', seed: 42 } },
        },
      })),
    ])
    for (const instancing of ['off', 'auto']) {
      const { query } = await build({ profile: 'runtime', optimization: { policy: 'balanced', instancing } })
      const switches = await query('owners', { query: 'switch_' })
      assert.equal(switches.filter((p) => p.drawn && p.retained).length, 5)
      const [sign] = await query('owners', { owner: 'fascia' })
      assert(sign.drawn)
      assert.equal((await query('surfaces', { owner: 'key_3' }))[0].owner, 'key_3')
    }
    assert(result.jobs[1].instances >= 100)
    assert(
      result.jobs[1].geometryBytes < result.jobs[0].geometryBytes ||
        result.jobs[1].draws < result.jobs[0].draws,
    )
    result.readback = '5 independently pickable switches and a visible sign'
  } else if (scenario === 'cabinet') {
    const { query } = await build(options)
    const [c] = await query('colliders', { owner: 'power_box', level: 'collision' })
    const [body] = await query('owners', { owner: 'power_box', level: 'full' })
    close(c.halfExtents, [0.79, 0.925, 0.22])
    close(c.center, body.origin)
    close(c.center, [-1.73, 1.145, 0.85])
    result.readback = {
      center: c.center,
      dimensions: c.dimensions,
      halfExtents: c.halfExtents,
      visualOrigin: body.origin,
    }
  } else if (scenario === 'drone') {
    const action = {
      id: 'rotor.turn',
      name: 'Rotor',
      bindings: [{ partId: 'rotor', property: 'quaternion' }],
      rangeSeconds: [0, 1],
      playback: 'loop',
      stop: 'hold',
    }
    await edit([
      box('rotor', [0, 0, 4900], 'rail', 640, 50, 38),
      box('status_led', [0, 0, 4540], 'teal', 64, 64, 32, { independent: true, role: 'Damage lamp' }),
      { op: 'motion', motion: { kind: 'spin', id: 'drive', targetId: 'rotor', speed: 360 } },
      { op: 'timeline', patch: { actions: [...timeline.actions, action] } },
    ])
    const { query } = await build({ profile: 'runtime', actionIds: [action.id] })
    const [led] = await query('owners', { owner: 'status_led' })
    assert(led.drawn && led.retained)
    const poses = []
    for (const phase of [0, 0.16, 0.51, 0.79]) {
      const [rotor] = await query('owners', { owner: 'rotor', poses: [{ id: action.id, phase }] })
      poses.push(rotor.matrix.slice(0, 3))
    }
    assert.equal(new Set(poses.map((a) => JSON.stringify(a))).size, 4)
    result.readback = { poses, independent: led.id, collection: 'Separate owner approval required' }
  } else {
    const { jobId, resultId, query } = await build(options)
    if (scenario === 'stale') {
      await edit([{ op: 'rename', name: 'Edited gantry' }])
      assert((await exp('result', { jobId })).stale)
    }
    if (scenario === 'refused') {
      // Refusal precedes any read. The separate scoped runner exercises a revoked grant.
      result.readback = 'Host declined. No request for bytes.'
    } else {
      const answer = await send('project_export', {
        ...stamp(d),
        action: 'read',
        jobId,
        resultId,
        byteOffset: 0,
        byteLength: 20,
        recipient: 'denied',
      })
      assert(
        !answer.ok && !answer.data && /denied|grant|authoriz/i.test(JSON.stringify(answer)),
        JSON.stringify(answer).slice(0, 300),
      )
      result.readback = 'No bytes returned'
    }
    assert.equal((await query('owners', { limit: 1 })).length, 1)
  }
  result.operations = [...operations]
  return result
}
