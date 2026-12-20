import { Group } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { applyCommands, createDocument, evaluate, SceneStore } from './core'
import { gateFixture } from './physics/gate.fixture'
import { runSimulation } from './physics/client'
import { Simulation } from './simulation'
import { Editing } from './render/editing'
import type { Viewport } from './render/viewport'

const manipulator = vi.hoisted(() => ({ listeners: new Map<string, () => void>() }))
vi.mock('three/addons/controls/TransformControls.js', () => ({
  TransformControls: class {
    object = new Group()
    constructor() {
      Object.assign(manipulator, { object: this.object })
    }
    setSize() {}
    addEventListener(name: string, listener: () => void) {
      manipulator.listeners.set(name, listener)
    }
    getHelper() {
      return new Group()
    }
    dispose() {
      manipulator.listeners.clear()
    }
  },
}))

const doc = applyCommands(createDocument(), [...gateFixture(), { op: 'select', ids: ['ball'] }])
const result = await runSimulation(doc)
function fixture(store = new SceneStore(doc)) {
  let state = { time: 3, playing: false, speed: 1 }
  const view = {
    store,
    control(change: Partial<typeof state>) {
      state = { ...state, ...change }
    },
    rig: { controls: {} },
    canvas: new EventTarget(),
    invalidate() {},
    scene: new Group(),
    timeline: () => state,
    showColliders: false,
  }
  const sim = new Simulation(
    store,
    view,
    () => undefined,
    () => {},
  )
  sim.result = result
  sim.previewId = 'preview'
  return { store, sim, view: Object.assign(view, { sample: sim.scene }) }
}

describe('physics preview lifecycle', () => {
  it('dragging a preview applies only the intentional delta to the authored start', () => {
    const { store, sim, view } = fixture()
    const edit = new Editing(view as unknown as Viewport)
    const { object } = manipulator as typeof manipulator & { object: Group }
    edit.tool = 'translate'
    const displayed = evaluate(view.sample(), 3).transforms.get('ball')!.position
    expect(displayed[0]).toBeGreaterThan(136)
    object.position.fromArray(displayed)
    manipulator.listeners.get('mouseDown')!()
    object.position.y += 1
    manipulator.listeners.get('mouseUp')!()
    expect(store.getSnapshot().nodes.find((n) => n.id === 'ball')!.position).toEqual([-130, 1, 78])
    expect(sim.inspect().state).toBe('initial')
    edit.dispose()
    sim.dispose()
  })
  it('reset cancels the staged bake before it reaches history, autosave or the viewport', async () => {
    let release!: () => void
    const store = new SceneStore(
      doc,
      () =>
        new Promise<void>((r) => {
          release = r
        }),
    )
    const { sim } = fixture(store)
    const pending = sim.control({ action: 'bake', previewId: 'preview' })
    await expect(sim.control({ action: 'run' })).rejects.toMatchObject({ code: 'conflict' })
    expect((await sim.control({ action: 'reset' })).state).toBe('initial')
    release()
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' })
    expect(sim.inspect().state).toBe('initial')
    expect(store.canUndo).toBe(false)
    expect(store.getSnapshot()).toEqual(doc)
    sim.dispose()
  })
  it('rejects a late run after a project switch and clears overlays and preview data', async () => {
    const { sim, store } = fixture()
    let release!: () => void
    const hold = new Promise<void>((r) => {
      release = r
    })
    const run = vi.spyOn(sim.client, 'run').mockImplementation(async () => {
      await hold
      return result
    })
    await sim.control({ action: 'overlay', visible: true })
    const work = sim.control({ action: 'run' })
    await store.replace(createDocument('Next', 'second'))
    expect(run.mock.calls[0][1]?.signal?.aborted).toBe(true)
    release()
    await expect(work).rejects.toMatchObject({ code: 'cancelled' })
    expect(sim.inspect()).toMatchObject({ visible: false, state: 'initial', steps: 0, states: { total: 0 } })
    sim.dispose()
  })
  it('retains the accepted bake through a finish edit, invalidates a moved stop and restores on undo', async () => {
    const { sim, store } = fixture()
    await sim.control({ action: 'bake', previewId: 'preview' })
    expect(sim.inspect()).toMatchObject({ state: 'baked', contactCount: result.contactCount })
    const paint = await store.apply([{ op: 'finish', ids: ['ball'], material: { color: '#585ee0' } }])
    expect(paint.physics?.bake).toEqual(result.bake)
    const changed = await store.apply([{ op: 'update', id: 'stop', patch: { position: [131, 0, 45] } }])
    expect(changed.physics?.bake).toBeUndefined()
    expect(sim.inspect().state).toBe('initial')
    expect((await store.undo()).physics?.bake).toEqual(result.bake)
    sim.dispose()
  })
})
