import { Vector3 } from 'three'
import { plan } from '../core/graph'
import { evaluate, worldMatrices } from '../core/motion'
import type { Command, NodeInput, SceneDocument } from '../core/schema'
import { cableLinks, constraintReferences, linkCount } from './author'
import { outputs, type Operation } from './graph'
import { socketMatrix } from './solve'
import type { Attachment } from './schema'

interface Query {
  ids?: Iterable<string>
  time?: number
  explode?: number
  offset?: number
  limit?: number
}

function dependency(op: Operation) {
  return 'constraint' in op ? { constraintId: op.constraint.id } : { motionTargetId: op.driver.id }
}

/** Show the operations that actually ran in this sample. Keep the expensive
 * details bounded even on scenes with thousands of generated cable links.
 * Filtering a node includes the sockets and constraints consuming it. */
export function inspectMechanics(doc: SceneDocument, query: Query = {}) {
  const { time = 0, explode, offset = 0 } = query
  const filter = query.ids && new Set(query.ids)
  const frame = evaluate(doc, time, explode)
  const graph = plan(doc).mechanics
  const readings = new Map(frame.mechanics?.map((row) => [row.id, row]))
  const order = new Map(
    graph?.operations.flatMap((op, index) =>
      'constraint' in op ? [[op.constraint.id, { index, op }] as const] : [],
    ),
  )
  const sockets = graph?.attachments ?? new Map<string, Attachment>()
  const users = new Map<string, string[]>()
  const rows: ({ type: 'attachment'; id: string } | { type: 'constraint'; id: string })[] = []
  const constraints = new Map(doc.constraints?.map((c) => [c.id, c]))
  const referenced = new Set<string>()
  for (const c of constraints.values()) {
    const refs = constraintReferences(c)
    for (const key of refs.attachments) {
      const list = users.get(key) ?? []
      list.push(c.id)
      users.set(key, list)
    }
    if (
      filter &&
      !refs.nodes.some((id) => filter.has(id)) &&
      !refs.attachments.some((id) => filter.has(sockets.get(id)!.targetId)) &&
      !(c.kind === 'cable' && cableLinks(c).some((id) => filter.has(id)))
    )
      continue
    for (const id of refs.attachments) referenced.add(id)
    rows.push({ type: 'constraint', id: c.id })
  }
  const constraintCount = rows.length
  for (const a of sockets.values()) {
    if (!filter || filter.has(a.targetId) || referenced.has(a.id)) rows.push({ type: 'attachment', id: a.id })
  }
  const page = rows.slice(offset, offset + Math.min(query.limit ?? 12, 12))
  const matrices = page.some((r) => r.type === 'attachment') ? worldMatrices(doc, frame) : undefined
  const items = page.map(({ type, id }) => {
    if (type === 'attachment') {
      const attachment = sockets.get(id)!
      const matrix = socketMatrix(attachment, matrices!.get(attachment.targetId)!)
      const usedBy = users.get(id) ?? []
      return {
        type,
        attachment,
        world: {
          position: new Vector3().setFromMatrixPosition(matrix).toArray(),
          axis: new Vector3(...attachment.axis).transformDirection(matrix).toArray(),
          matrix: matrix.toArray(),
        },
        usedBy: usedBy.slice(0, 24),
        useCount: usedBy.length,
      }
    }
    const c = constraints.get(id)!
    const operation = order.get(id)
    const deps = operation && graph?.dependencies.get(operation.op)
    const count = c.kind === 'cable' ? linkCount(c) : 0
    return {
      type,
      constraint: c,
      solveIndex: operation?.index,
      dependsOn: [...(deps ?? [])].slice(0, 24).map(dependency),
      dependencyCount: deps?.size ?? 0,
      references: constraintReferences(c),
      drives: !c.enabled
        ? []
        : outputs(c)
            .slice(count ? 2 * count - 1 : 0)
            .map(([targetId, channels]) => ({ targetId, channels })),
      ...(count && {
        route: {
          group: c.targetId,
          spans: count,
          joints: count - 1,
          channels: ['position', 'rotation', 'scale'],
        },
      }),
      reading: readings.get(id),
    }
  })
  const problems = rows.flatMap((r) => {
    const state = r.type === 'constraint' && readings.get(r.id)
    return state && state.status !== 'ok' ? [{ id: state.id, status: state.status }] : []
  })
  return {
    time,
    explode,
    units: 'mm, XYZ degrees. Socket matrices are column-major in world space.',
    constraints: constraintCount,
    attachments: rows.length - constraintCount,
    issues: problems.slice(0, 24),
    issueCount: problems.length,
    items,
    total: rows.length,
    nextOffset: offset + items.length < rows.length ? offset + items.length : null,
  }
}

/** One line for each constraint that does not reach its target at one or more
 * of these times, with its largest miss. */
export function linkageFaults(
  doc: SceneDocument,
  times: number[],
  explode?: number,
  within?: (nodeId: string) => boolean,
) {
  type Fault = {
    id: string
    kind: string
    targetId: string
    status: string
    /** Distance to the target in mm. */
    miss?: number
    time: number
    from: number
    to: number
    positions: number
    message: string
  }
  const faults = new Map<string, Fault>()
  if (!doc.constraints?.some((c) => c.enabled)) return []
  const byId = new Map(doc.constraints.map((c) => [c.id, c]))
  for (const time of new Set(times))
    for (const r of evaluate(doc, time, explode).mechanics ?? []) {
      if (r.status === 'ok') continue
      if (within && !constraintReferences(byId.get(r.id)!).nodes.some(within)) continue
      const miss = r.residual === undefined ? undefined : +r.residual.toFixed(4)
      const old = faults.get(r.id)
      const worst = !old || (miss ?? 0) > (old.miss ?? 0) || (r.status === 'error' && old.status !== 'error')
      faults.set(r.id, {
        ...(worst
          ? {
              id: r.id,
              kind: r.kind,
              targetId: r.targetId,
              status: r.status,
              ...(miss === undefined ? {} : { miss }),
              time,
              message: r.messages.join(' ').slice(0, 300),
            }
          : old),
        from: Math.min(old?.from ?? time, time),
        to: Math.max(old?.to ?? time, time),
        positions: (old?.positions ?? 0) + 1,
      } as Fault)
    }
  return [...faults.values()].sort((a, b) => (b.miss ?? 0) - (a.miss ?? 0))
}

function create(id: string, fields: Partial<NodeInput> = {}): Command {
  return { op: 'create', node: { id, name: id, ...fields } }
}

/** A complete, intentionally small tool example. Exercise all four
 * operations and include visible geometry for each moving mechanism. */
export function mechanicsGuide() {
  const beam = { kind: 'box', width: 58, depth: 7, height: 8 } as const
  const commands: Command[] = [
    create('upper'),
    create('upperBar', { parentId: 'upper', position: [30, 0, 0], geometry: beam }),
    create('arm', { parentId: 'upper', position: [60, 0, 0] }),
    create('forearm', { parentId: 'arm', position: [30, 0, 0], geometry: beam }),
    create('tip', {
      parentId: 'arm',
      position: [60, 0, 0],
      geometry: { kind: 'box', width: 12, depth: 10, height: 6 },
    }),
    create('goal', { position: [80, 0, 34] }),
    {
      op: 'motion',
      motion: {
        kind: 'keys',
        id: 'move',
        targetId: 'goal',
        property: 'position',
        axis: 'z',
        keys: [
          { time: 0, value: 34, interpolation: 'smooth' },
          { time: 2, value: 64 },
        ],
      },
    },
    {
      op: 'attachment',
      attachment: { id: 'pin', targetId: 'upper', position: [42, -10, 0], role: 'clevis' },
    },
    {
      op: 'constraint',
      constraint: {
        kind: 'ik2bone',
        id: 'reach',
        targetId: 'upper',
        jointId: 'arm',
        endId: 'tip',
        goal: { nodeId: 'goal' },
        pole: [0, 0, 120],
        flex: [12, 150],
      },
    },
    {
      op: 'constraint',
      constraint: { kind: 'aim', id: 'level', targetId: 'tip', aimAt: { nodeId: 'goal', point: [50, 0, 0] } },
    },
    create('body'),
    create('rod'),
    create('sleeve', {
      parentId: 'body',
      position: [17, 0, 0],
      rotation: [0, 90, 0],
      geometry: { kind: 'pipe', outerRadius: 4, innerRadius: 2.5, height: 34 },
    }),
    create('plunger', {
      parentId: 'rod',
      position: [-16, 0, 0],
      rotation: [0, 90, 0],
      geometry: { kind: 'cylinder', radius: 2, height: 32 },
    }),
    {
      op: 'constraint',
      constraint: {
        kind: 'tether',
        id: 'actuator',
        targetId: 'body',
        rodId: 'rod',
        from: [30, -10, -18],
        to: { attachmentId: 'pin' },
        minimum: 36,
        maximum: 64,
      },
    },
    create('line'),
    create('wheel', {
      position: [92, -15, 92],
      rotation: [90, 0, 0],
      geometry: { kind: 'cylinder', radius: 11, height: 6 },
    }),
    create('drum', {
      position: [116, -15, 18],
      rotation: [90, 0, 0],
      geometry: { kind: 'cylinder', radius: 11, height: 9 },
    }),
    { op: 'material', id: 'rubber', material: { color: '#283240', metalness: 0.1, roughness: 0.7 } },
    {
      op: 'constraint',
      constraint: {
        kind: 'cable',
        id: 'hoist',
        targetId: 'line',
        materialId: 'rubber',
        radius: 1,
        segments: 24,
        from: { nodeId: 'tip', point: [0, -15, 0] },
        to: [104, -15, 18],
        via: [
          {
            center: [92, -15, 92],
            axis: [0, -1, 0],
            wrap: 'cw',
            radius: 12,
            shaft: { targetId: 'wheel', axis: 'z', referenceLength: 58, referenceAngle: 180 },
          },
        ],
        winch: { targetId: 'drum', axis: 'z', referenceLength: 132 + Math.PI * 12, radius: 12 },
      },
    },
  ]
  return {
    use: 'Apply commands together in a fresh scene with scene_apply using the latest projectId and revision. Inspect scene_inspect detail mechanics at time 0 and 2. Expect 30 mm of cable take-up and 143.24° of drum travel. Edit a full attachment or constraint by reusing its ID.',
    inspect:
      'Use ids to scope the results to involved parts. Page with nextOffset as offset, up to 12 rows. A reading gives solved world lengths, residuals, messages and contact points. Drive ownership is per local channel. Position keys on a goal may drive IK, which may drive attachments and then a winch. Disable competing tracks or constraints first.',
    anchors:
      'Choose [x,y,z] for a world point, {local:[x,y,z]} for the parent of the driven part (route group for cable), {nodeId,point?} for a point local to a moving node or {attachmentId} for a named socket. An attachment has id, targetId, optional name, role, position, rotation and axis in its rotated frame.',
    aim: 'Set targetId and aimAt. Optional forward (+X), localUp (+Z), up (+Z), upFrame (world, parent or target), offset (XYZ degrees), maxAngle (0–180), blend (0–1). Use $camera for a world-Z-up camera, omit axis controls. Active shots override the camera.',
    ik2bone:
      'Use a direct targetId → jointId → endId chain at separated pivots. Provide goal, optional pole point, bend (1 or -1), flex [min,max] in degrees from straight, maxSwing and stretch (1–4, default 1). Read reachable and residual. Use uniform fixed scale on both bones.',
    tether:
      'Set from, to and a targetId aligned along forward (+X). Add rodId at the opposite pin with geometry extending backward along rodForward (defaults to forward). minimum and maximum clamp travel in world mm. restLength sets zero stroke or fixes the length of a brace without a rod. No housing scale changes.',
    cable:
      'Use a separate, uniformly scaled group for targetId. Provide from, to and optional via of up to 16 ordered points or pulleys. Set radius, materialId, minBend, segments (4–64 per curve). sag is a midspan drop. slack is extra length. smooth:true runs a variable-length hose through all point guides, with continuous tangents and sampled bend guidance. Choose only one, without pulleys. Generated closed links and joints are owned by the cable. Maximum 192 links.',
    reeving:
      'A pulley needs center, radius, wrap (cw or ccw viewed from positive axis). Supply axis in the center frame or use the socket axis. Support covers taut coplanar runs over disjoint circles with parallel or antiparallel axes. Add a plain guide between planes. Keep the center independent of the spinning shaft and the cable endpoint independent of the drum.',
    rotation:
      'An optional pulley shaft takes targetId, axis (x/y/z), referenceLength at entry, referenceAngle and phase. Center the unwrapping interval ±180° on the working arc using contacts[].bearing and feed. winch takes targetId, axis, radius, referenceLength, direction (±1) and phase. Positive take-up is referenceLength minus full path including arcs. Route lengths are authored locally, inspected in world mm.',
    removal:
      'Use op removeConstraint or removeAttachment with id. Remove consumers and their references together. Use enabled:false on a constraint to keep its definition without driving the pose.',
    commands,
  }
}
