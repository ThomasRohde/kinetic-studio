import * as T from 'three'
import { afterEach, beforeEach, it, expect, vi } from 'vitest'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { applyCommands, createDocument, type SceneDocument } from '../core'
import type { Snapshot } from '../render/snapshot'
import { imageGlobals } from '../living/people/imageGlobals.test-support'
import { sampleRig } from '../living/sampling'
import { ActorControls } from '../../runtime/actors'
import { Player, bindMotion, readMotion } from '../../runtime/motion'
import { disposeGlb, indexAsset, partBounds, trackBounds } from '../../runtime/kinetic'
import { settings } from './plan'
import { runExport } from './run'
import type { GameOptions } from './schema'

class Reader {
  result?: ArrayBuffer
  onloadend?: () => void
  async readAsArrayBuffer(blob: Blob) {
    this.result = await blob.arrayBuffer()
    this.onloadend?.()
  }
}
beforeEach(() => {
  imageGlobals()
  vi.stubGlobal('FileReader', Reader)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

function stage(doc: SceneDocument, options: GameOptions = {}) {
  const source: Snapshot = {
    geometries: [],
    textures: [],
    surfaces: [],
    meshes: [],
    triangles: 0,
    living: doc.nodes.flatMap((n) => (n.living ? [{ id: n.id, recipe: n.living }] : [])),
  }
  return runExport(
    { doc, time: 0, source, options: settings(doc, { fps: 60, ...options }) },
    new AbortController().signal,
  )
}
async function load(file: Blob) {
  return indexAsset(await new GLTFLoader().parseAsync(await file.arrayBuffer(), ''))
}
it('pins source steps between neighbouring float keys even in reverse or at an off-grid subclip edge', () => {
  const edge = 7.1081
  const grid = sampleRig(7, 1, 24, [{ times: [edge, edge + 0.002], steps: [edge, edge + 0.002] }])
  const i = grid.seek.indexOf(edge)
  expect(i).toBeGreaterThan(0)
  expect(grid.seek[i - 1]).toBeLessThan(edge)
  const k = grid.seek.lastIndexOf(edge)
  expect(grid.seek[k + 1]).toBeGreaterThan(edge)
  expect(grid.times[k + 1] - grid.times[i - 1]).toBeLessThan(0.000001)
  expect(grid.times.every((v, n) => n === 0 || grid.times[n - 1] < v)).toBe(true)
  expect(grid.times[0]).toBe(0)
  expect(grid.times.at(-1)).toBe(1)
  expect(() => sampleRig(0, 200, 240, [])).toThrow('36,001')
})

it('moves a load using actual GLB drive nodes, preserving taut cable length, drum and baked pose', async () => {
  const doc = applyCommands(createDocument(), [
    {
      op: 'create',
      node: {
        id: 'hoist',
        name: 'Hoist',
        living: { kind: 'mechanism', options: { kind: 'hoist', cloth: 'off' } },
      },
    },
    { op: 'timeline', patch: { duration: 42, loop: false } },
  ])
  const { blob } = await stage(doc, { start: 20, end: 21.25 })
  const rig = await load(blob)
  const player = new Player(rig)
  const controls = new ActorControls(rig)
  const { nodes } = controls.drives[0]
  player.seek(0.75)
  const height = nodes.get('load')!.position.z
  expect(player.current?.timing.sourceStart).toBe(20)
  expect(player.current?.timing.duration).toBe(1.25)
  expect(player.current?.timing.events).toContainEqual([1, 'hoist', 'traverse'])
  controls.drive(0, 0.15, 1)
  expect(nodes.get('load')!.position.z).toBeCloseTo(886, 4)
  expect(nodes.get('load')!.position.y).toBe(-1050)
  expect(nodes.get('hook')!.position.z + nodes.get('cable')!.scale.z).toBe(2490)
  expect(nodes.get('hub')!.rotation.y * 94 + 478).toBeCloseTo(nodes.get('cable')!.scale.z)
  controls.restore()
  expect(nodes.get('load')!.position.z).toEqual(height)
  controls.dispose()
  player.dispose()
  disposeGlb(rig.asset)
}, 25000)

it('loads a portable skeletal and facial take, binds against topology, moves and equips the subject, and crossfades', async () => {
  const person = applyCommands(createDocument(), [
    {
      op: 'create',
      node: {
        id: 'worker',
        name: 'Lin',
        living: { kind: 'person', options: { action: 'idle', cloth: 'off' } },
      },
    },
    { op: 'timeline', patch: { duration: 2, loop: false } },
  ])
  const walk = applyCommands(person, [
    {
      op: 'update',
      id: 'worker',
      patch: {
        living: {
          kind: 'person',
          options: {
            action: 'walk',
            cloth: 'off',
            expression: 0.86,
            cues: [
              { time: 0.3, mouth: 0.1, blink: 0 },
              { time: 1, mouth: 0.75, blink: 1 },
              { time: 1.55, mouth: 0.2, blink: 0 },
            ],
          },
        },
      },
    },
  ])
  const rig = await load((await stage(person, { profile: 'articulated' })).blob)
  const player = new Player(rig)
  const controls = new ActorControls(rig)
  const options = { profile: 'clip' as const, clipName: 'Approach', start: 0.3, end: 1.55 }
  const out = await stage(walk, options)
  expect(out.ext).toBe('kinetic.clip.json')
  const file = await readMotion(out.blob)
  expect(file.version).toBe(2)
  expect(file.kineticLiving).toMatchObject({ version: 1, climate: walk.climate })
  expect(file.deformation?.curves.some((c) => c.property === 'morphTargetInfluences')).toBe(true)
  expect(file.timing.duration).toBeCloseTo(1.25)
  expect(file.timing.events?.length).toBeGreaterThan(0)
  const motion = bindMotion(rig, file)
  const bad = structuredClone(file)
  bad.deformation!.pose[0].key = 'missing'
  expect(() => bindMotion(rig, bad)).toThrow(/Missing pose control/)
  bad.deformation!.pose = file.deformation!.pose
  bad.deformation!.curves[0].values = 'bad'
  expect(() => bindMotion(rig, bad)).toThrow(/buffer/)
  const other = applyCommands(walk, [
    {
      op: 'update',
      id: 'worker',
      patch: { living: { kind: 'person', options: { action: 'walk', height: 1600, cloth: 'off' } } },
    },
  ])
  expect(() => bindMotion(rig, { ...file, fingerprint: 'different' })).toThrow('Different model')
  const incompatible = await readMotion((await stage(other, options)).blob)
  expect(() => bindMotion(rig, incompatible)).toThrow('Different model')
  player.seek(0.4)
  const hand = controls.hands[0].node
  const from = hand.getWorldPosition(new T.Vector3())
  player.blend(motion, 0.2)
  player.seek(0)
  expect(hand.getWorldPosition(new T.Vector3()).distanceTo(from)).toBeLessThan(1e-5)
  player.seek(0.7)
  const moved = hand.getWorldPosition(new T.Vector3())
  expect(from.distanceTo(moved)).toBeGreaterThan(0.15)
  controls.equip(0)
  expect(hand.children.some((c) => c.userData.owner === 'worker')).toBe(true)
  controls.move('worker', 250)
  controls.update(0.7)
  expect(hand.getWorldPosition(new T.Vector3()).x - moved.x).toBeCloseTo(0.25, 5)
  controls.restore()
  player.seek(0.7)
  const bounds = partBounds(rig)
  expect(bounds.getSize(new T.Vector3()).y).toBeLessThan(2.5)
  const frame = new T.Box3()
  trackBounds(rig, new Set(['worker']))(frame)
  expect(frame.expandByScalar(0.001).containsBox(bounds)).toBe(true)
  controls.dispose()
  player.dispose()
  disposeGlb(rig.asset)
}, 40000)
