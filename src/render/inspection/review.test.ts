import { it, expect } from 'vitest'
import { createDocument, applyCommands } from '../../core'
import { studySchema } from '../../spatial/query'
import type { Measurement } from '../../spatial/study'
import { requestFor, defaults, matches, review, freeze, views } from './review'
import { captureSchema, planShots } from '../shots'
const doc = applyCommands(createDocument(), [
  { op: 'create', node: { id: 'g', name: 'Group' } },
  {
    op: 'create',
    node: {
      id: 'a',
      name: 'Slider',
      parentId: 'g',
      geometry: { kind: 'box', width: 10, depth: 10, height: 10 },
    },
  },
  { op: 'create', node: { id: 'b', name: 'Stop', sourceId: 'a', parentId: 'g', position: [14, 1, 6] } },
  { op: 'select', ids: ['a'] },
])
const live = { camera: doc.camera, following: false, aspect: 1.55 }
const diagnostics = () => ({
  min: [-5, -5, -5] as [number, number, number],
  max: [5, 5, 5] as [number, number, number],
})
const job = {
  options: studySchema.parse({
    cases: {
      review: {
        ground: { ids: ['g'], height: 1.1, tolerance: 2 },
        interference: { mode: 'mesh', movingOnly: true, clearance: 3, exclude: [['g', 'b']] },
      },
    },
  }),
  explode: 0,
}
const row: Measurement = {
  case: 'review',
  sample: 2,
  type: 'search',
  time: 4.5,
  checkId: 'review/2/search/ab',
  a: 'a',
  b: 'b',
  gap: 2,
  state: 'close',
  severity: 'warning',
  method: 'mesh',
}

it('pins the two witnesses of a search, at the same time and explode override, without filters', () => {
  const r = review(job, row)
  expect(studySchema.parse(r.repeat).cases.review).toEqual({
    interference: { mode: 'mesh', clearance: 3, tolerance: 0.001, pairs: [['a', 'b']] },
    time: 4.5,
    limit: 1,
  })
  const d = defaults(doc, 0, r)
  const request = requestFor(doc, d, live, 1, r)
  expect(request).toMatchObject({
    times: [4.5],
    explode: 0,
    inspection: { ids: ['a'], peers: ['b'], scope: 'nodes', mode: 'clearance' },
  })
  expect(matches(r, review({ options: r.repeat, explode: 0 }, { ...row, type: 'pair', gap: 3.1 }))).toBe(true)
  expect(matches(r, review(job, { ...row, time: 5 }))).toBe(false)
  expect(matches(r, review({ ...job, explode: undefined }, row))).toBe(false)
  expect(
    requestFor(doc, { ...d, mode: 'highlight', target: 'parents' }, live, 0, r).inspection,
  ).toMatchObject({ ids: ['g'], scope: 'subtrees' })
})

it('copies a signed ground plane, using the literal lowest solid for remeasurement', () => {
  const r = review(job, { ...row, type: 'ground', b: undefined, targets: ['g'] })
  expect(studySchema.parse(r.repeat).cases.review.ground).toEqual({
    ids: ['a'],
    normal: [0, 0, 1],
    height: 1.1,
    tolerance: 2,
  })
  expect(requestFor(doc, defaults(doc, 0, r), live, undefined, r).inspection).toMatchObject({
    datum: { normal: [0, 0, 1], offsetMm: 1.1 },
  })
})

it('validates every panel layout and freezes the exact lenses without refitting around edits', () => {
  for (const angle of views)
    for (const observe of [true, false]) {
      const d = { ...defaults(doc, doc.timeline.duration), angle, observe }
      const args = captureSchema.parse(requestFor(doc, d, live, undefined))
      const plan = planShots(doc, args, live, { time: 1 }, diagnostics)
      const pinned = captureSchema.parse(freeze(args, plan))
      const changed = applyCommands(doc, [{ op: 'update', id: 'a', patch: { position: [25, 0, 0] } }])
      const after = planShots(changed, pinned, live, { time: 2, explode: 0.9 }, diagnostics)
      expect(after.cells.map((c) => c.camera)).toEqual(plan.cells.map((c) => c.camera))
      expect(after.cells[0].targetBounds).not.toEqual(plan.cells[0].targetBounds)
      expect(after.stage).toEqual(plan.stage)
      expect(after.explode).toBeNull()
    }
})
