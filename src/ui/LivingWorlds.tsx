import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import {
  HardHat,
  TreePine,
  Trees,
  PawPrint,
  Bird,
  Cog,
  Leaf,
  Box,
  Wind,
  Plus,
  Search,
  Play,
  Pause,
} from 'lucide-react'
import { useStudio } from './state'
import { Modal } from './controls'
import { uid, errorMessage } from '../studio'
import { type Command, type ModelAsset, type Vec3 } from '../core'
import { livingSchema, type LivingInput } from '../living/schema'
import { buildOccurrence, disposeOccurrence, type Occurrence } from '../living/runtime'
import { industrialWoodland, herdPopulation, herdLandscape } from '../living/nature/schema'
import { replacementCommands } from '../living/assets/replacement'
import type { ModelOptions } from '../living/assets/schema'
import type { ModelPlacement } from '../living/assets/placement'
import { operatorAt, restOf, servicePlatform, valveExercise } from '../living/exercise'
import { Weather } from './LivingFields'
import './living.css'

const Models = lazy(() => import('../living/assets/ModelBrowser').then((m) => ({ default: m.ModelBrowser })))
type Entry = { name: string; description: string; icon: typeof Box; recipe: LivingInput }
const library: Entry[] = [
  {
    name: 'Maintenance engineer',
    description: '1.78 m • fitted workwear and PPE',
    icon: HardHat,
    recipe: { kind: 'person', options: { tool: true } },
  },
  {
    name: 'Service platform',
    description: 'Stairs, handrail and geared valve',
    icon: Cog,
    recipe: servicePlatform,
  },
  {
    name: 'Field hoist',
    description: 'Overhead trolley and receiver',
    icon: Cog,
    recipe: { kind: 'mechanism', options: { kind: 'hoist' } },
  },
  {
    name: 'Silver birch',
    description: 'Light canopy • deciduous',
    icon: Leaf,
    recipe: { kind: 'tree', options: { species: 'birch' } },
  },
  {
    name: 'Scots pine',
    description: 'Evergreen • tapered crown',
    icon: TreePine,
    recipe: { kind: 'tree', options: { species: 'pine', height: 14800 } },
  },
  {
    name: 'English oak',
    description: 'Wide crown • autumn',
    icon: Trees,
    recipe: { kind: 'tree', options: { species: 'oak', season: 'autumn', diameter: 630 } },
  },
  {
    name: 'Field grass',
    description: 'Wind-driven ground cover',
    icon: Leaf,
    recipe: { kind: 'tree', options: { species: 'grass', height: 470, diameter: 12 } },
  },
  {
    name: 'Juniper',
    description: 'Low, dense undergrowth',
    icon: Leaf,
    recipe: { kind: 'tree', options: { species: 'shrub', height: 1150, diameter: 80 } },
  },
  {
    name: 'Glacial boulder',
    description: 'Weathered stone and moss',
    icon: Box,
    recipe: { kind: 'tree', options: { species: 'rock', height: 1200, diameter: 1750 } },
  },
  {
    name: 'Scandinavian woodland',
    description: 'Birch, pine, moss and clearings',
    icon: Trees,
    recipe: { kind: 'terrain', options: industrialWoodland },
  },
  {
    name: 'Autumn crossing',
    description: 'Rolling meadow • herd habitat',
    icon: Trees,
    recipe: { kind: 'terrain', options: herdLandscape },
  },
  {
    name: 'Red deer',
    description: 'Grazing • independent gait',
    icon: PawPrint,
    recipe: { kind: 'animal', options: { motion: 'graze' } },
  },
  {
    name: 'Elk',
    description: 'Walking • antlered adult',
    icon: PawPrint,
    recipe: { kind: 'animal', options: { species: 'elk', motion: 'walk', distance: 1800 } },
  },
  {
    name: 'Raven',
    description: 'Takeoff and flight',
    icon: Bird,
    recipe: { kind: 'animal', options: { species: 'raven', motion: 'fly' } },
  },
  {
    name: 'Migrating herd',
    description: '24 deer • 36 s journey',
    icon: PawPrint,
    recipe: { kind: 'herd', options: herdPopulation },
  },
]
function Turntable({ entry, exercise }: { entry: Entry; exercise: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [info, report] = useState(''),
    [paused, pause] = useState(false)
  const playing = useRef(true)
  playing.current = !paused
  useEffect(() => {
    const canvas = ref.current!,
      controller = new AbortController()
    let actor: Occurrence | undefined,
      platform: Occurrence | undefined,
      renderer: T.WebGLRenderer | undefined,
      controls: OrbitControls | undefined,
      id = 0
    report('Preparing preview…')
    async function run() {
      const recipe = livingSchema.parse(exercise ? operatorAt(entry.recipe, 'valve') : entry.recipe)
      if (exercise) {
        const made = await buildOccurrence(
          { id: 'valve', recipe: livingSchema.parse(servicePlatform) },
          controller.signal,
        )
        if (controller.signal.aborted) {
          disposeOccurrence(made)
          return
        }
        platform = made
      }
      const made = await buildOccurrence({ id: 'audition', recipe }, controller.signal)
      if (controller.signal.aborted) {
        disposeOccurrence(made)
        return
      }
      actor = made
      const scene = new T.Scene(),
        camera = new T.PerspectiveCamera(33, 1, 0.1, 3e6)
      camera.up.set(0, 0, 1)
      const gl = (renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true }))
      gl.setPixelRatio(Math.min(1.5, devicePixelRatio))
      gl.toneMapping = T.ACESFilmicToneMapping
      controls = new OrbitControls(camera, canvas)
      const box = new T.Box3().setFromObject(actor.frame)
      if (platform) {
        box.expandByObject(platform.frame)
        scene.add(platform.frame)
      }
      const target = box.getCenter(new T.Vector3()),
        radius = box.getBoundingSphere(new T.Sphere()).radius
      // The exercise starts on the deck. Include the standing position
      // as well as the approach pose when framing the lesson.
      if (exercise) target.set(0, -320, 1170)
      const key = new T.DirectionalLight(0xffefd9, 2.4),
        rim = new T.DirectionalLight(0xc8e6ff, 2)
      key.position.set(1, 2, 3)
      rim.position.set(-1, -1, 1)
      scene.add(new T.HemisphereLight(0xfffaff, 0x899aa5, 1.8), key, rim, actor.frame)
      const grid = new T.GridHelper(radius * 6, 48, 0x56766f, 0x38474b)
      grid.rotation.x = Math.PI / 2
      grid.position.copy(target)
      grid.position.z = box.min.z - 1
      scene.add(grid)
      camera.position
        .copy(target)
        .add(
          (exercise
            ? new T.Vector3(1, -0.43, 0.2)
            : new T.Vector3(0.58, 1, recipe.kind === 'terrain' ? 0.8 : 0.21)
          )
            .normalize()
            .multiplyScalar(exercise ? 5710 : radius * 3.55),
        )
      controls.target.copy(target)
      controls.update()
      report(
        (exercise ? '1.78 m operator' : (actor.diagnostic.size[2] / 1000).toFixed(2) + ' m high') +
          '  ·  ' +
          Math.round(actor.diagnostic.triangles + (platform?.diagnostic.triangles ?? 0)).toLocaleString() +
          ' triangles',
      )
      const valve = platform?.source.recipe
      const link =
        valve?.kind === 'mechanism' ? { mechanism: valve.options, matrix: new T.Matrix4() } : undefined
      let t = exercise ? 11 : 0,
        last = 0
      function tick(now: number) {
        if (controller.signal.aborted) return
        if (
          canvas.width !== Math.floor(canvas.clientWidth * gl.getPixelRatio()) ||
          canvas.height !== Math.floor(canvas.clientHeight * gl.getPixelRatio())
        ) {
          gl.setSize(canvas.clientWidth, canvas.clientHeight, false)
          camera.aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight)
          camera.updateProjectionMatrix()
        }
        if (playing.current) t += Math.min(0.08, (now - last) / 1000)
        last = now
        const at = t % (exercise ? 32 : 36)
        platform?.instance.seek(at, 3)
        made.instance.seek(at, 3, camera.position.toArray(), 225, link)
        gl.render(scene, camera)
        id = requestAnimationFrame(tick)
      }
      tick(performance.now())
      controller.signal.addEventListener('abort', () => grid.dispose(), { once: true })
    }
    run().catch((e) => {
      if (!controller.signal.aborted) report(errorMessage(e))
    })
    return () => {
      controller.abort()
      cancelAnimationFrame(id)
      controls?.dispose()
      if (actor) disposeOccurrence(actor)
      if (platform) disposeOccurrence(platform)
      renderer?.dispose()
      queueMicrotask(() => {
        if (!canvas.isConnected) renderer?.forceContextLoss()
      })
    }
  }, [entry, exercise])
  return (
    <div className="lw-turn">
      <canvas ref={ref} aria-label={entry.name + ' turntable'} />
      <button className="icon" aria-label="Toggle preview" onClick={() => pause(!paused)}>
        {paused ? <Play /> : <Pause />}
      </button>
      <small>{info}</small>
    </div>
  )
}
export default function LivingWorlds() {
  const s = useStudio(),
    doc = s.doc,
    stamp = s.stamp
  const [tab, setTab] = useState(
      s.sheet === 'models' ? 'Models' : s.sheet === 'weather' ? 'Wind & atmosphere' : 'Generate',
    ),
    [entry, choose] = useState(library[0]),
    [filter, search] = useState(''),
    [error, fail] = useState(''),
    [working, busy] = useState(false),
    [pairing, pair] = useState(false),
    [valveId, chooseValve] = useState<string>()
  const valves = doc.nodes.filter((n) => n.living?.kind === 'mechanism' && n.living.options.kind === 'valve')
  const owner = valveId === undefined ? valves[0] : valves.find((n) => n.id === valveId)
  const exercise = pairing && entry.recipe.kind === 'person' && !doc.nodes.length
  const close = () => s.show()
  const usages = (id: string) =>
    doc.nodes.filter((n) => n.living?.kind === 'model' && n.living.options.assetId === id).map((n) => n.id)
  const apply = async (commands: Command[], label: string) => {
    await s.store.apply(commands, { label, ...stamp })
  }
  async function place(name: string, living: LivingInput, asset?: ModelAsset, pose?: ModelPlacement) {
    const id = uid(living.kind)
    const commands: Command[] = []
    if (asset && !doc.assets?.some((a) => a === asset)) commands.push({ op: 'asset', asset })
    if (exercise && living.kind === 'person') {
      await apply(
        valveExercise(id, uid('platform'), name, living, doc.timeline.duration),
        'Stage valve exercise',
      )
      close()
      s.inspect('object')
      s.view.control({ time: 0, playing: false })
      s.message('Press Space to start. Try 14 s for the glove and valve.')
      return
    }
    const match = living.kind === 'person' ? owner : undefined
    if (match) living = operatorAt(living, match.id)
    commands.push(
      { op: 'create', node: { id, name, living, ...(match ? restOf(match) : pose) } },
      { op: 'select', ids: [id] },
    )
    const duration =
      living.kind === 'person' && owner
        ? 32
        : living.kind === 'model' && asset
          ? asset.model.clips[living.options.clip ?? 0]?.duration
          : living.kind === 'herd'
            ? living.options.duration
            : 0
    if (duration && duration > doc.timeline.duration) commands.push({ op: 'timeline', patch: { duration } })
    await apply(commands, 'Place ' + name)
    close()
    s.inspect('object')
    s.view.draw()
    if (!pose) s.view.frame(match ? [id, match.id] : [id])
  }
  const visible = library.filter((e) =>
    (e.name + ' ' + e.description + ' ' + e.recipe.kind).toLowerCase().includes(filter.toLowerCase()),
  )
  const select = (next: Entry) => {
    choose(next)
    pair(false)
    fail('')
  }
  return (
    <Modal title="Living Worlds" wide onClose={close}>
      <div className="lw-tabs">
        {['Generate', 'Models', 'Wind & atmosphere'].map((t, i) => {
          const Icon = [Leaf, Box, Wind][i]
          return (
            <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
              <Icon />
              {t}
            </button>
          )
        })}
      </div>
      {tab === 'Generate' ? (
        <div className="lw-layout">
          <div className="lw-shelf">
            <label>
              <Search />
              <input
                type="search"
                aria-label="Find a generator"
                value={filter}
                placeholder="Find a generator"
                onChange={(e) => search(e.target.value)}
              />
            </label>
            <div>
              {visible.map((item) => (
                <button key={item.name} aria-pressed={item === entry} onClick={() => select(item)}>
                  <item.icon />
                  <span>
                    {item.name}
                    <small>{item.description}</small>
                  </span>
                </button>
              ))}
              {!visible.length && <p>No match. Try “tree” or “animal”.</p>}
            </div>
          </div>
          <div className="lw-detail">
            <Turntable key={entry.name + exercise} entry={entry} exercise={exercise} />
            <div>
              <small>ORIGINAL / {entry.recipe.kind.toUpperCase()}</small>
              <h3>{entry.name}</h3>
              {exercise ? (
                <span>Climb, grip and operate the valve with sound. Preview starts at 11 s.</span>
              ) : entry.recipe.kind === 'person' && owner ? (
                <span>
                  Places the engineer at the equipment’s rest position. Check reach after moving either
                  object.
                </span>
              ) : (
                <span>Drag to orbit. Place at the origin, then use Move or edit the inspector.</span>
              )}
              {entry.recipe.kind === 'person' && !doc.nodes.length && (
                <label className="tick lw-lesson">
                  <input type="checkbox" checked={pairing} onChange={(e) => pair(e.target.checked)} /> Include
                  service platform · 32 s exercise
                </label>
              )}
              {entry.recipe.kind === 'person' && !!valves.length && (
                <label className="pair lw-lesson">
                  Equipment
                  <select value={owner?.id ?? ''} onChange={(e) => chooseValve(e.target.value)}>
                    <option value="">None · Standing</option>
                    {valves.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {error && <p role="alert">{error}</p>}
            </div>
            <button
              className="primary"
              disabled={working}
              onClick={async () => {
                busy(true)
                try {
                  await place(entry.name, entry.recipe)
                } catch (e) {
                  fail(errorMessage(e))
                } finally {
                  busy(false)
                }
              }}
            >
              <Plus />
              {working ? 'Preparing…' : exercise ? 'Stage valve exercise' : 'Place ' + entry.name}
            </button>
          </div>
        </div>
      ) : tab === 'Models' ? (
        <Suspense fallback={<p>Loading model browser…</p>}>
          <Models
            initialFile={s.collectionModel}
            pool={s.assets}
            stage={s.view}
            assets={doc.assets ?? []}
            usages={usages}
            onReveal={(id: string) => {
              close()
              s.store.select(usages(id))
              s.view.frame(usages(id))
            }}
            onPlace={async (asset: ModelAsset, options: ModelOptions, pose?: ModelPlacement) =>
              place(asset.name, { kind: 'model', options }, asset, pose)
            }
            onReplace={async (asset: ModelAsset, map?: Parameters<typeof replacementCommands>[2]) =>
              apply(replacementCommands(doc, asset, map), 'Replace model')
            }
            onRemove={async (id: string) => apply([{ op: 'removeAsset', id }], 'Remove model')}
          />
        </Suspense>
      ) : (
        <Weather />
      )}
    </Modal>
  )
}
