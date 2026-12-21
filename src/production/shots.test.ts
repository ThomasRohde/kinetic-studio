import { describe, expect, it } from 'vitest'
import {
  applyCommands,
  cameraAt,
  createDocument,
  evaluate,
  MAX_TIME,
  parseDocument,
  SceneStore,
  serializeDocument,
  type Camera,
  type CameraShot,
} from '../core'
import {
  canSplit,
  checkShots,
  dollyCamera,
  dragCamera,
  nextShotWindow,
  shotAt,
  shotPose,
  splitShot,
  swapShots,
  trimLimits,
  trimShot,
} from './shots'

const front: Camera = { projection: 'perspective', position: [0, -100, 0], target: [0, 0, 0], fov: 36 }
const left: Camera = { ...front, position: [-100, 0, 0], fov: 60 }
function take(id: string, start: number, end: number): CameraShot {
  return { id, name: id, start, end, from: front, transition: 'cut' }
}
function sequence(...shots: CameraShot[]) {
  return applyCommands(createDocument(), [
    {
      op: 'motion',
      motion: {
        kind: 'keys',
        id: 'pan',
        targetId: '$camera',
        property: 'cameraPosition',
        keys: [
          { time: 0, value: [0, -80, 50] },
          { time: 12, value: [120, -80, 50] },
        ],
      },
    },
    ...shots.map((shot) => ({ op: 'shot' as const, shot })),
  ])
}

describe('camera sequence', () => {
  it('uses the existing camera track for every gap and assigns exact boundaries to the incoming shot', () => {
    const first = { ...take('A', 1, 5), to: left, transition: 'linear' as const }
    const doc = sequence(first, take('B', 5, 9), { ...take('C', 10, 12), from: left })
    expect(cameraAt(doc, 0).position).toEqual([0, -80, 50])
    expect(cameraAt(doc, 1)).toEqual(front)
    expect(cameraAt(doc, 3)).toEqual({ ...front, position: [-50, -50, 0], fov: 48 })
    expect(shotPose(first, 5)).toEqual(left)
    expect(cameraAt(doc, 5)).toEqual(front)
    expect(shotAt(doc, 9)).toBeUndefined()
    expect(cameraAt(doc, 9).position).toEqual([90, -80, 50])
    expect(cameraAt(doc, 12)).toEqual(left)
    for (const time of [12, 1, 3, 9, 3.8, 5]) expect(evaluate(doc, time).camera).toEqual(cameraAt(doc, time))
    const after = applyCommands(
      doc,
      doc.shots!.map(({ id }) => ({ op: 'removeShot', id })),
    )
    expect(after.motions).toEqual(doc.motions)
    expect(cameraAt(after, 3).position).toEqual([30, -80, 50])
  })
  it('clamps the lens endpoint and interpolates position, target and FOV with ease', () => {
    const moving: CameraShot = {
      ...take('A', 2, 6),
      to: { ...left, target: [0, 0, 16] },
      transition: 'smooth',
    }
    expect(shotPose(moving, 0)).toEqual(front)
    expect(shotPose(moving, 3)).toEqual({
      ...front,
      position: [-15.625, -84.375, 0],
      target: [0, 0, 2.5],
      fov: 39.75,
    })
    expect(shotPose(moving, 9)).toEqual(moving.to)
    expect(shotPose({ ...moving, transition: 'cut' }, 4)).toEqual(front)
    expect(shotPose({ ...moving, to: undefined }, 4)).toEqual(front)
  })
  it('rejects invalid intervals, mismatched projections, duplicate IDs and a camera crossing its target', () => {
    expect(() => sequence(take('A', 1, 1.001))).not.toThrow()
    expect(() => sequence(take('A', 1, 1.00099))).toThrow(/positive interval/)
    expect(() => sequence(take('A', 0, 13))).toThrow(/timeline/)
    expect(() => sequence(take('A', 1, 5), take('B', 4, 8))).toThrow(/overlap/)
    const doc = sequence(take('A', 1, 4))
    expect(() => checkShots({ ...doc, shots: [take('A', 0, 1), take('A', 1, 2)] })).toThrow(/unique/)
    expect(() => sequence({ ...take('A', 2, 3), to: { ...front, projection: 'orthographic' } })).toThrow(
      /projection|orthographic/,
    )
    expect(() =>
      sequence({ ...take('A', 1, 6), to: { ...front, position: [0, 200, 0] }, transition: 'smooth' }),
    ).toThrow(/passes through/)
    expect(() =>
      checkShots({
        ...doc,
        bookmarks: [{ id: 'one', name: 'One', camera: { ...front, position: [0, 0, 0] } }],
      }),
    ).toThrow(/zero-length/)
  })
  it('persists and removes bookmarks without changing authored motion', () => {
    const doc = sequence(take('A', 0, 3))
    const bookmarked = applyCommands(doc, [
      { op: 'bookmark', bookmark: { id: 'b', name: 'Wide', camera: left } },
    ])
    const restored = parseDocument(JSON.parse(serializeDocument(bookmarked)))
    expect(restored.bookmarks).toEqual(bookmarked.bookmarks)
    expect(restored.shots).toEqual(doc.shots)
    const result = applyCommands(restored, [{ op: 'removeBookmark', id: 'b' }])
    expect(result.bookmarks ?? []).toEqual([])
    expect(result.motions).toEqual(doc.motions)
  })
})

describe('non-ripple editing', () => {
  it('fills only available gaps and makes any extension explicit', () => {
    const d = sequence(take('A', 1, 4), take('B', 6, 11))
    expect(nextShotWindow(d, 0)).toEqual({ start: 0, end: 1, extend: false })
    expect(nextShotWindow(d, 2)).toEqual({ start: 4, end: 6, extend: false })
    expect(nextShotWindow(d, 4, 3)).toEqual({ start: 11, end: 14, extend: true })
    expect(nextShotWindow(d, 6)).toEqual({ start: 11, end: 12, extend: false })
    expect(
      nextShotWindow({ ...d, timeline: { ...d.timeline, duration: MAX_TIME } }, MAX_TIME, 1),
    ).toBeUndefined()
  })
  it('clamps both trims to adjacent cuts, supports fine timing and leaves other shots unchanged', () => {
    const d = sequence(take('A', 0, 1.05), take('B', 2, 5), take('C', 6, 9))
    expect(trimLimits(d, 1, 'start')).toEqual({ min: 1.05, max: 4.999 })
    expect(trimShot(d, 1, 'start', 0).start).toBe(1.05)
    expect(trimShot(d, 1, 'end', 8).end).toBe(6)
    expect(trimShot(d, 1, 'end', 2).end).toBeCloseTo(2.001)
    expect(trimShot(d, 1, 'start', 1.224).start).toBe(37 / 30)
    expect(trimShot(d, 1, 'start', 1.224, true).start).toBe(1.224)
    expect(d.shots?.map(({ start, end }) => [start, end])).toEqual([
      [0, 1.05],
      [2, 5],
      [6, 9],
    ])
  })
  it('splits a hold, a smooth move and a linear move without any discontinuity', () => {
    for (const transition of ['cut', 'smooth', 'linear'] as const) {
      const shot = { ...take('A', 0, 6), transition, to: transition === 'cut' ? undefined : left }
      expect(canSplit(shot, 0.00099)).toBe(false)
      expect(canSplit(shot, 5.999)).toBe(true)
      expect(() => splitShot(shot, 6, 'B')).toThrow(/inside/)
      const [a, b] = splitShot(shot, 2, 'B')
      expect(shotPose(a, 2)).toEqual(shotPose(shot, 2))
      expect(shotPose(b, 2)).toEqual(shotPose(shot, 2))
      expect(b.id).toBe('B')
      if (transition === 'linear') {
        for (const t of [0, 0.5, 1.6, 2, 2.1, 4, 5.9, 6]) {
          const pose = shotPose(t < 2 ? a : b, t)
          expect(pose.fov).toBeCloseTo(shotPose(shot, t).fov, 10)
          expect(pose.position[0]).toBeCloseTo(shotPose(shot, t).position[0], 10)
        }
      }
    }
  })
  it('swaps neighboring takes atomically, retaining gaps, scene motion and a single undo step', async () => {
    const doc = sequence(take('A', 1, 2), take('B', 3, 6))
    const store = new SceneStore(doc)
    const pair = swapShots(doc.shots!, 0)
    expect(pair).toEqual([take('B', 1, 4), take('A', 5, 6)])
    const after = await store.apply(
      pair.map((shot) => ({ op: 'shot', shot })),
      { label: 'Reorder' },
    )
    expect(after.shots).toEqual(pair)
    expect(store.history).toHaveLength(1)
    expect((await store.undo()).shots).toEqual(doc.shots)
    expect((await store.redo()).motions).toEqual(doc.motions)
    expect(() => swapShots(pair, 1)).toThrow(/adjacent/)
    const touching = swapShots([take('A', 0.02, 1.05), take('B', 1.05, 1.113)], 0)
    expect(touching[0].end).toBe(touching[1].start)
  })
})

describe('lens gestures', () => {
  it('orbits a Z-up camera at fixed distance, pans both eye and aim, and dollies on axis', () => {
    const orbit = dragCamera(front, 'orbit', 0.5, 0)
    expect(orbit.position[0]).toBeCloseTo(-100)
    expect(orbit.position[1]).toBeCloseTo(0)
    const pan = dragCamera({ ...front, fov: 90 }, 'pan', 0.2, 0.3)
    expect(pan.position[0]).toBeCloseTo(-40)
    expect(pan.target[2]).toBeCloseTo(60)
    expect(pan.position[1] - pan.target[1]).toEqual(-100)
    expect(dollyCamera(left, 0.5)).toEqual({ ...left, position: [-50, 0, 0] })
    for (const z of [-100, 100]) {
      const top: Camera = { ...front, position: [0, 0, z] }
      expect(dragCamera(top, 'pan', 1, 0).position.every(Number.isFinite)).toBe(true)
      expect(Math.hypot(...dragCamera(top, 'orbit', 1, 0.25).position)).toBeCloseTo(100)
    }
  })
})
