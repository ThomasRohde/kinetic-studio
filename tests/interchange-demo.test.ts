import { readFile, writeFile } from 'node:fs/promises'
import { afterEach, expect, it, vi } from 'vitest'
import { exportGame, gamePreflight } from '../src/interchange'
import { readArchive } from '../runtime/archive'
import { indexAsset, readGlb, disposeGlb, socketWorld } from '../runtime/kinetic'
import { bindMotion, readMotion, Player } from '../runtime/motion'
import { makeAssembly, signal } from './interchange-fixture'
import { benchPress } from './runtime-machine'

afterEach(() => vi.unstubAllGlobals())

it('generates the original runtime example through Studio export', async () => {
  const doc = benchPress()
  const model = await makeAssembly(doc)
  try {
    const context = { time: 0, signal }
    const pre = gamePreflight(doc, model, {
      profile: 'bundle',
      clipName: 'Press cycle',
      aspect: 16 / 9,
      fps: 24,
      collision: 'box',
      preserveIds: ['drive'],
    })
    expect(pre.feasible).toBe(true)
    const bundle = await exportGame(doc, model, { profile: 'bundle', clipName: 'Press cycle' }, context)
    const clip = await exportGame(
      benchPress(true),
      model,
      { profile: 'clip', clipName: 'Tool change' },
      context,
    )
    expect(clip.report.fingerprint).toBe(bundle.report.fingerprint)
    const [full, medium, distant, collision] = bundle.report.levels
    expect(full).toMatchObject({ solids: 118, draws: 21, materials: 8, triangles: 17512 })
    expect(medium.triangles).toBeLessThan(full.triangles)
    expect(distant.triangles).toBeLessThan(medium.triangles)
    expect(collision.shapes).toBe(33)
    if (process.env.KINETIC_DEMO_WRITE !== '1') {
      const checkedIn = JSON.parse(await readFile('runtime/service.kinetic.clip.json', 'utf8'))
      expect(checkedIn.fingerprint, 'Regenerate the demo as described in docs/runtime.md').toBe(
        clip.report.fingerprint,
      )
      return
    }
    await writeFile('runtime/marlow.zip', new Uint8Array(await bundle.blob.arrayBuffer()))
    await writeFile('runtime/service.kinetic.clip.json', new Uint8Array(await clip.blob.arrayBuffer()))
    console.log(bundle.report.levels)
  } finally {
    model.dispose()
  }
}, 30000)

it('detects changes to a stored ZIP entry and keeps the model self-contained', async () => {
  const contents = Uint8Array.from(await readFile('runtime/marlow.zip'))
  const files = await readArchive(new Blob([contents]))
  contents[200] ^= 1
  await expect(readArchive(new Blob([contents]))).rejects.toThrow('intact Studio runtime bundle')
  const full = files.get('full.glb')!
  const header = new DataView(await full.slice(0, 20).arrayBuffer())
  const json = JSON.parse(await full.slice(20, 20 + header.getUint32(12, true)).text())
  expect(json.buffers[0].uri).toBeUndefined()
  expect(json.scenes[0].extras.kinetic.source).toMatchObject({ id: 'marlow-06', revision: 1 })
})

it('loads the shipped example, swaps a named take and resolves all sockets without Studio', async () => {
  const files = await readArchive(new Blob([Uint8Array.from(await readFile('runtime/marlow.zip'))]))
  const service = await readMotion(
    new Blob([Uint8Array.from(await readFile('runtime/service.kinetic.clip.json'))]),
  )
  for (const name of ['full.glb', 'medium.glb', 'distant.glb', 'collision.glb'] as const) {
    const rig = indexAsset(await readGlb(files.get(name)!))
    const player = new Player(rig)
    expect(player.current?.clip.name).toBe('Press cycle')
    player.use(bindMotion(rig, service))
    expect(player.current?.clip.name).toBe('Tool change')
    player.seek(0)
    const low = socketWorld(rig, 'tool-face').position.y
    player.seek(4)
    expect(socketWorld(rig, 'tool-face').position.y - low).toBeGreaterThan(0.095)
    expect(rig.model.sockets).toHaveLength(4)
    for (const socket of rig.model.sockets) expect(socketWorld(rig, socket.id).axis.length()).toBeCloseTo(1)
    player.dispose()
    disposeGlb(rig.asset)
  }
})
